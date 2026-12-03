"use client";

// Cópia de hebron-suite/packages/ui/src/components/theme-provider.tsx (tema compartilhado entre os apps da suíte).

import * as React from "react";
import { useEffect } from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { THEME_COOKIE, readThemeCookie } from "@/components/theme-cookie-script";

// Tema compartilhado pelos apps da suíte: o next-themes guarda a escolha no localStorage, que é por
// subdomínio; o cookie hb_theme em .fincontrol.ia.br leva a escolha aos outros apps.
// A ida (cookie → localStorage) é o ThemeCookieScript no <head>; a volta é esta.
function ThemeCookieSync() {
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    if (!theme) return;
    const domain = location.hostname.endsWith(".fincontrol.ia.br") ? "; domain=.fincontrol.ia.br" : "";
    const secure = location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax${domain}${secure}`;
  }, [theme]);

  // Trocou o tema em outro app com esta aba aberta: ao voltar para cá, vale a escolha nova.
  useEffect(() => {
    const onVisible = () => {
      const saved = document.visibilityState === "visible" && readThemeCookie(document.cookie);
      if (saved && saved !== theme) setTheme(saved);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [theme, setTheme]);

  return null;
}

export function ThemeProvider({ children, ...props }: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <ThemeCookieSync />
      {children}
    </NextThemesProvider>
  );
}
