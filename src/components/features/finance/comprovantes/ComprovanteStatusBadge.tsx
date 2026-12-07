import { Badge } from "@/components/ui/badge";
import { ComprovanteMatchStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

// Mesmo vocabulário das contas: ponto colorido no chip cinza; fundo só no
// que pede ação de volta.
const CONFIG: Record<
  ComprovanteMatchStatus,
  { label: string; dot?: string; className?: string }
> = {
  matched: { label: "Associado", dot: "bg-emerald-500" },
  pending_review: { label: "Pendente", dot: "bg-amber-500" },
  unmatched: {
    label: "Sem Associação",
    className: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300",
  },
  rejected_match: { label: "Rejeitado", dot: "bg-muted-foreground" },
  needs_manual: {
    label: "Revisar manualmente",
    className:
      "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
};

export function ComprovanteStatusBadge({
  status,
}: {
  status: ComprovanteMatchStatus;
}) {
  const cfg = CONFIG[status];
  return (
    <Badge variant="secondary" className={cn("gap-1.5", cfg.className)}>
      {cfg.dot && <span className={cn("size-1.5 rounded-full", cfg.dot)} />}
      {cfg.label}
    </Badge>
  );
}
