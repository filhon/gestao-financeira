import { Chip } from "@/components/ui/tela";

/**
 * Status de lote e de transação dentro do lote. Mesmos pontos da lista de
 * contas (TransactionList), para a cor de "Pago" ser a mesma em todo lugar.
 */
const STATUS: Record<string, { label: string; dot?: string; asks?: boolean }> =
  {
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
    // O que pede ação de volta fica mais tingido.
    rejected: {
      label: "Rejeitado",
      dot: "bg-red-500",
      asks: true,
    },
  };

export const batchStatusLabel = (status: string) =>
  STATUS[status]?.label ?? status;

export function BatchStatusBadge({ status }: { status: string }) {
  return (
    <Chip ponto={STATUS[status]?.dot} pede={STATUS[status]?.asks}>
      {batchStatusLabel(status)}
    </Chip>
  );
}
