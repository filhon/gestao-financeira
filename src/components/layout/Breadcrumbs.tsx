"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { Fragment } from "react";

// Map of paths to display names
const pathNames: Record<string, string> = {
  dashboard: "Início",
  analise: "Análise",
  financeiro: "Financeiro",
  "contas-pagar": "Contas a Pagar",
  "contas-receber": "Contas a Receber",
  lotes: "Lotes de Pagamento",
  recorrencias: "Recorrências",
  conciliacao: "Conciliação Bancária",
  comprovantes: "Comprovantes",
  regras: "Regras",
  reembolsos: "Reembolsos",
  "contas-bancarias": "Contas Bancárias",
  cadastros: "Cadastros",
  entidades: "Entidades",
  "plano-de-contas": "Plano de Contas",
  "centros-custo": "Centros de Custo",
  configuracoes: "Configurações",
  empresas: "Empresas",
  usuarios: "Usuários",
  auditoria: "Auditoria",
  relatorios: "Relatórios",
  busca: "Busca",
  notificacoes: "Notificações",
  perfil: "Perfil",
  "documentos-legais": "Documentos Legais",
  feedbacks: "Chamados",
  feedback: "Meus chamados",
  sistema: "Sistema",
  "api-keys": "Chaves de API",
  manual: "Manual",
  roadmap: "Roadmap",
};

/**
 * Pílula no topo da tela: "Financeiro / seção / tela". A tela atual só entra
 * quando tem nome conhecido; id de registro nunca vira migalha.
 */
export function Breadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const crumbs = segments.filter(
    (s, i) => i < segments.length - 1 || pathNames[s],
  );

  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3.5 py-1 text-sm text-muted-foreground shadow-xs">
        <li>
          <Link
            href="/dashboard"
            className="transition-colors hover:text-foreground active:opacity-60 active:duration-0"
          >
            Financeiro
          </Link>
        </li>
        {crumbs.map((segment, index) => {
          const name =
            pathNames[segment] ||
            segment.charAt(0).toUpperCase() + segment.slice(1);
          const isCurrent =
            index === crumbs.length - 1 && crumbs.length === segments.length;
          return (
            <Fragment key={segment}>
              <li aria-hidden className="text-muted-foreground/50">
                /
              </li>
              <li>
                {isCurrent ? (
                  <span aria-current="page" className="font-medium text-foreground">
                    {name}
                  </span>
                ) : (
                  <Link
                    href={"/" + segments.slice(0, index + 1).join("/")}
                    className="transition-colors hover:text-foreground active:opacity-60 active:duration-0"
                  >
                    {name}
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
