import Link from "next/link";
import { ChevronRight, type LucideIcon } from "lucide-react";

/** Linha que leva a um módulo, nas páginas de entrada (Financeiro e Cadastros). */
export function LinkRow({
  title,
  description,
  href,
  icon: Icon,
}: {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-12 items-center gap-3 px-4 py-2 text-sm transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset active:bg-muted active:duration-0"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
        <span className="font-semibold">{title}</span>
        <span className="text-muted-foreground">{description}</span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
        aria-hidden
      />
    </Link>
  );
}
