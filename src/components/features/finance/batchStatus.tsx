import { cn } from "@/lib/utils";

/**
 * Status de lote e de transação dentro do lote. Mesmos pontos da lista de
 * contas (TransactionList), para a cor de "Pago" ser a mesma em todo lugar.
 */
const STATUS: Record<
  string,
  { label: string; dot?: string; className?: string }
> = {
  open: { label: "Aberto", dot: "bg-muted-foreground" },
  draft: { label: "Rascunho", dot: "bg-muted-foreground" },
  pending_approval: { label: "Aguardando aprovação", dot: "bg-amber-500" },
  approved: { label: "Aprovado", dot: "bg-emerald-500" },
  pending_authorization: {
    label: "Aguardando autorização",
    dot: "bg-brand-400",
  },
  authorized: { label: "Autorizado", dot: "bg-primary" },
  paid: { label: "Pago", dot: "bg-info-500" },
  received: { label: "Recebido", dot: "bg-info-500" },
  // Só o que pede ação de volta ganha fundo, como o "Urgente" da referência.
  rejected: {
    label: "Rejeitado",
    className: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300",
  },
};

export const batchStatusLabel = (status: string) =>
  STATUS[status]?.label ?? status;

export function BatchStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        STATUS[status]?.className ?? "bg-muted text-foreground/80",
      )}
    >
      {STATUS[status]?.dot && (
        <span className={cn("size-1.5 rounded-full", STATUS[status].dot)} />
      )}
      {batchStatusLabel(status)}
    </span>
  );
}
