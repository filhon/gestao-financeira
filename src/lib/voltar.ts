// O Voltar do navegador, antes do Next. Na janela, os ouvintes do popstate rodam na ordem em que
// foram registrados, e só o instrumentation-client roda antes de o Next registrar o dele.
type Guarda = () => boolean;
let guarda: Guarda | null = null;
let nosso = false;
let refazendo = false;

/** Quem recebe o Voltar primeiro: true segura a pessoa na tela. */
export const guardarVoltar = (g: Guarda | null) => {
  guarda = g;
};

/** O Voltar dado pelo código, e não pela pessoa: passa sem perguntar nada. */
export const voltar = () => {
  nosso = true;
  window.history.back();
};

/** O que está aberto por cima da tela. O painel que está na URL (data-na-url) já fecha com ela. */
const ABERTO =
  '[role="dialog"][data-state="open"]:not([data-na-url]), [role="alertdialog"][data-state="open"], dialog[open]';

/** Com um diálogo, uma folha ou um menu aberto, Voltar fecha só ele, como o Esc. */
function fecharAberto() {
  const aberto = [...document.querySelectorAll(ABERTO)].at(-1);
  if (!aberto) return false;
  if (aberto instanceof HTMLDialogElement) aberto.close();
  else
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  return true;
}

export const ouvirVoltar = () =>
  window.addEventListener("popstate", (e) => {
    if (refazendo) {
      refazendo = false;
      return e.stopImmediatePropagation();
    }
    if (nosso) {
      nosso = false;
      return;
    }
    if (!fecharAberto() && !guarda?.()) return;
    // O Next nem vê o Voltar, e a tela fica como estava.
    e.stopImmediatePropagation();
    refazendo = true;
    window.history.forward();
  });
