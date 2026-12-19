/**
 * GET /api/v1/chart-of-accounts
 *
 * Contas do plano que podem receber despesa: analíticas, não arquivadas, de
 * despesa ou patrimoniais. Permissão `payables`.
 */
import type { NextRequest } from "next/server";
import { authenticateApiRequest } from "@/lib/api/apiAuth";
import { writeApiAuditLog } from "@/lib/api/apiAudit";
import { ApiErrors, apiSuccess } from "@/lib/api/apiResponse";
import { compareCodes, natureFitsSide } from "@/lib/chartOfAccounts";
import { adminDb } from "@/lib/firebase/admin";
import { logger } from "@/lib/logger";
import type { ChartAccount } from "@/lib/types";

export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request, "payables");
  if (!auth.success) return auth.response;
  const { companyId, requestId } = auth.context;

  try {
    const snap = await adminDb
      .collection("chart_of_accounts")
      .where("companyId", "==", companyId)
      .get();
    const accounts = snap.docs
      .map((d) => ({ ...d.data(), id: d.id }) as ChartAccount)
      .filter(
        (a) =>
          a.type === "analytic" &&
          !a.archived &&
          natureFitsSide(a.nature, "expense"),
      )
      .sort((a, b) => compareCodes(a.code, b.code))
      .map(({ id, code, name }) => ({ id, code, name }));

    await writeApiAuditLog(auth.context, {
      endpoint: "/api/v1/chart-of-accounts",
      method: "GET",
      queryParams: {},
      statusCode: 200,
      ipAddress:
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        "127.0.0.1",
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return apiSuccess(accounts, {
      requestId,
      companyId,
      extra: { total: accounts.length },
      cacheControl: "no-store",
    });
  } catch (error) {
    logger.error("API chart-of-accounts error", {
      requestId,
      companyId,
      error,
    });
    return ApiErrors.internalError(requestId);
  }
}
