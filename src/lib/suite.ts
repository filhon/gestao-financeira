// Suíte Hebron (docs/PLANO_SUITE_HEBRON.md §2.3, F5): o login é o do Contas.
// Cópia do que o Financeiro usa de hebron-suite/packages/suite (session.ts, roles.ts):
// outro repo, outro gerenciador. Mudou lá, muda aqui no mesmo dia.
const env = process.env.NEXT_PUBLIC_VERCEL_ENV;
const prod = env === "production";

export const SESSION_COOKIE = prod ? "__hb" : "__hb_dev";
// O cookie é verificado com o projectId do Contas, sem credencial dele.
export const CONTAS_PROJECT_ID = prod ? "hebron-contas" : "hebron-contas-dev";
// Firebase do próprio Financeiro em produção: fora de produção, aceitar o cookie do
// Contas de dev aqui deixaria qualquer conta de teste entrar em dados reais.
export const FINANCEIRO_PROD_PROJECT_ID = "gestao-financeira-799e6";

const LOCAL_PORT = { contas: 3001, tarefas: 3000, financeiro: 3002, projetos: 3003 } as const;
export const appUrl = (app: keyof typeof LOCAL_PORT) =>
  prod
    ? `https://${app}.fincontrol.ia.br`
    : env === "preview"
      ? `https://${app}-dev.fincontrol.ia.br`
      : `http://localhost:${LOCAL_PORT[app]}`;

// Cópia do SUITE_APPS/SOON_APPS/appsFor/switcherApps/soonApps de hebron-suite/packages/suite/src/roles.ts.
// O próprio Financeiro usa a mesma lista para barrar quem não tem papel.
const SUITE_APPS = [
  // Diretor, só com a atribuição de gestor (hebron-suite/docs/tarefas/PLANO_TAREFAS.md §3).
  { id: "tarefas", name: "Tarefas", url: appUrl("tarefas"), roles: ["super_admin", "colaborador"], gestor: true },
  // Submissor desde a F1 do Projetos (hebron-suite/docs/projetos/PLANO_PROJETOS.md §14).
  { id: "projetos", name: "Projetos", url: appUrl("projetos"), roles: ["super_admin", "diretor", "colaborador", "submissor"] },
  { id: "financeiro", name: "Financeiro", url: appUrl("financeiro"), roles: ["super_admin", "diretor", "colaborador"] },
] as const;
// Ainda não começaram: aparecem sob "Em breve" no trilho. Todo usuário do Financeiro é da casa; o filtro
// só mantém a cópia igual à do hebron-suite.
const SOON_APPS = [
  { id: "intranet", name: "Intranet", description: "Avisos, pessoas e reuniões da casa." },
  { id: "flats", name: "Flats", description: "Reservas de hospedagem." },
  { id: "plataforma", name: "Plataforma", description: "Cursos e certificados." },
  { id: "radio", name: "Rádio", description: "A rádio da Hebron." },
  { id: "documentos", name: "Documentos", description: "Os documentos da casa num lugar só." },
] as const;
export const soonApps = (roles: readonly string[]) =>
  ["super_admin", "diretor", "colaborador"].some((r) => roles.includes(r)) ? SOON_APPS : [];
const appsFor = (roles: readonly string[], designations: readonly string[]) =>
  SUITE_APPS.filter(
    (a) =>
      a.roles.some((r) => roles.includes(r)) ||
      ("gestor" in a && roles.includes("diretor") && designations.includes("gestor")),
  );
export const canOpenFinanceiro = (roles: readonly string[]) =>
  appsFor(roles, []).some((a) => a.id === "financeiro"); // aqui, atribuição não muda o acesso
// Troca de app no menu lateral (AppSwitcher): o Contas, que todo usuário abre, mais os apps dos papéis.
export const switcherApps = (roles: readonly string[], designations: readonly string[]) => [
  { id: "contas", name: "Contas", url: appUrl("contas") },
  ...appsFor(roles, designations),
];

// `<=`: auth_time e a revogação têm resolução de 1 s.
export const isRevoked = (authTimeS: number, revokedAtS: number | undefined) =>
  revokedAtS !== undefined && authTimeS <= revokedAtS;

// TOTP obrigatório para super_admin e diretor (o Contas não emite cookie sem ele).
const MFA_ROLES: readonly string[] = ["super_admin", "diretor"];
// "totp" quem põe é o Firebase. Os outros dois, só o servidor do Contas, no token que ele assina:
// código de reserva usado agora, ou computador lembrado (que já teve o código há até 30 dias).
const SECOND_FACTORS: readonly string[] = ["totp", "reserva", "lembrado"];
export const missingSecondFactor = (roles: readonly string[], secondFactor: string | undefined) =>
  roles.some((r) => MFA_ROLES.includes(r)) && !SECOND_FACTORS.includes(secondFactor ?? "");
export const secondFactorOf = (d: {
  firebase: { sign_in_second_factor?: string };
  segundoFator?: unknown;
}): string | undefined =>
  d.firebase.sign_in_second_factor ??
  (typeof d.segundoFator === "string" ? d.segundoFator : undefined);

/** Login do Contas que volta para `returnTo` (URL absoluta do Financeiro). */
export const contasLoginUrl = (returnTo: string) =>
  `${appUrl("contas")}/login?return_to=${encodeURIComponent(returnTo)}`;
