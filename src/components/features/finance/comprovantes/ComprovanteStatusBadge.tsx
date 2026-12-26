import { Chip } from "@/components/ui/tela";
import { ComprovanteMatchStatus } from "@/lib/types";

// Mesmo vocabulário das contas; o que pede ação fica mais tingido.
const CONFIG: Record<
  ComprovanteMatchStatus,
  { label: string; dot?: string; asks?: boolean }
> = {
  matched: { label: "Associado", dot: "bg-emerald-500" },
  pending_review: { label: "Pendente", dot: "bg-amber-500" },
  unmatched: {
    label: "Sem Associação",
    dot: "bg-red-500",
    asks: true,
  },
  rejected_match: { label: "Rejeitado", dot: "bg-muted-foreground" },
  needs_manual: {
    label: "Revisar manualmente",
    dot: "bg-amber-500",
    asks: true,
  },
};

export function ComprovanteStatusBadge({
  status,
}: {
  status: ComprovanteMatchStatus;
}) {
  const cfg = CONFIG[status];
  return (
    <Chip ponto={cfg.dot} pede={cfg.asks}>
      {cfg.label}
    </Chip>
  );
}
