// Cópia de hebron-suite/packages/ui/src/components/theme-cookie-script.tsx (tema compartilhado entre os apps da suíte).
// Sem "use client": o layout raiz (servidor) renderiza o script; o ThemeProvider usa a leitura.
export const THEME_COOKIE = "hb_theme";
const THEME_RE = /(?:^|;\s*)hb_theme=(light|dark|system)(?:;|$)/;

export const readThemeCookie = (cookie: string) => cookie.match(THEME_RE)?.[1];

/**
 * Vai no <head> do layout raiz, antes do script do next-themes (que roda no <body>): copia o tema
 * escolhido em outro app da suíte (cookie hb_theme) para o localStorage deste, e a página já
 * pinta com ele, sem piscar. Só aceita light/dark/system; nada da página entra no script.
 */
export function ThemeCookieScript() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `try{var m=document.cookie.match(${THEME_RE});if(m)localStorage.setItem("theme",m[1])}catch(e){}`,
      }}
    />
  );
}
