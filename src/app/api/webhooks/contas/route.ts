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
    // Perdeu o Financeiro (desativado ou sem papel): derruba o login no Firebase daqui.
    // Antes de gravar: se a gravação falhar, a nova tentativa revoga de novo (inofensivo).
    if (e.type === "user.disabled" || !canOpenFinanceiro(e.data.roles)) {
      const finUid = ((await ref.get()).get("finUid") as string | undefined) ?? e.data.uid;
      await adminAuth.revokeRefreshTokens(finUid).catch((err) => {
        // Nunca abriu o Financeiro: não há login aqui para derrubar.
        if (err?.code !== "auth/user-not-found") throw err;
      });
    }
    await adminDb.runTransaction(async (tx) => {
      const update = mirrorUpdate((await tx.get(ref)).get("eventAt"), e);
      if (update)
        tx.set(ref, { ...update, eventId: e.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    return reply(200, { ok: true });
  } catch (err) {
    logger.error("Webhook do Contas falhou", { err, eventId: e.id });
    return reply(500, { error: "Falha ao aplicar o evento." });
  }
}
