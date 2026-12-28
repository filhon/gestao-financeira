"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  addDays,
  endOfMonth,
  format,
  isSameDay,
  isValid,
  parse,
  startOfDay,
  startOfMonth,
  subDays,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import {
  AlertCircle,
  CalendarIcon,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Download,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/components/providers/AuthProvider";
import { useCompany } from "@/components/providers/CompanyProvider";
import { usePermissions } from "@/hooks/usePermissions";
import { useCostCenters } from "@/hooks/useCostCenters";
import { useChartOfAccounts } from "@/hooks/useChartOfAccounts";
import { transactionService } from "@/lib/services/transactionService";
import { entityService } from "@/lib/services/entityService";
import { reportService } from "@/lib/services/reportService";
import { recurrenceService } from "@/lib/services/recurrenceService";
import { dashboardService } from "@/lib/services/dashboardService";
import { ccFilterIds, descendantIds, flattenTree } from "@/lib/costCenterTree";
import {
  buildDre,
  DRE_MIN_COVERAGE,
  dreAmount,
  DreRegime,
  effectiveDate,
} from "@/lib/chartOfAccounts";
import {
  belongsTo,
  buildCashFlow,
  buildPayments,
  Comparison,
  comparisonRange,
  DEFAULT_FORECAST,
  defaultGranularity,
  FlowStage,
  FORECAST_STAGES,
  formatPercent,
  Granularity,
  GRANULARITY_LABEL,
  matrixGranularity,
  openingFromToday,
  periodText,
  projectRecurrences,
  quickPeriods,
  situationOf,
  STAGE_INFO,
} from "@/lib/reports";
import { buildCashStatement, buildRestrictedFunds } from "@/lib/cashStatement";
import { proveBalance, type ProofState } from "@/lib/cashSynthesis";
import {
  buildMatrix,
  MATRIX_ROWS,
  planLines,
  type MatrixRows,
} from "@/lib/cashMatrix";
import { bankAccountService } from "@/lib/services/bankAccountService";
import { reconciliationSessionService } from "@/lib/services/reconciliationSessionService";
import { Transaction } from "@/lib/types";
import {
  MAIN_BANK_ACCOUNT,
  bankAccountLabel,
  bankAccountsOf,
} from "@/lib/entityBankAccounts";
import { entitiesQueryKey } from "@/components/features/entities/EntityFormSheet";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn, formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Calendar } from "@/components/ui/calendar";
import { CurrencyInput } from "@/components/ui/currency-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Titulo } from "@/components/ui/tela";
import { sairDaTela } from "@/components/ui/descarte";
import { useTransactionDetailStore } from "@/lib/store/useTransactionDetailStore";
import { ClosingPanel } from "@/components/features/reports/ClosingPanel";
import { AccuracyView } from "@/components/features/reports/AccuracyView";
import { RestrictedFunds } from "@/components/features/reports/RestrictedFunds";
import { CashMatrixView } from "@/components/features/reports/CashMatrix";
import {
  CashFlowView,
  Drill,
  DrillLine,
  DrillSheet,
  DreView,
  PaymentsView,
  Segmented,
} from "@/components/features/reports/ReportTables";

type ReportKind = "cash_flow" | "dre" | "dfc" | "payments" | "accuracy";
type FlowMode = "realized" | "forecast" | "both";
type ExportFormat = "pdf" | "pdf_receipts" | "package" | "excel" | "csv";

const EXPORTS: Record<
  ReportKind,
  { format: ExportFormat; label: string; hint: string }[]
> = {
  cash_flow: [
    {
      format: "package",
      label: "Pacote para a contabilidade",
      hint: "ZIP com a síntese, a planilha, as notas e os comprovantes",
    },
    {
      format: "pdf",
      label: "PDF",
      hint: "Síntese com conferência do banco e extrato anexo",
    },
    {
      format: "excel",
      label: "Excel",
      hint: "Resumo, extrato, pendências e a matriz aberta na tela",
    },
    { format: "csv", label: "CSV", hint: "Um lançamento por linha" },
  ],
  dre: [
    { format: "pdf", label: "PDF", hint: "DRE com análise vertical" },
    {
      format: "excel",
      label: "Excel",
      hint: "Mês a mês, com os lançamentos de cada linha",
    },
    { format: "csv", label: "CSV", hint: "A tabela da DRE, meses em colunas" },
  ],
  dfc: [
    {
      format: "pdf",
      label: "PDF",
      hint: "Demonstração e recursos com restrição",
    },
    {
      format: "excel",
      label: "Excel",
      hint: "Mês a mês, com os lançamentos de cada linha",
    },
    { format: "csv", label: "CSV", hint: "A tabela, meses em colunas" },
  ],
  accuracy: [],
  payments: [
    {
      format: "pdf_receipts",
      label: "PDF com comprovantes",
      hint: "A lista e cada comprovante anexado no fim",
    },
    { format: "pdf", label: "PDF", hint: "Só a lista" },
    { format: "excel", label: "Excel", hint: "Uma linha por pagamento" },
    { format: "csv", label: "CSV", hint: "Uma linha por pagamento" },
  ],
};

const MODE_LABEL: Record<FlowMode, string> = {
  realized: "Realizado",
  forecast: "Previsto",
  both: "Realizado + previsto",
};

/** Ainda esperando pagamento ou recebimento. */
const OPEN_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "pending_authorization",
  "authorized",
];

/** Junta as consultas (vencimento, pagamento, competência) sem repetir. */
function dedupe(lists: Transaction[][]) {
  const seen = new Set<string>();
  return lists.flat().filter((t) => !seen.has(t.id) && !!seen.add(t.id));
}

// ── Estado na URL: o relatório aberto é um link que dá para salvar e enviar ──

const oneOf = <T extends string>(
  v: string | null,
  allowed: readonly T[],
  fallback: T,
): T => (allowed.includes(v as T) ? (v as T) : fallback);

const parseDay = (v: string | null) => {
  const d = v ? parse(v, "yyyy-MM-dd", new Date()) : null;
  return d && isValid(d) ? d : null;
};

function rangeFromParams(sp: URLSearchParams) {
  const periods = quickPeriods();
  const p = periods.find((x) => x.key === sp.get("periodo"));
  if (p) return { start: p.start, end: p.end, key: p.key as string | null };
  const start = parseDay(sp.get("de"));
  const end = parseDay(sp.get("ate"));
  if (start && end && start <= end) return { start, end, key: null };
  return { start: periods[0].start, end: periods[0].end, key: periods[0].key };
}

/** useSearchParams exige Suspense para a página continuar pré-renderizada. */
export default function ReportsPage() {
  return (
    <Suspense fallback={null}>
      <Reports />
    </Suspense>
  );
}

function Reports() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { selectedCompany } = useCompany();
  const {
    onlyOwnPayables,
    canViewReports,
    canCloseMonth,
    canManageCostCenters,
  } = usePermissions();

  useEffect(() => {
    if (!canViewReports) router.push("/dashboard");
  }, [canViewReports, router]);

  const periods = quickPeriods();
  const [kind, setKind] = useState<ReportKind>(() =>
    oneOf(
      searchParams.get("relatorio"),
      ["cash_flow", "dre", "dfc", "payments", "accuracy"],
      "cash_flow",
    ),
  );
  const [entityFilter, setEntityFilter] = useState(
    () => searchParams.get("entidade") ?? "",
  );
  const [entityAccount, setEntityAccount] = useState(
    () => searchParams.get("conta") ?? "",
  );
  const [direction, setDirection] = useState<Transaction["type"]>(() =>
    oneOf(searchParams.get("tipo"), ["payable", "receivable"], "payable"),
  );
  const [entityPickerOpen, setEntityPickerOpen] = useState(false);
  const [range, setRange] = useState(() => rangeFromParams(searchParams));
  const [costCenterFilter, setCostCenterFilter] = useState(
    () => searchParams.get("cc") ?? "all",
  );
  const [comparison, setComparison] = useState<Comparison>(() =>
    oneOf(searchParams.get("comparar"), ["none", "previous", "year"], "none"),
  );
  const [mode, setMode] = useState<FlowMode>(() =>
    oneOf(
      searchParams.get("situacao"),
      ["realized", "forecast", "both"],
      "both",
    ),
  );
  // `rascunho=1`: o link do Projetos, cujas contas nascem em rascunho.
  const [forecast, setForecast] = useState<FlowStage[]>(() =>
    searchParams.get("rascunho") === "1" ? FORECAST_STAGES : DEFAULT_FORECAST,
  );
  const [granularity, setGranularity] = useState<Granularity | "auto">(() =>
    oneOf(
      searchParams.get("agrupar"),
      ["auto", "day", "week", "month", "quarter"],
      "auto",
    ),
  );
  const [detail, setDetail] = useState<MatrixRows | "none">(() =>
    oneOf(
      searchParams.get("detalhar"),
      ["none", "costCenter", "account", "entity", "bank"],
      "none",
    ),
  );
  const [againstPlan, setAgainstPlan] = useState(
    () => searchParams.get("medida") === "previsto",
  );
  const [openingOverride, setOpeningOverride] = useState<{
    start: number;
    value: number;
  } | null>(null);
  const [regime, setRegime] = useState<DreRegime>(() =>
    oneOf(searchParams.get("regime"), ["competence", "cash"], "competence"),
  );
  const [monthly, setMonthly] = useState(false);
  const [hideZero, setHideZero] = useState(true);
  const [drill, trocarDrill] = useState<Drill | null>(null);
  // Outro número com uma conta aberta: a lista dele toma o painel.
  const setDrill = (d: Drill | null) =>
    sairDaTela(() => {
      useTransactionDetailStore.getState().close();
      trocarDrill(d);
    });
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [receiptProgress, setReceiptProgress] = useState<string | null>(null);
  const [confirmExport, setConfirmExport] = useState<ExportFormat | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [draftRange, setDraftRange] = useState<DateRange | undefined>();

  useEffect(() => {
    const params = new URLSearchParams({ relatorio: kind });
    if (range.key) params.set("periodo", range.key);
    else {
      params.set("de", format(range.start, "yyyy-MM-dd"));
      params.set("ate", format(range.end, "yyyy-MM-dd"));
    }
    if (costCenterFilter !== "all") params.set("cc", costCenterFilter);
    if (comparison !== "none") params.set("comparar", comparison);
    if (kind === "cash_flow" && mode !== "both") params.set("situacao", mode);
    if (kind === "cash_flow") {
      if (forecast.includes("draft")) params.set("rascunho", "1");
      if (granularity !== "auto") params.set("agrupar", granularity);
      if (detail !== "none") params.set("detalhar", detail);
      if (detail !== "none" && againstPlan) params.set("medida", "previsto");
    }
    if (kind === "dre" && regime !== "competence") params.set("regime", regime);
    if (entityFilter) params.set("entidade", entityFilter);
    if (entityFilter && entityAccount) params.set("conta", entityAccount);
    if (kind === "payments" && direction !== "payable") {
      params.set("tipo", direction);
    }
    // A conta aberta no painel segue no endereço.
    const conta = new URLSearchParams(window.location.search).get("lancamento");
    if (conta) params.set("lancamento", conta);
    const next = params.toString();
    if (next !== window.location.search.slice(1)) {
      router.replace(`/relatorios?${next}`, { scroll: false });
    }
  }, [
    kind,
    range,
    costCenterFilter,
    comparison,
    mode,
    forecast,
    regime,
    entityFilter,
    entityAccount,
    direction,
    granularity,
    detail,
    againstPlan,
    router,
  ]);

  const companyId = selectedCompany?.id;
  const createdBy = onlyOwnPayables ? user?.uid : undefined;
  const { costCenters } = useCostCenters(companyId, createdBy);
  const { accounts } = useChartOfAccounts(companyId);
  const ccTree = useMemo(() => flattenTree(costCenters), [costCenters]);
  const ccIds = useMemo(
    () =>
      costCenterFilter === "all"
        ? undefined
        : ccFilterIds(costCenterFilter, costCenters),
    [costCenterFilter, costCenters],
  );
  const ccName = costCenters.find((c) => c.id === costCenterFilter)?.name;

  const { data: entities = [] } = useQuery({
    queryKey: entitiesQueryKey(companyId),
    queryFn: () => entityService.getAll(companyId!),
    enabled: !!companyId && canViewReports,
    staleTime: 5 * 60_000,
  });
  const entity = entities.find((e) => e.id === entityFilter);
  const entityAccounts = entity ? bankAccountsOf(entity) : [];
  const multiAccount = entityAccounts.length > 1;
  const accountIndex = multiAccount
    ? entityAccounts.findIndex((a) => a.id === entityAccount)
    : -1;
  const accountName =
    accountIndex >= 0
      ? bankAccountLabel(entityAccounts[accountIndex], accountIndex)
      : undefined;
  /** Recorte por entidade (e conta) sobre o que veio do banco. */
  const scoped = (list: Transaction[]) =>
    entity
      ? list.filter((t) =>
          belongsTo(t, entity, accountIndex >= 0 ? entityAccount : undefined),
        )
      : list;
  /** Conta de cada lançamento, quando a entidade tem mais de uma. */
  const accountOf =
    multiAccount && accountIndex < 0
      ? (t: Transaction) => {
          const i = entityAccounts.findIndex(
            (a) => a.id === (t.entityBankAccountId ?? MAIN_BANK_ACCOUNT),
          );
          return i >= 0 ? bankAccountLabel(entityAccounts[i], i) : "Removida";
        }
      : undefined;

  const stages = useMemo<FlowStage[]>(
    () =>
      mode === "realized"
        ? ["realized"]
        : mode === "forecast"
          ? forecast
          : ["realized", ...forecast],
    [mode, forecast],
  );
  const isFlow = kind === "cash_flow";
  /** Demonstração dos fluxos de caixa: a tabela da DRE, com outras linhas. */
  const isDfc = kind === "dfc";
  const isAccuracy = kind === "accuracy";
  const wantsRecurring = isFlow && stages.includes("recurring");
  // Saldo da empresa não vale para um recorte (centro de custo ou só os
  // próprios lançamentos): aí o fluxo mostra o acumulado do recorte.
  const isPayments = kind === "payments";
  // Só o previsto, com o período já começado, também não forma saldo: falta o
  // que já passou pelo banco.
  const todayStart = +startOfDay(new Date());
  const hasOpening =
    (isFlow || (isDfc && +range.start <= todayStart)) &&
    !ccIds &&
    !onlyOwnPayables &&
    !entity &&
    (!isFlow || mode !== "forecast" || +range.start > todayStart);
  /** Período encerrado: só o realizado conta; vencido sem baixa vai à parte. */
  const closedPeriod = +range.end < todayStart;
  const wantsOverdue = isFlow && mode !== "realized" && !closedPeriod;
  const compRange = useMemo(
    () =>
      isPayments ? null : comparisonRange(range.start, range.end, comparison),
    [range, comparison, isPayments],
  );
  const competence = kind === "dre" && regime === "competence";

  // ── Dados ────────────────────────────────────────────────────────────────
  const scopeKey = [
    companyId,
    createdBy ?? "",
    ccIds?.join(",") ?? "",
    competence ? "competence" : "dates",
  ];

  const fetchPeriod = async (start: Date, end: Date) => {
    const base = {
      companyId: companyId!,
      startDate: start,
      endDate: end,
      createdBy,
      costCenterIds: ccIds,
    };
    const [byDue, byPayment, byCompetence] = await Promise.all([
      transactionService.getAll(base),
      transactionService.getByPaymentDate(base),
      competence
        ? transactionService
            .getByCompetence({
              companyId: companyId!,
              from: format(start, "yyyy-MM"),
              to: format(end, "yyyy-MM"),
              createdBy,
              costCenterIds: ccIds,
            })
            .catch((error) => {
              // Sem o índice publicado a DRE ainda sai, só sem os lançamentos
              // de competência no período e data fora dele; a tela avisa.
              console.warn("Consulta por competência indisponível", error);
              return null;
            })
        : [],
    ]);
    return {
      transactions: dedupe([byDue, byPayment, byCompetence ?? []]),
      competenceMissing: byCompetence === null,
    };
  };

  const current = useQuery({
    queryKey: ["report", ...scopeKey, +range.start, +range.end],
    queryFn: () => fetchPeriod(range.start, range.end),
    enabled: !!companyId && canViewReports && !isAccuracy,
    staleTime: 60_000,
  });
  const prior = useQuery({
    queryKey: [
      "report",
      ...scopeKey,
      +(compRange?.start ?? 0),
      +(compRange?.end ?? 0),
    ],
    queryFn: () => fetchPeriod(compRange!.start, compRange!.end),
    enabled: !!companyId && canViewReports && !!compRange,
    staleTime: 60_000,
  });
  const templatesQuery = useQuery({
    queryKey: ["recurring-templates", companyId, "active"],
    queryFn: () => recurrenceService.getTemplates(companyId!, { active: true }),
    enabled: !!companyId && wantsRecurring,
    staleTime: 5 * 60_000,
  });
  const templates = useMemo(
    () =>
      (templatesQuery.data ?? []).filter(
        (t) => !createdBy || t.baseTransactionData.createdBy === createdBy,
      ),
    [templatesQuery.data, createdBy],
  );

  // Vencidos em aberto de qualquer data: os a pagar saem do caixa hoje.
  const overdueQuery = useQuery({
    queryKey: ["report-overdue", companyId, createdBy ?? "", todayStart],
    queryFn: () =>
      transactionService.getAll({
        companyId: companyId!,
        statuses: OPEN_STATUSES,
        endDate: subDays(new Date(todayStart), 1),
        // O papel "user" só lê as próprias contas a pagar.
        ...(createdBy ? { createdBy, type: "payable" } : {}),
      }),
    enabled: !!companyId && canViewReports && wantsOverdue,
    staleTime: 60_000,
  });

  const openingQuery = useQuery({
    queryKey: [
      "report-opening",
      companyId,
      todayStart,
      +range.start,
      stages.join(","),
      templates.length,
    ],
    queryFn: async () => {
      const { balance, hasCompanyStats } =
        await dashboardService.getCashBalance(companyId!);
      if (!hasCompanyStats) return null;
      const today = new Date();
      let movements: Transaction[];
      if (range.start <= today) {
        movements = await transactionService.getByPaymentDate({
          companyId: companyId!,
          startDate: range.start,
          endDate: today,
        });
      } else {
        const from = startOfDay(today);
        const eve = subDays(range.start, 1);
        movements = [
          ...(await transactionService.getAll({
            companyId: companyId!,
            startDate: from,
            endDate: eve,
          })),
          ...(wantsRecurring ? projectRecurrences(templates, from, eve) : []),
          ...(wantsOverdue ? (overdueQuery.data ?? []) : []),
        ];
      }
      return {
        value: openingFromToday(balance, range.start, today, movements, stages),
        todayBalance: balance,
      };
    },
    enabled:
      !!companyId &&
      hasOpening &&
      (!wantsRecurring || templatesQuery.isSuccess) &&
      (!wantsOverdue || overdueQuery.isSuccess),
    staleTime: 60_000,
  });

  const openingTyped =
    openingOverride?.start === +range.start ? openingOverride.value : null;
  /** Sem saldo calculado nem digitado, o fluxo mostra o acumulado. */
  const openingKnown =
    hasOpening && (openingTyped !== null || !!openingQuery.data);
  const opening = openingKnown
    ? (openingTyped ?? openingQuery.data?.value ?? 0)
    : 0;

  // ── Relatórios (os mesmos números vão para a tela e para os arquivos) ────
  const gran =
    granularity === "auto"
      ? (detail === "none" ? defaultGranularity : matrixGranularity)(
          range.start,
          range.end,
        )
      : granularity;

  const flow = useMemo(() => {
    if (!isFlow || !current.data) return null;
    const projected = wantsRecurring
      ? projectRecurrences(templates, range.start, range.end)
      : [];
    const all = [
      ...dedupe([
        current.data.transactions,
        wantsOverdue ? (overdueQuery.data ?? []) : [],
      ]),
      ...projected,
    ];
    return buildCashFlow(scoped(all), {
      start: range.start,
      end: range.end,
      today: new Date(todayStart),
      opening,
      stages,
      costCenterIds: ccIds,
      granularity: gran,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isFlow,
    current.data,
    overdueQuery.data,
    wantsOverdue,
    todayStart,
    templates,
    wantsRecurring,
    range,
    opening,
    stages,
    ccIds,
    gran,
    entity,
    accountIndex,
  ]);

  const flowPrev = useMemo(() => {
    if (!isFlow || !compRange || !prior.data) return null;
    const projected = wantsRecurring
      ? projectRecurrences(templates, compRange.start, compRange.end)
      : [];
    return buildCashFlow(scoped([...prior.data.transactions, ...projected]), {
      start: compRange.start,
      end: compRange.end,
      today: new Date(todayStart),
      stages,
      costCenterIds: ccIds,
      granularity: gran,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isFlow,
    prior.data,
    todayStart,
    templates,
    wantsRecurring,
    compRange,
    stages,
    ccIds,
    gran,
    entity,
    accountIndex,
  ]);

  // ── Fechamento: um mês inteiro, sem recorte, com o saldo calculado ────────
  const wholeMonth =
    isSameDay(range.start, startOfMonth(range.start)) &&
    isSameDay(range.end, endOfMonth(range.start));
  const closable =
    isFlow && hasOpening && closedPeriod && wholeMonth && !!openingQuery.data;
  const calculatedOpening = openingQuery.data?.value;
  const monthFlow = useMemo(
    () =>
      closable && current.data
        ? buildCashFlow(current.data.transactions, {
            start: range.start,
            end: range.end,
            today: new Date(todayStart),
            opening: calculatedOpening,
            stages: ["realized", ...DEFAULT_FORECAST],
            granularity: "day",
          })
        : null,
    [closable, current.data, range, todayStart, calculatedOpening],
  );

  // ── Matriz: o mesmo fluxo, aberto por centro, conta, entidade ou banco ────
  const hasMatrix = isFlow && detail !== "none";
  const wantsPlan = hasMatrix && againstPlan;
  const planQuery = useQuery({
    queryKey: ["report-plan", ...scopeKey, +range.start, +range.end],
    // ponytail: 90 dias além do período bastam para reconhecer as partes de um
    // recebimento dividido; partes mais distantes contariam como previsão nova.
    queryFn: () =>
      transactionService.getAll({
        companyId: companyId!,
        startDate: subDays(range.start, 90),
        endDate: addDays(range.end, 90),
        createdBy,
        costCenterIds: ccIds,
      }),
    enabled: !!companyId && canViewReports && wantsPlan,
    staleTime: 5 * 60_000,
  });
  const banksQuery = useQuery({
    queryKey: ["report-banks", companyId],
    queryFn: () => bankAccountService.getAll(companyId!),
    enabled: !!companyId && canViewReports && hasMatrix && detail === "bank",
    staleTime: 5 * 60_000,
  });
  const matrixError =
    (wantsPlan && planQuery.error) ||
    (detail === "bank" && hasMatrix && banksQuery.error);
  const matrix = useMemo(() => {
    if (detail === "none" || !flow || !current.data) return null;
    if (wantsPlan && !planQuery.data) return null;
    if (detail === "bank" && !banksQuery.data) return null;
    const shared = {
      rows: detail,
      start: range.start,
      end: range.end,
      today: new Date(todayStart),
      granularity: gran,
      costCenters,
      accounts,
      entities,
      banks: banksQuery.data,
      costCenterIds: ccIds,
    };
    if (wantsPlan) {
      // O realizado inteiro, qualquer que seja a situação escolhida acima.
      const realized = buildCashFlow(scoped(current.data.transactions), {
        ...shared,
        stages: ["realized"],
      });
      return buildMatrix({
        ...shared,
        opening: null,
        lines: realized.lines,
        plan: planLines(scoped(planQuery.data!), range.start, range.end, ccIds),
      });
    }
    return buildMatrix({
      ...shared,
      opening: openingKnown ? opening : null,
      lines: flow.lines,
      previous: flowPrev?.lines,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasMatrix,
    wantsPlan,
    detail,
    flow,
    flowPrev,
    current.data,
    planQuery.data,
    banksQuery.data,
    range,
    todayStart,
    gran,
    costCenters,
    accounts,
    entities,
    ccIds,
    openingKnown,
    opening,
    entity,
    accountIndex,
  ]);

  const dre = useMemo(
    () =>
      isDfc && current.data
        ? buildCashStatement(scoped(current.data.transactions), accounts, {
            start: range.start,
            end: range.end,
            opening: openingKnown ? opening : null,
            costCenterIds: ccIds,
          })
        : kind === "dre" && current.data
          ? buildDre(scoped(current.data.transactions), accounts, {
              start: range.start,
              end: range.end,
              costCenterIds: ccIds,
              regime,
            })
          : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      kind,
      current.data,
      accounts,
      range,
      ccIds,
      regime,
      entity,
      accountIndex,
      openingKnown,
      opening,
    ],
  );
  const drePrev = useMemo(
    () =>
      isDfc && compRange && prior.data
        ? buildCashStatement(scoped(prior.data.transactions), accounts, {
            start: compRange.start,
            end: compRange.end,
            opening: null,
            costCenterIds: ccIds,
          })
        : kind === "dre" && compRange && prior.data
          ? buildDre(scoped(prior.data.transactions), accounts, {
              start: compRange.start,
              end: compRange.end,
              costCenterIds: ccIds,
              regime,
            })
          : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      kind,
      prior.data,
      accounts,
      compRange,
      ccIds,
      regime,
      entity,
      accountIndex,
    ],
  );

  // ── Recursos com restrição: desde o começo, para o saldo a aplicar ───────
  const restricted = costCenters.filter((c) => c.restricted);
  const restrictedIds = [
    ...new Set(restricted.flatMap((c) => descendantIds(c.id, costCenters))),
  ];
  const fundsQuery = useQuery({
    queryKey: ["report-funds", companyId, restrictedIds.join(","), +range.end],
    queryFn: async () => {
      const [ins, outs] = await Promise.all([
        transactionService.getAll({
          companyId: companyId!,
          type: "receivable",
          status: "paid",
        }),
        transactionService.getByPaymentDate({
          companyId: companyId!,
          startDate: new Date(2000, 0, 1),
          endDate: range.end,
          costCenterIds: restrictedIds,
        }),
      ]);
      return dedupe([ins, outs]);
    },
    enabled: !!companyId && canViewReports && isDfc && restrictedIds.length > 0,
    staleTime: 60_000,
  });
  const funds = useMemo(
    () =>
      isDfc && fundsQuery.data
        ? buildRestrictedFunds(fundsQuery.data, costCenters, entities, {
            start: range.start,
            end: range.end,
          })
        : [],
    [isDfc, fundsQuery.data, costCenters, entities, range],
  );

  const payments = useMemo(
    () =>
      isPayments && current.data
        ? buildPayments(scoped(current.data.transactions), {
            start: range.start,
            end: range.end,
            type: direction,
            costCenterIds: ccIds,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isPayments, current.data, range, direction, ccIds, entity, accountIndex],
  );

  const dreLine = (t: Transaction): DrillLine => ({
    tx: t,
    date: effectiveDate(t),
    amount: dreAmount(t, ccIds),
    status: situationOf(t),
  });

  const isEmpty = isFlow
    ? !!flow && flow.lines.length === 0 && flow.pending.lines.length === 0
    : isPayments
      ? !!payments && payments.lines.length === 0
      : !!dre && !dre.rows.some((r) => r.total !== 0);

  // ── Ações ────────────────────────────────────────────────────────────────
  const filtersText = [
    isPayments
      ? null
      : isFlow
        ? (closedPeriod ? "Realizado (período encerrado)" : MODE_LABEL[mode]) +
          (!closedPeriod &&
          mode !== "realized" &&
          forecast.length < FORECAST_STAGES.length
            ? ` (previsto: ${forecast.map((s) => STAGE_INFO[s].label.toLowerCase()).join(", ")})`
            : "")
        : isDfc
          ? null
          : regime === "cash"
            ? "Regime de caixa"
            : "Regime de competência",
    ccName ? `Centro de custo: ${ccName} e subordinados` : null,
    entity && !isPayments ? `Entidade: ${entity.name}` : null,
    accountName ? `Conta: ${accountName}` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");

  /** O saldo final contra o banco, lido só na hora de exportar. */
  const bankProof = async (closing: number): Promise<ProofState> => {
    if (!hasOpening || !openingKnown) return { status: "scope" };
    if (!closedPeriod) return { status: "open" };
    try {
      const banks = await bankAccountService.getAll(companyId!);
      const items = await Promise.all(
        banks.map((b) =>
          reconciliationSessionService.getAccountItems(companyId!, b.id),
        ),
      );
      return proveBalance(closing, banks, items.flat(), range.end);
    } catch (error) {
      // Perfil sem acesso às contas: o arquivo sai e diz que não conferiu.
      console.error("Conferência com o banco indisponível", error);
      return { status: "unavailable" };
    }
  };

  const handleExport = async (fmt: ExportFormat) => {
    if (!selectedCompany || !companyId) return;
    setExporting(fmt);
    try {
      const ctx = {
        start: range.start,
        end: range.end,
        companyName: selectedCompany.name,
        filters: filtersText,
        accounts,
        costCenters,
        costCenterIds: ccIds,
        entities: await entityService.getAll(companyId),
      };
      if (isPayments && payments) {
        const pctx = {
          ...ctx,
          type: direction,
          entity,
          accountOf,
          withReceipts: fmt === "pdf_receipts",
          onReceiptProgress: (current: number, total: number) =>
            setReceiptProgress(`Anexando ${current} de ${total}`),
        };
        if (fmt === "pdf" || fmt === "pdf_receipts") {
          const { failed } = await reportService.generatePaymentsPDF(
            payments,
            pctx,
          );
          if (failed.length > 0) {
            toast.warning(
              `${failed.length} comprovante(s) ficaram fora do PDF (formato não suportado ou arquivo indisponível).`,
              {
                description: [
                  ...failed.slice(0, 5),
                  ...(failed.length > 5 ? [`e mais ${failed.length - 5}`] : []),
                ].join("\n"),
                duration: 15_000,
                action: {
                  label: "Gerar de novo",
                  onClick: () => void handleExport(fmt),
                },
              },
            );
          }
        }
        if (fmt === "excel")
          await reportService.exportPaymentsExcel(payments, pctx);
        if (fmt === "csv") reportService.exportPaymentsCSV(payments, pctx);
      } else if (isFlow && flow) {
        const fctx = {
          ...ctx,
          companyCnpj: selectedCompany.cnpj,
          granularity: gran,
          matrix: matrix ?? undefined,
          // O CSV é só a lista de lançamentos: não leva a conferência.
          proof:
            fmt === "csv"
              ? ({ status: "unavailable" } as const)
              : await bankProof(flow.closing),
          opening: !openingKnown
            ? ({ source: "none" } as const)
            : openingTyped !== null
              ? ({
                  source: "typed",
                  calculated: openingQuery.data?.value ?? null,
                } as const)
              : ({ source: "calculated" } as const),
        };
        if (fmt === "pdf") await reportService.generateCashFlowPDF(flow, fctx);
        if (fmt === "excel")
          await reportService.exportCashFlowExcel(flow, fctx);
        if (fmt === "csv") reportService.exportCashFlowCSV(flow, ctx);
        if (fmt === "package") {
          const { failed } = await reportService.exportCashFlowPackage(
            flow,
            fctx,
            (done, total) => setReceiptProgress(`Baixando ${done} de ${total}`),
          );
          if (failed.length > 0) {
            toast.warning(
              `${failed.length} arquivo(s) ficaram fora do pacote. A planilha marca cada um como "não baixado".`,
              {
                description: [
                  ...failed.slice(0, 5),
                  ...(failed.length > 5 ? [`e mais ${failed.length - 5}`] : []),
                ].join("\n"),
                duration: 15_000,
                action: {
                  label: "Gerar de novo",
                  onClick: () => void handleExport(fmt),
                },
              },
            );
          }
        }
      } else if (dre) {
        const dreCtx = {
          ...ctx,
          regime: isDfc ? ("cash" as const) : regime,
          competenceMissing: current.data?.competenceMissing,
          statement: isDfc,
          funds,
        };
        if (fmt === "pdf") await reportService.generateDREPDF(dre, dreCtx);
        if (fmt === "excel") await reportService.exportDREExcel(dre, dreCtx);
        if (fmt === "csv") reportService.exportDRECSV(dre, dreCtx);
      }
    } catch (error) {
      console.error(error);
      toast.error("Não foi possível gerar o arquivo. Tente novamente.");
    } finally {
      setExporting(null);
      setReceiptProgress(null);
    }
  };

  const pickPeriod = (key: string) => {
    const p = periods.find((x) => x.key === key)!;
    setRange({ start: p.start, end: p.end, key: p.key });
  };

  const toggleStage = (stage: FlowStage) =>
    setForecast((prev) =>
      prev.includes(stage)
        ? prev.filter((s) => s !== stage)
        : FORECAST_STAGES.filter((s) => prev.includes(s) || s === stage),
    );

  // DRE em que o resultado das contas não representa o período: o arquivo só
  // sai depois de a pessoa confirmar que viu isso.
  const lowCoverage =
    (kind === "dre" || isDfc) && !!dre && dre.coverage < DRE_MIN_COVERAGE;
  const requestExport = (fmt: ExportFormat) =>
    lowCoverage ? setConfirmExport(fmt) : handleExport(fmt);

  const unclassified = dre?.rows.filter((r) => r.kind === "info") ?? [];
  const unclassifiedLines = unclassified.flatMap((r) => r.sources ?? []);
  const resultOf = (key: string) =>
    dre?.rows.find((r) => r.key === key)?.total ?? 0;

  const emptyHint =
    isFlow && mode === "realized"
      ? "Nada foi pago ou recebido no período. Para ver o que vem por aí, escolha Previsto em Situação."
      : ccIds || entity
        ? "Retire algum filtro ou escolha um período maior."
        : "Escolha um período maior.";

  if (!canViewReports) return null;

  const loading =
    current.isLoading ||
    (wantsRecurring && templatesQuery.isLoading) ||
    (wantsOverdue && overdueQuery.isLoading) ||
    (isDfc && fundsQuery.isLoading) ||
    // Sem o saldo inicial a tabela e o arquivo sairiam com zero no lugar dele.
    (hasOpening && openingTyped === null && openingQuery.isLoading);
  const loadError = current.error ?? (wantsOverdue ? overdueQuery.error : null);

  return (
    <div className="flex flex-col gap-5">
      {/* ── Cabeçalho ─────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-3">
          <Titulo>Relatórios</Titulo>
          <Tabs value={kind} onValueChange={(v) => setKind(v as ReportKind)}>
            <TabsList>
              <TabsTrigger value="cash_flow" className="px-3">
                Fluxo de caixa
              </TabsTrigger>
              <TabsTrigger value="dre" className="px-3">
                DRE gerencial
              </TabsTrigger>
              <TabsTrigger value="dfc" className="px-3">
                DFC
              </TabsTrigger>
              <TabsTrigger value="payments" className="px-3">
                Pagamentos
              </TabsTrigger>
              <TabsTrigger value="accuracy" className="px-3">
                Acerto da previsão
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {/* Não modal: o item pode abrir a confirmação, e dois modais Radix
            seguidos deixam a página sem cliques. */}
        {!isAccuracy && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                loading={exporting !== null}
                disabled={
                  exporting !== null ||
                  loading ||
                  isEmpty ||
                  !!loadError ||
                  (hasMatrix && !matrix && !matrixError)
                }
              >
                {exporting === null && <Download className="h-4 w-4" />}
                {receiptProgress ?? "Exportar"}
                <ChevronDown className="h-3.5 w-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {EXPORTS[kind].map((e) => (
                <DropdownMenuItem
                  key={e.format}
                  onSelect={() => requestExport(e.format)}
                >
                  <div>
                    <p>{e.label}</p>
                    <p className="text-xs text-muted-foreground">{e.hint}</p>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>

      {isAccuracy && companyId && <AccuracyView companyId={companyId} />}

      {/* ── Filtros ───────────────────────────────────────────────────── */}
      {!isAccuracy && (
        <section
          aria-label="Filtros do relatório"
          className="flex flex-col gap-3 rounded-card border bg-card p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Popover
              open={calendarOpen}
              onOpenChange={(o) => {
                setCalendarOpen(o);
                if (o) setDraftRange(undefined);
              }}
            >
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="font-financial font-normal"
                >
                  <CalendarIcon className="h-4 w-4 opacity-60" />
                  {periodText(range.start, range.end)}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="range"
                  numberOfMonths={2}
                  defaultMonth={range.start}
                  selected={draftRange ?? { from: range.start, to: range.end }}
                  onSelect={setDraftRange}
                  locale={ptBR}
                />
                <div className="flex items-center justify-between gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
                  <span className="font-financial">
                    {draftRange?.from
                      ? `${format(draftRange.from, "dd/MM/yyyy")} a ${
                          draftRange.to
                            ? format(draftRange.to, "dd/MM/yyyy")
                            : "…"
                        }`
                      : "Escolha o primeiro e o último dia"}
                  </span>
                  <Button
                    size="sm"
                    disabled={!draftRange?.from}
                    onClick={() => {
                      const from = draftRange!.from!;
                      const to = draftRange!.to ?? from;
                      setRange({ start: from, end: to, key: null });
                      setCalendarOpen(false);
                    }}
                  >
                    Aplicar
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
            <div className="max-w-full overflow-x-auto">
              <Segmented
                label="Atalhos de período"
                hideLabel
                value={range.key ?? ""}
                onChange={pickPeriod}
                options={periods.map((p) => ({ value: p.key, label: p.label }))}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Centro de custo
              <Select
                value={costCenterFilter}
                onValueChange={setCostCenterFilter}
              >
                <SelectTrigger size="sm" className="min-w-44 text-foreground">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {ccTree.map(({ cc, depth }) => (
                    <SelectItem key={cc.id} value={cc.id}>
                      <span style={{ paddingLeft: `${depth * 0.75}rem` }}>
                        {cc.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Entidade
              <Popover
                open={entityPickerOpen}
                onOpenChange={setEntityPickerOpen}
              >
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    role="combobox"
                    className="min-w-44 max-w-64 justify-between font-normal text-foreground"
                  >
                    <span className="truncate">{entity?.name ?? "Todas"}</span>
                    <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Nome ou documento…" />
                    <CommandList>
                      <CommandEmpty>Nenhuma entidade encontrada.</CommandEmpty>
                      <CommandGroup>
                        <CommandItem
                          value="__todas__"
                          onSelect={() => {
                            setEntityFilter("");
                            setEntityAccount("");
                            setEntityPickerOpen(false);
                          }}
                        >
                          Todas
                        </CommandItem>
                        {entities.map((e) => (
                          <CommandItem
                            key={e.id}
                            value={`${e.name} ${e.tradeName ?? ""} ${e.document ?? ""}`}
                            onSelect={() => {
                              setEntityFilter(e.id);
                              setEntityAccount("");
                              setEntityPickerOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "h-4 w-4",
                                e.id === entityFilter
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <span className="truncate">{e.name}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </label>

            {multiAccount && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Conta
                <Select
                  value={accountIndex >= 0 ? entityAccount : "all"}
                  onValueChange={(v) => setEntityAccount(v === "all" ? "" : v)}
                >
                  <SelectTrigger size="sm" className="min-w-40 text-foreground">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas</SelectItem>
                    {entityAccounts.map((a, i) => (
                      <SelectItem key={a.id} value={a.id}>
                        {bankAccountLabel(a, i)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}

            {isPayments ? (
              <Segmented
                label="Mostrar"
                value={direction}
                onChange={setDirection}
                options={[
                  { value: "payable", label: "Pagos" },
                  { value: "receivable", label: "Recebidos" },
                ]}
              />
            ) : isFlow ? (
              <>
                <Segmented
                  label="Situação"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "realized", label: "Realizado" },
                    { value: "forecast", label: "Previsto" },
                    { value: "both", label: MODE_LABEL.both },
                  ]}
                />
                <Segmented
                  label="Agrupar por"
                  value={granularity === "auto" ? gran : granularity}
                  onChange={setGranularity}
                  options={(
                    Object.entries(GRANULARITY_LABEL) as [Granularity, string][]
                  ).map(([value, label]) => ({ value, label }))}
                />
              </>
            ) : (
              <>
                {!isDfc && (
                  <Segmented
                    label="Regime"
                    value={regime}
                    onChange={setRegime}
                    options={[
                      { value: "competence", label: "Competência" },
                      { value: "cash", label: "Caixa" },
                    ]}
                  />
                )}
                <Segmented
                  label="Colunas"
                  value={monthly ? "monthly" : "total"}
                  onChange={(v) => setMonthly(v === "monthly")}
                  options={[
                    { value: "total", label: "Só o total" },
                    { value: "monthly", label: "Mês a mês" },
                  ]}
                />
                <Segmented
                  label="Linhas zeradas"
                  value={hideZero ? "hide" : "show"}
                  onChange={(v) => setHideZero(v === "hide")}
                  options={[
                    { value: "hide", label: "Ocultar" },
                    { value: "show", label: "Mostrar" },
                  ]}
                />
              </>
            )}

            {!isPayments && (
              <Segmented
                label="Comparar com"
                value={comparison}
                onChange={setComparison}
                options={[
                  { value: "none", label: "Sem comparação" },
                  { value: "previous", label: "Período anterior" },
                  { value: "year", label: "Mesmo período do ano anterior" },
                ]}
              />
            )}
          </div>

          {isFlow && mode !== "realized" && !closedPeriod && (
            <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
              <span className="mr-1 text-xs text-muted-foreground">
                Previsto inclui
              </span>
              {FORECAST_STAGES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={forecast.includes(s)}
                  onClick={() => toggleStage(s)}
                  className={cn(
                    "h-7 rounded-field border px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    forecast.includes(s)
                      ? "border-foreground/30 bg-foreground/6 text-foreground"
                      : "border-dashed text-muted-foreground hover:text-foreground",
                  )}
                >
                  {STAGE_INFO[s].label}
                  <span className="ml-1.5 text-muted-foreground">
                    {STAGE_INFO[s].hint.toLowerCase()}
                  </span>
                </button>
              ))}
            </div>
          )}

          {hasOpening && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
              <span>Saldo inicial em {format(range.start, "dd/MM/yyyy")}</span>
              <div className="w-40">
                <CurrencyInput
                  value={opening}
                  onChange={(value) =>
                    setOpeningOverride({ start: +range.start, value })
                  }
                  className="h-8 font-financial text-sm text-foreground"
                  aria-label="Saldo inicial"
                />
              </div>
              {openingTyped !== null ? (
                <button
                  type="button"
                  onClick={() => setOpeningOverride(null)}
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  Usar o calculado
                </button>
              ) : openingQuery.isLoading ? (
                <span>calculando…</span>
              ) : openingQuery.data ? (
                <span>
                  Calculado do saldo de hoje (
                  {formatCurrency(openingQuery.data.todayBalance)}) até o início
                  do período. Pode ajustar.
                </span>
              ) : (
                <span>
                  Sem saldo de referência: o relatório mostra só o acumulado.
                  Para ver o saldo, digite o valor das contas.
                </span>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── Relatório ─────────────────────────────────────────────────── */}
      {isAccuracy ? null : loadError ? (
        <div className="flex flex-col items-center gap-3 rounded-card border bg-card py-16 text-center">
          <AlertCircle className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm">Não foi possível carregar os lançamentos.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (current.error) void current.refetch();
              if (overdueQuery.error) void overdueQuery.refetch();
            }}
          >
            Tentar de novo
          </Button>
        </div>
      ) : loading || (!flow && !dre && !payments) ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : isEmpty ? (
        <div className="rounded-card border bg-card py-16 text-center">
          <p className="text-sm">
            Nenhum lançamento no período com esses filtros.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{emptyHint}</p>
        </div>
      ) : isPayments && payments ? (
        <PaymentsView
          report={payments}
          payable={direction === "payable"}
          showParty={!entity}
          accountOf={accountOf}
        />
      ) : isFlow && flow ? (
        <div className="space-y-5">
          {monthFlow && selectedCompany && companyId && (
            <ClosingPanel
              key={`${companyId}:${+range.start}`}
              report={monthFlow}
              canClose={canCloseMonth}
              bankProof={bankProof}
              context={{
                companyId,
                companyName: selectedCompany.name,
                companyCnpj: selectedCompany.cnpj,
                start: range.start,
                end: range.end,
                filters: "Realizado (período encerrado)",
                accounts,
                costCenters,
                entities,
                granularity: "day",
                opening: { source: "calculated" },
              }}
            />
          )}
          <CashFlowView
            report={flow}
            previous={flowPrev}
            showStages={mode !== "realized" && !closedPeriod}
            hasOpening={openingKnown}
            closedPeriod={closedPeriod}
            granularity={gran}
            onAccuracy={() => setKind("accuracy")}
            toolbar={
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <Segmented
                  label="Detalhar por"
                  value={detail}
                  onChange={setDetail}
                  options={[
                    { value: "none", label: "Só o período" },
                    ...(
                      Object.entries(MATRIX_ROWS) as [MatrixRows, string][]
                    ).map(([value, label]) => ({ value, label })),
                  ]}
                />
                {hasMatrix && (
                  <Segmented
                    label="Mostrar"
                    value={againstPlan ? "plan" : "flow"}
                    onChange={(v) => setAgainstPlan(v === "plan")}
                    options={[
                      { value: "flow", label: "Fluxo" },
                      { value: "plan", label: "Previsto × realizado" },
                    ]}
                  />
                )}
              </div>
            }
            table={
              !hasMatrix ? undefined : matrixError ? (
                <div className="flex flex-col items-center gap-3 rounded-card border bg-card py-12 text-center">
                  <AlertCircle className="h-6 w-6 text-muted-foreground" />
                  <p className="text-sm">
                    Não foi possível carregar os dados da matriz.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (planQuery.error) void planQuery.refetch();
                      if (banksQuery.error) void banksQuery.refetch();
                    }}
                  >
                    Tentar de novo
                  </Button>
                </div>
              ) : matrix ? (
                <CashMatrixView
                  key={`${matrix.rows}:${matrix.hasPlan}`}
                  matrix={matrix}
                  today={new Date(todayStart)}
                  closedPeriod={closedPeriod}
                  onDrill={setDrill}
                />
              ) : (
                <Skeleton className="h-72 w-full" />
              )
            }
            onDrill={setDrill}
          />
        </div>
      ) : dre ? (
        <div className="space-y-3">
          {current.data?.competenceMissing && (
            <div
              role="status"
              className="rounded-card border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <p className="font-medium">Esta DRE pode estar incompleta.</p>
              <p className="mt-1 text-amber-900 dark:text-amber-200">
                Lançamentos com competência neste período, mas vencimento ou
                pagamento em outro mês, ficaram de fora: a busca por competência
                ainda não foi liberada no banco de dados. Peça ao administrador
                do sistema para publicar os índices do Firestore.
              </p>
            </div>
          )}
          {lowCoverage && (
            <div
              role="status"
              className="rounded-card border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <p className="font-medium">
                Só {formatPercent(dre.coverage)} do movimento do período tem
                conta contábil.
              </p>
              {isDfc ? (
                <p className="mt-1 text-amber-900 dark:text-amber-200">
                  A variação e os saldos estão completos, mas{" "}
                  {unclassifiedLines.length} lançamentos não se dividem entre
                  operacional, investimento e financiamento. Classifique-os para
                  a demonstração valer.
                </p>
              ) : (
                <p className="mt-1 text-amber-900 dark:text-amber-200">
                  O resultado das contas classificadas é{" "}
                  <span className="font-financial font-medium">
                    {formatCurrency(resultOf("Resultado Líquido do Período"))}
                  </span>
                  ; com os {unclassifiedLines.length} lançamentos sem conta, o
                  período fecha em{" "}
                  <span className="font-financial font-medium">
                    {formatCurrency(
                      resultOf("Resultado com Lançamentos sem Conta"),
                    )}
                  </span>
                  . Classifique-os para a DRE valer como demonstrativo.
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
                <button
                  type="button"
                  onClick={() =>
                    setDrill({
                      title: "Lançamentos sem conta contábil",
                      subtitle: `${periodText(range.start, range.end)} · abra um lançamento para escolher a conta`,
                      lines: unclassifiedLines.map(dreLine),
                    })
                  }
                  className="underline underline-offset-2 hover:no-underline"
                >
                  Ver os {unclassifiedLines.length} lançamentos
                </button>
                <Link
                  href={`/busca?q=${encodeURIComponent("sem:conta")}`}
                  className="underline underline-offset-2 hover:no-underline"
                >
                  Todos os sem conta na busca
                </Link>
              </div>
            </div>
          )}
          <DreView
            dre={dre}
            previous={drePrev}
            monthly={monthly}
            hideZero={hideZero}
            lineFor={dreLine}
            onDrill={setDrill}
          />
          <ul className="space-y-1 text-xs text-muted-foreground">
            {isDfc ? (
              <li>
                Método direto: só o que foi pago ou recebido, na data da baixa.
                Doações nas atividades operacionais (ITG 2002, item 25). Caixa e
                equivalentes incluem contas correntes e aplicações.
              </li>
            ) : (
              <li>
                {regime === "cash"
                  ? "Regime de caixa: só o que foi pago ou recebido, no mês da baixa."
                  : "Regime de competência: o mês de competência do lançamento; sem competência, a data de pagamento ou de vencimento."}{" "}
                Rejeitadas não entram.{" "}
                {dre.base > 0
                  ? "AV % sobre a receita líquida."
                  : "AV % indisponível: não há receita líquida classificada no período."}
              </li>
            )}
            {accounts.length === 0 && (
              <li>
                Sem plano de contas, tudo aparece como &ldquo;sem conta
                contábil&rdquo;.{" "}
                <Link
                  href="/cadastros/plano-de-contas"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  Cadastrar o plano
                </Link>
              </li>
            )}
          </ul>
        </div>
      ) : null}
      {isDfc &&
        dre &&
        !loading &&
        !loadError &&
        (fundsQuery.error ? (
          <p className="text-sm text-muted-foreground">
            Não foi possível ler os recursos com restrição.{" "}
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => fundsQuery.refetch()}
            >
              Tentar de novo
            </button>
          </p>
        ) : (
          <RestrictedFunds
            funds={funds}
            start={range.start}
            canManage={canManageCostCenters}
            onDrill={setDrill}
          />
        ))}

      <DrillSheet drill={drill} onClose={() => trocarDrill(null)} />
      <ConfirmDialog
        open={confirmExport !== null}
        onOpenChange={(o) => !o && setConfirmExport(null)}
        title={`Exportar uma ${isDfc ? "DFC" : "DRE"} com pouca classificação?`}
        description={`Só ${dre ? formatPercent(dre.coverage) : ""} do movimento do período tem conta contábil, então ${isDfc ? "a divisão entre as atividades" : "o resultado das contas classificadas"} não representa o período. O arquivo sai com esse aviso no topo.`}
        confirmText="Exportar com o aviso"
        onConfirm={() => {
          const fmt = confirmExport;
          setConfirmExport(null);
          if (fmt) void handleExport(fmt);
        }}
      />
    </div>
  );
}
