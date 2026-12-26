import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Invalida o cache persistido do React Query a cada build.
  env: { NEXT_PUBLIC_BUILD_ID: String(Date.now()) },

  // O layout raiz lê docs/NOVIDADES.md em runtime; garante que o arquivo
  // acompanhe o bundle do servidor em qualquer rota. Idem para a documentação
  // da API, servida em /api/internal/api-docs.
  outputFileTracingIncludes: {
    "/**": ["./docs/NOVIDADES.md"],
    "/api/internal/api-docs": ["./docs/API_EXTERNA_DOCUMENTACAO_INTEGRACAO.md"],
  },

  compiler: {
    // Remove console.log em produção, mantém console.error
    removeConsole:
      process.env.NODE_ENV === "production" ? { exclude: ["error"] } : false,
  },

  poweredByHeader: false,

  async headers() {
    return [
      // ── CORS para a API externa ──────────────────────────────────────────
      // Permite que aplicações externas chamem /api/v1/* a partir do browser.
      // Métodos restritos ao necessário; requests com credentials não são
      // permitidos (a autenticação é feita por headers HMAC, não cookies).
      {
        source: "/api/v1/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "x-api-key, x-timestamp, x-signature, content-type",
          },
          {
            key: "Access-Control-Max-Age",
            value: "86400",
          },
        ],
      },
      // ── Pré-visualização de comprovantes ─────────────────────────────────
      // O proxy é embutido no painel de revisão (<iframe>); com DENY o
      // navegador recusa e a prévia nunca aparece. Só o próprio app embute.
      {
        source: "/api/internal/storage-proxy",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // ── Segurança geral ──────────────────────────────────────────────────
      {
        source: "/((?!api/internal/storage-proxy).*)",
        headers: [
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          // Mesma política do Tarefas (PLANO_SUITE_HEBRON §6.5).
          // ponytail: sem script-src/connect-src; exige nonce por requisição
          // (scripts inline do Next) e lista de Firebase/Storage/Sentry.
          // Pendente em PLANO_SUITE_HEBRON §8.5 item 9.
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      // ── Magic-links de aprovação e de autorização de lote ───────────────
      // Impede que o token na URL vaze via cabeçalho Referer ao navegar para
      // qualquer recurso externo carregado pela página (imagens, fontes, etc.).
      // Fica por último: na mesma chave, vale a última regra que casa.
      {
        source: "/:page(approve-batch|authorize-batch)/:path*",
        headers: [
          {
            key: "Referrer-Policy",
            value: "no-referrer",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
