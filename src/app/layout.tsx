import type { Metadata, Viewport } from "next";
import { Parkinsans, Titillium_Web } from "next/font/google";
import "./globals.css";
import { ToastProvider } from "@/components/providers/ToastProvider";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeCookieScript } from "@/components/theme-cookie-script";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Identidade Hebron ASEEC: Parkinsans em títulos, Titillium no corpo.
// Titillium não tem peso 500: no visual 2, font-medium vale 600.
const parkinsans = Parkinsans({
  subsets: ["latin"],
  variable: "--font-parkinsans",
});
const titillium = Titillium_Web({
  subsets: ["latin"],
  weight: ["300", "400", "600", "700"],
  variable: "--font-titillium",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#191a1d" },
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
  ],
};

export const metadata: Metadata = {
  title: "Financeiro · Hebron ASEEC",
  description: "Sistema de Gestão Financeira",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black",
    title: "Financeiro",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
    shortcut: "/icons/icon-32.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // ds-v2: visual 2 da suíte (README, "Padrão visual").
    <html lang="pt-BR" className="ds-v2" suppressHydrationWarning>
      <head>
        <ThemeCookieScript />
      </head>
      <body
        className={`${parkinsans.variable} ${titillium.variable} font-sans`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <SpeedInsights />
          <Analytics />
          <ToastProvider />
        </ThemeProvider>
      </body>
    </html>
  );
}
