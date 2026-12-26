/**
 * GET  /api/internal/batch-authorization?token=...
 * POST /api/internal/batch-authorization  { token, action, fingerprint? }
 *
 * Server-side handler for the authorize-batch magic-link page.
 * Uses Admin SDK so Firestore rules are bypassed — the token IS the credential.
 * Token is validated (SHA-256 hash + expiration + status) server-side on every request.
 *
 * action: "authorize" | "refuse" ("Não reconheço este lote") | "new-link" (só
 * com o link vencido).
 */
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import {
  DocumentData,
  FieldValue,
  QueryDocumentSnapshot,
  Timestamp,
} from "firebase-admin/firestore";
import { createHash, randomUUID } from "node:crypto";
import { createElement } from "react";
import { batchPayees, logAudit } from "@/lib/api/batchApprovalAdmin";
import { authorizationEmail } from "@/lib/email/resolveEmail";
import { sendEmail } from "@/lib/email/sendEmail";
import {
  BatchAuthorizationEmail,
  BatchRefusedEmail,
} from "@/components/emails/EmailTemplates";
import { formatCurrency } from "@/lib/utils";

const BATCHES = "payment_batches";
const LINK_HOURS = 48;

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const toIso = (v: unknown) =>
  (v as Timestamp | null | undefined)?.toDate().toISOString() ?? null;

type LoadResult =
  | { doc: QueryDocumentSnapshot; data: DocumentData; expired: boolean }
  | { error: string; status: number; code: string; at?: string | null };

/** Lote em pending_authorization cujo token é este; senão, o motivo de não ser. */
async function loadPendingBatch(token: unknown): Promise<LoadResult> {
  if (typeof token !== "string" || !token) {
    return { error: "Token é obrigatório.", status: 400, code: "invalid" };
  }
  const hash = hashToken(token);
  const find = (field: string) =>
    adminDb.collection(BATCHES).where(field, "==", hash).limit(1).get();

  const snap = await find("approvalTokenHash");
  if (snap.empty) {
    // Link já usado: a decisão apaga o hash, mas guarda o último usado
    const used = (await find("usedAuthorizationTokenHash")).docs[0]?.data();
    if (used) {
      const refused = used.usedAuthorizationTokenAction === "refused";
      return {
        error: refused
          ? "Você já avisou que não reconhece este lote."
          : "Este lote já foi autorizado.",
        status: 409,
        code: refused ? "refused" : "authorized",
        at: toIso(used.usedAuthorizationTokenAt),
      };
    }
    return {
      error:
        "Este link não vale mais. Ele pode ter sido trocado por um mais novo, que está no seu e-mail, ou recolhido pelo gestor financeiro.",
      status: 404,
      code: "invalid",
    };
  }

  const doc = snap.docs[0];
  const data = doc.data();
  if (data.status !== "pending_authorization") {
    return {
      error: "Este lote não está mais aguardando autorização.",
      status: 409,
      code: "invalid",
    };
  }
  const expiresAt = data.approvalTokenExpiresAt as Timestamp | undefined;
  return {
    doc,
    data,
    expired: !!expiresAt && expiresAt.toDate() < new Date(),
  };
}

const errorResponse = (r: Extract<LoadResult, { error: string }>) =>
  NextResponse.json(
    { error: r.error, code: r.code, at: r.at ?? null },
    { status: r.status },
  );

const expiredResponse = () =>
  errorResponse({
    error: "Este link valia por 48 horas.",
    status: 410,
    code: "expired",
  });

/** Quem enviou o lote para autorização. Antes do campo existir, quem o criou. */
async function requesterOf(data: DocumentData) {
  const uid = (data.sentForAuthorizationBy ?? data.createdBy) as
    | string
    | undefined;
  if (!uid) return null;
  const user = (await adminDb.collection("users").doc(uid).get()).data();
  return {
    uid,
    name: (user?.displayName || user?.email || "Gestor financeiro") as string,
    email: user?.email as string | undefined,
  };
}

/** Só grava se o token ainda for este: dois cliques não valem por dois. */
const consume = (
  doc: QueryDocumentSnapshot,
  tokenHash: string,
  patch: DocumentData,
) =>
  adminDb.runTransaction(async (tx) => {
    const fresh = await tx.get(doc.ref);
    if (fresh.get("approvalTokenHash") !== tokenHash) return false;
    tx.update(doc.ref, { ...patch, updatedAt: FieldValue.serverTimestamp() });
    return true;
  });

const usedResponse = () =>
  NextResponse.json({ error: "Este link já foi utilizado." }, { status: 409 });

export async function GET(request: Request) {
  try {
    const result = await loadPendingBatch(
      new URL(request.url).searchParams.get("token"),
    );
    if ("error" in result) return errorResponse(result);
    if (result.expired) return expiredResponse();

    const { doc, data } = result;
    const [{ payees, fingerprint }, requester, company] = await Promise.all([
      batchPayees(doc.id, data.companyId),
      requesterOf(data),
      adminDb.collection("companies").doc(data.companyId).get(),
    ]);

    return NextResponse.json({
      name: data.name ?? "",
      companyName: company.data()?.name ?? null,
      totalAmount: data.totalAmount ?? 0,
      requestedBy: requester?.name ?? null,
      approvedBy: data.approverName || data.approverEmail || null,
      approvedAt: toIso(data.approvedAt),
      expiresAt: toIso(data.approvalTokenExpiresAt),
      payees,
      fingerprint,
    });
  } catch (error) {
    console.error("[batch-authorization] GET Error:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      token?: string;
      action?: string;
      fingerprint?: string;
    };
    const action = body.action ?? "authorize";
    const result = await loadPendingBatch(body.token);
    if ("error" in result) return errorResponse(result);

    const { doc, data } = result;
    const tokenHash = hashToken(body.token!);
    const authorizerId = (data.authorizerId as string) ?? "magic-link";
    const authorizerEmail =
      (data.authorizerEmail as string) ?? "magic-link@system";
    const audit = (what: string, details: Record<string, unknown>) =>
      logAudit({
        companyId: data.companyId,
        userId: authorizerId,
        userEmail: authorizerEmail,
        action: what,
        entity: "batch",
        entityId: doc.id,
        details: { viaMagicLink: true, ...details },
      });

    // -----------------------------------------------------------------------
    // new-link: o link vencido só sabe pedir outro, que vai sempre para o
    // e-mail do autorizador, nunca para quem abriu a página
    // -----------------------------------------------------------------------
    if (action === "new-link") {
      if (!result.expired) {
        return NextResponse.json(
          { error: "Este link ainda vale. Recarregue a página." },
          { status: 409 },
        );
      }
      if (!data.authorizerEmail) {
        return NextResponse.json(
          { error: "Este lote não tem autorizador. Fale com o gestor." },
          { status: 400 },
        );
      }
      const token = randomUUID();
      const expiresAt = new Date(Date.now() + LINK_HOURS * 3_600_000);
      const [{ payees }, requester] = await Promise.all([
        batchPayees(doc.id, data.companyId),
        requesterOf(data),
      ]);
      const saved = await consume(doc, tokenHash, {
        approvalTokenHash: hashToken(token),
        approvalTokenExpiresAt: Timestamp.fromDate(expiresAt),
      });
      if (!saved) return usedResponse();

      const link = `${new URL(request.url).origin}/authorize-batch/${token}`;
      const { subject, props } = authorizationEmail({
        batch: data,
        payees,
        senderName: requester?.name ?? "Gestor financeiro",
        expiresAt,
        link,
      });
      const sent = await sendEmail({
        to: authorizerEmail,
        sender: "autorizacao",
        replyTo: requester?.email,
        subject,
        react: createElement(BatchAuthorizationEmail, props),
      }).catch((error) => ({ simulated: false as const, error }));
      if (sent.simulated && process.env.NODE_ENV !== "production") {
        console.log(`[batch-authorization] link simulado: ${link}`);
      }
      if (!sent.simulated && sent.error) {
        console.error("[batch-authorization] envio do link:", sent.error);
        // Sem e-mail, o link vencido continua podendo pedir outro.
        await consume(doc, hashToken(token), {
          approvalTokenHash: tokenHash,
          approvalTokenExpiresAt: data.approvalTokenExpiresAt,
        });
        return NextResponse.json(
          { error: "Não foi possível enviar o e-mail. Tente de novo." },
          { status: 502 },
        );
      }
      await audit("update", {
        sentForAuthorization: true,
        resent: true,
        authorizerEmail,
      });
      return NextResponse.json({ success: true });
    }

    if (result.expired) return expiredResponse();

    const used = (what: "authorized" | "refused") => ({
      approvalTokenHash: null,
      approvalToken: null,
      approvalTokenExpiresAt: null,
      usedAuthorizationTokenHash: tokenHash,
      usedAuthorizationTokenAction: what,
      usedAuthorizationTokenAt: FieldValue.serverTimestamp(),
    });

    // -----------------------------------------------------------------------
    // refuse: o lote volta a Aprovado, como ao recolher o envio, e o gestor
    // é avisado
    // -----------------------------------------------------------------------
    if (action === "refuse") {
      const saved = await consume(doc, tokenHash, {
        ...used("refused"),
        status: "approved",
        authorizationRefusedAt: FieldValue.serverTimestamp(),
      });
      if (!saved) return usedResponse();
      await audit("update", { authorizationRefused: true });

      const who = (data.authorizerName as string | null) || authorizerEmail;
      const requester = await requesterOf(data);
      if (requester) {
        // Um aviso que falha não desfaz a recusa, nem impede o outro.
        const path = `/financeiro/lotes/${doc.id}`;
        const notices = await Promise.allSettled([
          adminDb.collection("notifications").add({
            userId: requester.uid,
            companyId: data.companyId,
            title: "O autorizador não reconheceu o lote",
            message: `${who} não reconheceu "${data.name}". Nada foi autorizado. Fale com a pessoa antes de enviar de novo.`,
            type: "warning",
            link: path,
            read: false,
            createdAt: Timestamp.now(),
          }),
          requester.email
            ? sendEmail({
                to: requester.email,
                sender: "notificacoes",
                replyTo: data.authorizerEmail,
                subject: `Lote não reconhecido: ${data.name}`,
                react: createElement(BatchRefusedEmail, {
                  batchName: data.name ?? "",
                  totalAmount: formatCurrency(data.totalAmount ?? 0),
                  authorizerLabel: who,
                  link: `${new URL(request.url).origin}${path}`,
                }),
              }).then((sent) => {
                if (!sent.simulated && sent.error) throw sent.error;
              })
            : null,
        ]);
        for (const n of notices) {
          if (n.status === "rejected") {
            console.error("[batch-authorization] aviso ao gestor:", n.reason);
          }
        }
      }
      return NextResponse.json({ success: true });
    }

    if (action !== "authorize") {
      return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    }

    // -----------------------------------------------------------------------
    // authorize: vale para a lista que a pessoa viu
    // -----------------------------------------------------------------------
    const { fingerprint } = await batchPayees(doc.id, data.companyId);
    if (body.fingerprint !== fingerprint) {
      return NextResponse.json(
        {
          error:
            "O lote mudou enquanto você conferia. Recarregue a página para ver a lista atual.",
        },
        { status: 409 },
      );
    }
    const saved = await consume(doc, tokenHash, {
      ...used("authorized"),
      status: "authorized",
      authorizedBy: authorizerId,
      authorizedAt: FieldValue.serverTimestamp(),
    });
    if (!saved) return usedResponse();
    await audit("authorize", { totalAmount: data.totalAmount ?? 0 });

    return NextResponse.json({ success: true, at: new Date().toISOString() });
  } catch (error) {
    console.error("[batch-authorization] POST Error:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor." },
      { status: 500 },
    );
  }
}
