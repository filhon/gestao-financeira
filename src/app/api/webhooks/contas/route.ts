/**
 * Webhook user.updated / user.disabled do Contas (PLANO_SUITE_HEBRON §2.3 passo 4).
 * Fora de 2xx a function do Contas tenta de novo, então tudo aqui tolera repetição.
 * ponytail: sem rate limit; a assinatura é checada antes de qualquer leitura no banco.
 */
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { logger } from "@/lib/logger";
import { canOpenFinanceiro } from "@/lib/suite";
import {
  mirrorUpdate,
  newerRevocation,
  SIGNATURE_HEADER,
  userEventSchema,
  verifyWebhook,
} from "@/lib/api/suiteSession";

const reply = (status: number, body: object) =>
  NextResponse.json(body, { status });

export async function POST(req: NextRequest) {
  const body = await req.text();
  if (
    !verifyWebhook(
      process.env.CONTAS_WEBHOOK_SECRET ?? "",
      body,
      req.headers.get(SIGNATURE_HEADER),
    )
  )
    return reply(401, { error: "Assinatura inválida." });
  const parsed = userEventSchema.safeParse(JSON.parse(body));
  if (!parsed.success) return reply(400, { error: "Evento inválido." });
  const e = parsed.data;

  try {
    const ref = adminDb.doc(`suite_users/${e.data.uid}`);
    // Perdeu o Financeiro (desativado ou sem papel) ou saiu de todos os aparelhos no Contas:
    // derruba o login no Firebase daqui. Antes de gravar: se a gravação falhar, a nova
    // tentativa revoga de novo (inofensivo); se só a resposta se perder, a cópia já bate.
    const current = await ref.get();
    if (
      e.type === "user.disabled" ||
      !canOpenFinanceiro(e.data.roles) ||
      newerRevocation(current.get("revokedAt") as number | undefined, e)
    ) {
      const finUid = (current.get("finUid") as string | undefined) ?? e.data.uid;
      // Consulta antes de revogar: quem nunca abriu o Financeiro não tem login aqui, e
      // revogar mesmo assim gasta a cota de escrita do Auth (carga em massa do Contas,
      // como a importação do legado, estoura em auth/quota-exceeded).
      if (await hasLogin(finUid)) await adminAuth.revokeRefreshTokens(finUid);
    }
    await adminDb.runTransaction(async (tx) => {
      const mirror = await tx.get(ref);
      const update = mirrorUpdate(mirror.get("eventAt"), e);
      if (!update) return;
      // Foto do Contas no perfil daqui (header, Usuários, Perfil), se a pessoa já abriu o
      // Financeiro. Sem foto no Contas (removida ou anonimizada), sai daqui também.
      const finUid = mirror.get("finUid") as string | undefined;
      const profile = finUid ? await tx.get(adminDb.doc(`users/${finUid}`)) : null;
      tx.set(ref, { ...update, eventId: e.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (profile?.exists)
        tx.update(profile.ref, { photoURL: update.photoUrl || FieldValue.delete() });
    });
    return reply(200, { ok: true });
  } catch (err) {
    logger.error("Webhook do Contas falhou", { err, eventId: e.id });
    return reply(500, { error: "Falha ao aplicar o evento." });
  }
}

// Leitura (cota bem maior que a de escrita): o uid já existe no Firebase do Financeiro?
const hasLogin = (uid: string) =>
  adminAuth.getUser(uid).then(
    () => true,
    (err) => {
      if (err?.code === "auth/user-not-found") return false;
      throw err;
    },
  );
