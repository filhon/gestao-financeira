"use client";

import { Suspense, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TELA, Titulo } from "@/components/ui/tela";
import { BulkImportDialog } from "@/components/features/finance/BulkImportDialog";
import { TransactionForm } from "@/components/features/finance/TransactionForm";
import {
  TransactionList,
  refreshTransactionList,
} from "@/components/features/finance/TransactionList";
import { useAuth } from "@/components/providers/AuthProvider";
import { useCompany } from "@/components/providers/CompanyProvider";
import { usePermissions } from "@/hooks/usePermissions";
import { useCostCenterBalances, useCostCenters } from "@/hooks/useCostCenters";
import { transactionService } from "@/lib/services/transactionService";
import {
  findSimilar,
  recurrenceService,
} from "@/lib/services/recurrenceService";
import { RecurringTransactionTemplate } from "@/lib/types";
import { TransactionFormData } from "@/lib/validations/transaction";
import { friendlyError } from "@/lib/errors";

const COPY = {
  payable: {
    title: "Contas a Pagar",
    newButton: "Nova Conta",
    modalTitle: "Nova Conta a Pagar",
    created: "Conta a pagar criada com sucesso!",
    error: "Erro ao salvar conta a pagar.",
  },
  receivable: {
    title: "Contas a Receber",
    newButton: "Nova Conta",
    modalTitle: "Nova Conta a Receber",
    created: "Conta a receber criada com sucesso!",
    error: "Erro ao salvar conta a receber.",
  },
} as const;

/** Página de contas a pagar ou a receber: cabeçalho, criação, importação e lista. */
export function TransactionsPage({ type }: { type: "payable" | "receivable" }) {
  const copy = COPY[type];
  const { user } = useAuth();
  const { selectedCompany } = useCompany();
  const { canCreatePayables, canCreateReceivables } = usePermissions();
  const canCreate =
    type === "payable" ? canCreatePayables : canCreateReceivables;
  const qc = useQueryClient();

  // Mesmo cache do formulário: abrir "Nova conta" não espera rede, e os saldos
  // do ano ficam quentes para o aviso de envelope da despesa.
  const { costCenters } = useCostCenters(selectedCompany?.id);
  useCostCenterBalances(
    type === "payable" ? selectedCompany?.id : undefined,
    costCenters,
    new Date().getFullYear(),
  );

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fornecedor/cliente já escolhido quando vem da página da entidade
  const [presetEntityId, setPresetEntityId] = useState<string | undefined>();

  // "Nova conta…" no Ctrl+K chega com ?novo=1 (e da página da entidade, com
  // &entidade=id): abre o formulário direto.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!canCreate || !params.has("novo")) return;
    setPresetEntityId(params.get("entidade") ?? undefined);
    setIsFormOpen(true);
    window.history.replaceState(null, "", window.location.pathname);
  }, [canCreate]);

  const closeForm = () => {
    setIsFormOpen(false);
    setIsFormDirty(false);
    setPresetEntityId(undefined);
  };
  // Fechar com Esc, no X ou em Cancelar não descarta o que foi digitado sem
  // perguntar.
  const requestClose = () =>
    isFormDirty ? setConfirmDiscard(true) : closeForm();

  const handleSubmit = async (
    data: TransactionFormData,
    { keepOpen }: { keepOpen: boolean },
  ) => {
    if (!user || !selectedCompany) return false;
    try {
      setIsSubmitting(true);
      if (data.recurrence?.isRecurring) {
        const template = {
          companyId: selectedCompany.id,
          description: data.description,
          amount: data.amount,
          type,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          frequency: data.recurrence.frequency as any,
          interval: data.recurrence.interval || 1,
          nextDueDate: data.dueDate,
          ...(data.recurrence.endDate && { endDate: data.recurrence.endDate }),
          active: true,
          // Linha digitável, nº do documento, competência e anexos são de cada
          // ocorrência: copiá-los para o modelo repetiria o mesmo boleto todo mês.
          baseTransactionData: {
            costCenterAllocation: data.costCenterAllocation,
            accountId: data.accountId,
            supplierOrClient: data.supplierOrClient,
            entityId: data.entityId,
            entityBankAccountId: data.entityBankAccountId,
            paymentMethod: data.paymentMethod,
            requestOrigin: data.requestOrigin,
            isReimbursement: data.isReimbursement ?? false,
            details: data.details || "",
            notes: data.notes || "",
          },
        };
        // Antes de gravar: duas recorrências iguais geram o mesmo lançamento
        // todo mês, e só se descobre quando a segunda conta é paga.
        const existing = await recurrenceService
          .getTemplates(selectedCompany.id, { active: true })
          .then((all) =>
            findSimilar(all, template as RecurringTransactionTemplate),
          )
          .catch(() => undefined);
        await recurrenceService.createTemplate(template);
        if (existing) {
          toast.warning(
            `Recorrência criada, mas já existe uma igual: "${existing.description}".`,
            {
              description: "Confira para não gerar a mesma conta em dobro.",
              action: {
                label: "Ver",
                onClick: () =>
                  window.location.assign(
                    "/financeiro/recorrencias?filtro=duplicadas",
                  ),
              },
            },
          );
        } else {
          toast.success("Recorrência criada.");
        }
      } else {
        await transactionService.create(
          data,
          { uid: user.uid, email: user.email },
          selectedCompany.id,
        );
        toast.success(
          data.status === "pending_approval"
            ? "Conta enviada para aprovação."
            : copy.created,
        );
      }
      refreshTransactionList(qc, type);
      if (!keepOpen) closeForm();
      return true;
    } catch (error) {
      console.error("Error saving transaction:", error);
      // A recusa por saldo vem do servidor já redigida com os valores em jogo;
      // trocá-la por um texto genérico esconderia justamente o que resolve.
      toast.error(friendlyError(error, copy.error));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={TELA} data-larga>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <Titulo>{copy.title}</Titulo>
          <p className="text-sm text-muted-foreground">
            {selectedCompany?.name}
          </p>
        </div>
        {canCreate && (
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-11 px-4 max-sm:w-11 max-sm:px-0 md:h-9"
              aria-label="Importar transações"
              onClick={() => setIsImportOpen(true)}
            >
              <Upload className="h-4 w-4" />
              <span className="hidden sm:inline">Importar</span>
            </Button>
            <Button
              size="sm"
              className="h-11 px-4 max-sm:w-11 max-sm:px-0 md:h-9"
              aria-label={copy.modalTitle}
              onClick={() => setIsFormOpen(true)}
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">{copy.newButton}</span>
            </Button>
          </div>
        )}
      </div>

      {/* A lista lê ?tab=: useSearchParams exige Suspense no pré-render. */}
      <Suspense fallback={null}>
        <TransactionList
          type={type}
          onCreate={canCreate ? () => setIsFormOpen(true) : undefined}
        />
      </Suspense>

      <Sheet
        open={isFormOpen}
        onOpenChange={(open) => (open ? setIsFormOpen(true) : requestClose())}
      >
        <SheetContent
          // Clique fora não fecha: no painel lateral é fácil errar o alvo.
          onInteractOutside={(e) => e.preventDefault()}
          // Só o corpo rola: título e empresa ficam sempre à vista.
          className="w-full gap-0 overflow-visible p-0 sm:max-w-4xl"
        >
          <SheetHeader className="shrink-0 gap-0.5 border-b px-6 py-4">
            <SheetTitle className="text-lg">{copy.modalTitle}</SheetTitle>
            {/* Quem troca de empresa o dia todo precisa ver onde vai gravar. */}
            <SheetDescription>em {selectedCompany?.name}</SheetDescription>
          </SheetHeader>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-6 pt-5"
            style={{ "--form-inset": "1.5rem" } as React.CSSProperties}
          >
            <TransactionForm
              type={type}
              variant="create"
              defaultValues={
                presetEntityId ? { entityId: presetEntityId } : undefined
              }
              onSubmit={handleSubmit}
              isLoading={isSubmitting}
              onCancel={requestClose}
              onDirtyChange={setIsFormDirty}
            />
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Descartar lançamento?"
        description="O que foi preenchido será perdido."
        confirmText="Descartar"
        cancelText="Continuar editando"
        variant="destructive"
        onConfirm={closeForm}
      />

      <BulkImportDialog
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onSuccess={() => refreshTransactionList(qc, type)}
        type={type}
      />
    </div>
  );
}
