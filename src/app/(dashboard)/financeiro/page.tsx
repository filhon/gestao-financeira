"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  FileText,
  RotateCcw,
  Scale,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { useDashboardMetrics, useActionQueue } from "@/hooks/useDashboardData";
import { Skeleton } from "@/components/ui/skeleton";
import { ROTULO, Titulo } from "@/components/ui/tela";
import { LinkRow } from "@/components/ui/link-row";

/** Total em aberto de um lado do caixa, com o que vence logo. */
function TotalCard({
  title,
  href,
  value,
  shortTerm = 0,
  overdue = 0,
  loading,
}: {
  title: string;
  href: string;
  value?: number;
  shortTerm?: number;
  overdue?: number;
  loading: boolean;
}) {
  return (
    <Link
      href={href}
      className="group rounded-card border bg-card p-5 transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted active:duration-0"
    >
      <span className="flex items-center justify-between text-sm font-semibold">
        {title}
        <ChevronRight
          className="size-4 text-muted-foreground group-hover:text-foreground"
          aria-hidden
        />
      </span>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-36" />
      ) : (
        <p className="mt-3 flex flex-wrap items-baseline gap-x-2">
          <span className="font-financial text-2xl font-semibold">
            {value === undefined ? "Indisponível" : formatCurrency(value)}
          </span>
          {value !== undefined && (
            <span className="text-sm text-muted-foreground">em aberto</span>
          )}
        </p>
      )}
      <p className="mt-2 flex min-h-5 flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {!loading && overdue > 0 && (
          <span className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5" aria-hidden />
            {overdue} vencida{overdue > 1 ? "s" : ""}
          </span>
        )}
        {!loading && shortTerm > 0 && (
          <span className="flex items-center gap-1.5 tabular-nums">
            <Clock className="size-3.5" aria-hidden />
            {formatCurrency(shortTerm)} nos próximos 30 dias
          </span>
        )}
      </p>
    </Link>
  );
}

const TOOLS = [
  {
    title: "Conciliação Bancária",
    description: "Importe extratos OFX e concilie lançamentos.",
    href: "/financeiro/conciliacao",
    icon: Scale,
  },
  {
    title: "Lotes de Pagamento",
    description: "Organize pagamentos em lotes para processamento.",
    href: "/financeiro/lotes",
    icon: FileText,
  },
  {
    title: "Recorrências",
    description: "Gerencie transações automáticas e assinaturas.",
    href: "/financeiro/recorrencias",
    icon: RotateCcw,
  },
];

export default function FinanceiroPage() {
  const { data: metrics, isPending: metricsLoading } = useDashboardMetrics();
  const { data: queue } = useActionQueue();

  const overduePayablesCount =
    queue?.find((s) => s.id === "payable-overdue")?.count ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <Titulo>Financeiro</Titulo>
        <p className="text-sm text-muted-foreground">
          Acesse os módulos financeiros do sistema.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <TotalCard
          title="Contas a Pagar"
          href="/financeiro/contas-pagar"
          value={metrics?.pendingPayables}
          shortTerm={metrics?.shortTermPayables}
          overdue={overduePayablesCount}
          loading={metricsLoading}
        />
        <TotalCard
          title="Contas a Receber"
          href="/financeiro/contas-receber"
          value={metrics?.pendingReceivables}
          shortTerm={metrics?.shortTermReceivables}
          loading={metricsLoading}
        />
      </div>

      <section className="space-y-2">
        <h2 className={ROTULO}>Ferramentas</h2>
        <div className="divide-y overflow-hidden rounded-card border bg-card">
          {TOOLS.map((tool) => (
            <LinkRow key={tool.href} {...tool} />
          ))}
        </div>
      </section>
    </div>
  );
}
