"use client";

// Cópia de hebron-suite/packages/ui/src/components/app-switcher.tsx (PLANO_SUITE_HEBRON §3).
import { useQuery } from "@tanstack/react-query";
import { Check, LayoutGrid } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { switcherApps } from "@/lib/suite";

export function AppSwitcher() {
  const { data } = useQuery({
    queryKey: ["suite-roles"],
    queryFn: async () => {
      const r = await fetch("/api/auth/session", { cache: "no-store" });
      return (await r.json()) as { roles: string[]; designations?: string[] };
    },
    staleTime: 5 * 60 * 1000,
  });
  const apps = switcherApps(data?.roles ?? [], data?.designations ?? []);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label="Apps da Hebron"
          title="Apps da Hebron"
          className="flex h-11 w-11 md:h-9 md:w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <LayoutGrid className="h-4.5 w-4.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Hebron ASEEC
        </DropdownMenuLabel>
        {apps.map((a) => (
          <DropdownMenuItem key={a.id} asChild className="cursor-pointer">
            <a
              href={a.url}
              aria-current={a.id === "financeiro" ? "page" : undefined}
            >
              {a.name}
              {a.id === "financeiro" && (
                <Check className="ml-auto h-3.5 w-3.5" />
              )}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
