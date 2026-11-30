import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { contasLoginUrl, SESSION_COOKIE } from "@/lib/suite";
import { readSuiteSession } from "@/lib/api/suiteSession";

const publicRoutes = [
  "/pending-approval",
  "/politica-privacidade",
  "/termos-uso",
  "/sem-acesso",
];

// O login é o do Contas (PLANO_SUITE_HEBRON §2.3). O proxy VERIFICA o cookie da
// suíte (assinatura, revogação, papel), não só a presença (§6.4).
export async function proxy(request: NextRequest) {
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  const status = request.cookies.get("user_status")?.value;
  const { pathname } = request.nextUrl;
  const go = (path: string) => NextResponse.redirect(new URL(path, request.url));

  // Sem página inicial nem login próprios (só a Hebron usa o Financeiro): a página
  // protegida leva ao Contas se faltar sessão. /company-setup é rota antiga.
  if (pathname === "/" || pathname === "/login" || pathname === "/company-setup")
    return go("/dashboard");

  // Check if route is public
  if (
    publicRoutes.some(
      (route) =>
        pathname === route ||
        (route !== "/" && pathname.startsWith(route + "/")),
    )
  ) {
    return NextResponse.next();
  }

  const session = await readSuiteSession(cookie, 30_000);
  if (session === "none") {
    return NextResponse.redirect(contasLoginUrl(request.nextUrl.href));
  }
  if (session === "forbidden") return go("/sem-acesso");

  // SECURITY: Block pending users from accessing protected routes
  if (
    status === "pending_approval" ||
    status === "pending" ||
    status === "pending_company_setup"
  ) {
    return go("/pending-approval");
  }
  if (status === "rejected") return go("/sem-acesso");

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, favicon.svg (favicon files)
     * - manifest.webmanifest, icons (PWA — o browser busca sem cookies)
     * - approve, approve-batch, authorize-batch (magic link pages)
     * - enviar-despesa (link pessoal do funcionário, sem login)
     * - fechamento/ (link da contabilidade, sem login)
     */
    "/((?!api|_next/static|_next/image|favicon\\.ico|favicon\\.svg|icon-dark\\.svg|manifest\\.webmanifest|icons/|approve|approve-batch|authorize-batch|enviar-despesa|fechamento/).*)",
  ],
};
