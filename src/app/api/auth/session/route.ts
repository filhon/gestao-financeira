/**
 * Troca o cookie da suíte (login do Contas) por um custom token do Firebase do
 * Financeiro (PLANO_SUITE_HEBRON §2.3). Sem claims no token: as rules daqui seguem
 * lendo `role`/`companyRoles`, que a function onUserRoleUpdate grava no usuário.
 */
import { NextResponse, type NextRequest } from "next/server";
import { adminAuth } from "@/lib/firebase/admin";
import { SESSION_COOKIE } from "@/lib/suite";
import { linkFinUid, readSuiteSession } from "@/lib/api/suiteSession";

const json = (status: number, body: object) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  if (req.headers.get("origin") !== req.nextUrl.origin)
    return json(403, { error: "Origem não permitida." });
  const session = await readSuiteSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (session === "none") return json(401, { error: "Sessão expirada. Entre de novo." });
  if (session === "forbidden")
    return json(403, { error: "Seu usuário não tem acesso ao Financeiro." });

  const uid = await linkFinUid(session);
  // `uid` deixa o cliente notar que o login da suíte agora é de outra pessoa.
  return json(200, { uid, token: await adminAuth.createCustomToken(uid) });
}

/** Papéis e atribuições da suíte, para a troca de apps no menu lateral (só mostra; cada app barra sozinho). */
export async function GET(req: NextRequest) {
  const session = await readSuiteSession(req.cookies.get(SESSION_COOKIE)?.value, 30_000);
  if (typeof session !== "object") return json(401, { roles: [] });
  return json(200, { roles: session.roles, designations: session.designations });
}
