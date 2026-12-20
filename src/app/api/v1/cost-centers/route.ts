/**
 * GET /api/v1/cost-centers
 *
 * Retorna a lista de centros de custo da empresa vinculada à API Key.
 *
 * Query params:
 *   - parentId (string, opcional): filtrar filhos de um centro específico (usar "root" para raiz)
 *   - includeHierarchy (boolean): retornar em estrutura hierárquica (padrão: false)
 *   - includeBudget (boolean): incluir dados de orçamento e saldo disponível (padrão: false)
 */
import type { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { authenticateApiRequest } from "@/lib/api/apiAuth";
import { writeApiAuditLog, extractQueryParams } from "@/lib/api/apiAudit";
import { apiSuccess, ApiErrors } from "@/lib/api/apiResponse";
import {
  sanitizeCostCenter,
  type SanitizedCostCenter,
} from "@/lib/api/apiSanitizer";
import type { CostCenter } from "@/lib/types";
import {
  readCostCenters,
  readLedgerBalances,
} from "@/lib/api/costCenterLedgerAdmin";
import { logger } from "@/lib/logger";

const COST_CENTERS_COLLECTION = "cost_centers";

interface RawCostCenter {
  id: string;
  name: string;
  code?: string;
  description?: string;
  parentId?: string | null;
  companyId: string;
  active?: boolean;
  allowedUserIds?: string[];
  approverEmail?: string;
  releaserEmail?: string;
  [key: string]: unknown;
}

/** Monta estrutura em árvore a partir de lista plana */
function buildHierarchy(items: SanitizedCostCenter[]): SanitizedCostCenter[] {
  const map = new Map<string, SanitizedCostCenter>();
  const roots: SanitizedCostCenter[] = [];

  for (const item of items) {
    map.set(item.id, { ...item, children: [] });
  }

  for (const item of map.values()) {
    if (item.parentId) {
      const parent = map.get(item.parentId);
      if (parent) {
        parent.children = parent.children ?? [];
        parent.children.push(item);
        continue;
      }
    }
    roots.push(item);
  }

  return roots;
}

export async function GET(request: NextRequest) {
  // ── Autenticação ──────────────────────────────────────────────────────────
  const auth = await authenticateApiRequest(request, "costCenters");
  if (!auth.success) return auth.response;
  const { context } = auth;
  const { companyId, requestId } = context;

  // ── Query params ─────────────────────────────────────────────────────────
  const { searchParams } = new URL(request.url);
  const parentIdParam = searchParams.get("parentId"); // "root" → sem parentId
  const includeHierarchy =
    searchParams.get("includeHierarchy") === "true" ||
    searchParams.get("includeHierarchy") === "1";
  const includeBudget =
    searchParams.get("includeBudget") === "true" ||
    searchParams.get("includeBudget") === "1";

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "127.0.0.1";

  try {
    // ── Buscar centros de custo ───────────────────────────────────────────
    // Filtro em memória: o centro criado pela tela não tem `active`, e a raiz
    // guarda o pai como "none". Na consulta, os dois ficariam de fora.
    const snapshot = await adminDb
      .collection(COST_CENTERS_COLLECTION)
      .where("companyId", "==", companyId)
      .orderBy("name")
      .get();
    const rawCostCenters = snapshot.docs
      .map((doc) => {
        const data = doc.data();
        return {
          ...data,
          id: doc.id,
          parentId: data.parentId === "none" ? null : data.parentId || null,
        } as RawCostCenter;
      })
      .filter(
        (cc) =>
          cc.active !== false &&
          (!parentIdParam ||
            cc.parentId === (parentIdParam === "root" ? null : parentIdParam)),
      );

    // ── Orçamento e uso (opcional) ────────────────────────────────────────
    const budgetMap = new Map<string, { amount: number; year: number }>();
    const usageMap = new Map<string, number>();

    if (includeBudget && rawCostCenters.length > 0) {
      const currentYear = new Date().getFullYear();

      // Envelope e consumo saem do razão. A árvore precisa estar completa por
      // causa do carry-over da raiz, então lê-se a empresa inteira mesmo
      // quando a resposta vem filtrada.
      try {
        const allCostCenters = await readCostCenters(companyId);
        const balances = await readLedgerBalances(
          companyId,
          allCostCenters,
          currentYear,
        );

        for (const cc of rawCostCenters) {
          const balance = balances[cc.id];
          if (!balance) continue;

          const envelope = balance.received + balance.carryIn;
          if (envelope <= 0) continue; // sem envelope, sem campos de orçamento

          budgetMap.set(cc.id, { amount: envelope, year: currentYear });
          // Consumo inclui a distribuição aos filhos: no envelope, distribuir
          // esvazia o bolso de quem distribuiu.
          usageMap.set(
            cc.id,
            balance.allocatedToChildren + balance.spentDirect,
          );
        }
      } catch (error) {
        // Hierarquia sem raiz única: responde sem os campos de orçamento em
        // vez de devolver número errado.
        logger.error("GET /api/v1/cost-centers: invalid hierarchy", {
          error,
          companyId,
          requestId,
        });
      }
    }

    // ── Sanitizar ─────────────────────────────────────────────────────────
    const sanitized: SanitizedCostCenter[] = rawCostCenters.map((cc) => {
      const budgetInfo = budgetMap.get(cc.id);
      const spent = usageMap.get(cc.id) ?? 0;

      // Os campos legados `budget`/`budgetYear` ainda existem nos documentos,
      // com valores congelados de antes do razão. Descartá-los aqui garante
      // que a resposta só carregue orçamento quando ele vier do envelope.
      const ccWithoutLegacyBudget = { ...cc };
      delete ccWithoutLegacyBudget.budget;
      delete ccWithoutLegacyBudget.budgetYear;

      const enriched = {
        ...ccWithoutLegacyBudget,
        ...(budgetInfo && {
          budget: budgetInfo.amount,
          budgetYear: budgetInfo.year,
          availableBalance: budgetInfo.amount - spent,
        }),
      };

      return sanitizeCostCenter(enriched as CostCenter);
    });

    // ── Hierarquia (opcional) ─────────────────────────────────────────────
    const result = includeHierarchy ? buildHierarchy(sanitized) : sanitized;

    // ── Auditoria ─────────────────────────────────────────────────────────
    await writeApiAuditLog(context, {
      endpoint: "/api/v1/cost-centers",
      method: "GET",
      queryParams: extractQueryParams(request.url),
      statusCode: 200,
      ipAddress: ip,
      userAgent: request.headers.get("user-agent") ?? "",
    });

    return apiSuccess(result, {
      requestId,
      companyId,
      extra: {
        total: sanitized.length,
        hierarchy: includeHierarchy,
        budgetIncluded: includeBudget,
      },
      cacheControl: "no-store",
    });
  } catch (error) {
    logger.error("API cost-centers error", { requestId, companyId, error });
    return ApiErrors.internalError(requestId);
  }
}
