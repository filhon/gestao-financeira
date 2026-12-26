"use client";

import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { CornerDownLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EnvelopeLeaf } from "@/lib/analytics";
import {
  analyticsService,
  type AnalyticsParams,
} from "@/lib/services/analyticsService";
import { useCompany } from "@/components/providers/CompanyProvider";
import { Section } from "./primitives";

const MAX = 300;
const SUGGESTIONS = [
  "Quanto da receita veio da mantenedora?",
  "Quanto há a receber vencido?",
  "Quais centros de custo estão sem folga?",
  "Em que mês o resultado foi pior?",
];

interface Answer {
  id: number;
  question: string;
  sentences: string[];
  dropped: { sentence: string; reason: string }[];
}

/**
 * Pergunta em linguagem natural, respondida no servidor só com os fatos do
 * relatório. Frase com número, data ou nome que não está nele é descartada,
 * e a tela diz quantas e por quê.
 */
export function AskSection({
  params,
  cash,
  envelopes,
}: {
  params: AnalyticsParams;
  cash: number | null;
  envelopes: EnvelopeLeaf[] | null;
}) {
  const companyId = useCompany().selectedCompany?.id;
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState<Answer[]>([]);

  const ask = useMutation({
    mutationFn: (q: string) =>
      analyticsService.ai<Omit<Answer, "id" | "question">>(companyId!, params, {
        kind: "question",
        question: q,
        cash,
        envelopes,
      }),
    onSuccess: (res, q) => {
      setAnswers((prev) => [{ id: Date.now(), question: q, ...res }, ...prev]);
      setQuestion("");
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q && !ask.isPending) ask.mutate(q);
  }

  // Erro de rede chega em inglês técnico; o do servidor já vem escrito.
  const errorText = (err: unknown) => {
    const msg = err instanceof Error ? err.message : "";
    return !msg || /fetch|network|failed|abort/i.test(msg)
      ? "Não foi possível consultar agora. Tente de novo em instantes."
      : msg;
  };

  return (
    <Section
      id="perguntas"
      kicker="Perguntas"
      title="Pergunte à análise"
      description="A IA responde só com os números deste relatório; frase com número, data ou nome que não está nele é descartada."
    >
      <ul className="mb-3 flex flex-wrap gap-1.5" aria-label="Sugestões">
        {SUGGESTIONS.map((s) => (
          <li key={s}>
            <button
              type="button"
              disabled={ask.isPending || !companyId}
              onClick={() => ask.mutate(s)}
              className="rounded-chip border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {s}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="flex max-w-3xl gap-2">
        <label htmlFor="analise-pergunta" className="sr-only">
          Pergunta sobre a análise
        </label>
        <Input
          id="analise-pergunta"
          value={question}
          maxLength={MAX}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ex.: quanto da receita veio da mantenedora?"
          className="h-11 md:h-9 rounded-field px-4 text-sm"
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="gradient"
          className="h-11 md:h-9 shrink-0 px-4"
          disabled={!question.trim() || ask.isPending || !companyId}
        >
          {ask.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <CornerDownLeft className="h-3.5 w-3.5" aria-hidden />
          )}
          Perguntar
        </Button>
      </form>
      <p
        className="mt-1.5 min-h-4 text-xs text-muted-foreground"
        aria-live="polite"
      >
        {ask.isPending
          ? "Consultando o relatório…"
          : ask.isError
            ? errorText(ask.error)
            : null}
      </p>

      {answers.length > 0 && (
        <ol className="mt-3 max-w-3xl divide-y border-t">
          {answers.map((a) => (
            <li key={a.id} className="py-3">
              <p className="text-sm font-medium text-pretty">{a.question}</p>
              {a.sentences.length > 0 ? (
                <p className="mt-1 text-sm text-pretty">
                  {a.sentences.join(" ")}
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  Nenhuma frase da resposta passou na conferência com o
                  relatório.
                </p>
              )}
              {a.dropped.length > 0 && (
                <details className="mt-1.5 text-xs text-muted-foreground">
                  <summary className="cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {a.dropped.length}{" "}
                    {a.dropped.length === 1
                      ? "frase descartada"
                      : "frases descartadas"}{" "}
                    na conferência
                  </summary>
                  <ul className="mt-1 space-y-1 pl-4">
                    {a.dropped.map((d, i) => (
                      <li key={i} className="list-disc">
                        {d.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
