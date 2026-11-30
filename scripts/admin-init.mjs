/**
 * Firebase Admin para os scripts. Sem arquivo de chave em disco (§6.9 do plano da suíte):
 *   - dev: FIREBASE_SERVICE_ACCOUNT_KEY do .env.local (hebron-financeiro-dev)
 *       node --env-file=.env.local scripts/<script>.mjs
 *   - prod: credencial da própria pessoa (ADC), sem chave
 *       gcloud auth application-default login
 *       GOOGLE_CLOUD_PROJECT=gestao-financeira-799e6 node scripts/<script>.mjs
 */
import admin from "firebase-admin";

const key = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
export const projectId = key
  ? JSON.parse(key).project_id
  : process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
  console.error(
    "Defina FIREBASE_SERVICE_ACCOUNT_KEY (dev) ou GOOGLE_CLOUD_PROJECT com o login do gcloud (prod).",
  );
  process.exit(1);
}

admin.initializeApp({
  credential: key
    ? admin.credential.cert(JSON.parse(key))
    : admin.credential.applicationDefault(),
  projectId,
  storageBucket: `${projectId}.firebasestorage.app`,
});
console.error(`Firebase: ${projectId}`);
