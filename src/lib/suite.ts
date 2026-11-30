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

const LOCAL_PORT = { contas: 3001, tarefas: 3000, financeiro: 3002 } as const;
export const appUrl = (app: keyof typeof LOCAL_PORT) =>
  prod
    ? `https://${app}.fincontrol.ia.br`
    : env === "preview"
      ? `https://${app}-dev.fincontrol.ia.br`
      : `http://localhost:${LOCAL_PORT[app]}`;

// Mesma lista do SUITE_APPS da suíte para o Financeiro.
export const FINANCEIRO_ROLES: readonly string[] = ["super_admin", "diretor", "colaborador"];
export const canOpenFinanceiro = (roles: readonly string[]) =>
  roles.some((r) => FINANCEIRO_ROLES.includes(r));

// `<=`: auth_time e a revogação têm resolução de 1 s.
export const isRevoked = (authTimeS: number, revokedAtS: number | undefined) =>
  revokedAtS !== undefined && authTimeS <= revokedAtS;

// TOTP obrigatório para super_admin e diretor (o Contas não emite cookie sem ele).
const MFA_ROLES: readonly string[] = ["super_admin", "diretor"];
export const missingSecondFactor = (roles: readonly string[], secondFactor: string | undefined) =>
  roles.some((r) => MFA_ROLES.includes(r)) && secondFactor !== "totp";

/** Login do Contas que volta para `returnTo` (URL absoluta do Financeiro). */
export const contasLoginUrl = (returnTo: string) =>
  `${appUrl("contas")}/login?return_to=${encodeURIComponent(returnTo)}`;
