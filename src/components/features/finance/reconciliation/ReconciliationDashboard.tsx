"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UploadStatement } from "@/components/features/finance/reconciliation/UploadStatement";
import {
  ReconciliationTable,
  StatusBadge,
  ReconciliationAction,
  RowActions,
  RowState,
  SystemCell,
  ActionHandler,
  AccountNameFn,
  IGNORE_REASONS,
  LineProgress,
  TransferTarget,
} from "@/components/features/finance/reconciliation/ReconciliationTable";
import {
  QuickLaunchSheet,
  LaunchTemplate,
} from "@/components/features/finance/reconciliation/QuickLaunchSheet";
import { RulesSheet } from "@/components/features/finance/reconciliation/RulesSheet";
import {
  reconciliationRuleService,
  ReconciliationRuleDraft,
} from "@/lib/services/reconciliationRuleService";
import {
  accountRequiredFor,
  natureFitsSide,
  useChartOfAccounts,
} from "@/hooks/useChartOfAccounts";
import { BalanceStrip } from "@/components/features/finance/reconciliation/BalanceStrip";
import { AccountStrip } from "@/components/features/finance/reconciliation/AccountStrip";
import {
  PAYABLE_STATUSES,
  RECEIVABLE_STATUSES,
  SettleFromStatementSheet,
  SettleItem,
} from "@/components/features/finance/reconciliation/SettleFromStatementSheet";
import {
  documentsIn,
  isOpenTitle,
  matchStatement,
} from "@/lib/matching/statement";
import { hasAliases, statementAliases } from "@/lib/matching/learn";
import { accuracyByBand, sameIds } from "@/lib/matching/queue";
import { MatchAccuracy } from "@/components/features/finance/MatchAccuracy";
import { useReconciliationStore } from "@/lib/store/useReconciliationStore";
import {
  retryBatchRun,
  startBatchRun,
  useBatchRunStore,
} from "@/lib/store/useBatchRunStore";
import { transactionService } from "@/lib/services/transactionService";
import { entityService } from "@/lib/services/entityService";
import { bankAccountService } from "@/lib/services/bankAccountService";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Loader2,
  Trash2,
  FileText,
  X,
  Check,
  Plus,
  Search,
  Landmark,
  ListChecks,
  MoreHorizontal,
  MinusCircle,
  History,
  Undo2,
  Target,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { BankTransaction, ReconciliationRule, Transaction } from "@/lib/types";
import { subDays, addDays, format } from "date-fns";
import { useCompany } from "@/components/providers/CompanyProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { usePermissions } from "@/hooks/usePermissions";
import { useBankAccounts } from "@/hooks/useBankAccounts";
import { TransactionForm } from "@/components/features/finance/TransactionForm";
import { TransactionFormData } from "@/lib/validations/transaction";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn, formatCurrency, plural } from "@/lib/utils";
import { friendlyError, userError } from "@/lib/errors";
import currency from "currency.js";
import { reconciliationSessionService } from "@/lib/services/reconciliationSessionService";
import {
  applyRules,
  clearRelease,
  closingRevision,
  closingRevisionId,
  dailyBalances,
  dayKey,
  groupByDay,
  type DayGroup,
  isBalanceLine,
  isBeforeBase,
  isInvestment,
  isSweep,
  isLocked,
  lastClosing,
  lineTransaction,
  rulePattern,
  summarizeAccount,
  taxLine,
  transferPair,
  yieldLine,
  reconciliationAccountKey,
  yieldToRecognize,
} from "@/lib/bankReconciliation";
import {
  cdiQuery,
  investmentPosition,
  taxWithheld,
  tracksCdi,
} from "@/lib/investment";
import { InvestmentLots } from "@/components/features/finance/reconciliation/InvestmentLots";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import { Titulo } from "@/components/ui/tela";
import { useCostCenters } from "@/hooks/useCostCenters";
import { sairDaTela, useRascunho } from "@/components/ui/descarte";

const ACCOUNT_KEY = reconciliationAccountKey;

// Sugestão é pendente com palpite: fica em Pendentes, marcada pelo badge.
type Tab = "all" | "pending" | "matched" | "ignored";
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "Todas" },
  { id: "pending", label: "Pendentes" },
  { id: "matched", label: "Conciliadas" },
  { id: "ignored", label: "Ignoradas" },
];
const tabOf = (status: BankTransaction["status"]): Tab =>
  status === "unmatched" || status === "potential_match" ? "pending" : status;

const CONFIRM_RUN = "reconciliation-confirm";

/** Como a linha aparece no painel de progresso: dia, histórico e valor. */
const lineLabel = (tx: BankTransaction) =>
  `${format(new Date(tx.date), "dd/MM")} · ${tx.description} · ${formatCurrency(Math.abs(tx.amount))}`;

const titleLabel = ({ tx }: SettleItem) =>
  `${tx.description} · ${formatCurrency(tx.amount)}`;

/** Baixas de uma linha, com o status de cada título antes de a baixa começar. */
type Settling = {
  before: Map<string, Transaction>;
  settled: Transaction[];
  budgetExceeded: boolean;
};
const newSettling = (): Settling => ({
  before: new Map(),
  settled: [],
  budgetExceeded: false,
});

function MobileBankTxCard({
  tx,
  state,
  progress,
  canSettle,
  canLaunch,
  canRule,
  rule,
  accountName,
  transferTargets,
  onAction,
}: {
  tx: BankTransaction;
  state: RowState;
  progress?: LineProgress;
  canSettle: boolean;
  canLaunch: boolean;
  canRule: boolean;
  rule?: ReconciliationRule;
  accountName: AccountNameFn;
  transferTargets: TransferTarget[];
  onAction: ActionHandler;
}) {
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs text-muted-foreground">
          {format(new Date(tx.date), "dd/MM/yyyy")}
        </span>
        <StatusBadge status={tx.status} />
      </div>

      <p className="text-sm font-medium truncate" title={tx.description}>
        {tx.description}
      </p>

      <div
        className={cn(
          "text-sm font-semibold font-financial tabular-nums mt-1",
          tx.amount < 0
            ? "text-red-700 dark:text-red-400"
            : "text-emerald-700 dark:text-emerald-400",
        )}
      >
        {tx.amount < 0 ? "−" : "+"}
        {formatCurrency(Math.abs(tx.amount))}
      </div>

      <div className="mt-2">
        <SystemCell
          tx={tx}
          rule={rule}
          accountName={accountName}
          editable={state === "editable" && !progress}
          onAction={onAction}
        />
      </div>

      <div className="mt-2.5 flex justify-end">
        <RowActions
          tx={tx}
          state={state}
          canSettle={canSettle}
          canLaunch={canLaunch}
          canRule={canRule}
          transferTargets={transferTargets}
          onAction={onAction}
          progress={progress}
        />
      </div>
    </div>
  );
}

export function ReconciliationDashboard() {
  const {
    transactions: allItems,
    lineStages,
    setLineStage,
    isLoading: isStoreLoading,
    setTransactions,
    updateTransactionStatus,
    setIsLoading,
  } = useReconciliationStore();
  const { selectedCompany, isLoading: isCompanyLoading } = useCompany();
  const { user } = useAuth();
  const {
    onlyOwnPayables,
    canViewReconciliation,
    canManageReconciliation,
    canPayPayables,
    canEditReceivables,
    canCreatePayables,
    canCreateReceivables,
    canManageBankAccounts,
    canManageReconciliationRules,
    canManageEntities,
  } = usePermissions();
  const queryClient = useQueryClient();
  const companyId = selectedCompany?.id;
  const { accounts, isLoading: isAccountsLoading } = useBankAccounts(
    canViewReconciliation ? companyId : undefined,
  );
  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.active),
    [accounts],
  );
  const [isMatching, setIsMatching] = useState(false);
  const [matchPhase, setMatchPhase] = useState("");
  const [closePhase, setClosePhase] = useState("");
  const [clearPhase, setClearPhase] = useState("");
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);

  // Sync with Firestore (only for roles allowed to view the bank statement)
  useEffect(() => {
    if (!companyId || !canViewReconciliation) return;

    setIsLoading(true);
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const start = async () => {
      // Best-effort one-time migration from the legacy single-document
      // session into the per-item subcollection. Only managers can write,
      // so a read-only viewer simply skips it (nothing is lost either way).
      if (canManageReconciliation) {
        try {
          await reconciliationSessionService.migrateLegacySessionIfNeeded(
            companyId,
          );
        } catch (e) {
          console.error("Falha ao migrar sessão legada de conciliação", e);
        }
      }

      if (cancelled) return;
      unsubscribe = reconciliationSessionService.subscribeToSession(
        companyId,
        (txs) => {
          setTransactions(txs);
          setIsLoading(false);
        },
      );
    };

    start();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [
    companyId,
    canViewReconciliation,
    canManageReconciliation,
    setTransactions,
    setIsLoading,
  ]);

  // ── Conta selecionada ──────────────────────────────────────────────────────
  const [pickedAccountId, setPickedAccountId] = useState<string | null>(null);
  useEffect(() => {
    if (!companyId) return;
    try {
      setPickedAccountId(localStorage.getItem(ACCOUNT_KEY(companyId)));
    } catch {
      // Sem storage: cai na primeira conta ativa.
    }
  }, [companyId]);
  // Uma prova por conta: alimenta a faixa de contas e a conta da tela.
  const summaries = useMemo(
    () =>
      new Map(activeAccounts.map((a) => [a.id, summarizeAccount(a, allItems)])),
    [activeAccounts, allItems],
  );
  // Contas correntes antes das aplicações (a faixa agrupa assim); em cada
  // grupo, a mais atrasada primeiro: a que nunca fechou, depois a de
  // fechamento mais antigo.
  const orderedAccounts = useMemo(
    () =>
      [...activeAccounts].sort(
        (a, b) =>
          Number(isInvestment(a)) - Number(isInvestment(b)) ||
          (lastClosing(a)?.through.getTime() ?? -Infinity) -
            (lastClosing(b)?.through.getTime() ?? -Infinity) ||
          a.name.localeCompare(b.name),
      ),
    [activeAccounts],
  );
  const account =
    activeAccounts.find((a) => a.id === pickedAccountId) ?? orderedAccounts[0];
  const investment = isInvestment(account);
  const accountName: AccountNameFn = (id) =>
    accounts.find((a) => a.id === id)?.name;
  // Para onde a linha pode ir: as vinculadas a esta conta primeiro.
  const transferTargets: TransferTarget[] = account
    ? orderedAccounts
        .filter((a) => a.id !== account.id)
        .sort(
          (a, b) =>
            Number(
              b.linkedAccountId === account.id ||
                account.linkedAccountId === b.id,
            ) -
            Number(
              a.linkedAccountId === account.id ||
                account.linkedAccountId === a.id,
            ),
        )
        .map((a) => ({ id: a.id, name: a.name }))
    : [];
  const selectAccount = (id: string) => {
    setPickedAccountId(id);
    try {
      if (companyId) localStorage.setItem(ACCOUNT_KEY(companyId), id);
    } catch {
      // Preferência só desta sessão.
    }
  };

  // Linhas importadas antes de existir conta bancária.
  const legacyItems = useMemo(
    () => allItems.filter((t) => !t.bankAccountId),
    [allItems],
  );
  const transactions = useMemo(
    () =>
      account ? allItems.filter((t) => t.bankAccountId === account.id) : [],
    [allItems, account],
  );
  // Linhas de saldo do banco não são movimento: saem da lista e viram a
  // conferência do dia.
  const movementLines = useMemo(
    () => transactions.filter((t) => !isBalanceLine(t)),
    [transactions],
  );
  // Extratos entram um em cima do outro; o que já está no saldo inicial
  // (períodos fechados, dias até a abertura) fica fora da tela por padrão.
  const [showPast, setShowPast] = useState(false);
  const pastCount = account
    ? movementLines.filter((t) => isBeforeBase(t, account)).length
    : 0;
  const lines = useMemo(
    () =>
      showPast || !account
        ? movementLines
        : movementLines.filter((t) => !isBeforeBase(t, account)),
    [movementLines, account, showPast],
  );
  const summary = (account && summaries.get(account.id)) || null;
  const closing = account ? lastClosing(account) : undefined;

  // ── Aplicação: curva do CDI, lotes e IR ────────────────────────────────────
  const cdiFrom =
    account && tracksCdi(account) && account.cdiPercent
      ? format(account.openingBalanceDate, "yyyy-MM-dd")
      : null;
  const { data: cdi } = useQuery({
    ...cdiQuery(companyId ?? "", cdiFrom ?? ""),
    enabled: !!companyId && !!cdiFrom,
    retry: 1,
  });
  // Posição no dia do saldo informado (ou hoje), acertada a ele: IR e líquido
  // partem do banco, e a curva fica ao lado para comparar.
  const position = useMemo(() => {
    if (!investment || !account || !summary) return null;
    const p = investmentPosition(
      account,
      allItems,
      cdi ?? {},
      summary.statementDate ?? new Date(),
      summary.statementBalance ?? undefined,
    );
    // Sem o CDI carregado a curva ficaria parada no valor aplicado.
    return cdiFrom && !cdi ? { ...p, curve: null } : p;
  }, [investment, account, summary, allItems, cdi, cdiFrom]);
  // IR/IOF que o banco reteve nos resgates do período: os resgates entram
  // líquidos, então ele completa o rendimento bruto e vira despesa ao fechar.
  const periodTax =
    position && summary?.statementDate
      ? taxWithheld(position, summary.base.date, summary.statementDate)
      : 0;
  const periodRedemptions =
    position && summary?.statementDate
      ? position.redemptions.filter(
          (r) =>
            dayKey(r.date) > dayKey(summary.base.date) &&
            dayKey(r.date) <= dayKey(summary.statementDate!),
        ).length
      : 0;
  const [closeTax, setCloseTax] = useState(0);
  // Fechada e sem extrato novo: o próximo passo é importar.
  const periodDone = !!closing && !!summary && !summary.hasMovement;
  // Para onde o saldo inicial volta ao reabrir: o fechamento anterior ou a abertura.
  const reopenTarget = account
    ? (account.closings?.at(-2) ?? {
        through: account.openingBalanceDate,
        balance: account.openingBalance,
      })
    : null;
  const dayBalances = useMemo(
    () =>
      account
        ? dailyBalances(account, allItems).filter(
            (d) => showPast || !isBeforeBase(d.lines[0], account),
          )
        : [],
    [account, allItems, showPast],
  );
  const lockedFor = (tx: BankTransaction) => isLocked(tx, account);
  const rowStateFor = (tx: BankTransaction): RowState =>
    lockedFor(tx)
      ? "locked"
      : account && isBeforeBase(tx, account)
        ? "before"
        : canManageReconciliation
          ? "editable"
          : "readonly";
  const canSettleFor = (tx: BankTransaction) =>
    canManageReconciliation &&
    (tx.amount < 0 ? canPayPayables : canEditReceivables);
  // Lançar cria título: quem libera pagamento concilia, mas não cria despesa.
  const canLaunchFor = (tx: BankTransaction) =>
    canManageReconciliation &&
    (tx.amount < 0 ? canCreatePayables : canCreateReceivables);

  // ── Regras ─────────────────────────────────────────────────────────────────
  const rulesKey = ["reconciliation-rules", companyId];
  const { data: rules = [] } = useQuery({
    queryKey: rulesKey,
    queryFn: () => reconciliationRuleService.getAll(companyId!),
    enabled: !!companyId && canViewReconciliation,
  });
  const ruleFor = (tx: BankTransaction) =>
    rules.find((r) => r.id === tx.ruleId);

  // Rendimento de aplicação é receita: entra no centro de custo raiz.
  const { costCenters } = useCostCenters(
    canViewReconciliation ? companyId : undefined,
  );

  // Plano de contas: obrigatório a partir do exercício configurado.
  const { accounts: chartAccounts, requiredFrom } =
    useChartOfAccounts(companyId);
  const missingAccount = (tx: BankTransaction, accountId?: string) => {
    const nature = tx.amount < 0 ? "expense" : "revenue";
    return (
      !accountId &&
      accountRequiredFor(requiredFrom, new Date(tx.date)) &&
      chartAccounts.some(
        (a) =>
          natureFitsSide(a.nature, nature) &&
          a.type === "analytic" &&
          !a.archived,
      )
    );
  };

  /** Sugestão que a confirmação em lote consegue resolver sozinha. */
  const confirmableFor = (tx: BankTransaction) => {
    if (tx.status !== "potential_match" || rowStateFor(tx) !== "editable")
      return false;
    if (!tx.ruleId) return true;
    const rule = ruleFor(tx);
    if (!rule) return false;
    if (rule.action === "transfer")
      return activeAccounts.some((a) => a.id === rule.transferAccountId);
    return rule.action === "ignore" || canLaunchFor(tx);
  };
  const confirmRun = useBatchRunStore((s) =>
    s.runs.find((r) => r.key === CONFIRM_RUN),
  );
  // Com falhas no painel, a próxima confirmação espera ele ser resolvido.
  const bulkConfirming = !!confirmRun;
  const lineProgress = (tx: BankTransaction): LineProgress | undefined => {
    const stage = lineStages.get(tx.id);
    if (stage) return { stage };
    const failure = confirmRun?.failures.find((f) => f.id === tx.id);
    return failure
      ? {
          error: failure.message,
          retry: () => void retryBatchRun(CONFIRM_RUN, tx.id),
        }
      : undefined;
  };
  /** Qualquer linha a tratar entra no lote: confirmar as sugestões, ignorar o resto. */
  const selectableFor = (tx: BankTransaction) =>
    rowStateFor(tx) === "editable" &&
    !lineProgress(tx) &&
    (tx.status === "unmatched" || tx.status === "potential_match");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIndex = useRef(-1);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ── Modais e filtros ───────────────────────────────────────────────────────
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createDirty, setCreateDirty] = useState(false);
  /** O que veio preenchido do lançamento rápido. */
  const [createTyped, setCreateTyped] =
    useState<Partial<LaunchTemplate> | null>(null);
  const sairDoLancamento = useRascunho(
    createModalOpen && (createDirty || !!createTyped),
  );
  const [selectedBankTx, setSelectedBankTx] = useState<BankTransaction | null>(
    null,
  );
  const [settlingTx, setSettlingTx] = useState<BankTransaction | null>(null);
  const [launchingTx, setLaunchingTx] = useState<BankTransaction | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  // Um painel só ao lado do extrato: outra linha, ou outra ação, troca o conteúdo.
  const abrirPainel = (abrir: () => void) =>
    sairDaTela(() => {
      setCreateModalOpen(false);
      setSettlingTx(null);
      setLaunchingTx(null);
      setRulesOpen(false);
      abrir();
    });
  const noPainel =
    launchingTx?.id ??
    settlingTx?.id ??
    (createModalOpen ? selectedBankTx?.id : undefined);
  const [accuracyOpen, setAccuracyOpen] = useState(false);
  const accuracyRows = useMemo(
    () =>
      accuracyByBand(
        allItems
          .filter((t) => t.feedback && t.suggestedScore != null)
          .map((t) => ({ score: t.suggestedScore!, outcome: t.feedback! })),
        [90, 70, 0],
      ),
    [allItems],
  );
  const [ruleToDelete, setRuleToDelete] = useState<ReconciliationRule | null>(
    null,
  );

  const [searchTerm, setSearchTerm] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const clearOpenTitles =
    clearConfirmOpen && account
      ? clearRelease(account, accounts, allItems).titleIds.length
      : 0;
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [reopenConfirmOpen, setReopenConfirmOpen] = useState(false);
  const [undoTx, setUndoTx] = useState<BankTransaction | null>(null);

  const clearFilters = () => {
    setTab("all");
    setSearchTerm("");
  };

  const tabCounts = useMemo(() => {
    const counts: Record<Tab, number> = {
      all: lines.length,
      pending: 0,
      matched: 0,
      ignored: 0,
    };
    for (const tx of lines) counts[tabOf(tx.status)]++;
    return counts;
  }, [lines]);

  const filteredTransactions = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    // Valor no jeito que o operador digita: "2.125,26", "2125,26" ou "2125.26".
    const haystack = (tx: BankTransaction) => {
      const abs = Math.abs(tx.amount);
      return [
        tx.description,
        formatCurrency(abs),
        abs.toFixed(2),
        abs.toFixed(2).replace(".", ","),
      ]
        .join(" ")
        .toLowerCase();
    };
    return lines
      .filter(
        (tx) =>
          (tab === "all" || tabOf(tx.status) === tab) &&
          (!term || haystack(tx).includes(term)),
      )
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [lines, searchTerm, tab]);

  // ── Dias ───────────────────────────────────────────────────────────────────
  // Sem filtro, dia resolvido fica recolhido e o trabalho aparece sozinho. A
  // escolha do operador vale para o estado em que o dia estava: quando ele
  // muda (a última pendente foi tratada), o dia volta ao padrão e recolhe.
  const dayGroups = useMemo(
    () => (account ? groupByDay(account, lines, dayBalances) : []),
    [account, lines, dayBalances],
  );
  const unfiltered = tab === "all" && !searchTerm.trim();
  const [flippedDays, setFlippedDays] = useState<Set<string>>(new Set());
  const flipKey = (g: DayGroup) => `${g.day}|${g.done ? 1 : 0}`;
  const collapsedDays = useMemo(
    () =>
      new Set(
        unfiltered
          ? dayGroups
              .filter(
                (g) => g.total > 0 && g.done !== flippedDays.has(flipKey(g)),
              )
              .map((g) => g.day)
          : [],
      ),
    [dayGroups, flippedDays, unfiltered],
  );
  const toggleDay = (g: DayGroup) => {
    // Recolher pela mão não arrasta o cursor (nem o foco) para outra linha.
    activeIndex.current = -1;
    setFlippedDays((prev) => {
      const next = new Set(prev);
      const key = flipKey(g);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  // O que o teclado percorre: só linhas de dia aberto.
  const navigable = useMemo(
    () =>
      filteredTransactions.filter((t) => !collapsedDays.has(dayKey(t.date))),
    [filteredTransactions, collapsedDays],
  );
  // Tudo o que foi importado já está no saldo inicial: não é filtro, é o fim do trabalho.
  const periodDoneMessage =
    lines.length === 0 && pastCount > 0 && summary
      ? `Tudo até ${format(summary.base.date, "dd/MM/yyyy")} já está no saldo inicial. Importe o próximo extrato para continuar.`
      : undefined;

  // Seleção vale só para o que está à vista: filtrar e confirmar nunca pega
  // linha escondida.
  const visibleSuggestions = filteredTransactions.filter(confirmableFor);
  const selection = filteredTransactions
    .filter((t) => selected.has(t.id) && selectableFor(t))
    .map((t) => t.id);
  const confirmSelection = visibleSuggestions
    .filter((t) => selected.has(t.id))
    .map((t) => t.id);

  const actor = user ? { uid: user.uid, email: user.email } : null;

  const updateStatusAndSync = async (
    id: string,
    status: BankTransaction["status"],
    updates?: Partial<BankTransaction>,
  ) => {
    updateTransactionStatus(id, status, updates);
    if (!companyId) return;

    await reconciliationSessionService.updateItem(companyId, id, {
      status,
      ...updates,
    });
  };

  const reconcileAll = (ids: string[], bankTx: BankTransaction) =>
    Promise.all(
      ids.map((matchedId) =>
        transactionService.reconcile(
          matchedId,
          {
            externalId: bankTx.id,
            reconciledBy: user!.uid,
            bankAccountId: bankTx.bankAccountId,
          },
          { companyId: companyId!, userEmail: user!.email },
        ),
      ),
    );

  /** Cria o lançamento já pago com valor e data da linha, e concilia. */
  const launchAndReconcile = async (
    tx: BankTransaction,
    template: LaunchTemplate,
    ruleId?: string,
  ) => {
    if (missingAccount(tx, template.accountId)) {
      throw new Error(
        `Lançamentos de ${new Date(tx.date).getFullYear()} precisam de conta contábil. Lance esta linha direto e escolha a conta.`,
      );
    }
    const draft = lineTransaction(tx, template);
    const ref = await transactionService.create(draft, actor!, companyId!);
    await reconcileAll([ref.id], tx);
    await updateStatusAndSync(tx.id, "matched", {
      matchedTransactionId: ref.id,
      matchedDetails: {
        id: ref.id,
        type: draft.type,
        status: "paid",
        description: draft.description,
        supplierOrClient: draft.supplierOrClient,
        amount: draft.amount,
        dueDate: draft.dueDate,
        paymentDate: draft.paymentDate,
      } as Transaction,
      confidence: 100,
      ruleId,
      resolution: "launched",
    });
    return ref.id;
  };

  /**
   * Transferência entre contas da empresa: as duas pontas numa gravação só.
   * A outra ponta casa com a linha do extrato dela, se houver, ou nasce.
   */
  const transferLine = async (
    tx: BankTransaction,
    targetId: string,
    ruleId?: string,
  ) => {
    const from = accounts.find((a) => a.id === tx.bankAccountId);
    const to = activeAccounts.find((a) => a.id === targetId);
    if (!from || !to) throw new Error("A outra conta não está ativa.");
    if (from.id === to.id) throw new Error("A linha já é desta conta.");
    const toClosing = lastClosing(to);
    if (toClosing && isLocked(tx, to)) {
      throw new Error(
        `${to.name} está fechada até ${format(toClosing.through, "dd/MM/yyyy")}. Reabra o período para transferir nesse dia.`,
      );
    }
    const { origin, other } = transferPair(tx, from, to, allItems);
    await reconciliationSessionService.commitItems(companyId!, [
      { id: tx.id, ...origin, ruleId },
      other,
    ]);
    return to;
  };

  /**
   * Linha confirmada ensina o favorecido: o CPF/CNPJ e o nome que o banco
   * imprimiu viram apelidos da entidade, e a próxima linha igual casa mesmo
   * com cadastro sem documento ou com outro nome. Os apelidos aparecem (e se
   * removem) em Comprovantes › Regras.
   * ponytail: só quem edita entidades ensina (rules); a confirmação de quem
   * libera pagamento não grava.
   */
  const learnFromLine = async (
    line: BankTransaction,
    titles: Transaction[],
  ) => {
    const ids = new Set(titles.map((t) => t.entityId));
    const [entityId] = ids;
    if (
      !canManageEntities ||
      ids.size !== 1 ||
      !entityId ||
      !actor ||
      !companyId
    )
      return;
    try {
      const entities = await entityService.getAll(companyId);
      const entity = entities.find((e) => e.id === entityId);
      if (!entity) return;
      const learned = statementAliases(
        line.description,
        documentsIn(line.description),
        entity,
        entities,
      );
      if (!hasAliases(learned)) return;
      const current = entity.receiptAliases ?? {};
      await entityService.update(
        entity.id,
        {
          receiptAliases: {
            documents: [...(current.documents ?? []), ...learned.documents],
            pixKeys: current.pixKeys ?? [],
            names: [...(current.names ?? []), ...learned.names],
          },
        },
        actor,
        companyId,
      );
    } catch (error) {
      // Aprender é bônus: a conciliação já foi gravada.
      console.error(error);
    }
  };

  /** O que a pessoa fez com a sugestão do motor; sugestão de regra não conta. */
  const feedbackFor = (
    tx: BankTransaction,
    confirmedIds: string[],
  ): Partial<BankTransaction> => {
    const suggested = tx.matchedTransactionIds?.length
      ? tx.matchedTransactionIds
      : tx.matchedTransactionId
        ? [tx.matchedTransactionId]
        : [];
    if (tx.status !== "potential_match" || tx.ruleId || !suggested.length)
      return {};
    return {
      suggestedIds: suggested,
      suggestedScore: tx.confidence ?? 0,
      feedback: sameIds(suggested, confirmedIds) ? "accepted" : "changed",
    };
  };

  /** Trava a linha durante a ação; a etapa aparece no lugar dos botões. */
  const withLine = async (
    id: string,
    stage: string,
    action: () => Promise<void>,
  ) => {
    setLineStage(id, stage);
    try {
      await action();
    } finally {
      setLineStage(id, null);
    }
  };

  /** Títulos da sugestão de `tx`, com os títulos em aberto já prontos para a baixa. */
  const suggestedTitles = (tx: BankTransaction, candidateId?: string) => {
    const selectedCandidate = candidateId
      ? tx.matchCandidates?.find((c) => c.id === candidateId)
      : undefined;
    const titles = selectedCandidate
      ? [selectedCandidate.transaction]
      : tx.matchedBundleDetails?.length
        ? tx.matchedBundleDetails
        : tx.matchedDetails
          ? [tx.matchedDetails]
          : [];
    const target = Math.abs(tx.amount);
    const single = titles.length === 1;
    // Pagou menos que o título: desconto. Pagou mais: juros/multa.
    const gap = single ? currency(target).subtract(titles[0].amount).value : 0;
    const items: SettleItem[] = titles.map((t) => ({
      tx: t,
      settlement: {
        paymentDate: new Date(tx.date),
        finalAmount: single ? target : t.amount,
        discount: gap < 0 ? -gap : 0,
        interest: gap > 0 ? gap : 0,
      },
    }));
    return { selectedCandidate, titles, items };
  };

  /** Confirma uma sugestão — de título (`candidateId` escolhe outro) ou de regra. */
  const confirmLine = async (tx: BankTransaction, candidateId?: string) => {
    if (tx.ruleId && !candidateId) {
      const rule = ruleFor(tx);
      if (!rule) throw new Error("A regra desta sugestão foi excluída.");
      if (rule.action === "transfer") {
        if (!rule.transferAccountId)
          throw new Error("A regra não diz para qual conta transferir.");
        await transferLine(tx, rule.transferAccountId, rule.id);
        return;
      }
      if (rule.action === "ignore" || !rule.template) {
        await updateStatusAndSync(tx.id, "ignored");
      } else {
        await launchAndReconcile(tx, rule.template, rule.id);
      }
      return;
    }

    const { selectedCandidate, titles, items } = suggestedTitles(
      tx,
      candidateId,
    );

    // Sugestão com título em aberto: confirmar é dar a baixa com a data do banco.
    if (titles.some(isOpenTitle)) {
      if (!canSettleFor(tx))
        throw userError("Seu perfil não dá baixa neste tipo de conta.");
      await settleAndReconcile(
        tx,
        items,
        feedbackFor(
          tx,
          titles.map((t) => t.id),
        ),
      );
      await learnFromLine(tx, titles);
      return;
    }

    const matchedIds = selectedCandidate?.id
      ? [selectedCandidate.id]
      : tx.matchedTransactionIds && tx.matchedTransactionIds.length > 0
        ? tx.matchedTransactionIds
        : tx.matchedTransactionId
          ? [tx.matchedTransactionId]
          : [];

    await reconcileAll(matchedIds, tx);
    await updateStatusAndSync(tx.id, "matched", {
      matchedTransactionId: selectedCandidate?.id || tx.matchedTransactionId,
      matchedDetails: selectedCandidate?.transaction || tx.matchedDetails,
      confidence: tx.confidence || 100,
      ruleId: undefined,
      ...feedbackFor(tx, matchedIds),
    });
    await learnFromLine(tx, titles);
  };

  // Uma por vez: cada lançamento passa pela validação de saldo do servidor. A
  // linha é o item do lote: a que falha fica marcada e se refaz sozinha.
  const confirmSelected = (ids: string[]) => {
    const items = transactions.filter((t) => ids.includes(t.id));
    setSelected(new Set());
    items.forEach((t) => setLineStage(t.id, "Na fila…"));
    void startBatchRun({
      key: CONFIRM_RUN,
      title: "Confirmando sugestões",
      items,
      id: (t) => t.id,
      label: lineLabel,
      fallback: "Erro ao confirmar",
      work: ([tx]) => withLine(tx.id, "Confirmando…", () => confirmLine(tx)),
      onRound: ({ done, complete }) => {
        if (complete)
          toast.success(
            plural(done.length, "sugestão confirmada", "sugestões confirmadas"),
          );
      },
    });
  };

  /**
   * Grava o mesmo tipo de mudança em muitas linhas, em fatias. A que falhar é
   * refeita linha a linha, para o painel dizer qual foi.
   */
  const writeLines = (
    key: string,
    title: string,
    items: BankTransaction[],
    data: (t: BankTransaction) => Partial<BankTransaction>,
    fallback: string,
    onRound?: (round: { done: BankTransaction[]; complete: boolean }) => void,
  ) =>
    startBatchRun<BankTransaction>({
      key,
      title,
      items,
      id: (t) => t.id,
      label: lineLabel,
      chunkSize: 400,
      fallback,
      work: (chunk) =>
        reconciliationSessionService.bulkUpdateItems(
          companyId!,
          chunk.map((t) => ({ id: t.id, data: data(t) })),
        ),
      onRound,
    });

  /** Volta as linhas ao estado de antes de ignorar: status, motivo e regra. */
  const undoIgnore = (before: BankTransaction[]) => ({
    label: "Desfazer",
    onClick: () => {
      if (!companyId) return;
      void writeLines(
        "reconciliation-ignore-undo",
        "Desfazendo",
        before,
        (t) => ({
          status: t.status,
          ignoreReason: t.ignoreReason,
          ruleId: t.ruleId,
        }),
        "Erro ao desfazer",
      );
    },
  });

  const ignoreSelected = (
    ids: string[],
    reason: NonNullable<BankTransaction["ignoreReason"]>,
  ) => {
    if (!companyId) return;
    const items = transactions.filter((t) => ids.includes(t.id));
    setSelected(new Set());
    void writeLines(
      "reconciliation-ignore",
      "Ignorando linhas",
      items,
      () => ({ status: "ignored", ignoreReason: reason, ruleId: undefined }),
      "Erro ao ignorar a linha",
      ({ done, complete }) => {
        if (complete)
          toast.success(
            plural(done.length, "linha ignorada", "linhas ignoradas"),
            { action: undoIgnore(done) },
          );
      },
    );
  };

  /**
   * Grava a regra e já aplica nas outras linhas pendentes (de todas as contas
   * abertas): quem cria a regra quer ver o efeito na hora.
   */
  const createRuleAndApply = async (
    draft: ReconciliationRuleDraft,
    exceptId: string,
  ) => {
    const id = await reconciliationRuleService.create(
      draft,
      companyId!,
      actor!,
    );
    queryClient.invalidateQueries({ queryKey: ["reconciliation-rules"] });
    const rule = {
      ...draft,
      id,
      companyId: companyId!,
      active: true,
      createdBy: actor!.uid,
      createdAt: new Date(),
    };
    // Estado atual, não o do render: a linha de origem acabou de mudar.
    const pending = useReconciliationStore.getState().transactions.filter(
      (t) =>
        t.id !== exceptId &&
        !isBalanceLine(t) &&
        !isLocked(
          t,
          accounts.find((a) => a.id === t.bankAccountId),
        ),
    );
    const hits = applyRules(pending, [rule]).filter((t, i) => t !== pending[i]);
    // A regra já existe: linha que não recebeu a sugestão fica no painel para
    // refazer, sem que a repetição crie uma segunda regra.
    if (hits.length > 0) {
      await writeLines(
        `reconciliation-rule-${id}`,
        "Aplicando a regra",
        hits,
        (t) => ({ status: t.status, ruleId: t.ruleId }),
        "Erro ao aplicar a regra nesta linha",
      );
    }
    return { ruleId: id, hits: hits.length };
  };

  const hitsNote = (hits: number) =>
    hits > 0
      ? `${plural(hits, "outra linha virou", "outras linhas viraram")} sugestão para confirmar.`
      : undefined;

  /** Ignora a linha e cria a regra que ignora as próximas iguais. */
  const ignoreAlways = async (tx: BankTransaction) => {
    const pattern = rulePattern(tx.description);
    if (pattern.length < 3) {
      toast.error("O histórico desta linha é curto demais para virar regra.");
      return;
    }
    try {
      const { ruleId, hits } = await createRuleAndApply(
        {
          pattern,
          direction: tx.amount < 0 ? "debit" : "credit",
          action: "ignore",
        },
        tx.id,
      );
      await updateStatusAndSync(tx.id, "ignored", { ruleId });
      toast.success(`Regra criada: ignorar “${pattern}”`, {
        description: hitsNote(hits),
      });
    } catch (error) {
      console.error(error);
      toast.error(friendlyError(error, "Erro ao criar a regra"));
    }
  };

  /** Cria a regra que sugere a mesma transferência para as próximas linhas iguais. */
  const transferAlways = async (tx: BankTransaction, toId: string) => {
    const pattern = rulePattern(tx.description);
    await withLine(tx.id, "Criando regra…", async () => {
      try {
        const { hits } = await createRuleAndApply(
          {
            pattern,
            direction: tx.amount < 0 ? "debit" : "credit",
            action: "transfer",
            transferAccountId: toId,
          },
          tx.id,
        );
        toast.success(`Regra criada: transferir “${pattern}”`, {
          description: hitsNote(hits),
        });
      } catch (error) {
        console.error(error);
        toast.error(friendlyError(error, "Erro ao criar a regra"));
      }
    });
  };

  const handleQuickLaunch = async (
    template: LaunchTemplate,
    pattern: string | null,
  ) => {
    const tx = launchingTx;
    if (!tx || !actor || !companyId) return;
    try {
      await launchAndReconcile(tx, template);
    } catch (error) {
      console.error(error);
      toast.error(friendlyError(error, "Erro ao lançar"));
      throw error;
    }
    if (!pattern) {
      toast.success("Lançado e conciliado");
      return;
    }
    // O lançamento já foi gravado: falha na regra não desfaz nada.
    try {
      const { hits } = await createRuleAndApply(
        {
          pattern,
          direction: tx.amount < 0 ? "debit" : "credit",
          action: "create",
          template,
        },
        tx.id,
      );
      toast.success("Lançado, conciliado e regra criada", {
        description: hitsNote(hits),
      });
    } catch (error) {
      console.error(error);
      toast.warning("Lançado e conciliado, mas a regra não foi criada", {
        description: friendlyError(error, "Tente de novo pela próxima linha."),
      });
    }
  };

  const handleRuleToggle = async (
    rule: ReconciliationRule,
    active: boolean,
  ) => {
    if (!actor) return;
    setTogglingRuleId(rule.id);
    try {
      await reconciliationRuleService.setActive(rule, active, actor);
      await queryClient.invalidateQueries({
        queryKey: ["reconciliation-rules"],
      });
    } catch (error) {
      toast.error(friendlyError(error, "Erro ao atualizar a regra"));
    } finally {
      setTogglingRuleId(null);
    }
  };

  // Sugestões ainda abertas da regra voltam a pendente; as já confirmadas ficam.
  const handleRuleDelete = async () => {
    const rule = ruleToDelete;
    if (!rule || !actor || !companyId) return;
    try {
      await reconciliationRuleService.delete(rule, actor);
      const open = allItems.filter(
        (t) => t.ruleId === rule.id && t.status === "potential_match",
      );
      if (open.length > 0) {
        await writeLines(
          `reconciliation-rule-delete-${rule.id}`,
          "Voltando as sugestões da regra",
          open,
          () => ({ status: "unmatched", ruleId: undefined }),
          "Erro ao voltar esta linha para pendente",
        );
      }
      await queryClient.invalidateQueries({
        queryKey: ["reconciliation-rules"],
      });
      toast.success("Regra excluída");
    } catch (error) {
      toast.error(friendlyError(error, "Erro ao excluir a regra"));
    }
  };

  /**
   * Desfaz de verdade: o lançamento criado pela linha é excluído e a baixa
   * feita por ela é estornada. Só tirar a marca de conciliado deixava o título
   * pago, e o operador descobria depois em Contas a pagar.
   */
  const undoLine = async (tx: BankTransaction) => {
    if (!user || !companyId || !actor) return;
    const matchedIds =
      tx.matchedTransactionIds && tx.matchedTransactionIds.length > 0
        ? tx.matchedTransactionIds
        : tx.matchedTransactionId
          ? [tx.matchedTransactionId]
          : [];
    const resolution = tx.status === "matched" ? tx.resolution : undefined;

    // Transferência: as duas pontas voltam juntas. A criada pelo sistema some;
    // a que veio do extrato volta para pendente.
    if (resolution === "transfer") {
      const other = allItems.find((t) => t.id === tx.transferId);
      const otherAccount = accounts.find((a) => a.id === other?.bankAccountId);
      if (other && isLocked(other, otherAccount)) {
        toast.error(
          `A outra ponta está no período fechado de ${otherAccount?.name}. Reabra o período antes.`,
        );
        return;
      }
      const sides = other ? [tx, other] : [tx];
      try {
        await reconciliationSessionService.commitItems(
          companyId,
          sides
            .filter((s) => s.origin !== "transfer")
            .map((s) => ({
              id: s.id,
              status: "unmatched" as const,
              resolution: undefined,
              transferId: undefined,
              transferAccountId: undefined,
              confidence: undefined,
              ruleId: undefined,
            })),
          sides.filter((s) => s.origin === "transfer").map((s) => s.id),
        );
        toast.success("Transferência desfeita");
      } catch (error) {
        console.error(error);
        toast.error(friendlyError(error, "Erro ao desfazer a transferência"));
      }
      return;
    }

    try {
      if (resolution === "launched" && tx.matchedTransactionId) {
        await transactionService.delete(
          tx.matchedTransactionId,
          actor,
          companyId,
        );
        // Rendimento e IR não vieram do extrato: sem o lançamento, a linha não existe.
        if (tx.origin === "yield" || tx.origin === "tax") {
          await reconciliationSessionService.commitItems(
            companyId,
            [],
            [tx.id],
          );
          toast.success(
            tx.origin === "yield"
              ? "Rendimento excluído"
              : "IR retido excluído",
          );
          return;
        }
      } else {
        // Estorna antes de soltar: se o estorno falhar, a linha segue conciliada.
        if (resolution === "settled") {
          const previous =
            tx.previousStatuses ??
            (tx.previousStatus && tx.matchedTransactionId
              ? { [tx.matchedTransactionId]: tx.previousStatus }
              : {});
          for (const [id, status] of Object.entries(previous)) {
            await transactionService.updateStatus(id, status, actor, companyId);
          }
        }
        const unreconcileActor = {
          companyId,
          userId: user.uid,
          userEmail: user.email,
        };
        await Promise.all(
          matchedIds.map((matchedId) =>
            transactionService.unreconcile(matchedId, unreconcileActor),
          ),
        );
      }

      await updateStatusAndSync(tx.id, "unmatched", {
        matchedTransactionId: undefined,
        matchedTransactionIds: undefined,
        matchedDetails: undefined,
        matchedBundleDetails: undefined,
        confidence: undefined,
        ruleId: undefined,
        ignoreReason: undefined,
        resolution: undefined,
        previousStatus: undefined,
        previousStatuses: undefined,
        // Sugestão aceita e depois desfeita conta como erro do motor.
        ...(tx.status === "matched" &&
        (tx.feedback === "accepted" || tx.feedback === "changed")
          ? { feedback: "undone" as const }
          : {}),
      });
      if (tx.status === "ignored") toast.success("Linha voltou para pendente");
      else if (resolution === "launched")
        toast.success("Conciliação desfeita e lançamento excluído");
      else if (resolution === "settled")
        toast.success("Conciliação desfeita e baixa estornada");
      else
        toast.success("Conciliação desfeita", {
          description: tx.matchedDetails
            ? `“${tx.matchedDetails.description}” continua pago no sistema.`
            : undefined,
        });
    } catch (error) {
      console.error(error);
      toast.error(friendlyError(error, "Erro ao desfazer conciliação"));
    }
  };

  const handleAction: ActionHandler = async (id, action, arg) => {
    if (!canManageReconciliation || !user || !companyId) return;
    const tx = transactions.find((t) => t.id === id);
    if (!tx || rowStateFor(tx) !== "editable") return;
    // O estado no momento do clique: dois cliques seguidos não fazem duas baixas.
    if (useReconciliationStore.getState().lineStages.has(id)) return;
    const retry = {
      label: "Tentar de novo",
      onClick: () => void handleAction(id, action, arg),
    };

    if (action === "confirm") {
      // Vários títulos em aberto: lote. O que baixou fica, e só o que falhou se refaz.
      const { titles, items } = suggestedTitles(tx, arg);
      if (
        (!tx.ruleId || arg) &&
        items.length > 1 &&
        titles.some(isOpenTitle) &&
        canSettleFor(tx)
      ) {
        startSettleRun(
          tx,
          items,
          feedbackFor(
            tx,
            titles.map((t) => t.id),
          ),
        );
        return;
      }
      await withLine(id, "Confirmando…", async () => {
        try {
          await confirmLine(tx, arg);
          toast.success("Conciliação confirmada");
        } catch (error) {
          console.error(error);
          toast.error(friendlyError(error, "Erro ao confirmar conciliação"), {
            action: retry,
          });
        }
      });
    } else if (action === "ignore") {
      await withLine(id, "Ignorando…", async () => {
        try {
          await updateStatusAndSync(id, "ignored", {
            ignoreReason: (arg ?? "other") as BankTransaction["ignoreReason"],
            ruleId: undefined,
          });
          toast.success("Linha ignorada", { action: undoIgnore([tx]) });
        } catch (error) {
          console.error(error);
          toast.error(friendlyError(error, "Erro ao ignorar lançamento"), {
            action: retry,
          });
        }
      });
    } else if (action === "ignoreAlways") {
      await withLine(id, "Criando regra…", () => ignoreAlways(tx));
    } else if (action === "transfer" && arg) {
      await withLine(id, "Transferindo…", async () => {
        try {
          const to = await transferLine(tx, arg);
          const canRule =
            canManageReconciliationRules &&
            rulePattern(tx.description).length >= 3;
          toast.success(
            `Transferência ${tx.amount < 0 ? "para" : "de"} ${to.name}`,
            {
              description: canRule
                ? "Quer a mesma sugestão nas próximas linhas iguais?"
                : undefined,
              action: canRule
                ? {
                    label: "Sempre sugerir",
                    onClick: () => transferAlways(tx, to.id),
                  }
                : undefined,
            },
          );
        } catch (error) {
          console.error(error);
          toast.error(friendlyError(error, "Erro ao transferir"), {
            action: retry,
          });
        }
      });
    } else if (action === "create") {
      abrirPainel(() => setLaunchingTx(tx));
    } else if (action === "settle") {
      abrirPainel(() => setSettlingTx(tx));
    } else if (action === "unreconcile") {
      // Excluir lançamento ou estornar baixa pede confirmação; o resto é barato.
      if (
        tx.status === "matched" &&
        (tx.resolution === "launched" || tx.resolution === "settled")
      ) {
        setUndoTx(tx);
      } else {
        await withLine(id, "Desfazendo…", () => undoLine(tx));
      }
    }
  };

  const handleCreateSubmit = async (data: TransactionFormData) => {
    if (!canManageReconciliation || !companyId || !user || !selectedBankTx)
      return;

    try {
      const ref = await transactionService.create(
        data,
        { uid: user.uid, email: user.email },
        companyId,
      );

      const matchedId = "id" in ref ? ref.id : undefined;
      if (matchedId) await reconcileAll([matchedId], selectedBankTx);

      await updateStatusAndSync(selectedBankTx.id, "matched", {
        matchedTransactionId: matchedId,
        matchedDetails: {
          id: matchedId,
          type: data.type,
          status: "paid",
          description: data.description,
          supplierOrClient: data.supplierOrClient,
          amount: data.amount,
          dueDate: data.dueDate,
          paymentDate: data.paymentDate,
        } as Transaction,
        confidence: 100,
        resolution: "launched",
      });

      toast.success("Lançamento criado e conciliado");
      setCreateModalOpen(false);
      setSelectedBankTx(null);
    } catch (error) {
      console.error(error);
      toast.error(friendlyError(error, "Erro ao criar transação"));
    }
  };

  /**
   * Baixa um título com a data e o valor do extrato. Relê antes de gravar, nesta
   * e em cada nova tentativa: a sugestão pode ser de antes de alguém baixar o
   * título em outra tela, e uma baixa cuja resposta se perdeu já está gravada.
   */
  const settleTitle = async (
    { tx: title, settlement }: SettleItem,
    settling: Settling,
  ) => {
    const [now] = await transactionService.getByIds([title.id]);
    if (!now) throw userError(`“${title.description}” foi excluído.`);
    if (now.reconciled)
      throw userError(
        `“${title.description}” já está conciliado com outra linha.`,
      );
    const before = settling.before.get(title.id) ?? now;
    settling.before.set(title.id, before);
    if (isOpenTitle(now)) {
      const result = await transactionService.settle(
        title.id,
        settlement,
        actor!,
        companyId!,
      );
      settling.budgetExceeded ||= result.budgetExceeded;
      settling.settled.push(before);
    } else if (isOpenTitle(before)) {
      settling.settled.push(before);
    }
  };

  /** Concilia a linha com todos os títulos. Título que já estava pago só concilia. */
  const finishSettlement = async (
    line: BankTransaction,
    items: SettleItem[],
    settling: Settling,
    extra: Partial<BankTransaction>,
  ) => {
    const { before, settled } = settling;
    const ids = items.map((i) => i.tx.id);
    await reconcileAll(ids, line);
    const titles = items.map(({ tx: title, settlement }) => {
      const was = before.get(title.id)!;
      return settled.includes(was)
        ? {
            ...was,
            status: "paid" as const,
            paymentDate: settlement.paymentDate,
            finalAmount: settlement.finalAmount,
          }
        : was;
    });
    await updateStatusAndSync(line.id, "matched", {
      ...(titles.length === 1
        ? {
            matchedTransactionId: titles[0].id,
            matchedDetails: titles[0],
            matchedTransactionIds: undefined,
            matchedBundleDetails: undefined,
          }
        : {
            matchedTransactionId: undefined,
            matchedDetails: undefined,
            matchedTransactionIds: ids,
            matchedBundleDetails: titles,
          }),
      confidence: 100,
      ruleId: undefined,
      resolution: settled.length > 0 ? "settled" : undefined,
      previousStatuses:
        settled.length > 0
          ? Object.fromEntries(settled.map((t) => [t.id, t.status]))
          : undefined,
      ...extra,
    });
    await queryClient.invalidateQueries({ queryKey: ["settle-candidates"] });
  };

  /** Estorna as baixas feitas. Se uma falhar, ela continua na lista para refazer. */
  const rollbackSettled = async (settling: Settling) => {
    const failures: unknown[] = [];
    for (const title of [...settling.settled]) {
      try {
        await transactionService.unreconcile(title.id, {
          companyId: companyId!,
          userId: user!.uid,
          userEmail: user!.email,
        });
        await transactionService.updateStatus(
          title.id,
          title.status,
          actor!,
          companyId!,
        );
        settling.settled.splice(settling.settled.indexOf(title), 1);
      } catch (error) {
        console.error(error);
        failures.push(error);
      }
    }
    if (failures.length > 0)
      throw userError(
        `${plural(failures.length, "baixa não foi estornada", "baixas não foram estornadas")}. Tente de novo.`,
      );
  };

  /**
   * Baixa e concilia uma linha como uma unidade, para o lote de linhas: se algo
   * falha, a linha volta ao que era e a nova tentativa a refaz inteira.
   */
  const settleAndReconcile = async (
    line: BankTransaction,
    items: SettleItem[],
    extra: Partial<BankTransaction> = {},
  ) => {
    if (!actor || !user || !companyId) throw userError("Sessão expirada.");
    const settling = newSettling();
    try {
      // Uma por vez: as baixas disputam o mesmo razão do centro de custo.
      for (const [i, item] of items.entries()) {
        setLineStage(
          line.id,
          items.length > 1
            ? `Baixando ${i + 1} de ${items.length}…`
            : "Baixando…",
        );
        await settleTitle(item, settling);
      }
      setLineStage(line.id, "Conciliando…");
      await finishSettlement(line, items, settling, extra);
    } catch (error) {
      const hadSettled = settling.settled.length > 0;
      setLineStage(line.id, "Estornando…");
      await rollbackSettled(settling).catch(console.error);
      if (!hadSettled) throw error;
      console.error(error);
      throw userError(
        `${friendlyError(error, "A baixa falhou.")} As baixas feitas antes do erro foram estornadas.`,
      );
    }
  };

  const BUDGET_NOTE =
    "A baixa caiu num exercício sem orçamento suficiente; o gestor foi avisado.";

  /**
   * Baixa vários títulos de uma linha, um a um. O que falha não desfaz o resto:
   * refaz-se só aquele título, ou desiste-se e estorna-se tudo. A linha fica
   * travada até uma das duas coisas, para não ser conciliada pela metade.
   */
  const startSettleRun = (
    line: BankTransaction,
    items: SettleItem[],
    extra: Partial<BankTransaction>,
  ) => {
    if (!actor || !user || !companyId) {
      toast.error("Sessão expirada.");
      return;
    }
    const settling = newSettling();
    setLineStage(line.id, "Baixando…");
    void startBatchRun<SettleItem>({
      key: `settle:${line.id}`,
      title: `Baixando ${plural(items.length, "título", "títulos")} do extrato`,
      items,
      id: (item) => item.tx.id,
      label: titleLabel,
      fallback: "Erro ao baixar o título",
      work: async ([item]) => {
        setLineStage(
          line.id,
          `Baixando ${items.indexOf(item) + 1} de ${items.length}…`,
        );
        await settleTitle(item, settling);
      },
      finish: {
        label: "Conciliando a linha do extrato",
        run: async () => {
          setLineStage(line.id, "Conciliando…");
          await finishSettlement(line, items, settling, extra);
        },
      },
      onRound: async ({ complete }) => {
        if (!complete) {
          setLineStage(line.id, "Baixa incompleta");
          return;
        }
        await learnFromLine(
          line,
          items.map((i) => i.tx),
        );
        setLineStage(line.id, null);
        toast.success(
          items.length === 1
            ? "Título baixado e conciliado"
            : `${items.length} títulos baixados e conciliados`,
          {
            description: settling.budgetExceeded ? BUDGET_NOTE : undefined,
          },
        );
      },
      dismiss: {
        label: () =>
          settling.settled.length > 0
            ? `Estornar ${plural(settling.settled.length, "baixa", "baixas")}`
            : undefined,
        run: async () => {
          setLineStage(line.id, "Estornando…");
          try {
            await rollbackSettled(settling);
            setLineStage(line.id, null);
            void queryClient.invalidateQueries({
              queryKey: ["settle-candidates"],
            });
          } catch (error) {
            setLineStage(line.id, "Baixa incompleta");
            throw error;
          }
        },
      },
    });
  };

  const handleSettle = (items: SettleItem[]) => {
    if (!settlingTx) return;
    startSettleRun(
      settlingTx,
      items,
      feedbackFor(
        settlingTx,
        items.map((i) => i.tx.id),
      ),
    );
  };

  const triggerAutoMatch = async () => {
    if (!canManageReconciliation || !companyId || !user) return;
    const open = lines.filter((t) => rowStateFor(t) === "editable");
    if (open.length === 0) {
      toast.info("Nenhuma linha aberta para buscar correspondência.");
      return;
    }
    setIsMatching(true);
    setMatchPhase("Lendo os títulos do sistema…");
    try {
      const dates = open.map((t) => new Date(t.date).getTime());
      const first = new Date(Math.min(...dates));
      const last = new Date(Math.max(...dates));
      const own = onlyOwnPayables ? { createdBy: user.uid } : {};
      const [paid, openPayables, openReceivables, entities] = await Promise.all(
        [
          // Pago casa pela data da baixa: conta vencida em setembro e paga em
          // outubro aparece no extrato de outubro.
          transactionService.getByPaymentDate({
            companyId,
            statuses: ["paid", "received"],
            startDate: subDays(first, 10),
            endDate: addDays(last, 10),
            ...own,
          }),
          // Em aberto só entra para quem pode dar a baixa ao confirmar.
          // ponytail: fila de aprovadas inteira, sem janela; ela é curta.
          canPayPayables
            ? transactionService.getAll({
                companyId,
                type: "payable",
                statuses: PAYABLE_STATUSES,
                ...own,
              })
            : [],
          canEditReceivables
            ? transactionService.getAll({
                companyId,
                type: "receivable",
                statuses: RECEIVABLE_STATUSES,
                startDate: subDays(first, 90),
                endDate: addDays(last, 30),
              })
            : [],
          entityService.getAll(companyId),
        ],
      );

      setMatchPhase(`Cruzando ${plural(open.length, "linha", "linhas")}…`);
      // O cruzamento trava a tela: a etapa precisa ser pintada antes.
      await new Promise((resolve) => setTimeout(resolve));
      const processed = matchStatement(
        open,
        [...paid, ...openPayables, ...openReceivables],
        entities,
      );

      // Título vence regra: a linha que achou título larga a sugestão da regra.
      // O que sobrou pendente passa pelas regras.
      const withRules = applyRules(
        processed.map((tx, i) =>
          tx !== open[i] &&
          tx.ruleId &&
          (tx.matchedTransactionId || tx.matchedTransactionIds?.length)
            ? { ...tx, ruleId: undefined }
            : tx,
        ),
        rules,
      );

      // Only the entries the matcher actually touched need to be persisted —
      // runAutoReconciliation keeps the same object reference for anything
      // it skipped (already matched/ignored), so a reference check is a cheap diff.
      const changed = withRules.filter((tx, i) => tx !== open[i]);
      const changedById = new Map(changed.map((tx) => [tx.id, tx]));
      setTransactions(allItems.map((t) => changedById.get(t.id) ?? t));
      if (changed.length > 0) {
        setMatchPhase(
          `Salvando ${plural(changed.length, "sugestão", "sugestões")}…`,
        );
        await reconciliationSessionService.bulkUpdateItems(
          companyId,
          changed.map((tx) => ({ id: tx.id, data: tx })),
        );
      }

      // Sugestão forte já vem marcada: confirmar é um clique, mas é de alguém.
      const strong = changed.filter(
        (t) =>
          t.status === "potential_match" &&
          !t.ruleId &&
          (t.confidence ?? 0) >= 90,
      );
      if (strong.length > 0) {
        setSelected((prev) => new Set([...prev, ...strong.map((t) => t.id)]));
      }
      const byRule = changed.filter(
        (t) => t.status === "potential_match" && t.ruleId,
      ).length;
      const toReview =
        changed.filter((t) => t.status === "potential_match").length -
        strong.length -
        byRule;
      toast.success(
        changed.length === 0
          ? "Nenhuma correspondência nova encontrada."
          : strong.length > 0
            ? `${plural(strong.length, "sugestão forte já selecionada", "sugestões fortes já selecionadas")} para confirmar`
            : `${plural(toReview, "sugestão", "sugestões")} para revisar`,
        {
          description:
            [
              strong.length > 0 && toReview > 0
                ? `${plural(toReview, "outra sugestão", "outras sugestões")} para revisar.`
                : null,
              byRule > 0
                ? `${plural(byRule, "linha sugerida", "linhas sugeridas")} por regra.`
                : null,
            ]
              .filter(Boolean)
              .join(" ") || undefined,
        },
      );
    } catch (e) {
      console.error(e);
      toast.error("Erro ao buscar dados do sistema.");
    } finally {
      setIsMatching(false);
    }
  };

  const handleClearSession = async () => {
    if (!canManageReconciliation || !companyId || !account || !user) return;
    setClearPhase("Lendo as linhas…");
    try {
      // Solta antes de apagar: se parar no meio, refazer solta de novo (sem
      // efeito no que já saiu) e as linhas continuam lá para tentar.
      const release = clearRelease(account, accounts, allItems);
      let released = 0;
      await Promise.all(
        release.titleIds.map(async (id) => {
          await transactionService.unreconcile(id, {
            companyId,
            userId: user!.uid,
            userEmail: user!.email,
          });
          setClearPhase(
            `Soltando ${++released} de ${release.titleIds.length} títulos…`,
          );
        }),
      );
      if (release.updates.length || release.deletes.length) {
        await reconciliationSessionService.commitItems(
          companyId,
          release.updates,
          release.deletes,
        );
      }
      await reconciliationSessionService.clearSession(
        companyId,
        account.id,
        (written, total) => setClearPhase(`Removendo ${written} de ${total}…`),
      );
      toast.success("Linhas do extrato removidas");
    } catch (error) {
      console.error(error);
      // Refazer lê de novo o que sobrou: o que já saiu não volta.
      toast.error(friendlyError(error, "Erro ao limpar o extrato"), {
        duration: 10_000,
        action: {
          label: "Tentar de novo",
          onClick: () => void handleClearSession(),
        },
      });
    }
  };

  const assignLegacy = () => {
    if (!companyId || !account) return;
    const name = account.name;
    void writeLines(
      "reconciliation-assign-legacy",
      `Atribuindo linhas a ${name}`,
      legacyItems,
      () => ({ bankAccountId: account.id }),
      "Erro ao atribuir esta linha",
      ({ done, complete }) => {
        if (complete)
          toast.success(
            `${plural(done.length, "linha atribuída", "linhas atribuídas")} a ${name}`,
          );
      },
    );
  };

  const refreshAccounts = () =>
    queryClient.invalidateQueries({ queryKey: ["bank-accounts"] });

  const handleStatementBalance = async (balance: number, date: Date) => {
    if (!account) return;
    try {
      await bankAccountService.setStatementBalance(account.id, balance, date);
      await refreshAccounts();
    } catch (error) {
      toast.error(friendlyError(error, "Erro ao salvar o saldo"));
      throw error;
    }
  };

  // O banco mudou o saldo do dia já fechado (prévia → definitiva): só quando
  // falta diferença a explicar e há a aplicação automática do outro lado.
  const sweep = activeAccounts.find(
    (a) => isSweep(a) && a.linkedAccountId === account?.id,
  );
  const revision =
    account && sweep && summary?.projectedDifference
      ? closingRevision(account, allItems)
      : null;
  const applyRevision = async () => {
    if (!account || !sweep || !revision || !companyId) return;
    try {
      const { line } = revision;
      const sweepClosing = lastClosing(sweep);
      if (sweepClosing && isLocked(line, sweep)) {
        throw userError(
          `${sweep.name} está fechada até ${format(sweepClosing.through, "dd/MM/yyyy")}. Reabra o período para lançar a correção.`,
        );
      }
      const { origin, other } = transferPair(line, account, sweep, allItems);
      await reconciliationSessionService.commitItems(companyId, [
        { ...line, ...origin },
        other,
      ]);
      toast.success("Correção do banco lançada");
    } catch (error) {
      console.error(error);
      toast.error(friendlyError(error, "Erro ao lançar a correção"));
    }
  };

  /** Linha criada pelo sistema, lançada e conciliada; sem o lançamento, some. */
  const launchSystemLine = async (
    line: BankTransaction,
    template: LaunchTemplate,
  ) => {
    await reconciliationSessionService.commitItems(companyId!, [line]);
    try {
      return await launchAndReconcile(line, template);
    } catch (error) {
      // Sem o lançamento a linha só travaria o fechamento como pendente.
      await reconciliationSessionService
        .commitItems(companyId!, [], [line.id])
        .catch(() => {});
      throw error;
    }
  };

  /**
   * Aplicação: a diferença para o saldo bruto vira receita de rendimento,
   * lançada e conciliada numa linha própria no dia do saldo, e a prova zera.
   * Com resgates no período, o rendimento é bruto e o IR/IOF retido sai como
   * despesa na mesma data: os dois juntos dão a diferença.
   */
  const recognizeYield = async (amount: number, date: Date, tax: number) => {
    if (!account || !companyId || !actor) return;
    const root = costCenters.find(
      (cc) => !cc.parentId || cc.parentId === "none",
    );
    if (!root)
      throw new Error("Cadastre o centro de custo raiz para lançar receitas.");
    const line = yieldLine(account, amount, date);
    if (missingAccount(line, account.yieldAccountId)) {
      throw new Error(
        `Receitas de ${date.getFullYear()} precisam de conta contábil. Escolha a conta do rendimento no cadastro de ${account.name}.`,
      );
    }
    const tLine = tax > 0 ? taxLine(account, tax, date) : null;
    if (tLine && !account.taxCostCenterId) {
      throw new Error(
        `Escolha o centro de custo do IR retido no cadastro de ${account.name}.`,
      );
    }
    if (tLine && missingAccount(tLine, account.taxAccountId)) {
      throw new Error(
        `Despesas de ${date.getFullYear()} precisam de conta contábil. Escolha a conta do IR retido no cadastro de ${account.name}.`,
      );
    }
    const label = `${account.name} até ${format(date, "dd/MM/yyyy")}`;
    const supplier = account.bankName || account.name;
    const taxId = tLine
      ? await launchSystemLine(tLine, {
          description: `IR/IOF retido ${label}`,
          supplierOrClient: supplier,
          costCenterId: account.taxCostCenterId!,
          accountId: account.taxAccountId,
        })
      : null;
    try {
      await launchSystemLine(line, {
        description: `Rendimento ${label}`,
        supplierOrClient: supplier,
        costCenterId: root.id,
        accountId: account.yieldAccountId,
      });
    } catch (error) {
      // IR sem o rendimento deixaria a prova torta: volta os dois.
      if (taxId && tLine) {
        await transactionService
          .delete(taxId, actor, companyId)
          .catch(() => {});
        await reconciliationSessionService
          .commitItems(companyId, [], [tLine.id])
          .catch(() => {});
      }
      throw error;
    }
  };

  const handleClosePeriod = async () => {
    if (!account || !summary?.statementDate || !actor) return;
    const amount = yieldToRecognize(account, summary, closeTax);
    if (!amount && !summary.canClose) return;
    try {
      if (amount > 0) {
        setClosePhase(
          closeTax > 0 ? "Lançando rendimento e IR…" : "Lançando o rendimento…",
        );
        await recognizeYield(amount, summary.statementDate, closeTax);
      }
      setClosePhase("Registrando o fechamento…");
      await bankAccountService.close(
        account,
        summary.statementDate,
        // Com o rendimento lançado, o sistema chega ao saldo do banco.
        amount > 0 ? summary.statementBalance! : summary.bookBalance,
        actor,
      );
      await refreshAccounts();
      toast.success(
        `${account.name} conciliada até ${format(summary.statementDate, "dd/MM/yyyy")}`,
      );
    } catch (error) {
      toast.error(friendlyError(error, "Erro ao fechar o período"));
      // O diálogo fica aberto para tentar de novo. O rendimento já lançado sai
      // do saldo a reconhecer, então a nova tentativa não lança duas vezes.
      throw error;
    }
  };

  const handleReopen = async () => {
    if (!account || !actor) return;
    try {
      // A correção valia contra este fechamento: sem ele, as linhas do dia
      // voltam a contar e ela somaria de novo.
      const last = lastClosing(account);
      const stale =
        last &&
        allItems.find((tx) => tx.id === closingRevisionId(account, last));
      const mirror = stale && allItems.find((tx) => tx.id === stale.transferId);
      if (
        mirror &&
        isLocked(
          mirror,
          accounts.find((a) => a.id === mirror.bankAccountId),
        )
      ) {
        throw userError(
          "A correção do banco deste fechamento está num período fechado da aplicação automática. Reabra a aplicação antes.",
        );
      }
      await bankAccountService.reopenLast(account, actor);
      if (stale) {
        await reconciliationSessionService.commitItems(
          companyId!,
          [],
          [stale.id, ...(mirror ? [mirror.id] : [])],
        );
      }
      await refreshAccounts();
      toast.success("Período reaberto");
    } catch (error) {
      toast.error(friendlyError(error, "Erro ao reabrir o período"));
    }
  };

  // ── Teclado ────────────────────────────────────────────────────────────────
  // Mesmo mapa das listas de contas: j/k andam, x seleciona, Enter faz a ação
  // principal, i abre as outras, 1-5 trocam de aba, / busca.
  const primaryAction = (tx: BankTransaction): ReconciliationAction | null =>
    tx.status === "potential_match"
      ? "confirm"
      : tx.status !== "unmatched"
        ? null
        : canSettleFor(tx)
          ? "settle"
          : canLaunchFor(tx)
            ? "create"
            : null;

  const moveActive = (delta: number) => {
    const list = navigable;
    if (list.length === 0) return;
    const index = list.findIndex((t) => t.id === activeId);
    const next =
      list[
        index < 0
          ? delta > 0
            ? 0
            : list.length - 1
          : Math.min(list.length - 1, Math.max(0, index + delta))
      ];
    setActiveId(next.id);
  };

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (
        target.closest("input, textarea, select, [contenteditable='true']") ||
        target.closest("[role='dialog'], [role='menu']")
      ) {
        return;
      }
      const active = navigable.find((t) => t.id === activeId);
      const onRow = target.hasAttribute("data-row-id");
      // Setas só com o foco numa linha, para não roubar a rolagem da página.
      const arrow =
        (e.key === "ArrowDown" || e.key === "ArrowUp") &&
        !!target.closest("[data-row-id]");

      if (e.key === "j" || e.key === "k" || arrow) {
        e.preventDefault();
        moveActive(e.key === "j" || e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (/^[1-4]$/.test(e.key)) {
        setTab(TABS[Number(e.key) - 1].id);
      } else if ((e.key === "[" || e.key === "]") && account) {
        const n = orderedAccounts.length;
        const i = orderedAccounts.findIndex((a) => a.id === account.id);
        if (n > 1)
          selectAccount(
            orderedAccounts[(i + (e.key === "]" ? 1 : -1) + n) % n].id,
          );
      } else if ((e.key === "x" || e.key === "X") && active) {
        if (!selectableFor(active)) return;
        const next = new Set(selected);
        if (next.has(active.id)) next.delete(active.id);
        else next.add(active.id);
        setSelected(next);
      } else if (e.key === "Enter" && active && onRow) {
        // Enter num botão da linha é do botão; só a linha inteira dispara a principal.
        const action = primaryAction(active);
        if (action && rowStateFor(active) === "editable") {
          e.preventDefault();
          handleAction(active.id, action);
        }
      } else if (e.key === "i" && active && selectableFor(active)) {
        setMenuOpenId(active.id);
      } else if (e.key === "Escape") {
        setSelected(new Set());
      }
    };
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  // Linha tratada sai da aba filtrada, ou o dia dela recolhe: o cursor fica na
  // mesma posição (a próxima linha aberta) em vez de voltar ao topo. Trocar de
  // aba, de conta ou buscar zera a posição.
  useEffect(() => {
    activeIndex.current = -1;
  }, [tab, searchTerm, account?.id]);
  useEffect(() => {
    const i = navigable.findIndex((t) => t.id === activeId);
    if (i >= 0) {
      activeIndex.current = i;
    } else if (activeId && activeIndex.current >= 0) {
      const next =
        navigable[Math.min(activeIndex.current, navigable.length - 1)];
      setActiveId(next?.id ?? null);
    }
  }, [navigable, activeId]);
  useEffect(() => {
    if (!activeId) return;
    const el = document.querySelector<HTMLElement>(
      `[data-row-id="${CSS.escape(activeId)}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
    // Não tira o foco de um checkbox ou botão da própria linha.
    if (el && !el.contains(document.activeElement)) {
      el.focus({ preventScroll: true });
    }
  }, [activeId]);

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <Titulo>Conciliação Bancária</Titulo>
        {/* Com várias contas, a faixa de contas diz qual está aberta. */}
        {account && activeAccounts.length === 1 && (
          <p className="text-sm text-muted-foreground">{account.name}</p>
        )}
      </div>
      {account && (
        <div className="flex flex-wrap items-center gap-2">
          {/* Aplicação não tem extrato nem título: o movimento vem da conta corrente. */}
          {canManageReconciliation &&
            transactions.length > 0 &&
            !investment && (
              <>
                <UploadStatement
                  account={account}
                  accounts={accounts}
                  onAccountDetected={selectAccount}
                  variant="button"
                  primary={periodDone}
                />
                {/* Secundário: o primário da tela é fechar o período. */}
                <Button
                  variant="outline"
                  className="h-11 md:h-9 px-4"
                  onClick={triggerAutoMatch}
                  disabled={isMatching}
                  aria-label="Buscar correspondências"
                >
                  {isMatching ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">
                    Buscar correspondências
                  </span>
                </Button>
              </>
            )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon-lg"
                aria-label="Mais opções da conciliação"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem
                onSelect={() => abrirPainel(() => setRulesOpen(true))}
              >
                <ListChecks className="h-4 w-4" />
                Regras de conciliação
                {rules.length > 0 && ` (${rules.length})`}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAccuracyOpen(true)}>
                <Target className="h-4 w-4" />
                Acerto das sugestões
              </DropdownMenuItem>
              {closing && canManageBankAccounts && (
                <DropdownMenuItem onSelect={() => setReopenConfirmOpen(true)}>
                  <Undo2 className="h-4 w-4" />
                  Reabrir período até {format(closing.through, "dd/MM/yyyy")}
                </DropdownMenuItem>
              )}
              {canManageReconciliation &&
                transactions.length > 0 &&
                !investment && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => setClearConfirmOpen(true)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Limpar extrato desta conta
                    </DropdownMenuItem>
                  </>
                )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );

  // Access guard — wait for the company/role to resolve before deciding
  if (!isCompanyLoading && selectedCompany && !canViewReconciliation) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <p className="text-sm text-muted-foreground">
          Você não tem permissão para acessar a conciliação bancária.
        </p>
      </div>
    );
  }

  if ((isStoreLoading && allItems.length === 0) || isAccountsLoading) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Skeleton className="h-[76px] w-full" />
        <div className="rounded-card border bg-card divide-y">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 flex-1 max-w-sm" />
              <Skeleton className="h-4 w-24 ml-auto" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Sem conta cadastrada não há o que conciliar.
  if (!account) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div className="rounded-card border bg-card px-6 py-12 text-center">
          <Landmark className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-3 font-medium">Cadastre a conta que vai conciliar</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            A conciliação é feita por conta: o saldo de abertura dela é o ponto
            de partida para conferir o extrato.
          </p>
          {canManageBankAccounts ? (
            <Button asChild className="mt-5">
              <Link href="/cadastros/contas-bancarias">
                <Plus className="h-4 w-4" />
                Cadastrar conta bancária
              </Link>
            </Button>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              Peça ao gestor financeiro para cadastrar as contas.
            </p>
          )}
        </div>
      </div>
    );
  }

  const stripYield = summary
    ? yieldToRecognize(account, summary, periodTax)
    : 0;
  // No diálogo vale o IR que o usuário confirmou.
  const pendingYield = summary
    ? yieldToRecognize(account, summary, closeTax)
    : 0;
  const taxEditable =
    investment &&
    !isSweep(account) &&
    periodRedemptions > 0 &&
    !account.taxExempt;
  const closeTaxBlocker =
    closeTax > 0 && pendingYield > 0 && !account.taxCostCenterId
      ? `Escolha o centro de custo do IR retido no cadastro de ${account.name} para lançar o imposto.`
      : !pendingYield && !summary?.canClose
        ? `Informe o IR/IOF da nota de resgate: o banco tem ${formatCurrency(Math.abs(summary?.projectedDifference ?? 0))} a menos que o sistema.`
        : null;
  const yieldChart = chartAccounts.find((a) => a.id === account.yieldAccountId);
  const yieldAccountName = yieldChart
    ? `${yieldChart.code} · ${yieldChart.name}`
    : undefined;

  const legacyBanner = canManageReconciliation && legacyItems.length > 0 && (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm dark:border-amber-900 dark:bg-amber-950/30">
      <p className="flex-1 min-w-[16rem] text-amber-900 dark:text-amber-200">
        {legacyItems.length === 1
          ? "1 linha foi importada antes das contas bancárias e não pertence a nenhuma conta."
          : `${legacyItems.length} linhas foram importadas antes das contas bancárias e não pertencem a nenhuma conta.`}
      </p>
      <Button size="sm" variant="outline" onClick={assignLegacy}>
        Atribuir a {account.name}
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {header}
      {activeAccounts.length > 1 && (
        <AccountStrip
          accounts={orderedAccounts}
          summaries={summaries}
          activeId={account.id}
          onSelect={selectAccount}
        />
      )}
      {legacyBanner}

      {summary && (
        <BalanceStrip
          account={account}
          summary={summary}
          canManage={canManageReconciliation}
          companyId={companyId!}
          yieldAmount={stripYield}
          taxAmount={periodTax}
          position={position}
          // Com IR no período também nasce despesa: precisa poder lançar as duas.
          canRecognizeYield={
            canCreateReceivables &&
            ((periodTax === 0 && !taxEditable) || canCreatePayables)
          }
          taxEditable={taxEditable}
          revision={revision}
          onApplyRevision={applyRevision}
          onSetStatementBalance={handleStatementBalance}
          onClose={() => {
            setCloseTax(periodTax);
            setCloseConfirmOpen(true);
          }}
          onShowPending={() => setTab("pending")}
        />
      )}

      {position && position.lots.length > 0 && (
        <InvestmentLots
          account={account}
          position={position}
          canEditRate={canManageReconciliation}
          onRateChange={async (lotId, rate) => {
            try {
              await reconciliationSessionService.updateItem(companyId!, lotId, {
                cdiPercent: rate,
              });
            } catch (error) {
              toast.error(friendlyError(error, "Erro ao salvar a taxa"));
              throw error;
            }
          }}
        />
      )}

      {transactions.length === 0 ? (
        investment ? (
          <div className="rounded-card border bg-card px-6 py-10 text-center">
            <p className="font-medium">Nenhuma aplicação ou resgate ainda</p>
            <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
              O movimento chega pela conta corrente: na linha do extrato, abra o
              menu de ações e escolha &ldquo;Para {account.name}&rdquo;. O
              rendimento aparece ao informar o saldo bruto acima.
            </p>
          </div>
        ) : canManageReconciliation ? (
          <UploadStatement
            account={account}
            accounts={accounts}
            onAccountDetected={selectAccount}
          />
        ) : (
          <p className="rounded-card border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
            Nenhum extrato importado para {account.name}.
          </p>
        )
      ) : (
        <section className="flex flex-col gap-4">
          {/* ── Abas por situação, como nas listas de contas ─────────────── */}
          <div
            role="tablist"
            aria-label="Situação das linhas"
            className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-control bg-muted p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            // Setas trocam de aba e levam o foco junto (padrão WAI-ARIA de abas).
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const i = TABS.findIndex((t) => t.id === tab);
              const next =
                TABS[
                  (i + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) %
                    TABS.length
                ];
              setTab(next.id);
              e.currentTarget
                .querySelector<HTMLElement>(`[data-tab="${next.id}"]`)
                ?.focus();
            }}
          >
            {TABS.map((t, i) => {
              const selectedTab = t.id === tab;
              return (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  data-tab={t.id}
                  aria-selected={selectedTab}
                  aria-controls="reconciliation-panel"
                  tabIndex={selectedTab ? 0 : -1}
                  title={`${t.label} (${i + 1})`}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex h-8 shrink-0 items-center gap-1.5 rounded-[calc(var(--r-control)-4px)] px-3.5 text-sm font-medium outline-none transition-colors active:duration-0 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selectedTab
                      ? "bg-card text-foreground shadow-sm dark:bg-input/30"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.label}
                  <span className="rounded-chip bg-foreground/[0.06] px-1.5 text-[11px] tabular-nums text-muted-foreground">
                    {tabCounts[t.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            id="reconciliation-panel"
            role="tabpanel"
            aria-label={TABS.find((t) => t.id === tab)?.label}
            className="overflow-hidden rounded-card border bg-card"
          >
            <div className="flex flex-col gap-3 border-b p-4">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1 md:max-w-[320px]">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={searchRef}
                    placeholder="Buscar descrição ou valor (/)"
                    aria-label="Buscar no extrato"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setSearchTerm("");
                        e.currentTarget.blur();
                      }
                    }}
                    className="h-11 md:h-9 rounded-field pl-9 pr-8"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                      aria-label="Limpar busca"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <span className="ml-auto hidden text-xs text-muted-foreground tabular-nums md:inline">
                  {filteredTransactions.length} de{" "}
                  {plural(lines.length, "linha", "linhas")}
                </span>
                {pastCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={showPast}
                    onClick={() => setShowPast((v) => !v)}
                    className={cn(
                      "h-10 shrink-0 text-xs text-muted-foreground",
                      showPast && "bg-muted text-foreground",
                    )}
                  >
                    {/* Rótulo fixo: o estado vai no aria-pressed e no fundo. */}
                    <History className="h-3.5 w-3.5" />
                    Períodos anteriores ({pastCount})
                  </Button>
                )}
              </div>

              {/* Lote: confirmar as sugestões selecionadas, ignorar qualquer linha. */}
              {canManageReconciliation &&
                (selection.length > 0 || visibleSuggestions.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
                    <span className="tabular-nums">
                      {selection.length > 0
                        ? plural(
                            selection.length,
                            "linha selecionada",
                            "linhas selecionadas",
                          )
                        : `${plural(visibleSuggestions.length, "sugestão", "sugestões")} para confirmar`}
                    </span>
                    <div className="ml-auto flex flex-wrap gap-2">
                      {selection.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8"
                          onClick={() => setSelected(new Set())}
                          disabled={bulkConfirming}
                        >
                          Limpar seleção
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8"
                          onClick={() =>
                            setSelected(
                              new Set(visibleSuggestions.map((t) => t.id)),
                            )
                          }
                        >
                          Selecionar sugestões
                        </Button>
                      )}
                      {selection.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8"
                              disabled={bulkConfirming}
                            >
                              <MinusCircle className="h-3.5 w-3.5" />
                              Ignorar {selection.length}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-60">
                            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                              Motivo
                            </DropdownMenuLabel>
                            {IGNORE_REASONS.map((r) => (
                              <DropdownMenuItem
                                key={r.value}
                                onSelect={() =>
                                  ignoreSelected(selection, r.value)
                                }
                              >
                                {r.label}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      <Button
                        size="sm"
                        className="h-8"
                        disabled={
                          confirmSelection.length === 0 || bulkConfirming
                        }
                        onClick={() => confirmSelected(confirmSelection)}
                      >
                        {bulkConfirming ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        Confirmar
                        {confirmSelection.length > 0 &&
                          ` ${confirmSelection.length}`}
                      </Button>
                    </div>
                  </div>
                )}
            </div>

            {/* Desktop table */}
            <div className="relative hidden md:block" aria-busy={isMatching}>
              {isMatching && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/70">
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 rounded-control border bg-card px-4 py-2 text-sm font-medium"
                  >
                    <Loader2 className="h-4 w-4 animate-spin text-link" />
                    {matchPhase}
                  </div>
                </div>
              )}
              <ReconciliationTable
                transactions={filteredTransactions}
                days={dayGroups}
                collapsedDays={collapsedDays}
                onToggleDay={toggleDay}
                showEmptyDays={unfiltered}
                onAction={handleAction}
                rowState={rowStateFor}
                lineProgress={lineProgress}
                canSettle={canSettleFor}
                canLaunch={canLaunchFor}
                canRule={canManageReconciliationRules}
                ruleFor={ruleFor}
                accountName={accountName}
                transferTargets={transferTargets}
                isSelectable={selectableFor}
                selected={selected}
                onSelectedChange={
                  canManageReconciliation ? setSelected : undefined
                }
                activeId={noPainel ?? activeId}
                onActiveChange={setActiveId}
                menuOpenId={menuOpenId}
                onMenuOpenChange={setMenuOpenId}
                onClearFilters={clearFilters}
                emptyState={periodDoneMessage}
              />
              {/* Só quando há o que tratar: com tudo travado, as teclas não fazem nada. */}
              {lines.some((t) => rowStateFor(t) === "editable") && (
                <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                  Teclado: <Kbd>j</Kbd> <Kbd>k</Kbd> navega · <Kbd>Enter</Kbd>{" "}
                  ação principal · <Kbd>i</Kbd> outras ações · <Kbd>x</Kbd>{" "}
                  seleciona · <Kbd>/</Kbd> busca · <Kbd>1</Kbd> a <Kbd>4</Kbd>{" "}
                  filtro
                  {orderedAccounts.length > 1 && (
                    <>
                      {" "}
                      · <Kbd>[</Kbd> <Kbd>]</Kbd> conta
                    </>
                  )}
                </p>
              )}
            </div>

            {/* Mobile card list */}
            <div className="md:hidden">
              {filteredTransactions.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-muted-foreground">
                  <FileText className="h-8 w-8 opacity-40" />
                  <p className="text-center text-sm font-medium">
                    {searchTerm
                      ? `Nenhum resultado para "${searchTerm}"`
                      : (periodDoneMessage ?? "Nenhuma linha nesta aba")}
                  </p>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={clearFilters}
                  >
                    Limpar filtros
                  </Button>
                </div>
              ) : (
                <div className="divide-y">
                  {filteredTransactions.map((tx) => (
                    <MobileBankTxCard
                      key={tx.id}
                      tx={tx}
                      state={rowStateFor(tx)}
                      progress={lineProgress(tx)}
                      canSettle={canSettleFor(tx)}
                      canLaunch={canLaunchFor(tx)}
                      canRule={canManageReconciliationRules}
                      rule={ruleFor(tx)}
                      accountName={accountName}
                      transferTargets={transferTargets}
                      onAction={handleAction}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title={`Limpar o extrato de ${account.name}?`}
        description={`${plural(transactions.length, "linha importada", "linhas importadas")} desta conta saem da tela, incluindo ${summary?.pending ?? 0} ainda pendentes. ${clearOpenTitles > 0 ? `${plural(clearOpenTitles, "título conciliado", "títulos conciliados")} no período aberto ${clearOpenTitles === 1 ? "perde" : "perdem"} a conciliação, mas ${clearOpenTitles === 1 ? "continua pago e volta" : "continuam pagos e voltam"} a casar quando você importar o extrato de novo. ` : ""}Os períodos fechados não mudam.`}
        confirmText="Limpar extrato"
        variant="destructive"
        workingLabel={clearPhase}
        onConfirm={handleClearSession}
      />

      <ConfirmDialog
        open={closeConfirmOpen}
        onOpenChange={setCloseConfirmOpen}
        title={`${pendingYield > 0 ? "Lançar rendimento e fechar" : "Fechar"} ${account.name} até ${summary?.statementDate ? format(summary.statementDate, "dd/MM/yyyy") : ""}?`}
        description={
          pendingYield > 0
            ? `${formatCurrency(pendingYield)} entram como receita de rendimento${yieldAccountName ? ` em ${yieldAccountName}` : ""}${closeTax > 0 ? ` e ${formatCurrency(closeTax)} de IR/IOF retido como despesa` : ""}, e o saldo bruto de ${formatCurrency(summary?.statementBalance ?? 0)} vira o saldo inicial do próximo período. Para desfazer, reabra o período e desfaça as linhas lançadas.`
            : `O saldo conciliado de ${formatCurrency(summary?.bookBalance ?? 0)} vira o saldo inicial do próximo período. As linhas até essa data ficam somente leitura; só o gestor financeiro pode reabrir.`
        }
        confirmText={pendingYield > 0 ? "Lançar e fechar" : "Fechar período"}
        confirmDisabled={!!closeTaxBlocker}
        workingLabel={closePhase}
        onConfirm={handleClosePeriod}
      >
        {taxEditable && (
          <div className="space-y-1.5">
            <Label htmlFor="close-tax">IR/IOF retido nos resgates</Label>
            <CurrencyInput
              id="close-tax"
              value={closeTax}
              onChange={setCloseTax}
              className="font-financial tabular-nums sm:w-1/2"
            />
            <p className="text-xs text-muted-foreground">
              {plural(periodRedemptions, "resgate", "resgates")} no período.
              Estimativa pelos lotes: {formatCurrency(periodTax)}. Corrija pela
              nota de resgate do banco; o rendimento bruto acompanha.
            </p>
            {closeTaxBlocker && (
              <p className="text-xs font-medium text-destructive">
                {closeTaxBlocker}
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={reopenConfirmOpen}
        onOpenChange={setReopenConfirmOpen}
        title={`Reabrir o período fechado até ${closing ? format(closing.through, "dd/MM/yyyy") : ""}?`}
        description={`As linhas desse período voltam a ser editáveis e o saldo inicial volta para ${reopenTarget ? `${formatCurrency(reopenTarget.balance)} em ${format(new Date(reopenTarget.through), "dd/MM/yyyy")}` : "o fechamento anterior"}. A reabertura fica registrada na auditoria.`}
        confirmText="Reabrir"
        variant="destructive"
        onConfirm={handleReopen}
      />

      {companyId && (
        <QuickLaunchSheet
          companyId={companyId}
          account={account}
          bankTx={launchingTx}
          canCreateRule={canManageReconciliationRules}
          onOpenChange={(o) => !o && setLaunchingTx(null)}
          onSubmit={handleQuickLaunch}
          onOpenFullForm={(tx, typed) => {
            setCreateTyped(typed);
            setSelectedBankTx(tx);
            setCreateModalOpen(true);
          }}
        />
      )}

      <Dialog open={accuracyOpen} onOpenChange={setAccuracyOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Acerto das sugestões</DialogTitle>
            <DialogDescription>
              Sugestões do motor que foram confirmadas como vieram, trocadas por
              outro título ou desfeitas depois. Faixa forte abaixo de 80% indica
              peso a recalibrar.
            </DialogDescription>
          </DialogHeader>
          <MatchAccuracy
            rows={accuracyRows}
            labels={["Forte", "Sugestão", "Fraca"]}
          />
        </DialogContent>
      </Dialog>

      {companyId && (
        <RulesSheet
          companyId={companyId}
          open={rulesOpen}
          onOpenChange={setRulesOpen}
          rules={rules}
          canManage={canManageReconciliationRules}
          onToggle={handleRuleToggle}
          togglingId={togglingRuleId}
          onDelete={setRuleToDelete}
        />
      )}

      <ConfirmDialog
        open={!!ruleToDelete}
        onOpenChange={(o) => !o && setRuleToDelete(null)}
        title={`Excluir a regra “${ruleToDelete?.pattern ?? ""}”?`}
        description="As sugestões dela ainda não confirmadas voltam para pendente. O que já foi conciliado continua conciliado."
        confirmText="Excluir regra"
        variant="destructive"
        onConfirm={handleRuleDelete}
      />

      {companyId && (
        <SettleFromStatementSheet
          companyId={companyId}
          bankTx={settlingTx}
          onOpenChange={(o) => !o && setSettlingTx(null)}
          onSettle={handleSettle}
        />
      )}

      <ConfirmDialog
        open={!!undoTx}
        onOpenChange={(o) => !o && setUndoTx(null)}
        title={
          undoTx?.resolution === "launched"
            ? "Desfazer e excluir o lançamento?"
            : "Desfazer e estornar a baixa?"
        }
        description={
          undoTx?.origin === "yield"
            ? `“${undoTx.matchedDetails?.description ?? "O rendimento"}” é excluído das receitas e a diferença volta a aparecer como rendimento a reconhecer.`
            : undoTx?.resolution === "launched"
              ? `“${undoTx.matchedDetails?.description ?? "O lançamento"}” foi criado a partir desta linha e será excluído. A linha volta para pendente.`
              : undoTx?.matchedTransactionIds?.length
                ? `A baixa das ${undoTx.matchedTransactionIds.length} contas é estornada e elas voltam a ficar em aberto. A linha volta para pendente.`
                : `A baixa de “${undoTx?.matchedDetails?.description ?? "o título"}” é estornada e ele volta a ficar em aberto. A linha volta para pendente.`
        }
        confirmText={
          undoTx?.resolution === "launched"
            ? "Excluir lançamento"
            : "Estornar baixa"
        }
        variant="destructive"
        onConfirm={async () => {
          if (undoTx) await undoLine(undoTx);
        }}
      />

      <Sheet
        formato="painel"
        open={createModalOpen}
        onOpenChange={(open) =>
          !open && sairDoLancamento(() => setCreateModalOpen(false))
        }
      >
        <SheetContent onInteractOutside={(e) => e.preventDefault()}>
          <SheetHeader className="shrink-0 gap-0.5 border-b px-6 py-4 pr-12">
            <SheetTitle className="text-lg">Lançar e conciliar</SheetTitle>
            {selectedBankTx && (
              <SheetDescription>
                {selectedBankTx.description} ·{" "}
                {format(new Date(selectedBankTx.date), "dd/MM/yyyy")} ·{" "}
                {formatCurrency(Math.abs(selectedBankTx.amount))}
              </SheetDescription>
            )}
          </SheetHeader>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-6 pt-5"
            style={{ "--form-inset": "1.5rem" } as React.CSSProperties}
          >
            {selectedBankTx && (
              <TransactionForm
                key={selectedBankTx.id}
                variant="reconcile"
                type={
                  selectedBankTx.type === "debit" ? "payable" : "receivable"
                }
                defaultValues={{
                  amount: Math.abs(selectedBankTx.amount),
                  description:
                    createTyped?.description ?? selectedBankTx.description,
                  dueDate: new Date(selectedBankTx.date),
                  paymentDate: new Date(selectedBankTx.date),
                  status: "paid",
                  paymentMethod: "transfer",
                  bankAccountId: selectedBankTx.bankAccountId,
                  supplierOrClient:
                    createTyped?.supplierOrClient ?? selectedBankTx.description,
                  accountId: createTyped?.accountId,
                  ...(createTyped?.costCenterId && {
                    costCenterAllocation: [
                      {
                        costCenterId: createTyped.costCenterId,
                        percentage: 100,
                        amount: Math.abs(selectedBankTx.amount),
                      },
                    ],
                  }),
                }}
                onSubmit={handleCreateSubmit}
                isLoading={false}
                onCancel={() =>
                  sairDoLancamento(() => setCreateModalOpen(false))
                }
                onDirtyChange={setCreateDirty}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border bg-muted px-1 font-mono text-[10px] text-foreground/80">
      {children}
    </kbd>
  );
}
