/**
 * Cookie da suíte Hebron → sessão do Financeiro (PLANO_SUITE_HEBRON §2.3, F5).
 *
 * `suite_users/{contasUid}` é a cópia do usuário do Contas, gravada só pelo
 * webhook user.* (papéis, `revokedAt`, `eventAt`) e, na 1ª troca, `finUid`: o
 * usuário do Firebase do Financeiro que essa pessoa usa.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { adminAuth, adminDb, contasAuth } from "@/lib/firebase/admin";
import {
  canOpenFinanceiro,
  FINANCEIRO_PROD_PROJECT_ID,
  isRevoked,
  missingSecondFactor,
  secondFactorOf,
} from "@/lib/suite";

export type SuiteSession = {
  contasUid: string;
  email: string;
  name: string;
  emailVerified: boolean;
  roles: string[];
  /** Atribuições do Contas (gestor, autorizador, avaliador): só para o seletor de apps. */
  designations: string[];
  finUid?: string;
  photoUrl?: string;
};

type Mirror = {
  roles?: string[];
  designations?: string[];
  revokedAt?: number;
  finUid?: string;
  photoUrl?: string;
};
const mirrors = new Map<string, { at: number; data: Mirror | undefined }>();

async function readMirror(uid: string, maxAgeMs: number) {
  const hit = mirrors.get(uid);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  const data = (await adminDb.doc(`suite_users/${uid}`).get()).data() as Mirror | undefined;
  mirrors.set(uid, { at: Date.now(), data });
  return data;
}

/**
 * "none": sem cookie, inválido ou revogado (vai ao login do Contas);
 * "forbidden": sem papel para o Financeiro.
 * `mirrorMaxAgeMs` > 0 só no proxy (navegação): a troca por token e o webhook leem fresco.
 */
export async function readSuiteSession(
  cookie: string | undefined,
  mirrorMaxAgeMs = 0,
): Promise<SuiteSession | "none" | "forbidden"> {
  if (!cookie) return "none";
  if (
    process.env.NEXT_PUBLIC_VERCEL_ENV !== "production" &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === FINANCEIRO_PROD_PROJECT_ID
  ) {
    throw new Error(
      "Fora de produção com o Firebase de produção: aponte o .env.local para hebron-financeiro-dev.",
    );
  }
  // Sem checkRevoked: exigiria credencial do Contas. A revogação vem da cópia.
  const decoded = await contasAuth()
    .verifySessionCookie(cookie)
    .catch(() => null);
  if (!decoded) return "none";
  // ponytail: cópia em memória por até mirrorMaxAgeMs na navegação (Firestore em nam5);
  // a desativação já revogou o login do Firebase, então só a casca da página atrasa.
  const mirror = await readMirror(decoded.uid, mirrorMaxAgeMs);
  if (isRevoked(decoded.auth_time, mirror?.revokedAt)) return "none";

  // Papel mudou no Contas depois do login: vale o da cópia. Sem cópia, o do cookie.
  const roles =
    mirror?.roles ?? (Array.isArray(decoded.roles) ? (decoded.roles as string[]) : []);
  if (missingSecondFactor(roles, secondFactorOf(decoded))) return "none";
  if (!canOpenFinanceiro(roles)) return "forbidden";
  return {
    contasUid: decoded.uid,
    email: decoded.email ?? "",
    name: (decoded.name as string | undefined) ?? "",
    emailVerified: decoded.email_verified === true,
    roles,
    designations: mirror?.designations ?? [],
    finUid: mirror?.finUid,
    photoUrl: mirror?.photoUrl,
  };
}

/**
 * Foto do Contas no perfil daqui (`users/{finUid}.photoURL`: header, Usuários, Perfil).
 * Perfil que ainda não existe (1º acesso em curso) é ignorado: ele nasce com a foto
 * da conta do Firebase, que `linkFinUid` cria com ela.
 */
async function setProfilePhoto(finUid: string, photoUrl: string) {
  await adminDb
    .doc(`users/${finUid}`)
    .update({ photoURL: photoUrl })
    .catch((err) => {
      if (err?.code !== 5) throw err; // 5 = NOT_FOUND
    });
}

/**
 * Usuário do Firebase do Financeiro para esta sessão. Vínculo gravado vale; senão o
 * e-mail verificado no Contas (o Contas só ativa quem entrou pelo link do convite)
 * acha a conta antiga; senão, conta nova com o mesmo uid do Contas.
 */
export async function linkFinUid(s: SuiteSession): Promise<string> {
  if (s.finUid) return s.finUid;
  const byEmail =
    s.emailVerified && s.email
      ? await adminAuth.getUserByEmail(s.email).catch(() => null)
      : null;
  const finUid = byEmail?.uid ?? s.contasUid;
  // Conta nova já nasce com nome, e-mail e foto: o 1º acesso cria o perfil a partir deles.
  if (!byEmail && !(await adminAuth.getUser(finUid).catch(() => null))) {
    await adminAuth.createUser({
      uid: finUid,
      displayName: s.name || undefined,
      ...(s.emailVerified && s.email && { email: s.email, emailVerified: true }),
      ...(s.photoUrl && { photoURL: s.photoUrl }),
    });
    await notifyAdminsOfNewUser(s.name || s.email || finUid);
  } else if (s.photoUrl) {
    // Conta antiga: a foto que a pessoa já tinha no Contas entra no perfil agora.
    await setProfilePhoto(finUid, s.photoUrl);
  }
  await adminDb.doc(`suite_users/${s.contasUid}`).set({ finUid }, { merge: true });
  mirrors.delete(s.contasUid);
  return finUid;
}

/**
 * 1º acesso: o perfil nasce aguardando liberação e o admin global precisa saber.
 * No servidor: as rules só deixam cada um gravar aviso para si mesmo.
 * Nova tentativa (resposta perdida) não repete: a conta já existe e não passa por aqui.
 */
async function notifyAdminsOfNewUser(name: string) {
  const admins = await adminDb.collection("users").where("role", "==", "admin").get();
  const batch = adminDb.batch();
  for (const a of admins.docs) {
    batch.set(adminDb.collection("notifications").doc(), {
      userId: a.id,
      companyId: "global",
      title: "Novo usuário aguardando liberação",
      message: `${name} entrou no Financeiro pela primeira vez. Escolha o papel dele em Usuários.`,
      type: "info",
      link: "/configuracoes/usuarios",
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
}

// --- Webhook user.* do Contas (cópia de hebron-suite/packages/suite/src/webhook.ts) ---

export const userEventSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["user.updated", "user.disabled"]),
  at: z.number().int().positive(),
  data: z.object({
    uid: z.string().min(1),
    name: z.string(),
    email: z.string(),
    roles: z.array(z.string()),
    // Atribuições do diretor (gestor, autorizador, avaliador). Opcional: evento antigo não tem.
    designations: z.array(z.string()).optional(),
    disabled: z.boolean(),
    anonymized: z.boolean().optional(),
    // Foto do perfil (URL com token do Storage do Contas). "" = sem foto. Opcional: evento antigo não tem.
    photoUrl: z.string().optional(),
    // "Sair de todos os aparelhos" ou desativação (segundos): recusa todo cookie com
    // auth_time até aqui. Faz parte do estado: um evento mais novo também o traz.
    revokedAt: z.number().int().nonnegative().optional(),
  }),
});
export type UserEvent = z.infer<typeof userEventSchema>;

export const SIGNATURE_HEADER = "x-hebron-signature";

const hmac = (secret: string, t: string, body: string) => {
  if (!secret) throw new Error("Segredo do webhook ausente na env.");
  return createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest();
};

export function verifyWebhook(
  secret: string,
  body: string,
  header: string | null,
  nowS = Math.floor(Date.now() / 1000),
): boolean {
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m || Math.abs(nowS - Number(m[1])) > 5 * 60) return false;
  return timingSafeEqual(Buffer.from(m[2], "hex"), hmac(secret, m[1], body));
}

/** Vale só o evento mais recente: repetido ou fora de ordem devolve null. */
export function mirrorUpdate(currentAt: number | undefined, e: UserEvent) {
  if (currentAt !== undefined && e.at <= currentAt) return null;
  const { name, email, roles, designations, disabled, photoUrl } = e.data;
  const revokedAt = revokedAtOf(e);
  return {
    name,
    email,
    roles,
    disabled,
    // Evento sem foto (antigo ou foto removida) apaga a cópia: vale o estado mais recente do Contas.
    photoUrl: photoUrl ?? "",
    eventAt: e.at,
    // Evento sem atribuições (anterior ao Contas mandá-las) não apaga as que a cópia tem.
    ...(designations !== undefined && { designations }),
    // Evento sem revokedAt (antigo) não mexe no que a cópia já tem (merge).
    ...(revokedAt !== undefined && { revokedAt }),
  };
}

/** O do Contas (users/{uid}.revokedAt) ou, em desativação anterior a ele, a hora do evento. */
function revokedAtOf(e: UserEvent) {
  const disabledAt = e.type === "user.disabled" ? Math.floor(e.at / 1000) : undefined;
  const all = [e.data.revokedAt, disabledAt].filter((s): s is number => s !== undefined);
  return all.length ? Math.max(...all) : undefined;
}

/** Saiu de todos os aparelhos depois da última revogação que a cópia conhece. */
export const newerRevocation = (currentRevokedAt: number | undefined, e: UserEvent) =>
  (e.data.revokedAt ?? 0) > (currentRevokedAt ?? 0);
