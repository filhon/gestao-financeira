import {
  format,
  isSameMonth,
  isFirstDayOfMonth,
  isLastDayOfMonth,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { ReimbursementReport, Transaction } from "@/lib/types";
import { approvalStatus } from "@/lib/services/reimbursementReportService";
import { cn } from "@/lib/utils";

// Ponto colorido no chip cinza, como nas contas; fundo só no que volta.
const BADGE: Record<string, { label: string; dot?: string; className?: string }> =
  {
    draft: { label: "Rascunho", dot: "bg-muted-foreground" },
    pending_approval: { label: "Em aprovação", dot: "bg-amber-500" },
    approved: { label: "Aprovado", dot: "bg-emerald-500" },
    rejected: {
      label: "Rejeitado",
      className: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300",
    },
  };

export function ApprovalBadge({
  report,
}: {
  report: Pick<ReimbursementReport, "status">;
}) {
  const cfg = BADGE[approvalStatus(report)] ?? BADGE.draft;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground/80",
        cfg.className,
      )}
    >
      {cfg.dot && <span className={cn("size-1.5 rounded-full", cfg.dot)} />}
      {cfg.label}
    </span>
  );
}

/** "set/2026", "jul a set/2026" ou "03/09 a 27/10/26". */
export function formatPeriod(start: Date, end: Date) {
  const fullMonths = isFirstDayOfMonth(start) && isLastDayOfMonth(end);
  if (fullMonths && isSameMonth(start, end))
    return format(start, "MMM/yyyy", { locale: ptBR });
  if (fullMonths && start.getFullYear() === end.getFullYear())
    return `${format(start, "MMM", { locale: ptBR })} a ${format(end, "MMM/yyyy", { locale: ptBR })}`;
  return `${format(start, "dd/MM")} a ${format(end, "dd/MM/yy")}`;
}

export type Payment = { paid: number; total: number; lastPaidAt?: Date };

export function paymentOf(items: Transaction[]): Payment {
  const paid = items.filter((t) => t.status === "paid");
  const last = paid
    .map((t) => t.paymentDate)
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  return { paid: paid.length, total: items.length, lastPaidAt: last };
}

export function PaymentLabel({ payment }: { payment: Payment }) {
  if (!payment.total) return <span className="text-muted-foreground">-</span>;
  if (payment.paid === payment.total)
    return (
      <span className="text-green-700 dark:text-green-400 font-medium">
        Pago
      </span>
    );
  if (payment.paid === 0)
    return <span className="text-muted-foreground">A pagar</span>;
  return (
    <span className="tabular-nums">
      {payment.paid} de {payment.total} pagos
    </span>
  );
}
