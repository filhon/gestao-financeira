"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { create } from "zustand";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { guardarVoltar, voltar } from "@/lib/voltar";

/** Cada lugar com algo escrito e ainda não salvo. */
const rascunhos = new Set<{ limpar: () => void }>();

/** Para onde a pessoa ia quando a pergunta apareceu. */
const usePergunta = create<{ ir: (() => void) | null }>(() => ({ ir: null }));
const perguntar = (ir: () => void) => usePergunta.setState({ ir });

const largarTudo = () => {
  const todos = [...rascunhos];
  rascunhos.clear();
  todos.forEach((r) => r.limpar());
};

/** Sair por código (Ctrl+K, atalho, troca de empresa): pergunta se algo na tela se perderia. */
export const sairDaTela = (ir: () => void) => {
  if (rascunhos.size === 0) return ir();
  perguntar(() => {
    largarTudo();
    ir();
  });
};

/**
 * Diz se há algo escrito neste painel, diálogo ou página. Devolve o `sair` dele, para o X, o Esc,
 * o clique fora e o Cancelar: pergunta antes de apagar. O menu, os links, o Voltar e o fechar a
 * aba já são cuidados pelo `Descarte`.
 * `limpar`: volta ao estado sem edição quando a saída não desmonta este lugar.
 */
export function useRascunho(sujo: boolean, limpar?: () => void) {
  const limparRef = useRef(limpar);
  useEffect(() => {
    limparRef.current = limpar;
  });
  useEffect(() => {
    if (!sujo) return;
    const rascunho = { limpar: () => limparRef.current?.() };
    rascunhos.add(rascunho);
    return () => {
      rascunhos.delete(rascunho);
    };
  }, [sujo]);
  return useCallback(
    (ir: () => void) => (sujo ? perguntar(ir) : ir()),
    [sujo],
  );
}

/** Um só, na moldura do app: a pergunta, e as saídas que tiram a pessoa da tela. */
export function Descarte() {
  const ir = usePergunta((s) => s.ir);
  // O endereço da tela que se vê: no popstate, o do navegador já é o de destino.
  const endereco = `${usePathname()}?${useSearchParams()}`;
  useEffect(() => {
    guardarVoltar(() => {
      const { pathname, search } = window.location;
      // Um link para outra parte da mesma página (#ia) também passa por aqui, e nada se perde.
      if (
        rascunhos.size === 0 ||
        `${pathname}?${new URLSearchParams(search)}` === endereco
      )
        return false;
      sairDaTela(voltar);
      return true;
    });
    return () => guardarVoltar(null);
  }, [endereco]);
  useEffect(() => {
    const fecharAba = (e: BeforeUnloadEvent) => {
      if (rascunhos.size > 0) e.preventDefault();
    };
    const link = (e: MouseEvent) => {
      if (
        rascunhos.size === 0 ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.altKey
      )
        return;
      const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      // Outra aba e arquivo não tiram nada da tela; outro site passa pelo fecharAba.
      if (
        !a ||
        a.target === "_blank" ||
        a.hasAttribute("download") ||
        a.origin !== window.location.origin ||
        a.pathname + a.search ===
          window.location.pathname + window.location.search
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      sairDaTela(() => a.click());
    };
    window.addEventListener("beforeunload", fecharAba);
    // Na janela e na descida: antes do Link do Next.
    window.addEventListener("click", link, true);
    return () => {
      window.removeEventListener("beforeunload", fecharAba);
      window.removeEventListener("click", link, true);
    };
  }, []);
  return (
    <ConfirmDialog
      open={!!ir}
      onOpenChange={(o) => !o && usePergunta.setState({ ir: null })}
      title="Descartar o que você escreveu?"
      description="O que você mudou aqui ainda não foi salvo."
      confirmText="Descartar"
      cancelText="Continuar editando"
      variant="destructive"
      onConfirm={() => ir?.()}
    />
  );
}
