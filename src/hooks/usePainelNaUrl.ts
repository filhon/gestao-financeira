"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { voltar } from "@/lib/voltar";

/** Os painéis com link próprio. Um por vez: abrir um tira os outros do endereço. */
const CHAVES = [
  "aberta",
  "chamado",
  "item",
  "lancamento",
  "nota",
  "plano",
  "recorrencia",
  "reembolso",
] as const;
type Chave = (typeof CHAVES)[number];

const ler = (chave: Chave) =>
  new URLSearchParams(window.location.search).get(chave);
const com = (mudar: (p: URLSearchParams) => void) => {
  const p = new URLSearchParams(window.location.search);
  mudar(p);
  return p.size ? `?${p}` : window.location.pathname;
};
/** Este passo do histórico foi aberto por um painel. */
const noPainel = () => !!window.history.state?.painel;
/** O fechar já pediu o Voltar e ele ainda não chegou: um segundo sairia da tela. */
let voltando = false;

/** Põe o item no endereço. O painel ganha um passo no histórico; trocar de item não. */
export function abrirNaUrl(chave: Chave, id: string) {
  if (voltando) {
    window.addEventListener("popstate", () => abrirNaUrl(chave, id), {
      once: true,
    });
    return;
  }
  const url = com((p) => {
    CHAVES.forEach((c) => p.delete(c));
    p.set(chave, id);
  });
  // O estado inteiro levaria a marca do Next, e ele não veria a mudança.
  if (noPainel()) window.history.replaceState({ painel: true }, "", url);
  else window.history.pushState({ painel: true }, "", url);
}

/** Tira o item do endereço e gasta o passo que ele abriu; o resto do endereço fica. */
export function fecharNaUrl(chave: Chave) {
  if (voltando) return;
  const url = com((p) => p.delete(chave));
  // Veio pronto num link: não há passo para gastar.
  if (!noPainel()) return window.history.replaceState(null, "", url);
  voltando = true;
  window.addEventListener(
    "popstate",
    () => {
      voltando = false;
      if (com(() => {}) !== url) window.history.replaceState(null, "", url);
    },
    { once: true },
  );
  voltar();
}

/** A troca de empresa fecha o painel aberto, tenha link ou não. */
export const fecharPainel = () =>
  document
    .querySelector<HTMLElement>(
      '[data-painel][data-state="open"] [data-fechar]',
    )
    ?.click();

/**
 * Para o painel cujo item vive no estado da tela: o endereço acompanha o que está aberto, e um
 * link ou o Voltar chama `mudar`. O conteúdo do painel leva `data-na-url`.
 */
export function usePainelNaUrl(
  chave: Chave,
  id: string | null,
  mudar: (id: string | null) => void,
  /** Já dá para abrir o item de um link (a empresa ou a lista chegou). */
  pronto = true,
) {
  const naUrl = useSearchParams().get(chave);
  const anterior = useRef<string | null>(null);
  const atual = useRef({ id, mudar });
  useEffect(() => {
    atual.current = { id, mudar };
  });
  useEffect(() => {
    const antes = anterior.current;
    anterior.current = id;
    if (id) {
      if (ler(chave) !== id) abrirNaUrl(chave, id);
    } else if (antes && ler(chave) === antes) fecharNaUrl(chave);
  }, [chave, id]);
  useEffect(() => {
    if (!pronto) return;
    // O endereço de agora, e não o que o React ainda está entregando.
    const agora = ler(chave);
    if (agora !== atual.current.id) atual.current.mudar(agora);
  }, [chave, naUrl, pronto]);
}
