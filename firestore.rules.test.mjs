// Roda dentro do emulador: npm run test:rules (firebase emulators:exec).
// Começa pelas rules endurecidas na F5 (§8.5 item 5 do plano da suíte):
// users create/update, companies create e notifications.
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from "firebase/firestore";

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-financeiro",
    firestore: {
      rules: readFileSync(new URL("./firestore.rules", import.meta.url), "utf8"),
    },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/u1"), {
      name: "Colaborador",
      role: "user",
      companyRoles: { c1: "financial_manager" },
      active: true,
      status: "active",
    });
    // Admin só no banco, sem claim: cobre o fallback de isGlobalAdmin().
    await setDoc(doc(db, "users/adminDb"), { role: "admin", companyRoles: {} });
    await setDoc(doc(db, "companies/c1"), { name: "Hebron" });
    await setDoc(doc(db, "notifications/n1"), { userId: "u1", title: "x" });
    await setDoc(doc(db, "notifications/n2"), { userId: "u2", title: "x" });
  });
});

after(() => env.cleanup());

const anon = () => env.unauthenticatedContext().firestore();
const as = (uid, claims = {}) => env.authenticatedContext(uid, claims).firestore();
const admin = () => as("admin", { role: "admin" });
const manager = () => as("u1", { companyRoles: { c1: "financial_manager" } });

// --- users: 1º acesso pela suíte ---

const pending = {
  name: "Novo",
  email: "novo@hebronaseec.com.br",
  role: "user",
  companyRoles: {},
  active: false,
  status: "pending_approval",
};

test("novo usuário cria o próprio perfil pendente", () =>
  assertSucceeds(setDoc(doc(as("novo"), "users/novo"), pending)));

for (const [caso, data] of Object.entries({
  "como admin": { ...pending, role: "admin" },
  "com companyRoles": { ...pending, companyRoles: { c1: "financial_manager" } },
  "já ativo": { ...pending, active: true },
  "com status active": { ...pending, status: "active" },
  "sem companyRoles": Object.fromEntries(Object.entries(pending).filter(([k]) => k !== "companyRoles")),
  "com pendingCompanyId": { ...pending, pendingCompanyId: "c1" },
  "com pendingRole": { ...pending, pendingRole: "financial_manager" },
})) {
  test(`novo usuário não cria o próprio perfil ${caso}`, () =>
    assertFails(setDoc(doc(as("novo2"), "users/novo2"), data)));
}

test("usuário não cria perfil de outro uid", () =>
  assertFails(setDoc(doc(as("novo3"), "users/outro"), pending)));

test("anônimo não cria perfil", () => assertFails(setDoc(doc(anon(), "users/x"), pending)));

test("admin global (claim) cria perfil de outro uid com papel", () =>
  assertSucceeds(setDoc(doc(admin(), "users/criadoPeloAdmin"), { ...pending, role: "admin", active: true })));

test("admin global (só no banco) cria perfil de outro uid", () =>
  assertSucceeds(setDoc(doc(as("adminDb"), "users/criadoPeloAdminDb"), pending)));

// --- users: atualização pelo dono ---

test("dono muda o próprio nome", () => assertSucceeds(updateDoc(doc(manager(), "users/u1"), { name: "Outro" })));

for (const [campo, valor] of Object.entries({
  role: "admin",
  companyRoles: { c1: "admin" },
  active: false,
})) {
  test(`dono não muda o próprio ${campo}`, () =>
    assertFails(updateDoc(doc(manager(), "users/u1"), { [campo]: valor })));
}

test("dono não se aprova (status active)", () =>
  assertFails(updateDoc(doc(as("novo"), "users/novo"), { status: "active" })));

test("usuário não altera perfil de outro", () =>
  assertFails(updateDoc(doc(as("u2"), "users/u1"), { name: "x" })));

test("só admin exclui perfil", async () => {
  await assertFails(deleteDoc(doc(manager(), "users/u1")));
  await assertSucceeds(deleteDoc(doc(admin(), "users/criadoPeloAdmin")));
});

// --- companies: empresa nova só pelo admin global ---

for (const [nome, ctx] of Object.entries({
  anonimo: anon,
  sem_papel: () => as("u9"),
  financial_manager: manager,
  pendente: () => as("novo"),
})) {
  test(`${nome} não cria empresa`, () =>
    assertFails(setDoc(doc(ctx(), "companies/nova"), { name: "Nova", ownerId: "u1" })));
}

test("admin global (claim) cria empresa", () =>
  assertSucceeds(setDoc(doc(admin(), "companies/nova"), { name: "Nova" })));

test("admin global (só no banco) cria empresa", () =>
  assertSucceeds(setDoc(doc(as("adminDb"), "companies/nova2"), { name: "Nova 2" })));

// --- notifications: cada um só as próprias ---
// O aviso de 1º acesso aos admins é gravado no servidor (troca de token), não pelo cliente.

test("lê a própria notificação", () => assertSucceeds(getDoc(doc(manager(), "notifications/n1"))));
test("não lê notificação de outro", () => assertFails(getDoc(doc(manager(), "notifications/n2"))));
test("anônimo não lê notificação", () => assertFails(getDoc(doc(anon(), "notifications/n1"))));
test("marca a própria como lida", () =>
  assertSucceeds(updateDoc(doc(manager(), "notifications/n1"), { read: true })));
test("não altera notificação de outro", () =>
  assertFails(updateDoc(doc(manager(), "notifications/n2"), { read: true })));
test("não cria notificação para outro (ex.: avisar admins no 1º acesso)", () =>
  assertFails(setDoc(doc(as("novo"), "notifications/n3"), { userId: "admin", title: "Novo acesso" })));
test("não exclui notificação de outro", () => assertFails(deleteDoc(doc(manager(), "notifications/n2"))));
