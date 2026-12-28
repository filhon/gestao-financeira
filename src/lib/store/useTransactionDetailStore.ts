import { create } from "zustand";
import { sairDaTela } from "@/components/ui/descarte";
import { Transaction } from "@/lib/types";

interface TransactionDetailState {
  transaction: Transaction | null;
  isOpen: boolean;
  /** De qual lista, no mesmo painel, a conta foi aberta: o painel ganha o caminho de volta. */
  volta: { titulo: string; fechar: () => void } | null;
  openTransaction: (
    transaction: Transaction,
    options?: { volta?: { titulo: string; fechar: () => void } },
  ) => void;
  close: () => void;
}

export const useTransactionDetailStore = create<TransactionDetailState>(
  (set, get) => ({
    transaction: null,
    isOpen: false,
    volta: null,
    openTransaction: (transaction, options) => {
      const abrir = () =>
        set({ transaction, isOpen: true, volta: options?.volta ?? null });
      // Trocar de conta com o painel aberto não apaga o que foi escrito nele sem perguntar.
      if (get().isOpen) sairDaTela(abrir);
      else abrir();
    },
    close: () => set({ isOpen: false }),
  }),
);

/** A conta aberta no painel, para marcar a linha dela na lista. */
export const useOpenTransactionId = () =>
  useTransactionDetailStore((s) => (s.isOpen ? s.transaction?.id : undefined));
