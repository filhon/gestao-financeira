"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, plural } from "@/lib/utils";
import { deadlineLabel, timeLabel } from "@/lib/deadline";
import {
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  Undo2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

interface AuthorizationBatch {
  name: string;
  companyName: string | null;
  totalAmount: number;
  requestedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  expiresAt: string | null;
  payees: { name: string; amount: number; paid: boolean }[];
  fingerprint: string;
}

type Status =
  | { kind: "loading" | "ready" | "refused" | "expired" | "sent" }
  | { kind: "authorized"; at: string | null }
  /** `retry`: a falha foi da rede ou do servidor, não do link. */
  | { kind: "error"; message: string; retry: boolean };

type Action = "authorize" | "refuse" | "new-link";

export default function BatchAuthorizationPage() {
  const token = useParams<{ token: string }>().token;

  const [batch, setBatch] = useState<AuthorizationBatch | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [running, setRunning] = useState<Action | null>(null);
  const [refusing, setRefusing] = useState(false);

  /** O link deixou de valer: a tela diz por quê, em vez de um aviso que some. */
  const closed = useCallback(
    (payload: { code?: string; error?: string; at?: string | null }) => {
      if (payload.code === "authorized") {
        setStatus({ kind: "authorized", at: payload.at ?? null });
      } else if (payload.code === "refused" || payload.code === "expired") {
        setStatus({ kind: payload.code });
      } else if (payload.code) {
        setStatus({
          kind: "error",
          message: payload.error ?? "Este link não vale mais.",
          retry: false,
        });
      } else return false;
      return true;
    },
    [],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/internal/batch-authorization?token=${encodeURIComponent(token)}`,
      );
      const payload = await res.json();
      if (res.ok) {
        setBatch(payload);
        setStatus({ kind: "ready" });
      } else if (!closed(payload)) throw new Error(payload.error);
    } catch (error) {
      console.error("Error loading batch:", error);
      setStatus({
        kind: "error",
        message: "Não foi possível carregar o lote. Confira a sua conexão.",
        retry: true,
      });
    }
  }, [token, closed]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (action: Action) => {
    setRunning(action);
    try {
      const res = await fetch("/api/internal/batch-authorization", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          action,
          fingerprint: batch?.fingerprint,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        if (!closed(payload)) {
          toast.error(payload.error || "Não deu certo. Tente de novo.");
        }
        return;
      }
      setStatus(
        action === "authorize"
          ? { kind: "authorized", at: payload.at }
          : { kind: action === "refuse" ? "refused" : "sent" },
      );
    } catch (error) {
      console.error("Error on batch authorization:", error);
      toast.error("Sem conexão. Nada foi registrado: tente de novo.");
    } finally {
      setRunning(null);
    }
  };

  const spinner = (action: Action) =>
    running === action && (
      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
    );

  if (status.kind === "loading") {
    return (
      <main
        className="mx-auto min-h-screen max-w-xl space-y-4 px-4 py-8 sm:py-14"
        aria-busy="true"
        aria-label="Carregando lote"
      >
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-48 w-full" />
      </main>
    );
  }

  if (status.kind !== "ready") {
    const icon = "h-10 w-10 text-muted-foreground";
    const when = status.kind === "authorized" && status.at;
    const isToday =
      when && new Date(when).toDateString() === new Date().toDateString();
    const view = {
      authorized: {
        icon: (
          <CheckCircle2 className="h-10 w-10 text-emerald-600 dark:text-emerald-400" />
        ),
        title: !when
          ? "Lote autorizado"
          : isToday
            ? `Autorizado às ${timeLabel(new Date(when))}`
            : `Autorizado em ${deadlineLabel(new Date(when))}`,
        body: "Você já pode fechar esta página.",
      },
      refused: {
        icon: <Undo2 className={icon} />,
        title: "Nada foi autorizado",
        body: "O gestor financeiro recebeu o aviso de que você não reconhece este lote, e o link deixou de valer. Você já pode fechar esta página.",
      },
      expired: {
        icon: <Clock className={icon} />,
        title: "Este link valia por 48 horas",
        body: "Peça outro, e ele chega no seu e-mail.",
      },
      sent: {
        icon: <Mail className={icon} />,
        title: "Enviamos outro link",
        body: "Ele está no e-mail que recebeu o primeiro e vale por mais 48 horas. Se não achar, olhe no spam.",
      },
      error: {
        icon: <XCircle className="h-10 w-10 text-destructive" />,
        title:
          status.kind === "error" && status.retry
            ? "Não carregou"
            : "Este link não vale mais",
        body: status.kind === "error" ? status.message : "",
      },
    }[status.kind];

    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md space-y-3 text-center">
          <div className="flex justify-center" aria-hidden>
            {view.icon}
          </div>
          <div role="status" className="space-y-2">
            <h1 className="font-heading text-xl font-semibold tracking-[-0.03em] text-balance">
              {view.title}
            </h1>
            <p className="text-pretty text-muted-foreground">{view.body}</p>
          </div>
          {status.kind === "expired" && (
            <Button
              className="mt-2 h-11"
              onClick={() => act("new-link")}
              disabled={!!running}
            >
              {spinner("new-link")}
              Pedir outro link
            </Button>
          )}
          {status.kind === "error" && status.retry && (
            <Button
              className="mt-2 h-11"
              onClick={() => {
                setStatus({ kind: "loading" });
                load();
              }}
            >
              Tentar de novo
            </Button>
          )}
        </div>
      </main>
    );
  }

  if (!batch) return null;
  const total = formatCurrency(batch.totalAmount);

  return (
    <main className="mx-auto min-h-screen max-w-xl space-y-6 px-4 py-8 sm:py-14">
      <header className="space-y-2">
        {batch.companyName && (
          <p className="text-sm text-muted-foreground">{batch.companyName}</p>
        )}
        <h1 className="font-heading text-2xl font-semibold tracking-[-0.035em] text-balance">
          Autorize o pagamento de{" "}
          <span className="whitespace-nowrap font-financial">{total}</span>
        </h1>
        <p className="text-pretty">
          {batch.requestedBy ?? "O gestor financeiro"} pediu a sua autorização
          para {plural(batch.payees.length, "pagamento", "pagamentos")} do lote{" "}
          <span className="font-medium">{batch.name}</span>.
        </p>
        {batch.approvedAt && (
          <p className="text-sm text-muted-foreground">
            O lote já foi aprovado
            {batch.approvedBy && ` por ${batch.approvedBy}`} em{" "}
            {deadlineLabel(new Date(batch.approvedAt))}.
          </p>
        )}
      </header>

      <table className="w-full border-y text-left">
        <caption className="sr-only">Quem recebe e quanto</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Quem recebe</th>
            <th scope="col">Valor</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {batch.payees.map((p, i) => (
            <tr key={i}>
              <td className="py-3 pr-4 wrap-anywhere">
                {p.name}
                {p.paid && (
                  <span className="text-sm text-muted-foreground">
                    {" "}
                    (já pago)
                  </span>
                )}
              </td>
              <td className="py-3 text-right font-financial whitespace-nowrap tabular-nums">
                {formatCurrency(p.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {refusing ? (
        <section
          className="space-y-3 rounded-lg border p-4"
          aria-labelledby="refuse-title"
        >
          <h2 id="refuse-title" className="font-semibold">
            Avisar que você não reconhece este lote?
          </h2>
          <p className="text-sm text-muted-foreground">
            Nada é autorizado. O gestor financeiro recebe um aviso, e este link
            deixa de valer.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="destructive"
              className="h-11"
              onClick={() => act("refuse")}
              disabled={!!running}
            >
              {spinner("refuse")}
              Avisar o gestor
            </Button>
            <Button
              variant="ghost"
              className="h-11"
              autoFocus
              onClick={() => setRefusing(false)}
              disabled={!!running}
            >
              Voltar
            </Button>
          </div>
        </section>
      ) : (
        <section className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              className="h-11"
              onClick={() => act("authorize")}
              disabled={!!running || batch.payees.length === 0}
            >
              {spinner("authorize")}
              Autorizar {total}
            </Button>
            <Button
              variant="outline"
              className="h-11"
              onClick={() => setRefusing(true)}
              disabled={!!running}
            >
              Não reconheço este lote
            </Button>
          </div>
          <p className="text-sm text-pretty text-muted-foreground">
            Depois de autorizar, não dá para desfazer por aqui.
            {batch.expiresAt &&
              ` Este link vale até ${deadlineLabel(new Date(batch.expiresAt))}.`}
          </p>
        </section>
      )}
    </main>
  );
}
