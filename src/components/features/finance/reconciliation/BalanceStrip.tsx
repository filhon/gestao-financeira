"use client";

import { useState } from "react";
import { format } from "date-fns";
import currency from "currency.js";
import { CheckCircle2, FileUp, Loader2, Lock, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { toast } from "sonner";
import { BankAccount } from "@/lib/types";
import {
  closingRevision,
  isInvestment,
  isSweep,
  lastClosing,
  summarizeAccount,
} from "@/lib/bankReconciliation";
import { curveGap, Position } from "@/lib/investment";
import { cn, formatCurrency, plural } from "@/lib/utils";

type Summary = ReturnType<typeof summarizeAccount>;

// Mesmo anel dos botões do sistema, para os gatilhos em texto.
const focusRing =
  "rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

interface BalanceStripProps {
  account: BankAccount;
  summary: Summary;
  canManage: boolean;
  companyId: string;
  /** Aplicação: rendimento bruto que entra como receita ao fechar (0 = nenhum). */
  yieldAmount: number;
  /** Aplicação: IR/IOF estimado dos resgates do período, já dentro do rendimento. */
  taxAmount: number;
  /** Aplicação: posição pela curva, para conferir o saldo do banco. */
  position: Position | null;
  /** Lançar o rendimento cria receita: só quem pode criar receitas. */
  canRecognizeYield: boolean;
  /** Aplicação com resgate no período: o IR real vem da nota e se digita ao fechar. */
  taxEditable: boolean;
  /** O banco mudou o saldo do dia já fechado: a transferência que falta. */
  revision: ReturnType<typeof closingRevision>;
  onApplyRevision: () => Promise<void>;
  onSetStatementBalance: (balance: number, date: Date) => Promise<void>;
  onClose: () => void;
  onShowPending: () => void;
}

const d = (date: Date) => format(date, "dd/MM/yyyy");

const signed = (amount: number) =>
  `${amount < 0 ? "−" : "+"}${formatCurrency(Math.abs(amount))}`;

export function BalanceStrip({
  account,
  summary,
  canManage,
  companyId,
  yieldAmount,
  taxAmount,
  position,
  canRecognizeYield,
  taxEditable,
  revision,
  onApplyRevision,
  onSetStatementBalance,
  onClose,
  onShowPending,
}: BalanceStripProps) {
  const [applying, setApplying] = useState(false);
  const closing = lastClosing(account);
  const investment = isInvestment(account);
  const gap = position ? curveGap(position, summary.statementBalance) : null;
  // Fechada e sem extrato novo: o trabalho acabou, não há o que fechar.
  const done = !!closing && !summary.hasMovement;
  const projected = summary.projectedDifference;
  const movement = currency(summary.bookBalance).subtract(
    summary.base.balance,
  ).value;
  const withYield = yieldAmount > 0;
  // Banco abaixo do sistema depois de um resgate: a estimativa de IR pelos
  // lotes pode ficar curta (lote de abertura datado na abertura). O IR da nota
  // de resgate, digitado ao fechar, completa o rendimento (caso real 05/11/2026).
  const needsTax =
    !withYield &&
    taxEditable &&
    summary.pending === 0 &&
    projected !== null &&
    projected < 0;
  const canClose = withYield || needsTax ? canRecognizeYield : summary.canClose;
  const closeBlocker = canClose
    ? null
    : withYield
      ? "Só quem lança receitas reconhece o rendimento"
      : summary.pending > 0
        ? `Faltam ${plural(summary.pending, "linha", "linhas")}`
        : summary.difference !== null && summary.difference < 0 && investment
          ? "Banco abaixo do sistema: falta um resgate?"
          : summary.difference !== null && summary.difference !== 0
            ? `Diferença de ${formatCurrency(summary.difference)}`
            : !summary.hasMovement
              ? `${investment ? "Saldo" : "Extrato"} sem movimento depois de ${d(summary.base.date)}`
              : null;

  // Ordem da prova: o lado do sistema (inicial → conciliado), depois o banco
  // (extrato) e a diferença entre os dois.
  return (
    <section
      aria-label="Saldo da conciliação"
      className="rounded-card border bg-card"
    >
      <dl className="grid grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <Figure label="Saldo inicial">
          <span className="font-financial tabular-nums">
            {formatCurrency(summary.base.balance)}
          </span>
          <Hint>
            {closing ? "fechamento de " : "abertura em "}
            {d(summary.base.date)}
          </Hint>
        </Figure>

        <Figure label={investment ? "No sistema" : "Saldo conciliado"}>
          <span className="font-financial tabular-nums">
            {formatCurrency(summary.bookBalance)}
          </span>
          <Hint>
            {summary.total === 0 ? (
              "sem movimento depois do saldo inicial"
            ) : (
              <>
                inicial{" "}
                <span className="font-financial tabular-nums">
                  {signed(movement)}
                </span>{" "}
                · {summary.handled} de{" "}
                {plural(summary.total, "linha tratada", "linhas tratadas")}
              </>
            )}
          </Hint>
        </Figure>

        <Figure
          label={
            isSweep(account)
              ? "Saldo principal no banco"
              : investment
                ? "Saldo bruto no banco"
                : "Saldo do extrato"
          }
          action={
            canManage &&
            summary.statementBalance !== null && (
              <StatementBalanceEditor
                account={account}
                companyId={companyId}
                onSave={onSetStatementBalance}
              />
            )
          }
        >
          {summary.statementBalance === null ? (
            canManage ? (
              <StatementBalanceEditor
                account={account}
                companyId={companyId}
                onSave={onSetStatementBalance}
                asText
              />
            ) : (
              <span className="text-muted-foreground">Não informado</span>
            )
          ) : (
            <span className="font-financial tabular-nums">
              {formatCurrency(summary.statementBalance)}
            </span>
          )}
          <Hint>
            {summary.statementDate
              ? `em ${d(summary.statementDate)}`
              : investment
                ? "o que o app do banco mostra, antes do IR"
                : "o OFX traz este valor"}
          </Hint>
          {/* Curva: o que a taxa contratada diz que o saldo deveria ser. Longe
              dela, a taxa cadastrada, algum movimento ou o banco está errado. */}
          {position?.curve != null && (
            <span
              className={cn(
                "text-xs",
                gap?.off
                  ? "font-medium text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground",
              )}
            >
              curva {account.cdiPercent}% CDI:{" "}
              <span className="font-financial tabular-nums">
                {formatCurrency(position.curve)}
              </span>
              {gap?.off &&
                ` · banco ${formatCurrency(Math.abs(gap.gap))} ${gap.gap > 0 ? "acima" : "abaixo"}`}
              {position.cdiThrough &&
                ` · CDI até ${d(new Date(`${position.cdiThrough}T12:00`))}`}
            </span>
          )}
        </Figure>

        {/* Projetada: tratar soma a linha como ela está, então o número final já
            é conhecido. Uma diferença parcial fazia caçar centavos que não existem.
            Na aplicação, a diferença positiva é o rendimento do período. */}
        <Figure label={investment ? "Rendimento a reconhecer" : "Diferença"}>
          {projected === null ? (
            <span className="text-muted-foreground">
              {investment ? "Sem saldo informado" : "Sem saldo do extrato"}
            </span>
          ) : (
            <span
              className={cn(
                "font-financial tabular-nums text-lg font-semibold",
                withYield
                  ? "text-foreground"
                  : projected !== 0
                    ? "text-amber-700 dark:text-amber-400"
                    : summary.pending === 0 &&
                      summary.hasMovement &&
                      "text-emerald-700 dark:text-emerald-400",
              )}
            >
              {withYield && "+"}
              {formatCurrency(withYield ? yieldAmount : projected)}
            </span>
          )}
          {summary.pending > 0 && (
            <button
              type="button"
              onClick={onShowPending}
              className={cn(
                "self-start text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground",
                focusRing,
              )}
            >
              com{" "}
              {plural(summary.pending, "linha pendente", "linhas pendentes")}{" "}
              <span className="font-financial tabular-nums">
                ({summary.pendingAmount < 0 ? "−" : "+"}
                {formatCurrency(Math.abs(summary.pendingAmount))})
              </span>
            </button>
          )}
          {projected !== null && (
            <Hint>
              {withYield
                ? taxAmount > 0
                  ? `bruto, com ${formatCurrency(taxAmount)} de IR/IOF retido nos resgates; entra ao fechar`
                  : "entra como receita ao fechar"
                : investment && projected < 0
                  ? "o banco tem menos que o sistema: confira resgates e IR retido"
                  : revision && projected === revision.line.amount
                    ? "zera com a correção do banco, abaixo"
                    : projected !== 0
                      ? summary.pending > 0
                        ? "não zera tratando tudo: confira o saldo inicial e se faltam linhas"
                        : closing && Math.abs(projected) <= 1
                          ? `centavos: importe um extrato que inclua ${d(closing.through)}; o banco pode ter corrigido esse dia`
                          : "confira o saldo inicial e se faltam linhas no arquivo"
                      : summary.pending > 0
                        ? "zera quando as pendentes forem tratadas"
                        : "extrato e sistema batem"}
            </Hint>
          )}
        </Figure>

        <div className="col-span-2 lg:col-span-1 flex flex-wrap items-center gap-2 px-4 py-3">
          {done && closing ? (
            // ponytail: mostra quando fechou, não quem (closedBy é uid); buscar o nome se pedirem.
            <div className="flex flex-col gap-0.5 lg:items-end">
              <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                Conciliada até {d(closing.through)}
              </span>
              <Hint>
                fechada em {d(closing.closedAt)} · importe o próximo extrato
              </Hint>
            </div>
          ) : (
            closing && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="h-3.5 w-3.5" />
                Fechada até {d(closing.through)}
              </span>
            )
          )}
          {!done && canManage && summary.statementDate && (
            // O motivo fica à vista: botão desabilitado não abre `title`.
            <div className="flex flex-col items-start gap-1 lg:items-end">
              <Button
                size="sm"
                className="h-9"
                disabled={!canClose}
                onClick={onClose}
                aria-describedby={closeBlocker ? "close-blocker" : undefined}
              >
                <CheckCircle2 className="h-4 w-4" />
                {withYield
                  ? `Lançar rendimento e fechar até ${d(summary.statementDate)}`
                  : needsTax
                    ? `Informar IR e fechar até ${d(summary.statementDate)}`
                    : `Fechar até ${d(summary.statementDate)}`}
              </Button>
              {closeBlocker && (
                <span
                  id="close-blocker"
                  className="text-xs text-muted-foreground"
                >
                  {closeBlocker}
                </span>
              )}
            </div>
          )}
        </div>
      </dl>
      {revision && canManage && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-5">
          <p className="min-w-0 flex-1 basis-80 text-sm">
            O banco corrigiu o saldo de {d(revision.date)} depois do fechamento:
            de{" "}
            <span className="font-financial tabular-nums">
              {formatCurrency(revision.from)}
            </span>{" "}
            para{" "}
            <span className="font-financial tabular-nums">
              {formatCurrency(revision.to)}
            </span>
            . A diferença é uma transferência com a aplicação automática; o
            fechamento não muda.
          </p>
          <Button
            size="sm"
            className="h-9"
            disabled={applying}
            onClick={async () => {
              setApplying(true);
              await onApplyRevision();
              setApplying(false);
            }}
          >
            {applying && <Loader2 className="h-4 w-4 animate-spin" />}
            Lançar correção de {formatCurrency(Math.abs(revision.line.amount))}
          </Button>
        </div>
      )}
    </section>
  );
}

function Figure({
  label,
  action,
  children,
}: {
  label: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 px-4 py-4 min-w-0 border-b odd:border-r sm:px-5 lg:border-b-0 lg:border-r">
      <dt className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
        {label}
        {action}
      </dt>
      <dd className="flex flex-col gap-0.5 [&>span:first-child]:text-lg [&>span:first-child]:font-semibold">
        {children}
      </dd>
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <span className="text-xs text-muted-foreground">{children}</span>;
}

/** Para CSV, que não traz saldo; também corrige um OFX sem LEDGERBAL. */
function StatementBalanceEditor({
  account,
  companyId,
  onSave,
  asText,
}: {
  account: BankAccount;
  companyId: string;
  onSave: (balance: number, date: Date) => Promise<void>;
  /** Saldo ainda não informado: o gatilho vira o próprio valor da célula. */
  asText?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(Math.abs(account.statementBalance ?? 0));
  const [negative, setNegative] = useState((account.statementBalance ?? 0) < 0);
  // Aplicação é conferida no dia a dia: o padrão é hoje.
  const [date, setDate] = useState(
    format(
      (!isInvestment(account) && account.statementBalanceDate) || new Date(),
      "yyyy-MM-dd",
    ),
  );
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [bankNet, setBankNet] = useState<number | null>(null);

  // Extrato da aplicação (PDF ou print): a IA só preenche, quem salva é o usuário.
  const readStatement = async (file: File) => {
    setReading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("companyId", companyId);
      const res = await fetch("/api/internal/investment-statement", {
        method: "POST",
        body,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setValue(data.grossBalance);
      if (data.date) setDate(data.date);
      setBankNet(data.netBalance);
      toast.success("Saldo lido do extrato", {
        description: data.date
          ? "Confira o valor e a data antes de salvar."
          : "Sem data no arquivo: confira a data antes de salvar.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Não consegui ler o extrato.",
      );
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    const [y, m, dd] = date.split("-").map(Number);
    if (!y || !m || !dd) return;
    setSaving(true);
    try {
      await onSave(negative ? -value : value, new Date(y, m - 1, dd));
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {asText ? (
          <button
            type="button"
            className={cn(
              "self-start text-sm font-medium text-link underline underline-offset-2 hover:no-underline",
              focusRing,
            )}
          >
            {isInvestment(account) ? "Informar saldo bruto" : "Informar saldo"}
          </button>
        ) : (
          <button
            type="button"
            className={cn(
              "-my-1 flex h-6 w-6 items-center justify-center hover:bg-muted hover:text-foreground",
              focusRing,
            )}
            aria-label={
              isInvestment(account)
                ? "Atualizar saldo bruto"
                : "Corrigir saldo do extrato"
            }
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-3" align="start">
        <p className="text-sm font-medium">
          {isSweep(account)
            ? "Saldo principal no banco"
            : isInvestment(account)
              ? "Saldo bruto no banco"
              : "Saldo final do extrato"}
        </p>
        {isSweep(account) && (
          <p className="text-xs text-muted-foreground">
            Vem sozinho do OFX da conta corrente (linha &ldquo;SDO APLIC
            AUT&rdquo;). O rendimento cai na conta corrente.
          </p>
        )}
        {isInvestment(account) && !isSweep(account) && (
          <>
            <p className="text-xs text-muted-foreground">
              Atualize quando quiser. O rendimento só é lançado ao fechar.
            </p>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="w-full has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <label aria-disabled={reading}>
                {reading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileUp className="h-4 w-4" />
                )}
                {reading ? "Lendo…" : "Ler do extrato (PDF ou print)"}
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={reading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) readStatement(file);
                  }}
                />
              </label>
            </Button>
          </>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="stmt-balance">Saldo</Label>
          <CurrencyInput
            id="stmt-balance"
            value={value}
            onChange={setValue}
            className="font-financial tabular-nums"
          />
          {bankNet !== null && (
            <p className="text-xs text-muted-foreground">
              Líquido no extrato:{" "}
              <span className="font-financial tabular-nums">
                {formatCurrency(bankNet)}
              </span>
            </p>
          )}
        </div>
        {!isInvestment(account) && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={negative}
              onCheckedChange={(v) => setNegative(!!v)}
            />
            Saldo devedor (negativo)
          </label>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="stmt-date">Ao fim do dia</Label>
          <Input
            id="stmt-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button size="sm" onClick={save} disabled={saving}>
            Salvar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
