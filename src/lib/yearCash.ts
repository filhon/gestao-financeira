/**
 * O caixa de um ano para outro app da suíte (`GET /api/v1/cash-flow`): as mesmas
 * contas do Fluxo de caixa, com todos os estágios marcados, somadas por mês e
 * centro de custo, em centavos.
 *
 * Sem Firebase de propósito: `npm run check:reports` confere que a soma daqui é
 * a que a tela mostra.
 */
import { endOfYear, format, startOfDay, subDays } from "date-fns";
import type { RecurringTransactionTemplate, Transaction } from "@/lib/types";
// Relativo: o script de verificação roda fora do Next, sem o alias "@/".
import { splitByCostCenter } from "./cashSynthesis";
import { effectiveDate } from "./chartOfAccounts";
import {
  buildCashFlow,
  flowAmount,
  FORECAST_STAGES,
  openingFromToday,
  projectRecurrences,
  stageOf,
  type FlowStage,
} from "./reports";

/** Inclui o rascunho: é como nascem a conta da recorrência e a da API. */
const STAGES: FlowStage[] = ["realized", ...FORECAST_STAGES];

export interface YearCashLine {
  /** yyyy-MM */
  month: string;
  /** null = lançamento sem centro. */
  costCenterId: string | null;
  type: Transaction["type"];
  realized: boolean;
  amountCents: number;
}

/** Conta criada por outro app, fora de `lines`; a rateada vem uma vez por centro. */
export interface YearCashPayable extends Omit<YearCashLine, "type"> {
  externalRef: string;
}

export interface YearCash {
  /** Saldo no início de 1º de janeiro. */
  openingCents: number;
  lines: YearCashLine[];
  /**
   * De qualquer ano: quem chama precisa saber que a conta existe mesmo quando o
   * vencimento foi para outro. Rejeitada não vem.
   */
  payables: YearCashPayable[];
  /** A receber vencido sem baixa: pode não entrar nunca e fica fora de `lines`. */
  overdueInflowCents: number;
}

const cents = (v: number) => Math.round(v * 100);
const monthOf = (d: Date) => format(d, "yyyy-MM");

export function buildYearCash(
  transactions: Transaction[],
  templates: RecurringTransactionTemplate[],
  o: { year: number; today: Date; todayBalance: number },
): YearCash {
  const start = new Date(o.year, 0, 1);
  const end = endOfYear(start);
  const today = startOfDay(o.today);

  const opening = openingFromToday(
    o.todayBalance,
    start,
    o.today,
    // Ano que ainda não começou: o que falta até 31/12 entra no saldo dele.
    start > today
      ? [
          ...transactions,
          ...projectRecurrences(templates, today, subDays(start, 1)),
        ]
      : transactions,
    STAGES,
  );
  const flow = buildCashFlow(
    [...transactions, ...projectRecurrences(templates, start, end)],
    { start, end, today, stages: STAGES, granularity: "month" },
  );

  const sums = new Map<string, YearCashLine>();
  for (const line of flow.lines) {
    if (line.tx.externalRef && line.tx.type === "payable") continue;
    for (const part of splitByCostCenter(line)) {
      const entry = {
        month: monthOf(line.date),
        costCenterId: part.id || null,
        type: line.tx.type,
        realized: line.stage === "realized",
        amountCents: cents(part.amount),
      };
      const key = `${entry.month}|${part.id}|${entry.type}|${entry.realized}`;
      const sum = sums.get(key);
      if (sum) sum.amountCents += entry.amountCents;
      else sums.set(key, entry);
    }
  }

  const payables = transactions.flatMap((tx): YearCashPayable[] => {
    const stage = stageOf(tx);
    if (!tx.externalRef || tx.type !== "payable" || !stage) return [];
    const realized = stage === "realized";
    const due = effectiveDate(tx);
    // A vencida sem baixa sai do caixa hoje, como em `buildCashFlow`.
    const month = monthOf(!realized && due < today ? today : due);
    return splitByCostCenter({ tx, amount: flowAmount(tx) }).map((part) => ({
      externalRef: tx.externalRef!,
      month,
      costCenterId: part.id || null,
      realized,
      amountCents: cents(part.amount),
    }));
  });

  return {
    openingCents: cents(opening),
    lines: [...sums.values()].sort((a, b) => a.month.localeCompare(b.month)),
    payables,
    overdueInflowCents: cents(flow.pending.inflow),
  };
}
