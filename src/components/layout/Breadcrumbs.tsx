"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { FOCO } from "@/components/ui/tela";
import { cn } from "@/lib/utils";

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

// Seções do menu, sem tela própria no caminho de quem usa: não viram migalha.
const SECTIONS = ["financeiro", "cadastros", "configuracoes", "perfil"];

/**
 * Caminho de volta no topo das fichas ("Lotes de Pagamento ›"). Nas telas que
 * já estão no menu, o título basta e o caminho não aparece. Id de registro
 * nunca vira migalha.
 */
export function Breadcrumbs() {
  const segments = usePathname().split("/").filter(Boolean);
  const last = segments.length - 1;
  const parents = segments
    .map((segment, i) => ({ segment, i }))
    .filter(({ segment, i }) => i < last && !SECTIONS.includes(segment));
  if (!parents.length) return null;
  const current = pathNames[segments[last]];

  return (
    <nav aria-label="Caminho" className="hidden shrink-0 pb-2 md:block">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
        {parents.map(({ segment, i }) => (
          <li key={segment} className="flex items-center gap-1">
            <Link
              href={"/" + segments.slice(0, i + 1).join("/")}
              className={cn(
                "underline-offset-4 hover:text-foreground hover:underline active:opacity-60 active:duration-0",
                FOCO,
              )}
            >
              {pathNames[segment] ??
                segment.charAt(0).toUpperCase() + segment.slice(1)}
            </Link>
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          </li>
        ))}
        {current && (
          <li aria-current="page" className="text-foreground">
            {current}
          </li>
        )}
      </ol>
    </nav>
  );
}
