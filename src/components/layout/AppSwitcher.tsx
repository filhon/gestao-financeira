"use client";

// A troca de app da suíte, no menu lateral: trilho (menu aberto), ícone com a lista (recolhido) e
// folha (celular). Cópia de hebron-suite/packages/ui/src/components/app-switcher.tsx: lá os apps
// chegam por props; aqui, dos papéis da suíte (useApps).
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BedDouble,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  GraduationCap,
  LayoutGrid,
  Newspaper,
  Radio,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { soonApps, switcherApps } from "@/lib/suite";

type SuiteApp = { id: string; name: string; url: string };
/** App ainda não iniciado: aparece, mas não abre. */
type SoonApp = { id: string; name: string; description: string };
const current = "financeiro";

function useApps() {
  const { data } = useQuery({
    queryKey: ["suite-roles"],
    queryFn: async () => {
      const r = await fetch("/api/auth/session", { cache: "no-store" });
      return (await r.json()) as { roles: string[]; designations?: string[] };
    },
    staleTime: 5 * 60 * 1000,
  });
  // Enquanto não chega (ou sem resposta), o de colaborador: aqui dentro todos são da casa, e o trilho
  // não pula. Só mostra; cada app barra sozinho.
  const roles = data?.roles?.length ? data.roles : ["colaborador"];
  const apps: SuiteApp[] = switcherApps(roles, data?.designations ?? []);
  const soon: readonly SoonApp[] = soonApps(roles);
  // O Contas é da pessoa, não do trabalho: fica no pé do trilho e por último nas listas.
  return {
    work: apps.filter((a) => a.id !== "contas"),
    contas: apps.filter((a) => a.id === "contas"),
    soon,
  };
}

const RING =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

// O desenho do app/icon.svg de cada app, na grade de 24, e onde fica o ponto laranja.
const GLYPHS: Record<string, { d: string; dot: [number, number] }> = {
  contas: {
    d: "M14.7 9a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0ZM2.5 21C2.5 16.9 6.1 14 10.5 14S18.5 16.9 18.5 21",
    dot: [20, 8],
  },
  tarefas: { d: "M3 13l5.5 5.5L20 7.5", dot: [20, 7.5] },
  projetos: {
    d: "M20 20a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 5.9A2 2 0 0 0 7.93 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2Z",
    dot: [20, 8],
  },
  financeiro: { d: "M2 18l6.5-6.5 5 5L20 10", dot: [20, 10] },
};
const SOON_ICONS: Record<string, LucideIcon> = {
  intranet: Newspaper,
  flats: BedDouble,
  plataforma: GraduationCap,
  radio: Radio,
  documentos: FileText,
};

/** O quadrado do app: azul, com o ponto laranja, só no app aberto. */
function AppTile({
  id,
  on,
  className,
}: {
  id: string;
  on: boolean;
  className?: string;
}) {
  const g = GLYPHS[id];
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-[22%] transition-colors",
        on ? "bg-[#202c85] text-white" : "text-foreground",
        className,
      )}
    >
      {g ? (
        <svg
          viewBox="0 0 24 24"
          className="size-3/5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d={g.d} />
          {on && (
            <circle
              cx={g.dot[0]}
              cy={g.dot[1]}
              r={3.6}
              fill="#ea5a06"
              stroke="#202c85"
              strokeWidth={1}
            />
          )}
        </svg>
      ) : (
        <LayoutGrid className="size-1/2" aria-hidden />
      )}
    </span>
  );
}

const TILE =
  "group/app flex w-full flex-col items-center gap-0.5 rounded-lg py-1 text-center text-xs leading-tight transition-colors active:opacity-70 active:duration-0";

function AppLink({ app, on }: { app: SuiteApp; on: boolean }) {
  return (
    <a
      href={app.url}
      aria-current={on ? "true" : undefined}
      className={cn(
        TILE,
        RING,
        on ? "font-bold text-sidebar-accent-foreground" : "text-foreground/90",
      )}
    >
      <AppTile
        id={app.id}
        on={on}
        className={on ? undefined : "group-hover/app:bg-foreground/5"}
      />
      {app.name}
    </a>
  );
}

function SoonTile({ app, className }: { app: SoonApp; className?: string }) {
  const Icon = SOON_ICONS[app.id] ?? LayoutGrid;
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-[22%] border border-dashed border-input text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-1/2" aria-hidden />
    </span>
  );
}

function SoonButton({ app, side }: { app: SoonApp; side: "right" | "top" }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${app.name}, em breve`}
          className={cn(TILE, RING, "text-muted-foreground")}
        >
          <SoonTile app={app} className="group-hover/app:bg-foreground/5" />
          {app.name}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        sideOffset={8}
        className="w-60 px-3.5 py-3 text-sm"
      >
        <p className="font-semibold">{app.name}, em breve</p>
        <p className="text-muted-foreground">{app.description}</p>
      </PopoverContent>
    </Popover>
  );
}

/** Ao lado do menu aberto: os apps da pessoa, os que ainda vêm e, no pé, o Contas. */
export function AppRail() {
  const { work, contas, soon } = useApps();
  return (
    <nav
      aria-label="Apps da suíte"
      className="flex w-18 shrink-0 flex-col border-r bg-foreground/5 px-0.5 pt-2.5 pb-2"
    >
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto [scrollbar-width:none]">
        {work.map((a) => (
          <AppLink key={a.id} app={a} on={a.id === current} />
        ))}
        {soon.length > 0 && (
          <p className="mt-1.5 border-t pt-2 text-center text-xs text-muted-foreground">
            Em breve
          </p>
        )}
        {soon.map((a) => (
          <SoonButton key={a.id} app={a} side="right" />
        ))}
      </div>
      <div className="border-t pt-1.5">
        {contas.map((a) => (
          <AppLink key={a.id} app={a} on={a.id === current} />
        ))}
      </div>
    </nav>
  );
}

/** Com o menu recolhido: o ícone do app aberto abre a lista ao lado. */
export function AppMenu() {
  const { work, contas, soon } = useApps();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Trocar de app"
          aria-label="Financeiro. Trocar de app"
          className={cn("relative rounded-[22%]", RING)}
        >
          <AppTile id={current} on />
          <span className="absolute -right-1.5 -bottom-1.5 flex size-4 items-center justify-center rounded-full border border-input bg-card text-foreground">
            <ChevronRight className="size-2.5" strokeWidth={3} aria-hidden />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={10}
        className="w-56"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Apps da suíte
        </DropdownMenuLabel>
        {[...work, ...contas].map((a) => (
          <DropdownMenuItem key={a.id} asChild className="cursor-pointer">
            <a
              href={a.url}
              aria-current={a.id === current ? "true" : undefined}
              className={cn(a.id === current && "font-semibold")}
            >
              <AppTile
                id={a.id}
                on={a.id === current}
                className={cn("size-6", a.id !== current && "bg-muted")}
              />
              {a.name}
              {a.id === current && <Check className="ml-auto" aria-hidden />}
            </a>
          </DropdownMenuItem>
        ))}
        {soon.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Em breve
            </DropdownMenuLabel>
            {soon.map((a) => (
              <DropdownMenuItem
                key={a.id}
                disabled
                className="text-muted-foreground data-disabled:opacity-100"
              >
                <SoonTile app={a} className="size-6" />
                {a.name}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** No celular: o nome do app, no alto, abre a folha com todos. */
export function AppSheet() {
  const [open, setOpen] = useState(false);
  const { work, contas, soon } = useApps();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label="Financeiro. Trocar de app"
        className={cn(
          "-ml-2 flex h-11 min-w-0 items-center gap-2 rounded-lg px-2 transition-colors active:bg-muted active:duration-0",
          RING,
        )}
      >
        <AppTile id={current} on className="size-7" />
        <span className="truncate font-heading text-sm font-semibold tracking-tight">
          Financeiro
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="max-h-[85dvh] gap-3 overflow-y-auto rounded-t-2xl px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]"
        >
          <SheetTitle className="text-lg font-semibold tracking-[-0.03em]">
            Apps da suíte
          </SheetTitle>
          <div className="grid grid-cols-4 gap-2">
            {[...work, ...contas].map((a) => (
              <AppLink key={a.id} app={a} on={a.id === current} />
            ))}
          </div>
          {soon.length > 0 && (
            <>
              <p className="text-xs font-semibold text-muted-foreground">
                Em breve
              </p>
              <div className="grid grid-cols-4 gap-2">
                {soon.map((a) => (
                  <SoonButton key={a.id} app={a} side="top" />
                ))}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
