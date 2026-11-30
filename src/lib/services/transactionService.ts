import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  orderBy,
  where,
  serverTimestamp,
  Timestamp,
  DocumentData,
  startAfter,
  limit,
  QueryDocumentSnapshot,
  getCountFromServer,
  getAggregateFromServer,
  sum,
  count,
  writeBatch,
  runTransaction,
  deleteField,
  type DocumentReference,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions as fbFunctions } from "@/lib/firebase/client";
import currency from "currency.js";
import { Transaction, TransactionStatus } from "@/lib/types";
import { TransactionFormData } from "@/lib/validations/transaction";
import {
  format,
  addMonths,
  addDays,
  differenceInCalendarDays,
  endOfDay,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { costCenterService } from "@/lib/services/costCenterService";
import { auditService } from "@/lib/services/auditService";
import { emailService } from "@/lib/services/emailService";
import { userService } from "@/lib/services/userService";
import { approvalRecipients } from "@/lib/transactionAction";
import { generateChanges } from "@/lib/auditFormatter";
import { paymentBatchService } from "@/lib/services/paymentBatchService";

const COLLECTION_NAME = "transactions";

export const convertDates = (data: DocumentData): Transaction => {
  return {
    id: data.id,
    ...data,
    dueDate: (data.dueDate as Timestamp)?.toDate(),
    paymentDate: (data.paymentDate as Timestamp)?.toDate(),
    approvedAt: (data.approvedAt as Timestamp)?.toDate(),
    releasedAt: (data.releasedAt as Timestamp)?.toDate(),
    rejectedAt: (data.rejectedAt as Timestamp)?.toDate(),
    createdAt: (data.createdAt as Timestamp)?.toDate(),
    updatedAt: (data.updatedAt as Timestamp)?.toDate(),
    approvalTokenExpiresAt: data.approvalTokenExpiresAt
      ? data.approvalTokenExpiresAt instanceof Date
        ? data.approvalTokenExpiresAt
        : (data.approvalTokenExpiresAt as Timestamp)?.toDate()
      : undefined,
    paymentHold: data.paymentHold
      ? {
          ...data.paymentHold,
          at: (data.paymentHold.at as Timestamp)?.toDate(),
        }
      : data.paymentHold,
    paymentPromise: data.paymentPromise
      ? {
          ...data.paymentPromise,
          date: (data.paymentPromise.date as Timestamp)?.toDate(),
          at: (data.paymentPromise.at as Timestamp)?.toDate(),
        }
      : data.paymentPromise,
  } as Transaction;
};

/**
 * Monta a consulta de uma aba da lista. `statuses`/`excludeStatus` não combinam
 * com `array-contains-any` (vários centros de custo); nesse caso o filtro de
 * status volta como `memoryStatus`, para ser aplicado depois da leitura.
 */
type ListFilter = {
  type?: string;
  status?: string;
  statuses?: string[];
  excludeStatus?: string[];
  startDate?: Date;
  endDate?: Date;
  createdBy?: string;
  costCenterIds?: string[];
};

/** Um centro: array-contains. Vários (centro + descendentes): array-contains-any. */
function costCenterConstraint(ids: string[]) {
  // ponytail: array-contains-any aceita até 30 valores. A raiz já chega aqui
  // sem filtro (`ccFilterIds`); outra subárvore acima de 30 dá erro em vez de
  // cortar centros sem aviso. Dividir em consultas se uma passar disso.
  if (ids.length > 30) {
    throw new Error(
      "Este centro de custo tem mais de 30 subcentros; filtre por um deles.",
    );
  }
  return ids.length === 1
    ? where("costCenterIds", "array-contains", ids[0])
    : where("costCenterIds", "array-contains-any", ids);
}

function listConstraints(companyId: string, filters: ListFilter) {
  const constraints = [where("companyId", "==", companyId)];
  let memoryStatus: ((status: string) => boolean) | null = null;

  if (filters.type) constraints.push(where("type", "==", filters.type));

  const ccIds = filters.costCenterIds ?? [];
  const multiCc = ccIds.length > 1;
  if (ccIds.length) constraints.push(costCenterConstraint(ccIds));

  if (filters.status) {
    constraints.push(where("status", "==", filters.status));
  } else if (filters.statuses?.length) {
    const list = filters.statuses;
    if (multiCc) memoryStatus = (s) => list.includes(s);
    else constraints.push(where("status", "in", list));
  } else if (filters.excludeStatus?.length) {
    const list = filters.excludeStatus;
    if (multiCc) memoryStatus = (s) => !list.includes(s);
    else constraints.push(where("status", "not-in", list));
  }

  if (filters.createdBy) {
    constraints.push(where("createdBy", "==", filters.createdBy));
  }
  if (filters.startDate) {
    constraints.push(
      where("dueDate", ">=", Timestamp.fromDate(filters.startDate)),
    );
  }
  if (filters.endDate) {
    constraints.push(
      where("dueDate", "<=", Timestamp.fromDate(endOfDay(filters.endDate))),
    );
  }

  return { constraints, memoryStatus };
}

// Helper to remove undefined values for Firestore
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stripUndefined = (obj: any): any => {
  if (Array.isArray(obj)) {
    return obj.map((v) => stripUndefined(v));
  } else if (obj !== null && typeof obj === "object") {
    // Handle Date objects correctly - return as is
    if (obj instanceof Date || obj instanceof Timestamp) return obj;

    return Object.entries(obj).reduce((acc, [key, value]) => {
      if (value !== undefined) {
        acc[key] = stripUndefined(value);
      }
      return acc;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }, {} as any);
  }
  return obj;
};

/** Datas viram ISO e `undefined` some: o callable trafega JSON puro. */
const serializeForCallable = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeForCallable);
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).reduce(
      (acc, [k, v]) => {
        if (v !== undefined) acc[k] = serializeForCallable(v);
        return acc;
      },
      {} as Record<string, unknown>,
    );
  }
  return value;
};

let warmedAt = 0;
/**
 * Acorda os callables de despesa sem esperar a resposta: a instância sobe
 * enquanto o usuário lê a lista ou preenche o formulário, e o Salvar não paga
 * o cold start. No máximo um ping a cada 5 min (a instância ociosa dura ~15).
 */
export function warmLedger() {
  if (Date.now() - warmedAt < 5 * 60_000) return;
  warmedAt = Date.now();
  for (const name of [
    "createPayableTransaction",
    "updatePayableTransaction",
    "setTransactionStatus",
  ])
    httpsCallable(fbFunctions, name)({ warmup: true }).catch(() => {});
}

/**
 * Edita uma despesa através da Cloud Function, que revalida o saldo com o
 * delta da alteração antes de gravar.
 */
async function updatePayableViaLedger(
  transactionId: string,
  patch: Record<string, unknown>,
) {
  const call = httpsCallable<
    { transactionId: string; patch: unknown },
    { success: boolean; budgetChanged: boolean }
  >(fbFunctions, "updatePayableTransaction");

  await call({
    transactionId,
    patch: serializeForCallable(patch),
  });
}

/**
 * Muda o status (ou dá baixa) pela Cloud Function.
 *
 * Ela é que preenche `approvedBy`, `releasedBy` e o token do magic link, e é
 * que revalida o orçamento: tirar uma despesa de `rejected` reocupa envelope, e
 * a baixa muda o exercício da despesa quando o pagamento cai noutro ano.
 */
async function setStatusViaLedger(
  transactionId: string,
  status: TransactionStatus,
  settlement?: {
    paymentDate: Date;
    finalAmount: number;
    discount: number;
    interest: number;
    bankAccountId?: string;
  },
  reason?: string,
) {
  const call = httpsCallable<
    {
      transactionId: string;
      status: string;
      settlement?: unknown;
      reason?: string;
    },
    {
      success: boolean;
      budgetChanged: boolean;
      budgetExceeded: boolean;
      budgetExceededReason: string | null;
    }
  >(fbFunctions, "setTransactionStatus");

  const { data } = await call({
    transactionId,
    status,
    ...(settlement
      ? { settlement: serializeForCallable(stripUndefined(settlement)) }
      : {}),
    ...(reason ? { reason } : {}),
  });

  return data;
}

/**
 * Aplica patches a várias despesas pela Cloud Function.
 *
 * Usado onde a tela edita em bloco — baixa em lote, série recorrente, backfill
 * de `costCenterIds`. A função soma o efeito de todos os patches antes de
 * gravar qualquer um, para que a série não fique metade editada quando o
 * envelope acabar no meio.
 *
 * `enforce: false` na baixa: a conta já é devida, então o pagamento nunca é
 * recusado — fica marcado quando o exercício não tem orçamento.
 */
async function applyPatchesViaLedger(
  patches: Array<{ transactionId: string; patch: Record<string, unknown> }>,
  enforce = true,
) {
  const call = httpsCallable<
    { patches: unknown; enforce: boolean },
    { success: boolean; applied: string[]; exceeded: string[] }
  >(fbFunctions, "applyTransactionPatches");

  const { data } = await call({
    patches: serializeForCallable(patches),
    enforce,
  });
  return data;
}

/**
 * Cria um parcelamento de despesa pela Cloud Function, que valida a soma das
 * parcelas por centro de custo e exercício antes de gravar qualquer uma.
 */
async function createPayableInstallmentsViaLedger(
  installments: Array<Record<string, unknown>>,
  companyId: string,
) {
  const call = httpsCallable<
    { companyId: string; transactions: unknown },
    { success: boolean; ids: string[] }
  >(fbFunctions, "createPayableInstallments");

  const { data } = await call({
    companyId,
    transactions: serializeForCallable(installments),
  });

  return data.ids.map((id) => doc(db, COLLECTION_NAME, id));
}

/**
 * Cria uma despesa avulsa pela Cloud Function, que valida o saldo do centro de
 * custo e grava transação e razão na mesma operação atômica.
 *
 * Devolve uma DocumentReference para o restante do fluxo (token de aprovação,
 * e-mail, log de auditoria) continuar funcionando sem saber da diferença.
 */
async function createPayableViaLedger(
  transactionData: Record<string, unknown>,
  costCenterIds: string[],
  companyId: string,
  status: TransactionStatus,
) {
  const call = httpsCallable<
    { companyId: string; transaction: unknown },
    { success: boolean; id: string }
  >(fbFunctions, "createPayableTransaction");

  const { data } = await call({
    companyId,
    transaction: serializeForCallable({
      ...transactionData,
      costCenterIds,
      costCenterId: costCenterIds[0],
      status,
    }),
  });

  return doc(db, COLLECTION_NAME, data.id);
}

/**
 * Gera o token do magic link e manda o e-mail aos aprovadores. Um só token para
 * todos: um novo a cada e-mail invalidaria os links já enviados. Roda em segundo
 * plano: a despesa já está gravada e o usuário não precisa esperar o e-mail sair
 * para seguir trabalhando.
 *
 * ponytail: se a aba fechar no ~1 s entre o salvar e o envio, o e-mail se
 * perde; mover para um trigger onCreate na Cloud Function se isso aparecer.
 */
function requestApprovalInBackground(
  ref: DocumentReference,
  transactionData: Omit<
    TransactionFormData,
    "useInstallments" | "installmentsCount"
  >,
  companyId: string,
  requesterEmail: string,
) {
  void (async () => {
    const emails = await approvalRecipients(
      {
        companyId,
        costCenterAllocation: transactionData.costCenterAllocation,
      },
      requesterEmail,
      {
        costCenter: costCenterService.getById,
        users: () => userService.getAll(companyId),
      },
    );
    if (emails.length === 0) return;

    const token = crypto.randomUUID();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    // O token precisa estar no servidor antes do link chegar ao aprovador.
    await updateDoc(ref, {
      approvalToken: token,
      approvalTokenExpiresAt: Timestamp.fromDate(expiresAt),
    });

    await Promise.all(
      emails.map((email) => emailService.sendApprovalRequest(ref.id, email)),
    );
  })().catch((error) =>
    console.error("Error requesting approval by e-mail:", error),
  );
}

/** Como a transação aparece no log de auditoria. */
function transactionSubject(t: {
  description?: string;
  supplierOrClient?: string;
}): string | undefined {
  return (
    [t.description, t.supplierOrClient].filter(Boolean).join(" · ") || undefined
  );
}

export const transactionService = {
  getByIds: async (ids: string[]): Promise<Transaction[]> => {
    if (!ids.length) return [];
    const snaps = await Promise.all(
      ids.map((id) => getDoc(doc(db, COLLECTION_NAME, id))),
    );
    return snaps
      .filter((s) => s.exists())
      .map((s) => convertDates({ id: s.id, ...s.data()! }));
  },

  getAll: async (filter?: {
    type?: string;
    status?: string;
    /** Filter by multiple statuses using Firestore `in` (max 30). Takes precedence over `status`. */
    statuses?: string[];
    companyId?: string;
    batchId?: string | null;
    createdBy?: string;
    startDate?: Date;
    endDate?: Date;
    limit?: number;
    costCenterId?: string;
    /** Centro e descendentes (array-contains-any, até 30). Vence `costCenterId`. */
    costCenterIds?: string[];
  }): Promise<Transaction[]> => {
    let q = query(collection(db, COLLECTION_NAME), orderBy("dueDate", "desc"));

    if (filter?.companyId) {
      q = query(q, where("companyId", "==", filter.companyId));
    }
    if (filter?.type) {
      q = query(q, where("type", "==", filter.type));
    }
    if (filter?.statuses && filter.statuses.length > 0) {
      q = query(q, where("status", "in", filter.statuses));
    } else if (filter?.status) {
      q = query(q, where("status", "==", filter.status));
    }
    if (filter?.batchId !== undefined) {
      q = query(q, where("batchId", "==", filter.batchId));
    }
    if (filter?.costCenterIds?.length) {
      q = query(q, costCenterConstraint(filter.costCenterIds));
    } else if (filter?.costCenterId) {
      q = query(
        q,
        where("costCenterIds", "array-contains", filter.costCenterId),
      );
    }
    // Filter by createdBy - essential for 'user' role to match Firestore rules
    if (filter?.createdBy) {
      q = query(q, where("createdBy", "==", filter.createdBy));
    }
    if (filter?.startDate) {
      q = query(
        q,
        where("dueDate", ">=", Timestamp.fromDate(filter.startDate)),
      );
    }
    if (filter?.endDate) {
      q = query(
        q,
        where("dueDate", "<=", Timestamp.fromDate(endOfDay(filter.endDate))),
      );
    }

    if (filter?.limit) {
      q = query(q, limit(filter.limit));
    }

    const snapshot = await getDocs(q);
    return snapshot.docs.map((doc) =>
      convertDates({ id: doc.id, ...doc.data() }),
    );
  },

  /**
   * Busca transações pagas (status === "paid") filtrando pelo campo paymentDate.
   * Usado em conjunto com getAll (que filtra por dueDate) para garantir que
   * transações pagas dentro do período sejam incluídas nos relatórios mesmo
   * quando o vencimento cai fora do período solicitado.
   */
  getByPaymentDate: async (filter: {
    companyId: string;
    startDate: Date;
    endDate: Date;
    createdBy?: string;
    costCenterId?: string;
    costCenterIds?: string[];
    /** Padrão: só "paid". A conciliação inclui "received". */
    statuses?: string[];
  }): Promise<Transaction[]> => {
    let q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", filter.companyId),
      where("status", "in", filter.statuses ?? ["paid"]),
      orderBy("paymentDate", "asc"),
      where("paymentDate", ">=", Timestamp.fromDate(filter.startDate)),
      where("paymentDate", "<=", Timestamp.fromDate(endOfDay(filter.endDate))),
    );

    if (filter.createdBy) {
      q = query(q, where("createdBy", "==", filter.createdBy));
    }
    if (filter.costCenterIds?.length) {
      q = query(q, costCenterConstraint(filter.costCenterIds));
    } else if (filter.costCenterId) {
      q = query(
        q,
        where("costCenterIds", "array-contains", filter.costCenterId),
      );
    }

    const snapshot = await getDocs(q);
    return snapshot.docs.map((doc) =>
      convertDates({ id: doc.id, ...doc.data() }),
    );
  },

  /**
   * Lançamentos com competência (yyyy-MM) no intervalo, qualquer que seja o
   * vencimento: a DRE por competência precisa deles mesmo quando vencem ou
   * foram pagos fora do período.
   */
  getByCompetence: async (filter: {
    companyId: string;
    from: string;
    to: string;
    createdBy?: string;
    costCenterIds?: string[];
  }): Promise<Transaction[]> => {
    let q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", filter.companyId),
      where("competence", ">=", filter.from),
      where("competence", "<=", filter.to),
    );
    if (filter.createdBy) {
      q = query(q, where("createdBy", "==", filter.createdBy));
    }
    if (filter.costCenterIds?.length) {
      q = query(q, costCenterConstraint(filter.costCenterIds));
    }
    const snapshot = await getDocs(q);
    return snapshot.docs.map((doc) =>
      convertDates({ id: doc.id, ...doc.data() }),
    );
  },

  getCount: async (filter?: {
    type?: string;
    status?: string;
    companyId?: string;
    batchId?: string;
    createdBy?: string;
    startDate?: Date;
    endDate?: Date;
  }): Promise<number> => {
    let q = query(collection(db, COLLECTION_NAME));

    if (filter?.companyId) {
      q = query(q, where("companyId", "==", filter.companyId));
    }
    if (filter?.type) {
      q = query(q, where("type", "==", filter.type));
    }
    if (filter?.status) {
      q = query(q, where("status", "==", filter.status));
    }
    if (filter?.batchId) {
      q = query(q, where("batchId", "==", filter.batchId));
    }
    if (filter?.createdBy) {
      q = query(q, where("createdBy", "==", filter.createdBy));
    }
    if (filter?.startDate) {
      q = query(
        q,
        where("dueDate", ">=", Timestamp.fromDate(filter.startDate)),
      );
    }
    if (filter?.endDate) {
      q = query(
        q,
        where("dueDate", "<=", Timestamp.fromDate(endOfDay(filter.endDate))),
      );
    }

    const snapshot = await getCountFromServer(q);
    return snapshot.data().count;
  },

  /**
   * Contagem e soma de cada aba da lista, agregadas no servidor — não dependem
   * de quantas páginas a tela já carregou.
   *
   * Com vários centros de custo (`array-contains-any`) o filtro de status não
   * entra na consulta; aí os documentos são lidos e somados em memória.
   * ponytail: teto de 2000 documentos por aba nesse caminho.
   */
  getTabTotals: async (
    companyId: string,
    filters: Array<ListFilter | null>,
  ): Promise<Array<{ count: number; total: number }>> => {
    return Promise.all(
      filters.map(async (filter) => {
        if (!filter) return { count: 0, total: 0 };
        const { constraints, memoryStatus } = listConstraints(
          companyId,
          filter,
        );
        const q = query(collection(db, COLLECTION_NAME), ...constraints);

        const inMemory = async () => {
          const snap = await getDocs(query(q, limit(2000)));
          const docs = snap.docs
            .map((d) => d.data())
            .filter((d) => !memoryStatus || memoryStatus(d.status));
          return {
            count: docs.length,
            total: docs.reduce((acc, d) => acc.add(d.amount || 0), currency(0))
              .value,
          };
        };

        if (memoryStatus) return inMemory();

        try {
          const snap = await getAggregateFromServer(q, {
            count: count(),
            total: sum("amount"),
          });
          return {
            count: snap.data().count,
            total: currency(snap.data().total || 0).value,
          };
        } catch (error) {
          // A soma exige índice composto terminado em `amount`
          // (firestore.indexes.json). Sem ele publicado, ou enquanto é
          // construído, soma em memória em vez de deixar a aba sem total.
          console.warn("Agregação indisponível; somando em memória.", error);
          return inMemory();
        }
      }),
    );
  },

  getPaginated: async (
    companyId: string,
    pageSize: number,
    lastDoc: QueryDocumentSnapshot<DocumentData> | null,
    filters: ListFilter = {},
  ): Promise<{
    transactions: Transaction[];
    lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  }> => {
    const { constraints, memoryStatus } = listConstraints(companyId, filters);
    let q = query(
      collection(db, COLLECTION_NAME),
      ...constraints,
      orderBy("dueDate", "asc"),
    );

    if (lastDoc) {
      q = query(q, startAfter(lastDoc));
    }

    // When client-side filtering is needed, over-fetch to ensure full pages
    const fetchSize = memoryStatus ? pageSize * 2 : pageSize;
    q = query(q, limit(fetchSize));

    const snapshot = await getDocs(q);

    // Keep doc references paired with their transactions for correct cursor tracking
    const docsWithData = snapshot.docs.map((snapshotDoc) => ({
      doc: snapshotDoc,
      transaction: convertDates({ id: snapshotDoc.id, ...snapshotDoc.data() }),
    }));

    const filtered = memoryStatus
      ? docsWithData.filter(({ transaction }) =>
          memoryStatus(transaction.status),
        )
      : docsWithData;

    // Truncate to pageSize after client-side filtering
    const truncated = filtered.slice(0, pageSize);

    // Cursor must point to the last doc we actually included so the next page
    // starts right after it. When all fetched docs were filtered out, advance
    // past them so the next page doesn't re-fetch the same batch.
    const cursorDoc =
      truncated.length > 0
        ? truncated[truncated.length - 1].doc
        : snapshot.docs.length > 0
          ? snapshot.docs[snapshot.docs.length - 1]
          : null;

    return {
      transactions: truncated.map(({ transaction }) => transaction),
      lastDoc: cursorDoc,
    };
  },

  /**
   * Atraso médio de cada cliente nos recebimentos dos últimos 12 meses, em
   * dias corridos (negativo = costuma pagar adiantado).
   * ponytail: lê até 3000 recebimentos; agregar por cliente num documento
   * próprio se a base crescer além disso.
   */
  getPunctuality: async (
    companyId: string,
  ): Promise<Record<string, { avgDays: number; count: number }>> => {
    const since = addMonths(new Date(), -12);
    const snap = await getDocs(
      query(
        collection(db, COLLECTION_NAME),
        where("companyId", "==", companyId),
        where("type", "==", "receivable"),
        where("status", "==", "paid"),
        where("paymentDate", ">=", Timestamp.fromDate(since)),
        limit(3000),
      ),
    );

    const sums: Record<string, { days: number; count: number }> = {};
    for (const d of snap.docs) {
      const t = convertDates({ id: d.id, ...d.data() });
      const key = t.entityId || (t.supplierOrClient ?? "").trim().toLowerCase();
      if (!key || !t.paymentDate || !t.dueDate) continue;
      const entry = (sums[key] ??= { days: 0, count: 0 });
      entry.days += differenceInCalendarDays(t.paymentDate, t.dueDate);
      entry.count++;
    }

    return Object.fromEntries(
      Object.entries(sums).map(([key, { days, count }]) => [
        key,
        { avgDays: Math.round(days / count), count },
      ]),
    );
  },

  /**
   * Suspende (ou libera, com `reason = null`) o pagamento de uma conta.
   * Não mexe em orçamento, então grava direto; as rules e o callable de baixa
   * recusam pagar ou pôr em lote enquanto o bloqueio existir.
   */
  setPaymentHold: async (
    id: string,
    reason: string | null,
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    const hold = reason
      ? {
          reason,
          by: user.uid,
          byEmail: user.email,
          at: Timestamp.now(),
        }
      : null;
    await updateDoc(doc(db, COLLECTION_NAME, id), {
      paymentHold: hold,
      updatedAt: serverTimestamp(),
    });
    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: reason ? "hold" : "release_hold",
      entity: "transaction",
      entityId: id,
      details: reason ? { reason } : {},
    });
    return hold ? { ...hold, at: hold.at.toDate() } : null;
  },

  /** Registra (ou apaga, com `promise = null`) a data prometida pelo cliente. */
  setPaymentPromise: async (
    id: string,
    promise: { date: Date; note?: string } | null,
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    const value = promise
      ? stripUndefined({
          date: Timestamp.fromDate(promise.date),
          note: promise.note || undefined,
          by: user.uid,
          at: Timestamp.now(),
        })
      : null;
    await updateDoc(doc(db, COLLECTION_NAME, id), {
      paymentPromise: value,
      updatedAt: serverTimestamp(),
    });
    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "promise",
      entity: "transaction",
      entityId: id,
      details: promise
        ? stripUndefined({
            date: format(promise.date, "dd/MM/yyyy"),
            note: promise.note || undefined,
          })
        : { removed: true },
    });
    return promise ? { ...promise, by: user.uid, at: new Date() } : null;
  },

  getByCostCenter: async (
    costCenterId: string,
    companyId: string,
    userId?: string,
  ): Promise<Transaction[]> => {
    let q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", companyId),
      where("costCenterIds", "array-contains", costCenterId),
    );

    if (userId) {
      q = query(q, where("createdBy", "==", userId));
    }

    const snapshot = await getDocs(q);
    return snapshot.docs.map((doc) =>
      convertDates({ id: doc.id, ...doc.data() }),
    );
  },

  /**
   * Tudo que ainda espera pagamento (rascunho até autorizado), sem ordenação:
   * igualdade + `in` dispensam índice composto.
   * ponytail: teto de 5000; agregar por entidade num documento próprio se a
   * carteira aberta passar disso.
   */
  getOpen: async (
    companyId: string,
    createdBy?: string,
  ): Promise<Transaction[]> => {
    const snap = await getDocs(
      query(
        collection(db, COLLECTION_NAME),
        where("companyId", "==", companyId),
        where("status", "in", [
          "draft",
          "pending_approval",
          "approved",
          "pending_authorization",
          "authorized",
        ]),
        ...(createdBy ? [where("createdBy", "==", createdBy)] : []),
        limit(5000),
      ),
    );
    return snap.docs.map((d) => convertDates({ id: d.id, ...d.data() }));
  },

  /**
   * Todos os lançamentos de uma entidade: pelo cadastro (`entityId`) e, para os
   * antigos lançados sem cadastro, pelo nome exato. Só igualdades: dispensa
   * índice composto.
   */
  getForEntity: async (
    companyId: string,
    entity: { id: string; name: string },
    createdBy?: string,
  ): Promise<Transaction[]> => {
    const base = [
      where("companyId", "==", companyId),
      ...(createdBy ? [where("createdBy", "==", createdBy)] : []),
    ];
    const [byId, byName] = await Promise.all([
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          ...base,
          where("entityId", "==", entity.id),
        ),
      ),
      getDocs(
        query(
          collection(db, COLLECTION_NAME),
          ...base,
          where("supplierOrClient", "==", entity.name),
        ),
      ),
    ]);
    const seen = new Map<string, Transaction>();
    for (const d of [...byId.docs, ...byName.docs]) {
      const data = d.data();
      // Pelo nome só vale o que não está ligado a outro cadastro
      if (data.entityId && data.entityId !== entity.id) continue;
      seen.set(d.id, convertDates({ id: d.id, ...data }));
    }
    return [...seen.values()];
  },

  /**
   * Último lançamento da entidade, para o formulário sugerir forma de
   * pagamento, conta e centro de custo. `createdBy` é obrigatório para o papel
   * `user`, que só lê o que ele mesmo lançou.
   */
  getLastForEntity: async (
    companyId: string,
    entityId: string,
    createdBy?: string,
  ): Promise<Transaction | null> => {
    const q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", companyId),
      where("entityId", "==", entityId),
      ...(createdBy ? [where("createdBy", "==", createdBy)] : []),
      orderBy("createdAt", "desc"),
      limit(1),
    );
    const snap = await getDocs(q);
    return snap.empty
      ? null
      : convertDates({ id: snap.docs[0].id, ...snap.docs[0].data() });
  },

  /**
   * Procura um lançamento já existente que pareça o mesmo documento: mesma
   * linha digitável, mesmo fornecedor e número de documento, ou mesmo
   * fornecedor, valor e vencimento. Rejeitados não contam.
   *
   * Só consultas de igualdade: nenhuma pede índice composto.
   */
  findDuplicate: async (
    companyId: string,
    candidate: {
      type: "payable" | "receivable";
      entityId?: string;
      supplierOrClient?: string;
      documentNumber?: string;
      barcode?: string;
      amount?: number;
      dueDate?: Date;
    },
    createdBy?: string,
  ): Promise<{ transaction: Transaction; reason: string } | null> => {
    const base = [
      where("companyId", "==", companyId),
      where("type", "==", candidate.type),
      ...(createdBy ? [where("createdBy", "==", createdBy)] : []),
    ];
    const who = candidate.entityId
      ? where("entityId", "==", candidate.entityId)
      : candidate.supplierOrClient?.trim()
        ? where("supplierOrClient", "==", candidate.supplierOrClient.trim())
        : null;

    type Check = [
      ReturnType<typeof where>[],
      string,
      (d: DocumentData) => boolean,
    ];
    const any = () => true;
    const checks: Check[] = [];
    if (candidate.barcode) {
      checks.push([
        [where("barcode", "==", candidate.barcode)],
        "mesma linha digitável",
        any,
      ]);
    }
    if (who && candidate.documentNumber?.trim()) {
      checks.push([
        [who, where("documentNumber", "==", candidate.documentNumber.trim())],
        "mesmo número de documento",
        any,
      ]);
    }
    if (who && candidate.amount && candidate.dueDate) {
      // O horário do vencimento varia conforme a origem (calendário, IA,
      // importação): o dia é comparado aqui, não na consulta.
      const day = format(candidate.dueDate, "yyyy-MM-dd");
      checks.push([
        [who, where("amount", "==", candidate.amount)],
        "mesmo valor e vencimento",
        (d) =>
          !!d.dueDate &&
          format((d.dueDate as Timestamp).toDate(), "yyyy-MM-dd") === day,
      ]);
    }

    for (const [filters, reason, matches] of checks) {
      const snap = await getDocs(
        query(collection(db, COLLECTION_NAME), ...base, ...filters, limit(20)),
      );
      const hit = snap.docs.find(
        (d) => d.data().status !== "rejected" && matches(d.data()),
      );
      if (hit) {
        return {
          transaction: convertDates({ id: hit.id, ...hit.data() }),
          reason,
        };
      }
    }
    return null;
  },

  create: async (
    data: TransactionFormData,
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    const cleanData = stripUndefined(data) as TransactionFormData; // Clean data on create too
    const { useInstallments, installmentsCount, ...transactionData } =
      cleanData;
    const userId = user.uid;

    // Receivables start as 'approved' (already projected/accounted), payables start as 'draft'
    const status =
      cleanData.status ||
      (transactionData.type === "receivable" ? "approved" : "draft");

    if (useInstallments && installmentsCount && installmentsCount > 1) {
      const groupId = crypto.randomUUID();
      const totalAmountCurrency = currency(transactionData.amount);
      const installmentAmounts =
        totalAmountCurrency.distribute(installmentsCount);

      const installmentPayloads = [];
      for (let i = 1; i <= installmentsCount; i++) {
        const installmentAmount = installmentAmounts[i - 1].value;
        const dueDate =
          i === 1
            ? transactionData.dueDate
            : addMonths(transactionData.dueDate, i - 1);
        const description = `${transactionData.description} (${i}/${installmentsCount})`;

        // Recalculate costCenterAllocation amounts for this installment
        const instAmountCurrency = currency(installmentAmount);
        let rem = instAmountCurrency;

        const installmentAllocations =
          transactionData.costCenterAllocation?.map(
            (
              alloc: {
                costCenterId: string;
                percentage: number;
                amount: number;
              },
              index: number,
              array: {
                costCenterId: string;
                percentage: number;
                amount: number;
              }[],
            ) => {
              if (index === array.length - 1) {
                return { ...alloc, amount: rem.value };
              }
              const amt = instAmountCurrency
                .multiply(alloc.percentage)
                .divide(100);
              rem = rem.subtract(amt);
              return { ...alloc, amount: amt.value };
            },
          );

        const costCenterIds =
          installmentAllocations?.map((a) => a.costCenterId) || [];
        const costCenterId = costCenterIds[0];

        // Cada parcela tem boleto próprio: a linha digitável informada é a da 1ª.
        const { barcode, ...shared } = transactionData;
        const txData = {
          ...shared,
          ...(i === 1 && barcode ? { barcode } : {}),
          description,
          amount: installmentAmount,
          costCenterAllocation: installmentAllocations,
          costCenterIds,
          costCenterId,
          dueDate,
          installments: {
            current: i,
            total: installmentsCount,
            groupId,
          },
          companyId,
          createdBy: userId,
          status: status,
          batchId: null,
        };

        installmentPayloads.push(txData);
      }

      // Um parcelamento é validado pela soma, não parcela a parcela: doze
      // parcelas de R$ 10 mil cabem uma a uma num envelope de R$ 15 mil e
      // juntas não cabem. A função grava as N parcelas e o razão numa só
      // operação atômica.
      const refs =
        transactionData.type === "payable"
          ? await createPayableInstallmentsViaLedger(
              installmentPayloads,
              companyId,
            )
          : await Promise.all(
              installmentPayloads.map((txData) =>
                addDoc(collection(db, COLLECTION_NAME), {
                  ...txData,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
              ),
            );

      // O link de aprovação aponta para a primeira parcela.
      // Ideally we would have a "Group Approval" but for now let's link the first one.
      if (status === "pending_approval") {
        requestApprovalInBackground(
          refs[0],
          transactionData,
          companyId,
          user.email,
        );
      }

      return refs[0];
    }

    // Single Create
    const costCenterIds =
      transactionData.costCenterAllocation?.map((a) => a.costCenterId) || [];
    const costCenterId = costCenterIds[0];

    // Despesa avulsa passa pela Cloud Function, que valida o saldo do centro de
    // custo e grava transação e razão na mesma operação atômica. Escrever daqui
    // direto no Firestore deixaria duas pessoas lançarem sobre o mesmo saldo —
    // e as rules já recusam a criação de despesa pelo cliente. Receita segue
    // pelo SDK: ela não consome envelope.
    const docRef =
      transactionData.type === "payable"
        ? await createPayableViaLedger(
            transactionData,
            costCenterIds,
            companyId,
            status,
          )
        : await addDoc(collection(db, COLLECTION_NAME), {
            ...transactionData,
            costCenterIds,
            costCenterId,
            companyId,
            createdBy: userId,
            status: status,
            batchId: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

    if (status === "pending_approval") {
      requestApprovalInBackground(
        docRef,
        transactionData,
        companyId,
        user.email,
      );
    }

    // Log Audit
    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "create",
      entity: "transaction",
      entityId: docRef.id,
      subject: transactionSubject(transactionData),
      details: {
        amount: transactionData.amount,
        description: transactionData.description,
      },
    });

    return docRef;
  },

  update: async (
    id: string,
    data: Partial<TransactionFormData>,
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    const docRef = doc(db, COLLECTION_NAME, id);
    const cleanData = stripUndefined(data) as Partial<TransactionFormData>; // Sanitize data

    // Fetch current document to generate diff
    const currentDoc = await getDoc(docRef);
    if (!currentDoc.exists()) throw new Error("Transaction not found");

    const currentData = currentDoc.data();

    const updatePayload: DocumentData = {
      ...cleanData,
      updatedAt: serverTimestamp(),
    };

    if (cleanData.costCenterAllocation) {
      const costCenterIds = cleanData.costCenterAllocation.map(
        (a) => a.costCenterId,
      );
      updatePayload.costCenterIds = costCenterIds;
      updatePayload.costCenterId = costCenterIds[0];
    }

    // If the amount changed and the transaction belongs to a batch,
    // update the batch totalAmount atomically with the diff.
    const batchId = currentData.batchId as string | undefined;
    const oldAmount = currentData.amount as number | undefined;
    const newAmount = cleanData.amount;
    const batchNeedsAdjustment =
      !!batchId &&
      typeof newAmount === "number" &&
      typeof oldAmount === "number" &&
      newAmount !== oldAmount;

    // Despesa passa pela Cloud Function, que revalida o saldo com o delta da
    // edição. Sem isso o bloqueio da criação seria contornável em dois passos:
    // lançar um valor que cabe e depois editá-lo para um que não cabe.
    const isPayable = currentData.type === "payable";
    if (isPayable) {
      await updatePayableViaLedger(id, cleanData);
    }

    if (batchNeedsAdjustment) {
      const amountDiff = newAmount! - oldAmount!;
      const PAYMENT_BATCHES = "payment_batches";
      const batchDocRef = doc(db, PAYMENT_BATCHES, batchId!);
      const batchSnap = await getDoc(batchDocRef);
      if (batchSnap.exists()) {
        const currentBatchTotal = (batchSnap.data().totalAmount as number) ?? 0;
        const batchUpdate = {
          totalAmount: Math.max(0, currentBatchTotal + amountDiff),
          updatedAt: serverTimestamp(),
        };
        if (isPayable) {
          // A transação já foi gravada pela função; resta o total do lote, que
          // é um valor derivado e recalculável.
          await updateDoc(batchDocRef, batchUpdate);
        } else {
          const firestoreBatch = writeBatch(db);
          firestoreBatch.update(docRef, updatePayload);
          firestoreBatch.update(batchDocRef, batchUpdate);
          await firestoreBatch.commit();
        }
      } else if (!isPayable) {
        await updateDoc(docRef, updatePayload);
      }
    } else if (!isPayable) {
      await updateDoc(docRef, updatePayload);
    }

    // Generate changes for audit log
    const changes = generateChanges(
      currentData as Record<string, unknown>,
      cleanData as Record<string, unknown>,
    );

    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "update",
      entity: "transaction",
      entityId: id,
      subject: transactionSubject({ ...currentData, ...cleanData }),
      details: { changes },
    });
  },

  reconcile: async (
    transactionId: string,
    data: { externalId: string; reconciledBy: string; bankAccountId?: string },
    actor?: { companyId: string; userEmail: string },
  ) => {
    const docRef = doc(db, COLLECTION_NAME, transactionId);

    // Atomic read-then-write: prevents a bank line from silently overwriting
    // a reconciliation that another bank line/user already placed on this
    // transaction (two statement lines racing to claim the same transaction).
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists()) {
        throw new Error("Transação não encontrada.");
      }
      const current = snap.data();
      if (current.reconciled && current.externalId !== data.externalId) {
        throw new Error(
          "Esta transação já foi conciliada com outro lançamento do extrato.",
        );
      }

      tx.update(docRef, {
        reconciled: true,
        reconciledAt: serverTimestamp(),
        externalId: data.externalId,
        reconciledBy: data.reconciledBy,
        ...(data.bankAccountId ? { bankAccountId: data.bankAccountId } : {}),
        updatedAt: serverTimestamp(),
      });
    });

    if (actor) {
      await auditService.log({
        companyId: actor.companyId,
        userId: data.reconciledBy,
        userEmail: actor.userEmail,
        action: "confirm_match",
        entity: "transaction",
        entityId: transactionId,
        details: { externalId: data.externalId },
      });
    }
  },

  /** Reverses `reconcile()` — frees the transaction so it can be matched again. */
  unreconcile: async (
    transactionId: string,
    actor?: { companyId: string; userId: string; userEmail: string },
  ) => {
    const docRef = doc(db, COLLECTION_NAME, transactionId);
    await updateDoc(docRef, {
      reconciled: false,
      reconciledAt: deleteField(),
      externalId: deleteField(),
      reconciledBy: deleteField(),
      updatedAt: serverTimestamp(),
    });

    if (actor) {
      await auditService.log({
        companyId: actor.companyId,
        userId: actor.userId,
        userEmail: actor.userEmail,
        action: "remove_match",
        entity: "transaction",
        entityId: transactionId,
        details: {},
      });
    }
  },

  updateRecurrence: async (
    originalTransaction: Transaction,
    data: Partial<TransactionFormData>,
    scope: "single" | "series",
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    if (scope === "single" || !originalTransaction.installments?.groupId) {
      await transactionService.update(
        originalTransaction.id,
        data,
        user,
        companyId,
      );
      return;
    }

    // Scope: Series (This and Future)
    if (scope === "series") {
      const q = query(
        collection(db, COLLECTION_NAME),
        where(
          "installments.groupId",
          "==",
          originalTransaction.installments.groupId,
        ),
        where("dueDate", ">=", originalTransaction.dueDate), // Filter for this and future
      );

      // Calculate shift if date changed
      let daysDiff = 0;
      if (data.dueDate && originalTransaction.dueDate) {
        daysDiff = differenceInCalendarDays(
          data.dueDate,
          originalTransaction.dueDate,
        );
      }

      const snapshot = await getDocs(q);

      // Despesa vai pela Cloud Function: a série inteira é conferida contra o
      // envelope antes de qualquer documento ser gravado, senão metade dela
      // ficaria editada quando o saldo acabasse no meio do caminho.
      const isPayableSeries = originalTransaction.type === "payable";
      const ledgerPatches: Array<{
        transactionId: string;
        patch: Record<string, unknown>;
      }> = [];

      let batch = writeBatch(db);
      let operationCount = 0;
      const batchPromises: Promise<void>[] = [];

      for (const docSnapshot of snapshot.docs) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const payload = data as any;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { dueDate, installments: _installments, ...safeData } = payload;
        const cleanData = stripUndefined(safeData); // Sanitize data

        const updateData: DocumentData = {
          ...cleanData,
        };

        // Update costCenterIds when costCenterAllocation changes
        if (cleanData.costCenterAllocation) {
          const costCenterIds = cleanData.costCenterAllocation.map(
            (a: { costCenterId: string }) => a.costCenterId,
          );
          updateData.costCenterIds = costCenterIds;
          updateData.costCenterId = costCenterIds[0];
        }

        // If shifting dates, calculate for this instance
        if (daysDiff !== 0) {
          const currentDocData = docSnapshot.data();
          const currentDueDate = (currentDocData.dueDate as Timestamp).toDate();
          updateData.dueDate = addDays(currentDueDate, daysDiff);
        }

        // Handle description update for installments
        if (cleanData.description && docSnapshot.data().installments) {
          const installments = docSnapshot.data().installments;
          const baseDescription = cleanData.description.replace(
            /\s\(\d+\/\d+\)$/,
            "",
          );
          updateData.description = `${baseDescription} (${installments.current}/${installments.total})`;
        }

        if (isPayableSeries) {
          ledgerPatches.push({
            transactionId: docSnapshot.id,
            patch: updateData,
          });
          continue;
        }

        batch.update(docSnapshot.ref, {
          ...updateData,
          updatedAt: serverTimestamp(),
        });
        operationCount++;

        if (operationCount === 500) {
          batchPromises.push(batch.commit());
          batch = writeBatch(db);
          operationCount = 0;
        }
      }

      if (ledgerPatches.length > 0) {
        await applyPatchesViaLedger(ledgerPatches);
      }

      if (operationCount > 0) {
        batchPromises.push(batch.commit());
      }

      await Promise.all(batchPromises);

      await auditService.log({
        companyId,
        userId: user.uid,
        userEmail: user.email,
        action: "update",
        entity: "transaction",
        entityId: originalTransaction.installments.groupId,
        subject: transactionSubject(originalTransaction),
        relatedIds: snapshot.docs.map((d) => d.id),
        details: stripUndefined({
          ...data,
          scope,
          count: snapshot.size,
          isRecurrenceUpdate: true,
        }),
      });
    }
  },

  settle: async (
    id: string,
    data: {
      paymentDate: Date;
      finalAmount: number;
      discount: number;
      interest: number;
      bankAccountId?: string;
    },
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    // A baixa passa pela Cloud Function: gravar `paymentDate` muda o exercício
    // da despesa, e o consumo migra para um ano que pode não ter envelope. Ela
    // nunca é recusada — a conta já é devida —, mas fica marcada quando estoura.
    const result = await setStatusViaLedger(id, "paid", data);

    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "update",
      entity: "transaction",
      entityId: id,
      details: stripUndefined({
        status: "paid",
        ...data,
        ...(result.budgetExceeded
          ? { budgetExceededReason: result.budgetExceededReason }
          : {}),
      }),
    });

    return result;
  },

  updateStatus: async (
    id: string,
    status: TransactionStatus,
    user: { uid: string; email: string },
    companyId: string,
    /** Obrigatório para `rejected`; a função recusa sem ele. */
    reason?: string,
  ): Promise<Transaction> => {
    const docRef = doc(db, COLLECTION_NAME, id);

    // A função é que carimba `approvedBy`/`releasedBy` a partir do token de
    // autenticação e gera o token do magic link, e é que revalida o orçamento:
    // tirar uma despesa de `rejected` reocupa o envelope que a recusa liberou.
    await setStatusViaLedger(id, status, undefined, reason);

    // Fetch and return updated transaction
    const updatedDoc = await getDoc(docRef);

    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action:
        status === "approved"
          ? "approve"
          : status === "rejected"
            ? "reject"
            : "update",
      entity: "transaction",
      entityId: id,
      subject: updatedDoc.exists()
        ? transactionSubject(updatedDoc.data())
        : undefined,
      details: stripUndefined({ status, reason }),
    });

    if (!updatedDoc.exists()) {
      throw new Error("Transaction not found after update");
    }
    // Datas convertidas: a lista grava este objeto direto no cache e formata
    // `dueDate` — um Timestamp cru quebraria a linha.
    return convertDates({ id: updatedDoc.id, ...updatedDoc.data() });
  },

  delete: async (
    id: string,
    user: { uid: string; email: string },
    companyId: string,
  ) => {
    const docRef = doc(db, COLLECTION_NAME, id);

    // Fetch before delete to update usage and check batch membership
    const currentDoc = await getDoc(docRef);
    // Depois de excluída, o log é o único lugar que diz o que ela era.
    const snapshot = currentDoc.exists() ? currentDoc.data() : undefined;
    if (currentDoc.exists()) {
      const currentData = currentDoc.data();
      const oldTransaction = convertDates({
        id: currentDoc.id,
        ...currentData,
      });
      // If transaction belongs to a batch, remove it atomically before deleting.
      // This keeps the batch totalAmount and transactionIds consistent.
      if (currentData.batchId) {
        try {
          await paymentBatchService.removeTransactions(currentData.batchId, [
            oldTransaction,
          ]);
        } catch (err) {
          // Log but don't block deletion — the transaction may have an orphan batchId
          console.warn(
            `Could not remove transaction ${id} from batch ${currentData.batchId}:`,
            err,
          );
        }
      }
    }

    await deleteDoc(docRef);

    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "delete",
      entity: "transaction",
      entityId: id,
      subject: snapshot ? transactionSubject(snapshot) : undefined,
      details: snapshot
        ? stripUndefined({
            amount: snapshot.amount,
            dueDate: snapshot.dueDate,
            status: snapshot.status,
            documentNumber: snapshot.documentNumber,
          })
        : {},
    });
  },

  /**
   * Aprova pelo magic link. A validade do token, o carimbo do aprovador e a
   * revalidação do orçamento (um ajuste de valor para cima ocupa envelope que
   * ninguém conferiu) ficam na Cloud Function — a página é anônima e não pode
   * ser quem decide que o link ainda vale.
   */
  approveByToken: async (
    token: string,
    _userId: string,
    comment?: string,
    adjustedAmount?: number,
  ) => {
    const call = httpsCallable<
      { token: string; comment?: string; adjustedAmount?: number },
      { success: boolean; id: string; companyId: string }
    >(fbFunctions, "approveTransactionByToken");

    const { data } = await call(
      stripUndefined({ token, comment, adjustedAmount }),
    );
    return data;
  },

  /** Rejeita pelo magic link. Mesma razão do `approveByToken`. */
  rejectByToken: async (token: string, _userId: string, reason: string) => {
    const call = httpsCallable<
      { token: string; reason: string },
      { success: boolean; id: string; companyId: string }
    >(fbFunctions, "rejectTransactionByToken");

    const { data } = await call({ token, reason });
    return data;
  },

  getDashboardStats: async (companyId?: string) => {
    let q = query(collection(db, COLLECTION_NAME), orderBy("dueDate", "asc"));

    if (companyId) {
      q = query(q, where("companyId", "==", companyId));
    }

    const snapshot = await getDocs(q);
    const transactions = snapshot.docs.map((doc) =>
      convertDates({ id: doc.id, ...doc.data() }),
    );

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    let totalBalance = 0;
    let monthlyIncome = 0;
    let monthlyExpense = 0;

    // Group by month for chart
    const monthlyData = new Map<
      string,
      { name: string; income: number; expense: number }
    >();

    transactions.forEach((t) => {
      // Determine date and amount to use
      let dateToUse = t.dueDate;
      let amountToUse = t.amount;

      if (t.status === "paid") {
        if (t.paymentDate) {
          dateToUse = t.paymentDate;
        }
        if (t.finalAmount !== undefined) {
          amountToUse = t.finalAmount;
        }
      }

      // Calculate totals based on status 'paid'/'received' (mapped to 'paid' in types)
      // For balance, we consider paid transactions
      if (t.status === "paid") {
        if (t.type === "receivable") {
          totalBalance += amountToUse;
        } else {
          totalBalance -= amountToUse;
        }
      }

      // Monthly stats
      const tDate = dateToUse;
      const tMonth = tDate.getMonth();
      const tYear = tDate.getFullYear();
      const monthKey = `${tYear}-${tMonth}`;

      // Initialize month data if needed
      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          name: format(tDate, "MMM", { locale: ptBR }),
          income: 0,
          expense: 0,
        });
      }

      const monthStats = monthlyData.get(monthKey)!;

      if (t.type === "receivable") {
        monthStats.income += amountToUse;
      } else {
        monthStats.expense += amountToUse;
      }

      // Current Month Stats (for cards)
      if (tMonth === currentMonth && tYear === currentYear) {
        if (t.type === "receivable") {
          monthlyIncome += amountToUse;
        } else {
          monthlyExpense += amountToUse;
        }
      }
    });

    // Convert map to array and take last 6 months
    const chartData = Array.from(monthlyData.values()).slice(-6);

    return {
      totalBalance,
      monthlyIncome,
      monthlyExpense,
      chartData,
      recentTransactions: transactions.reverse().slice(0, 5),
    };
  },

  getUpcomingByUser: async (
    userId: string,
    userEmail: string | null | undefined,
    companyId: string,
    days: number = 7,
  ): Promise<Transaction[]> => {
    // Calculate date range
    const startDate = new Date();
    startDate.setHours(0, 0, 0, 0);

    const endDate = new Date();
    endDate.setDate(endDate.getDate() + days);
    endDate.setHours(23, 59, 59, 999);

    // Fetch Cost Centers to know responsibilities
    const costCenters = await costCenterService.getAll(companyId);

    // Map Cost Center IDs to responsibilities
    const approverCcIds = new Set<string>();
    const releaserCcIds = new Set<string>();

    if (userEmail) {
      costCenters.forEach((cc) => {
        if (cc.approverEmail === userEmail) approverCcIds.add(cc.id);
        if (cc.releaserEmail === userEmail) releaserCcIds.add(cc.id);
      });
    }

    const q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", companyId),
      where("type", "==", "payable"),
      where("status", "in", ["draft", "pending_approval", "approved"]),
    );

    const snapshot = await getDocs(q);
    const transactions = snapshot.docs
      .map((doc) => convertDates({ id: doc.id, ...doc.data() }))
      .filter((t) => {
        // Filter by Date
        if (!t.dueDate) return false;
        if (t.dueDate < startDate || t.dueDate > endDate) return false;

        // 1. I created it
        if (t.createdBy === userId) return true;

        // 2. I need to approve it
        if (t.status === "pending_approval" && t.costCenterAllocation) {
          const needsMyApproval = t.costCenterAllocation.some((alloc) =>
            approverCcIds.has(alloc.costCenterId),
          );
          if (needsMyApproval) return true;
        }

        // 3. I need to release (pay) it
        if (t.status === "approved" && t.costCenterAllocation) {
          const needsMyRelease = t.costCenterAllocation.some((alloc) =>
            releaserCcIds.has(alloc.costCenterId),
          );
          if (needsMyRelease) return true;
        }

        return false;
      });

    // Sort: Payment Date (closest first) -> Amount (highest first)
    transactions.sort((a, b) => {
      const dateA = a.paymentDate || a.dueDate;
      const dateB = b.paymentDate || b.dueDate;

      const diffTime = dateA.getTime() - dateB.getTime();
      if (diffTime !== 0) return diffTime;

      return b.amount - a.amount; // Descending amount
    });

    return transactions;
  },

  /**
   * Migração: Preenche o campo `costCenterIds` em todas as transações
   * que possuem `costCenterAllocation` mas não possuem `costCenterIds`
   * (ou o array está vazio). Isso corrige o filtro por centro de custo.
   * Devolve o que corrigir, para a tela mostrar o progresso e refazer só o que
   * falhar; reaplicar o mesmo índice não muda nada.
   */
  planCostCenterBackfill: async (companyId: string) => {
    const q = query(
      collection(db, COLLECTION_NAME),
      where("companyId", "==", companyId),
    );

    const snapshot = await getDocs(q);
    // `costCenterIds` é campo de orçamento nas rules, então o reparo passa pela
    // Cloud Function. Ele só reescreve o índice a partir da alocação que já
    // está no documento, sem mudar quanto a despesa consome — o razão não se
    // move e a conferência de saldo não tem nada a recusar.
    const patches: Array<{
      transactionId: string;
      description: string;
      patch: Record<string, unknown>;
    }> = [];

    for (const docSnapshot of snapshot.docs) {
      const data = docSnapshot.data();
      const allocation = data.costCenterAllocation as
        | { costCenterId: string }[]
        | undefined;

      if (!allocation || allocation.length === 0) continue;

      const expectedIds = allocation.map((a) => a.costCenterId);
      const currentIds = (data.costCenterIds as string[] | undefined) ?? [];

      // Check if costCenterIds is missing or doesn't match the allocation
      const isMissing =
        currentIds.length === 0 ||
        expectedIds.length !== currentIds.length ||
        expectedIds.some((id) => !currentIds.includes(id));

      if (isMissing) {
        patches.push({
          transactionId: docSnapshot.id,
          description: data.description ?? docSnapshot.id,
          patch: {
            costCenterIds: expectedIds,
            costCenterId: expectedIds[0],
          },
        });
      }
    }

    return {
      patches,
      total: snapshot.size,
      apply: async (chunk: typeof patches) => {
        await applyPatchesViaLedger(
          chunk.map(({ transactionId, patch }) => ({ transactionId, patch })),
        );
      },
    };
  },

  /**
   * Atualiza múltiplas transações atomicamente usando writeBatch do Firestore.
   *
   * Passa pela Cloud Function porque as rules já não deixam o cliente mexer em
   * valor, centro de custo ou data de uma despesa. Ela confere o lote inteiro
   * contra o envelope antes de gravar o primeiro documento.
   *
   * `enforce: false` para a baixa em lote — a conta já é devida, então o
   * pagamento não é recusado; o que não couber no exercício fica marcado.
   *
   * Não realiza audit por documento individual (overhead desnecessário
   * para operações em lote); um único registro de auditoria resume a operação.
   */
  updateBatch: async (
    ids: string[],
    data: Partial<TransactionFormData>,
    user: { uid: string; email: string },
    companyId: string,
    opts?: { enforce?: boolean },
  ): Promise<void> => {
    if (ids.length === 0) return;

    const cleanData = stripUndefined(data) as Partial<TransactionFormData>;

    const patch: Record<string, unknown> = { ...cleanData };

    if (cleanData.costCenterAllocation) {
      const costCenterIds = cleanData.costCenterAllocation.map(
        (a) => a.costCenterId,
      );
      patch.costCenterIds = costCenterIds;
      patch.costCenterId = costCenterIds[0];
    }

    // Teto da função; acima disso o lote é dividido.
    const CHUNK_SIZE = 500;

    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      await applyPatchesViaLedger(
        ids.slice(i, i + CHUNK_SIZE).map((id) => ({
          transactionId: id,
          patch,
        })),
        opts?.enforce ?? true,
      );
    }

    // Audit único para toda a operação em lote
    await auditService.log({
      companyId,
      userId: user.uid,
      userEmail: user.email,
      action: "update",
      entity: "transaction",
      entityId: `batch:${ids.length}`,
      subject: `${ids.length} transações`,
      relatedIds: ids,
      details: stripUndefined({ ...cleanData, count: ids.length }),
    });
  },
};
