import { LayoutGrid, Tag, Users } from "lucide-react";
import { LinkRow } from "@/components/ui/link-row";
import { Chip, Titulo } from "@/components/ui/tela";

export default function CadastrosPage() {
  return (
    <div className="space-y-6">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <Titulo>Cadastros</Titulo>
        <p className="text-sm text-muted-foreground">
          Gerencie os dados mestres do sistema.
        </p>
      </div>
      <div className="divide-y overflow-hidden rounded-card border bg-card">
        <LinkRow
          title="Entidades"
          description="Fornecedores e clientes, pessoas físicas e jurídicas."
          href="/cadastros/entidades"
          icon={Users}
        />
        <LinkRow
          title="Plano de Contas"
          description="Estrutura de receitas e despesas da DRE, com importação por planilha."
          href="/cadastros/plano-de-contas"
          icon={LayoutGrid}
        />
        <div className="flex min-h-12 items-center gap-3 px-4 py-2 text-sm text-muted-foreground">
          <Tag className="size-4 shrink-0" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span className="font-semibold">Categorias</span>
            <span>Tags e classificações para transações.</span>
          </span>
          <Chip>Em breve</Chip>
        </div>
      </div>
    </div>
  );
}
