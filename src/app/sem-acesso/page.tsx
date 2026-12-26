import { Titulo } from "@/components/ui/tela";
import { appUrl } from "@/lib/suite";

// Login da suíte sem papel para o Financeiro, ou acesso recusado aqui.
export default function SemAcesso() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm">
        <Titulo className="mb-2 tracking-tight">
          Sem acesso ao Financeiro
        </Titulo>
        <p className="text-sm text-muted-foreground">
          Seus papéis na suíte Hebron não incluem o Financeiro, ou seu acesso
          foi recusado. Se precisar dele, fale com a secretaria.
        </p>
        <a
          href={appUrl("contas")}
          className="mt-6 inline-block text-sm underline underline-offset-4"
        >
          Ver meus apps
        </a>
      </div>
    </main>
  );
}
