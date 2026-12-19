/**
 * POST /api/v1/payables   cria até 50 contas a pagar em rascunho
 * GET  /api/v1/payables   situação por `externalRef` (repetível, até 100)
 *
 * A referência é a chave de idempotência: repetir o pedido devolve a mesma
 * conta. Regras em `lib/api/payables.ts`, gravação em `lib/api/payablesAdmin.ts`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateApiRequest } from "@/lib/api/apiAuth";
import { writeApiAuditLog } from "@/lib/api/apiAudit";
import { ApiErrors, apiSuccess } from "@/lib/api/apiResponse";
import { externalRefSchema, payablesRequestSchema } from "@/lib/api/payables";
import { processPayables, readPayables } from "@/lib/api/payablesAdmin";
import type { AuthenticatedApiContext } from "@/lib/api/types";
import { logger } from "@/lib/logger";

export const maxDuration = 60;

const MAX_REFS = 100;

const audit = (
  request: NextRequest,
  context: AuthenticatedApiContext,
  queryParams: Record<string, string>,
) =>
  writeApiAuditLog(context, {
    endpoint: "/api/v1/payables",
    method: request.method,
    queryParams,
    statusCode: 200,
    ipAddress:
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "127.0.0.1",
    userAgent: request.headers.get("user-agent") ?? "",
  });

export async function POST(request: NextRequest) {
  const body = await request.text();
  const auth = await authenticateApiRequest(request, "payables", body);
  if (!auth.success) return auth.response;
  const { companyId, requestId, apiKeyName } = auth.context;

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return ApiErrors.badRequest("Invalid JSON body");
  }
  const parsed = payablesRequestSchema.safeParse(json);
  if (!parsed.success) {
    return ApiErrors.badRequest(z.prettifyError(parsed.error));
  }

  try {
    const results = await processPayables(companyId, apiKeyName, parsed.data);
    const count = (r: string) =>
      String(results.filter((x) => x.result === r).length);
    await audit(request, auth.context, {
      dryRun: String(parsed.data.dryRun),
      total: String(results.length),
      created: count("created"),
      error: count("error"),
    });
    return apiSuccess(results, {
      requestId,
      companyId,
      extra: { dryRun: parsed.data.dryRun },
      cacheControl: "no-store",
    });
  } catch (error) {
    logger.error("API payables POST error", { requestId, companyId, error });
    return ApiErrors.internalError(requestId);
  }
}

export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request, "payables");
  if (!auth.success) return auth.response;
  const { companyId, requestId } = auth.context;

  const refs = z
    .array(externalRefSchema)
    .min(1)
    .max(MAX_REFS)
    .safeParse(new URL(request.url).searchParams.getAll("externalRef"));
  if (!refs.success) return ApiErrors.badRequest(z.prettifyError(refs.error));

  try {
    const found = await readPayables(companyId, refs.data);
    await audit(request, auth.context, { total: String(refs.data.length) });
    return apiSuccess([...found.values()], {
      requestId,
      companyId,
      cacheControl: "no-store",
    });
  } catch (error) {
    logger.error("API payables GET error", { requestId, companyId, error });
    return ApiErrors.internalError(requestId);
  }
}
