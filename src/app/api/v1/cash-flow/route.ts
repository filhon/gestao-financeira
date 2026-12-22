/**
 * GET /api/v1/cash-flow?year=2027
 *
 * O caixa do ano, só de leitura: o saldo em 1º de janeiro; o que entrou, saiu e
 * está previsto, por mês e centro de custo; as contas criadas pela API, uma a
 * uma; e os centros, com o que cada um recebeu na distribuição do ano. Valores
 * em centavos. As contas são as do Fluxo de caixa (`lib/yearCash.ts`).
 */
import type { NextRequest } from "next/server";
import { getCompanyData, wallClock } from "@/lib/analyticsServer";
import { authenticateApiRequest } from "@/lib/api/apiAuth";
import { extractQueryParams, writeApiAuditLog } from "@/lib/api/apiAudit";
import { apiError, ApiErrors, apiSuccess } from "@/lib/api/apiResponse";
import { readLedgerBalances } from "@/lib/api/costCenterLedgerAdmin";
import { parentOf } from "@/lib/costCenterTree";
import { logger } from "@/lib/logger";
import { buildYearCash } from "@/lib/yearCash";
import { format } from "date-fns";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request, "financialSummary");
  if (!auth.success) return auth.response;
  const { companyId, requestId } = auth.context;

  const today = wallClock(new Date());
  const param = new URL(request.url).searchParams.get("year") ?? "";
  const year = Number(param);
  if (!/^\d{4}$/.test(param) || year < 2000 || year > today.getFullYear() + 5) {
    return ApiErrors.badRequest(
      `Parâmetro 'year' inválido. Use um ano entre 2000 e ${today.getFullYear() + 5}.`,
    );
  }

  try {
    const data = await getCompanyData(companyId, false);
    // Uma soma pela metade pareceria certa.
    if (data.capped) {
      logger.error("API cash-flow: too many transactions", {
        requestId,
        companyId,
      });
      return apiError(
        503,
        "TOO_MANY_TRANSACTIONS",
        "A empresa passou do limite de lançamentos desta leitura.",
        { requestId },
      );
    }
    const balances = await readLedgerBalances(
      companyId,
      data.costCenters,
      year,
    );
    const cash = buildYearCash(data.transactions, data.templates, {
      year,
      today,
      todayBalance: data.currentBalance,
    });

    await writeApiAuditLog(auth.context, {
      endpoint: "/api/v1/cash-flow",
      method: "GET",
      queryParams: extractQueryParams(request.url),
      statusCode: 200,
      ipAddress:
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        "127.0.0.1",
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return apiSuccess(
      {
        year,
        today: format(today, "yyyy-MM-dd"),
        ...cash,
        costCenters: data.costCenters.map((c) => ({
          id: c.id,
          code: c.code ?? null,
          name: c.name,
          parentId: parentOf(c),
          archived: !!c.archived,
          receivedCents: Math.round((balances[c.id]?.received ?? 0) * 100),
        })),
      },
      { requestId, companyId, cacheControl: "no-store" },
    );
  } catch (error) {
    logger.error("API cash-flow error", { requestId, companyId, error });
    return ApiErrors.internalError(requestId);
  }
}
