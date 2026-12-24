import { appUrl } from "@/lib/suite";

// Login da suíte sem papel para o Financeiro, ou acesso recusado aqui.
export default function SemAcesso() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm">
        <h1 className="mb-2 font-heading text-2xl font-semibold tracking-tight">
          Sem acesso ao Financeiro
        </h1>
        <p className="text-sm text-muted-foreground">
          Seus papéis na suíte Hebron não incluem o Financeiro, ou seu acesso foi
          recusado. Se precisar dele, fale com a administração.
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
