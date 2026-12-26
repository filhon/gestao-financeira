// Cópia de hebron-suite/packages/ui/src/components/tela.tsx.
// Peças das telas do visual 2 (README, "Padrão visual"), sem estado: servem a componente do servidor e do navegador.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Tela de lista: ocupa a altura da janela, e só a tabela rola. Vai na raiz da página (com
 * data-larga) e na raiz da tabela.
 */
export const TELA =
  "space-y-3 painel:flex painel:min-h-0 painel:flex-1 painel:flex-col";
/**
 * Em volta de toda página, no layout do app. A que usa a largura toda marca data-larga: na lista, a
 * altura é a da janela e só a tabela rola; com data-larga="rola", quem rola é a página.
 */
export const MOLDURA =
  "mx-auto w-full max-w-6xl px-4 py-6 has-data-larga:max-w-none md:px-8 md:py-8 md:has-data-larga:px-6 md:has-data-larga:py-5 painel:has-data-[larga=true]:flex painel:has-data-[larga=true]:h-full painel:has-data-[larga=true]:flex-col";

/**
 * Só daqui: moldura das listas em <table>. Cabeçalho fixo, linha de 40px e, na TELA, só a tabela
 * rola (a <table> crua vai dentro de um div data-slot="table-container").
 */
export const QUADRO =
  "overflow-hidden rounded-card border bg-card painel:flex painel:min-h-0 painel:flex-col painel:[&_[data-slot=table-container]]:min-h-0 painel:[&_[data-slot=table-container]]:overflow-auto [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-20 [&_thead_th]:h-9 [&_thead_th]:bg-card [&_thead_th]:shadow-[inset_0_-1px_0_var(--border)] [&_thead_tr]:border-0 [&_tbody_td:not([colspan])]:h-10 [&_tbody_td:not([colspan])]:py-0.5 [&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-4";
/** Linha que abre um grupo dentro do QUADRO. */
export const GRUPO =
  "h-10 bg-muted text-sm font-semibold text-foreground hover:bg-muted";

export const ROTULO = "text-xs font-semibold text-muted-foreground";
export const FOCO =
  "rounded-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
export const LINK = cn(
  "font-medium text-link underline-offset-4 hover:underline active:opacity-60 active:duration-0",
  FOCO,
);

export const Titulo = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <h1
    className={cn(
      "font-heading text-2xl font-semibold tracking-[-0.035em] text-balance md:text-[1.75rem] md:leading-tight",
      className,
    )}
  >
    {children}
  </h1>
);

export const Bloco = ({
  id,
  titulo,
  children,
  className,
}: {
  /** Para um link trazer até aqui (#id). */
  id?: string;
  titulo: string;
  children: ReactNode;
  className?: string;
}) => (
  <section
    id={id}
    className={cn(
      "scroll-mt-24 rounded-card border bg-card p-5 md:p-6",
      className,
    )}
  >
    <h2 className="mb-4 font-heading text-lg leading-snug font-semibold tracking-[-0.03em]">
      {titulo}
    </h2>
    {children}
  </section>
);

/** Rótulo e valor; some quando não há valor. */
export const Campo = ({
  rotulo,
  children,
}: {
  rotulo: string;
  children: ReactNode;
}) =>
  children === null || children === undefined || children === "" ? null : (
    <div className="min-w-0">
      <dt className={ROTULO}>{rotulo}</dt>
      <dd className="mt-1 text-sm wrap-break-word">{children}</dd>
    </div>
  );

/**
 * Chip de 4px tingido da cor do ponto, como os status do ClickUp; sem ponto, neutro.
 * O que pede ação sem cor própria fica âmbar. O texto segue grafite: a cor está no fundo e no ponto.
 */
export const Chip = ({
  ponto,
  pede,
  children,
}: {
  ponto?: string;
  pede?: boolean;
  children: ReactNode;
}) => {
  const cor = ponto ?? (pede ? "bg-amber-500" : undefined);
  return (
    <span
      className={cn(
        "relative isolate inline-flex items-center gap-1.5 overflow-hidden rounded-chip px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        cor ? "text-foreground" : "bg-muted text-foreground/80",
      )}
    >
      {cor && (
        <>
          {/* A mesma classe do ponto, transparente, vira o fundo. */}
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 -z-10",
              // O que pede ação fica mais tingido que o resto.
              pede
                ? "opacity-25 dark:opacity-35"
                : "opacity-12 dark:opacity-20",
              cor,
            )}
          />
          <span aria-hidden className={cn("size-1.5 rounded-full", cor)} />
        </>
      )}
      {children}
    </span>
  );
};

/** O loading.tsx de uma tela de lista: título (o de verdade, se for fixo), filtros e linhas. */
export const TabelaEsqueleto = ({
  titulo,
  texto,
  filtros,
}: {
  titulo?: string;
  /** O parágrafo embaixo do título, se a tela tiver. */
  texto?: string;
  /** Quantos, além da busca; sem ele, a tela não filtra. */
  filtros?: number;
}) => (
  <div className="space-y-3" aria-busy="true" data-larga>
    <span className="sr-only" role="status">
      Carregando…
    </span>
    {titulo ? <Titulo>{titulo}</Titulo> : <Skeleton className="h-9 w-48" />}
    {texto && (
      <p className="max-w-prose text-sm text-muted-foreground">{texto}</p>
    )}
    {filtros !== undefined && (
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-9 w-full rounded-field sm:w-72" />
        {Array.from({ length: filtros }, (_, i) => (
          <Skeleton key={i} className="h-9 w-32 rounded-field" />
        ))}
      </div>
    )}
    <div className="space-y-2 rounded-card border bg-card p-3">
      {Array.from({ length: 14 }, (_, i) => (
        <Skeleton key={i} className="h-8" />
      ))}
    </div>
  </div>
);
