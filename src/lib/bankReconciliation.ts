import currency from "currency.js";
import { addDays, format } from "date-fns";
import type {
  BankAccount,
  BankAccountClosing,
  BankTransaction,
  ReconciliationRule,
} from "@/lib/types";
import type { TransactionFormData } from "@/lib/validations/transaction";
// Relativo: o script de verificação roda fora do Next, sem o alias "@/".
import { normalizeText } from "./utils";

// Datas comparadas pelo dia civil: o saldo de abertura e o de fechamento valem
// "ao fim do dia", e uma linha do extrato daquele mesmo dia já está dentro dele.
const day = (d: Date) => format(new Date(d), "yyyy-MM-dd");

/** Conta escolhida na conciliação, lembrada por empresa neste navegador. */
export const reconciliationAccountKey = (companyId: string) =>
  `reconciliation-account-${companyId}`;

export const lastClosing = (
  account: Pick<BankAccount, "closings">,
): BankAccountClosing | undefined => account.closings?.at(-1);

/** Ponto de partida do saldo: o último fechamento, ou o saldo de abertura. */
export function balanceBase(account: BankAccount) {
  const closing = lastClosing(account);
  return closing
    ? { date: new Date(closing.through), balance: closing.balance }
    : {
        date: new Date(account.openingBalanceDate),
        balance: account.openingBalance,
      };
}

/** Linhas fechadas não mudam mais: sem desfazer, sem baixa, sem ignorar. */
export const isLocked = (tx: BankTransaction, account?: BankAccount) => {
  const closing = account && lastClosing(account);
  return !!closing && day(tx.date) <= day(closing.through);
};

/**
 * Linha até a data da base: já está dentro do saldo inicial e não entra na
 * prova. Com fechamento, essas linhas já são `isLocked`.
 */
export const isBeforeBase = (tx: BankTransaction, account: BankAccount) =>
  day(tx.date) <= day(balanceBase(account).date);

/**
 * Saldo que o banco manda como se fosse lançamento ("SALDO ANTERIOR", "SALDO
 * TOTAL DISPONÍVEL DIA", "SDO APLIC AUT MAIS"). Não é movimento: fica fora da
 * prova e vira a conferência do dia.
 */
// ponytail: pelo histórico; se algum banco mandar movimento que comece com "SALDO", marcar na importação.
export const isBalanceLine = (tx: Pick<BankTransaction, "description">) =>
  /^(saldo|sdo)\b/.test(normalizeText(tx.description.trim()));

/**
 * Duplicata no extrato: o movimento não aconteceu de novo (outro recorte do
 * banco trouxe o mesmo resgate com outro valor), então fica fora da soma. A
 * linha continua na sessão para a reimportação não trazê-la de volta.
 */
export const isDuplicate = (tx: BankTransaction) =>
  tx.status === "ignored" && tx.ignoreReason === "duplicate";

/**
 * Prova da conciliação de uma conta.
 *
 * Saldo conciliado = base + linhas tratadas (conciliadas ou ignoradas) depois
 * da base e até a data do saldo do extrato. Se o saldo de abertura estiver
 * certo e nenhuma linha faltar no arquivo, a diferença zera quando não sobra
 * linha pendente. Ignorar conta como tratar: é a decisão consciente de que o
 * movimento não pede lançamento (transferência entre contas, aplicação). A
 * exceção é a duplicata, que não é movimento.
 *
 * Como tratar soma a linha do mesmo jeito que conciliar, a diferença final já
 * é conhecida antes: `projectedDifference` conta as pendentes como estão.
 */
export function summarizeAccount(
  account: BankAccount,
  items: BankTransaction[],
) {
  const base = balanceBase(account);
  const until = account.statementBalanceDate
    ? day(account.statementBalanceDate)
    : null;

  const inWindow = items.filter(
    (tx) =>
      tx.bankAccountId === account.id &&
      !isBalanceLine(tx) &&
      !isDuplicate(tx) &&
      day(tx.date) > day(base.date) &&
      (!until || day(tx.date) <= until),
  );
  const handled = inWindow.filter(
    (tx) => tx.status === "matched" || tx.status === "ignored",
  );
  const pending = inWindow.length - handled.length;

  const bookBalance = handled.reduce(
    (sum, tx) => sum.add(tx.amount),
    currency(base.balance),
  ).value;
  const pendingAmount = inWindow
    .filter((tx) => !handled.includes(tx))
    .reduce((sum, tx) => sum.add(tx.amount), currency(0)).value;
  const statement =
    account.statementBalance === undefined
      ? null
      : currency(account.statementBalance);
  const difference = statement ? statement.subtract(bookBalance).value : null;
  const projectedDifference = statement
    ? statement.subtract(bookBalance).subtract(pendingAmount).value
    : null;

  return {
    base,
    bookBalance,
    statementBalance: account.statementBalance ?? null,
    statementDate: account.statementBalanceDate
      ? new Date(account.statementBalanceDate)
      : null,
    difference,
    projectedDifference,
    pendingAmount,
    total: inWindow.length,
    handled: handled.length,
    pending,
    hasMovement: !!until && until > day(base.date),
    canClose:
      difference === 0 && pending === 0 && !!until && until > day(base.date),
  };
}

export interface DayBalance {
  day: string;
  date: Date;
  /** Linhas de saldo que o banco mandou neste dia. */
  lines: BankTransaction[];
  /** Base + todo movimento do arquivo até o fim do dia; null antes da base. */
  computed: number | null;
  /** Algum saldo do banco bate com o calculado. */
  matches: boolean;
}

/**
 * Conferência diária com as linhas de saldo do banco. O calculado soma todo
 * movimento do arquivo, tratado ou não: o banco diz que ele aconteceu. Quando
 * um dia não bate, a falta está nele, não no período inteiro.
 */
export function dailyBalances(
  account: BankAccount,
  items: BankTransaction[],
): DayBalance[] {
  const base = balanceBase(account);
  const baseDay = day(base.date);
  const own = items.filter((tx) => tx.bankAccountId === account.id);
  const movements = own.filter((tx) => !isBalanceLine(tx) && !isDuplicate(tx));

  const byDay = new Map<string, BankTransaction[]>();
  for (const tx of own.filter(isBalanceLine)) {
    const key = day(tx.date);
    byDay.set(key, [...(byDay.get(key) ?? []), tx]);
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, lines]) => {
      const computed =
        key < baseDay
          ? null
          : movements
              .filter((tx) => day(tx.date) > baseDay && day(tx.date) <= key)
              .reduce((sum, tx) => sum.add(tx.amount), currency(base.balance))
              .value;
      return {
        day: key,
        date: new Date(lines[0].date),
        lines,
        computed,
        matches:
          computed !== null &&
          lines.some((tx) => currency(tx.amount).value === computed),
      };
    });
}

export const dayKey = day;

/** Um dia do extrato: quantas linhas, quantas faltam e o saldo do banco. */
export interface DayGroup {
  day: string;
  date: Date;
  total: number;
  pending: number;
  locked: boolean;
  balance?: DayBalance;
  /** Nada a fazer: sem pendente e, se o banco mandou saldo, ele bate. */
  done: boolean;
}

/** Agrupa as linhas de movimento por dia, com a conferência de saldo de cada um. */
export function groupByDay(
  account: BankAccount,
  lines: BankTransaction[],
  balances: DayBalance[],
): DayGroup[] {
  const closing = lastClosing(account);
  const groups = new Map<string, DayGroup>();
  const at = (date: Date) => {
    const key = day(date);
    let g = groups.get(key);
    if (!g) {
      g = {
        day: key,
        date: new Date(date),
        total: 0,
        pending: 0,
        locked: !!closing && key <= day(closing.through),
        done: false,
      };
      groups.set(key, g);
    }
    return g;
  };
  for (const tx of lines) {
    const g = at(tx.date);
    g.total++;
    if (tx.status === "unmatched" || tx.status === "potential_match")
      g.pending++;
  }
  for (const b of balances) at(b.date).balance = b;
  return [...groups.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((g) => ({
      ...g,
      done:
        g.pending === 0 &&
        (!g.balance || g.balance.computed === null || g.balance.matches),
    }));
}

/**
 * Saldo do extrato a gravar depois de importar. O Itaú manda no saldo final
 * do OFX o total com a aplicação automática, mas os movimentos são da conta
 * corrente: a linha de saldo do último dia que bate com o calculado mostra a
 * base da conta e vence o arquivo. Nenhuma bate (o Itaú move centavos entre
 * conta e aplicação sem linha): vale a mais próxima do calculado, para a
 * diferença mostrar a falta real e não o total com a aplicação. Sem linha de
 * saldo no último dia: vale o saldo do arquivo.
 */
export function pickStatementBalance(
  account: BankAccount,
  items: BankTransaction[],
  fromFile: { balance: number; date: Date } | null,
): { balance: number; date: Date } | null {
  const last = dailyBalances(account, items).at(-1);
  if (!last || last.computed === null) return fromFile;
  const computed = currency(last.computed);
  const closest = last.lines
    .filter(
      (tx) => !/^(saldo|sdo) aplic/.test(normalizeText(tx.description.trim())),
    )
    .map((tx) => currency(tx.amount))
    .sort(
      (a, b) =>
        Math.abs(a.subtract(computed).intValue) -
        Math.abs(b.subtract(computed).intValue),
    )[0];
  return closest ? { balance: closest.value, date: last.date } : fromFile;
}

/**
 * Saldo da aplicação automática no extrato da conta corrente: o Itaú manda o
 * principal todo dia ("SDO APLIC AUT MAIS AP", "SALDO APLIC. AUT."). É o
 * número a conferir na conta da aplicação, sem PDF e sem digitar o bruto.
 */
export function sweepStatementBalance(
  checkingId: string,
  items: BankTransaction[],
): { balance: number; date: Date } | null {
  const last = items
    .filter(
      (tx) =>
        tx.bankAccountId === checkingId &&
        /^(saldo|sdo) aplic/.test(normalizeText(tx.description.trim())),
    )
    .sort((a, b) => day(a.date).localeCompare(day(b.date)))
    .at(-1);
  return last ? { balance: last.amount, date: new Date(last.date) } : null;
}

const movementKey = (tx: BankTransaction) =>
  [tx.bankAccountId ?? "", day(tx.date), currency(tx.amount).intValue].join(
    "|",
  );
const lineKey = (tx: BankTransaction) =>
  `${movementKey(tx)}|${normalizeText(tx.description.trim())}`;

// O Itaú publica cada dia duas vezes. A prévia, no recorte do dia útil seguinte,
// termina em "AP" ("RES APLIC AUT MAIS AP", "SDO APLIC AUT MAIS AP"); a versão
// definitiva vem no recorte depois dele ("RES APLIC AUT MAIS", "SALDO APLIC.
// AUT.") e às vezes muda centavos entre a conta e a aplicação automática.
const sweepKind = (tx: BankTransaction) =>
  /^(apl|res) aplic aut/.exec(normalizeText(tx.description.trim()))?.[1];
const isPreview = (tx: BankTransaction) =>
  normalizeText(tx.description.trim()).endsWith(" ap");
/** Sufixo da linha que leva a conta da prévia para a versão definitiva. */
const REVISION = "~rev";
// ponytail: até R$ 1,00 é correção; acima disso pode ser outra aplicação do dia e entra como linha nova.
const REVISION_LIMIT = 100;

/**
 * Linhas do arquivo que ainda não estão na sessão. Duplicata é o mesmo
 * movimento (conta, dia, valor, histórico), não o mesmo FITID: o Itaú numera o
 * FITID pela posição no arquivo, e outro recorte do mesmo dia repete o número
 * para outro movimento. Id já usado por outra linha ganha sufixo. Movimentos
 * iguais no mesmo dia (duas tarifas de R$ 12) contam pela quantidade.
 *
 * O Itaú também troca o histórico de um dia já fechado no recorte seguinte
 * ("RES APLIC AUT MAIS AP" → "RES APLIC AUT MAIS", "REND PAGO APLIC AUT APR" →
 * "RENDIMENTOS REND PAGO…"): o que sobra depois do histórico igual ainda casa
 * por conta, dia e valor.
 *
 * Aplicação ou resgate automático cuja versão definitiva veio com centavos a
 * mais ou a menos que a prévia não é outro movimento: entra só a diferença.
 */
export function newStatementLines(
  existing: BankTransaction[],
  incoming: BankTransaction[],
): BankTransaction[] {
  const ids = new Set(existing.map((tx) => tx.id));
  const left = new Map<string, number>();
  const movementLeft = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string, by: number) =>
    m.set(k, (m.get(k) ?? 0) + by);
  for (const tx of existing) {
    // Criada pelo sistema, não veio do arquivo: não pode encobrir uma linha dele.
    if (tx.origin || tx.id.endsWith(REVISION)) continue;
    bump(left, lineKey(tx), 1);
    bump(movementLeft, movementKey(tx), 1);
  }
  const rest: BankTransaction[] = [];
  for (const tx of incoming) {
    const k = lineKey(tx);
    if ((left.get(k) ?? 0) > 0) {
      bump(left, k, -1);
      bump(movementLeft, movementKey(tx), -1);
    } else rest.push(tx);
  }
  const unseen: BankTransaction[] = [];
  for (const tx of rest) {
    const m = movementKey(tx);
    if ((movementLeft.get(m) ?? 0) > 0) bump(movementLeft, m, -1);
    else unseen.push(tx);
  }
  const added: BankTransaction[] = [];
  for (const tx of unseen) {
    const kind = sweepKind(tx);
    const other =
      kind &&
      existing.find(
        (e) =>
          sweepKind(e) === kind &&
          isPreview(e) !== isPreview(tx) &&
          e.bankAccountId === tx.bankAccountId &&
          day(e.date) === day(tx.date) &&
          (movementLeft.get(movementKey(e)) ?? 0) > 0 &&
          Math.abs(currency(tx.amount).subtract(e.amount).intValue) <=
            REVISION_LIMIT,
      );
    if (other) {
      bump(movementLeft, movementKey(other), -1);
      const id = `${other.id}${REVISION}`;
      // Prévia reimportada depois da definitiva, ou correção que já entrou.
      if (isPreview(tx) || ids.has(id)) continue;
      ids.add(id);
      const amount = currency(tx.amount).subtract(other.amount).value;
      added.push({
        ...tx,
        id,
        amount,
        type: amount < 0 ? "debit" : "credit",
        description: `${other.description} (correção do banco)`,
      });
      continue;
    }
    let id = tx.id;
    for (let i = 2; ids.has(id); i++) id = `${tx.id}~${i}`;
    ids.add(id);
    added.push({ ...tx, id });
  }
  return added;
}

/** Id da correção do último fechamento; reabrir o período a apaga. */
export const closingRevisionId = (
  account: BankAccount,
  closing: BankAccountClosing,
) =>
  `${account.id}_${format(new Date(closing.through), "yyyyMMdd")}${REVISION}`;

/**
 * O dia do último fechamento foi fechado pela prévia e o banco publicou outra
 * versão dele: devolve a transferência que falta, no primeiro dia aberto. O
 * fechamento não muda. Só com prova do próprio banco: os centavos que saíram
 * da aplicação (prévia − definitiva) são os que levam o saldo fechado a outro
 * "SALDO MOVIMENTAÇÃO CONTA" do mesmo dia.
 */
export function closingRevision(
  account: BankAccount,
  items: BankTransaction[],
): { line: BankTransaction; from: number; to: number; date: Date } | null {
  const closing = lastClosing(account);
  if (!closing) return null;
  const id = closingRevisionId(account, closing);
  if (items.some((tx) => tx.id === id)) return null;
  const find = (pattern: RegExp, amount?: number) =>
    items.find(
      (tx) =>
        tx.bankAccountId === account.id &&
        day(tx.date) === day(closing.through) &&
        pattern.test(normalizeText(tx.description.trim())) &&
        (amount === undefined || currency(tx.amount).value === amount),
    );
  const preview = find(/^sdo aplic/);
  const final = find(/^saldo aplic/);
  if (!preview || !final) return null;
  const amount = currency(preview.amount).subtract(final.amount).value;
  const to = currency(closing.balance).add(amount).value;
  if (!amount || !find(/^saldo moviment/, to)) return null;
  const date = new Date(closing.through);
  return {
    from: closing.balance,
    to,
    date,
    line: {
      id,
      date: addDays(date, 1),
      amount,
      description: `Correção do banco no saldo de ${format(date, "dd/MM/yyyy")}`,
      type: amount < 0 ? "debit" : "credit",
      bankAccountId: account.id,
      status: "unmatched",
      origin: "transfer",
    },
  };
}

// ─── Aplicações e transferências ──────────────────────────────────────────────

export const isInvestment = (account?: Pick<BankAccount, "kind">) =>
  account?.kind === "investment";

/**
 * Aplicação automática: o banco aplica o que sobra e resgata sozinho para pagar
 * as contas, então o saldo dela é caixa, não reserva.
 */
export const isSweep = (account?: Pick<BankAccount, "kind" | "product">) =>
  isInvestment(account) && account?.product === "auto";

/** O último saldo informado do banco; sem ele, o do fechamento ou da abertura. */
export const informedBalance = (account: BankAccount) =>
  account.statementBalance !== undefined && account.statementBalanceDate
    ? {
        date: new Date(account.statementBalanceDate),
        balance: account.statementBalance,
      }
    : balanceBase(account);

/**
 * Saldo atual de uma aplicação: o último informado mais as linhas depois dele.
 * Resgate é transferência, não baixa: só aparece nas linhas da aplicação.
 */
export function investmentBalance(
  account: BankAccount,
  items: BankTransaction[],
) {
  const informed = informedBalance(account);
  const after = items.filter(
    (tx) =>
      tx.bankAccountId === account.id &&
      !isBalanceLine(tx) &&
      !isDuplicate(tx) &&
      day(tx.date) > day(informed.date),
  );
  return {
    date: after.reduce(
      (latest, tx) => (day(tx.date) > day(latest) ? new Date(tx.date) : latest),
      informed.date,
    ),
    balance: after.reduce(
      (sum, tx) => sum.add(tx.amount),
      currency(informed.balance),
    ).value,
  };
}

const DAY_MS = 86_400_000;

/** Como a ponta criada pelo sistema aparece na conta dela. */
function mirrorDescription(amount: number, from: BankAccount, to: BankAccount) {
  const what = isInvestment(to)
    ? amount > 0
      ? "Aplicação"
      : "Resgate"
    : isInvestment(from)
      ? amount > 0
        ? "Resgate"
        : "Aplicação"
      : "Transferência";
  return `${what} ${amount > 0 ? "de" : "para"} ${from.name}`;
}

/**
 * As duas pontas de uma transferência entre contas da empresa: não é receita
 * nem despesa, o dinheiro só muda de conta. Se a outra conta já tem a linha
 * (extrato das duas importado), casa com ela; senão nasce a ponta espelho,
 * com id derivado da origem, então transferir de novo sobrescreve em vez de
 * duplicar. Devolve o que gravar em cada ponta.
 */
export function transferPair(
  tx: BankTransaction,
  from: BankAccount,
  to: BankAccount,
  candidates: BankTransaction[],
): {
  origin: Partial<BankTransaction>;
  other: Partial<BankTransaction> & { id: string };
} {
  const amount = currency(tx.amount).multiply(-1).value;
  const existing = candidates.find(
    (c) =>
      c.bankAccountId === to.id &&
      (c.status === "unmatched" || c.status === "potential_match") &&
      !isBalanceLine(c) &&
      !isLocked(c, to) &&
      currency(c.amount).value === amount &&
      Math.abs(new Date(c.date).getTime() - new Date(tx.date).getTime()) <=
        3 * DAY_MS,
  );
  const link = (id: string, accountId: string) => ({
    status: "matched" as const,
    resolution: "transfer" as const,
    transferId: id,
    transferAccountId: accountId,
    confidence: 100,
  });
  const other = existing
    ? { id: existing.id, ...link(tx.id, from.id), ruleId: undefined }
    : {
        id: `${tx.id}~t`,
        date: tx.date,
        amount,
        description: mirrorDescription(amount, from, to),
        type: amount < 0 ? ("debit" as const) : ("credit" as const),
        bankAccountId: to.id,
        origin: "transfer" as const,
        ...link(tx.id, from.id),
      };
  return {
    origin: { ...link(other.id, to.id), ignoreReason: undefined },
    other,
  };
}

/**
 * O que soltar antes de limpar o extrato de uma conta. No período aberto, a
 * conciliação sai junto com a linha: o título continua pago, mas volta a casar
 * na próxima importação (deixá-lo conciliado o escondia do extrato novo), e a
 * outra ponta de uma transferência sai (criada pelo sistema) ou volta a
 * pendente. Período fechado fica como está.
 */
export function clearRelease(
  account: BankAccount,
  accounts: BankAccount[],
  items: BankTransaction[],
) {
  const open = items.filter(
    (tx) =>
      tx.bankAccountId === account.id &&
      tx.status === "matched" &&
      !isLocked(tx, account),
  );
  const titleIds = [
    ...new Set(
      open.flatMap((tx) =>
        tx.matchedTransactionIds?.length
          ? tx.matchedTransactionIds
          : tx.matchedTransactionId
            ? [tx.matchedTransactionId]
            : [],
      ),
    ),
  ];
  const others = open
    .filter((tx) => tx.resolution === "transfer" && tx.transferId)
    .map((tx) => items.find((o) => o.id === tx.transferId))
    .filter(
      (o): o is BankTransaction =>
        !!o &&
        o.bankAccountId !== account.id &&
        !isLocked(
          o,
          accounts.find((a) => a.id === o.bankAccountId),
        ),
    );
  return {
    titleIds,
    deletes: others.filter((o) => o.origin === "transfer").map((o) => o.id),
    updates: others
      .filter((o) => o.origin !== "transfer")
      .map((o) => ({
        id: o.id,
        status: "unmatched" as const,
        resolution: undefined,
        transferId: undefined,
        transferAccountId: undefined,
        confidence: undefined,
      })),
  };
}

/**
 * Aplicação: com tudo tratado, o que o saldo bruto do banco tem a mais que o
 * sistema é o rendimento do período. Entra como receita ao fechar; conferir o
 * saldo todo dia só mostra quanto já rendeu.
 *
 * Os resgates entram líquidos (o que caiu na conta corrente), então o banco
 * mostra `tax` a menos do que rendeu: o rendimento bruto é a diferença mais o
 * IR/IOF retido, e o imposto vira despesa ao lado dele.
 */
export function yieldToRecognize(
  account: BankAccount,
  s: ReturnType<typeof summarizeAccount>,
  tax = 0,
) {
  // Aplicação automática paga o rendimento na conta corrente ("REND PAGO APLIC
  // AUT", já líquido) e o saldo dela é o principal: reconhecer aqui contaria
  // duas vezes (auditoria 11/11/2026: +0,45 em 30/10, −0,36 em 09/11).
  if (
    !isInvestment(account) ||
    isSweep(account) ||
    s.pending !== 0 ||
    !s.hasMovement
  )
    return 0;
  const gross = currency(s.projectedDifference ?? 0).add(tax).value;
  return gross > 0 ? gross : 0;
}

/** Linha do rendimento reconhecido, no dia do saldo informado. */
export const yieldLine = (
  account: BankAccount,
  amount: number,
  date: Date,
): BankTransaction => ({
  id: `${account.id}~yield~${day(date)}`,
  date,
  amount,
  description: `Rendimento até ${format(date, "dd/MM/yyyy")}`,
  type: "credit",
  bankAccountId: account.id,
  status: "unmatched",
  origin: "yield",
});

/** Linha do IR/IOF retido nos resgates do período, no mesmo dia do rendimento. */
export const taxLine = (
  account: BankAccount,
  amount: number,
  date: Date,
): BankTransaction => ({
  id: `${account.id}~tax~${day(date)}`,
  date,
  amount: -amount,
  description: `IR/IOF retido nos resgates até ${format(date, "dd/MM/yyyy")}`,
  type: "debit",
  bankAccountId: account.id,
  status: "unmatched",
  origin: "tax",
});

// ─── Regras ───────────────────────────────────────────────────────────────────

/**
 * Forma comparável de um histórico. Dígitos saem: "TARIFA PACOTE 10/2026" e
 * "TARIFA PACOTE 11/2026" são a mesma tarifa em meses diferentes.
 */
export const rulePattern = (description: string) =>
  normalizeText(description)
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Regra ativa que cobre a linha; a de padrão mais longo (mais específica) vence. */
export function findRule(
  tx: BankTransaction,
  rules: ReconciliationRule[],
): ReconciliationRule | undefined {
  const text = rulePattern(tx.description);
  const direction = tx.amount < 0 ? "debit" : "credit";
  return rules
    .filter(
      (r) =>
        r.active &&
        r.pattern &&
        r.direction === direction &&
        text.includes(r.pattern),
    )
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
}

/**
 * Linhas ainda pendentes que alguma regra cobre viram sugestão. Título casado
 * vence regra: quem chama passa as linhas depois do casamento com o sistema.
 * Devolve a mesma referência para o que não mudou.
 */
export function applyRules(
  lines: BankTransaction[],
  rules: ReconciliationRule[],
): BankTransaction[] {
  return lines.map((tx) => {
    if (tx.status !== "unmatched") return tx;
    const rule = findRule(tx, rules);
    return rule ? { ...tx, status: "potential_match", ruleId: rule.id } : tx;
  });
}

/**
 * Lançamento já quitado para uma linha do extrato: valor e data são os do
 * banco, o resto vem do modelo (regra ou lançamento direto).
 */
export function lineTransaction(
  tx: BankTransaction,
  template: NonNullable<ReconciliationRule["template"]>,
): TransactionFormData {
  const amount = Math.abs(tx.amount);
  const date = new Date(tx.date);
  const isPayable = tx.amount < 0;
  return {
    type: isPayable ? "payable" : "receivable",
    // A baixa do sistema grava "paid" também para receita; "received" é legado.
    status: "paid",
    description: template.description,
    supplierOrClient: template.supplierOrClient,
    accountId: template.accountId,
    amount,
    finalAmount: amount,
    dueDate: date,
    paymentDate: date,
    paymentMethod: "transfer",
    bankAccountId: tx.bankAccountId,
    costCenterAllocation: [
      { costCenterId: template.costCenterId, percentage: 100, amount },
    ],
  };
}
