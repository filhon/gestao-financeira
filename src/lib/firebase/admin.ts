/**
 * Firebase Admin SDK — Server-Side Only
 *
 * Used exclusively in Next.js API Routes (server-side).
 * Never import this file in client components.
 *
 * Credenciais só pela env FIREBASE_SERVICE_ACCOUNT_KEY (JSON): Vercel em
 * produção/preview, .env.local (hebron-financeiro-dev) no dev local. Nada de
 * arquivo de chave em disco (§6.9 do plano da suíte).
 */
import * as admin from "firebase-admin";
import { CONTAS_PROJECT_ID } from "@/lib/suite";

function getAdminApp(): admin.app.App {
  // Pelo nome: o app "contas" (abaixo) também entra em admin.apps.
  const existing = admin.apps.find((a) => a?.name === "[DEFAULT]");
  if (existing) return existing;

  const envKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!envKey) throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY não definida");

  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(envKey) as admin.ServiceAccount),
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  });
}

// Lazy getters — the Admin SDK is only initialised on the first actual
// server-side request, never during Next.js build-time static analysis,
// so the build passes without FIREBASE_SERVICE_ACCOUNT_KEY.
let _app: admin.app.App | null = null;
function getApp(): admin.app.App {
  if (!_app) _app = getAdminApp();
  return _app;
}

export const adminDb = new Proxy({} as admin.firestore.Firestore, {
  get(_target, prop) {
    return (
      getApp().firestore() as unknown as Record<string | symbol, unknown>
    )[prop];
  },
});

export const adminAuth = new Proxy({} as admin.auth.Auth, {
  get(_target, prop) {
    return (getApp().auth() as unknown as Record<string | symbol, unknown>)[
      prop
    ];
  },
});

export const adminStorage = new Proxy({} as admin.storage.Storage, {
  get(_target, prop) {
    return (getApp().storage() as unknown as Record<string | symbol, unknown>)[
      prop
    ];
  },
});

// Só o projectId do Contas: basta para verificar o cookie da suíte com as chaves
// públicas do Google. O Financeiro não tem (nem deve ter) credencial do Contas.
export const contasAuth = () =>
  (
    admin.apps.find((a) => a?.name === "contas") ??
    admin.initializeApp({ projectId: CONTAS_PROJECT_ID }, "contas")
  ).auth();

export { admin };
