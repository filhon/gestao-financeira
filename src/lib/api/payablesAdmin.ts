/**
 * API v1: leitura e gravação das contas a pagar criadas por outro app da suíte.
 *
 * A conta nasce em rascunho, como as recorrências, e o financeiro a põe num
 * lote: aprovação e autorização continuam com as pessoas daqui. O razão é
 * lançado pelo trigger `syncCostCenterLedger`, por isso nada de
 * `ledgerAppliedAt` nestes documentos.
 */
import {
  FieldValue,
  Timestamp,
  type DocumentData,
} from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { changedFieldsOf, generateChanges } from "@/lib/auditFormatter";
import { natureFitsSide } from "@/lib/chartOfAccounts";
import { MAIN_BANK_ACCOUNT } from "@/lib/entityBankAccounts";
import { logger } from "@/lib/logger";
import {
  ENTITY_BANK_FIELDS,
  type ChartAccount,
  type Entity,
  type EntityBankDetails,
} from "@/lib/types";
import { formatCurrency, normalizeText, stripUndefined } from "@/lib/utils";
import { formatCpfCnpj } from "@/lib/validations/cnpj";
import { readCostCenters, readLedgerBalances } from "./costCenterLedgerAdmin";
import {
  atNoon,
  bankFieldsOf,
  dueDateOf,
  findSimilar,
  isoDay,
  matchingAccount,
  payableId,
  payableSchema,
  supplierId,
  type MonthPayable,
  type Payee,
  type PayableInput,
  type PayableResult,
  type SuiteActor,
} from "./payables";

const transactions = () => adminDb.collection("transactions");
const entities = () => adminDb.collection("entities");

/** Tentativas por referência. Passar disso é erro de quem chama, não rejeição. */
const MAX_ATTEMPTS = 20;

const unique = <T>(list: T[]) => [...new Set(list)];

/** Dia em Brasília de uma data gravada (Timestamp ou, em baixa antiga, texto ISO). */
const dayOf = (v: unknown) => {
  const d =
    v instanceof Timestamp
      ? v.toDate()
      : typeof v === "string"
        ? new Date(v)
        : null;
  return d && !Number.isNaN(d.getTime()) ? isoDay(d) : undefined;
};

/** Situação de uma conta gravada, como a API a devolve. */
const describe = (
  externalRef: string,
  id: string,
  d: DocumentData,
): PayableResult =>
  stripUndefined({
    externalRef,
    result: "exists" as const,
    id,
    status: d.status,
    amountCents: Math.round((d.batchAdjustedAmount ?? d.amount) * 100),
    dueDate: dayOf(d.dueDate),
    paymentDate: d.status === "paid" ? dayOf(d.paymentDate) : undefined,
    paidCents:
      d.status === "paid"
        ? Math.round((d.finalAmount ?? d.batchAdjustedAmount ?? d.amount) * 100)
        : undefined,
    rejectionReason: d.rejectionReason || d.batchRejectionReason || undefined,
    budgetExceeded: d.budgetExceeded || undefined,
    budgetExceededReason: d.budgetExceededReason || undefined,
  });

/**
 * Última tentativa de cada referência, por id: a conta duplicada à mão, que
 * copia a referência, não conta. Só segue para a próxima se a atual foi rejeitada.
 */
export async function readPayables(
  companyId: string,
  refs: string[],
): Promise<Map<string, PayableResult>> {
  const found = new Map<string, PayableResult>();
  let pending = unique(refs);
  for (let n = 1; n <= MAX_ATTEMPTS && pending.length; n++) {
    const snaps = await adminDb.getAll(
      ...pending.map((ref) => transactions().doc(payableId(companyId, ref, n))),
    );
    pending = pending.filter((ref, i) => {
      const d = snaps[i].data();
      if (!d) return false;
      found.set(ref, describe(ref, snaps[i].id, d));
      return d.status === "rejected";
    });
  }
  return found;
}

/**
 * Usuário do Financeiro que corresponde à pessoa do Contas. Quem nunca entrou
 * aqui ainda não tem `finUid`: vale a regra do primeiro acesso (`linkFinUid`),
 * então o vínculo continua certo quando a pessoa entrar.
 */
async function finActor({ uid, email }: SuiteActor): Promise<SuiteActor> {
  const mirror = (await adminDb.doc(`suite_users/${uid}`).get()).data();
  if (mirror?.finUid) return { uid: mirror.finUid, email };
  const byEmail = await adminAuth
    .getUserByEmail(mirror?.email || email)
    .catch((err) => {
      if (err?.code === "auth/user-not-found") return null;
      throw err;
    });
  return { uid: byEmail?.uid ?? uid, email };
}

const auditDoc = (
  companyId: string,
  actor: SuiteActor,
  via: string,
  entry: {
    action: string;
    entity: string;
    entityId: string;
    subject?: string;
    details: Parameters<typeof changedFieldsOf>[0];
  },
) =>
  stripUndefined({
    companyId,
    userId: actor.uid,
    userEmail: actor.email,
    ...entry,
    changedFields: changedFieldsOf(entry.details),
    via,
    createdAt: FieldValue.serverTimestamp(),
  });

/** Cadastros com estes CNPJs ou CPFs, gravados com ou sem máscara. */
async function readSuppliers(companyId: string, documents: string[]) {
  const forms = new Map(
    documents.flatMap((c) => [[c, c] as const, [formatCpfCnpj(c), c] as const]),
  );
  const keys = [...forms.keys()];
  const snaps = await Promise.all(
    Array.from({ length: Math.ceil(keys.length / 30) }, (_, i) =>
      entities()
        .where("companyId", "==", companyId)
        .where("document", "in", keys.slice(i * 30, i * 30 + 30))
        .get(),
    ),
  );
  const byDocument = new Map<string, Entity[]>();
  for (const doc of snaps.flatMap((s) => s.docs)) {
    const document = forms.get(doc.get("document"))!;
    byDocument.set(document, [
      ...(byDocument.get(document) ?? []),
      { ...doc.data(), id: doc.id } as Entity,
    ]);
  }
  return byDocument;
}

type ManualPayable = MonthPayable & { description: string; dueDate: string };

/** Contas a pagar que vencem no mês, em Brasília. */
async function readMonth(
  companyId: string,
  month: string,
): Promise<ManualPayable[]> {
  const [y, m] = month.split("-").map(Number);
  const next = isoDay(
    atNoon(
      `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-01`,
    ),
  );
  const snap = await transactions()
    .where("companyId", "==", companyId)
    .where("type", "==", "payable")
    .where("dueDate", ">=", new Date(`${month}-01T00:00:00-03:00`))
    .where("dueDate", "<", new Date(`${next}T00:00:00-03:00`))
    .get();
  return snap.docs.map((d) => ({
    id: d.id,
    amount: Number(d.get("amount")) || 0,
    status: d.get("status"),
    entityId: d.get("entityId") || undefined,
    supplierOrClient: d.get("supplierOrClient"),
    similarTo: d.get("similarTo"),
    description: d.get("description") ?? "",
    dueDate: dayOf(d.get("dueDate")) ?? "",
  }));
}

/** Disponível por centro no exercício, em centavos; vazio sem árvore válida. */
async function readAvailable(
  companyId: string,
  costCenters: Awaited<ReturnType<typeof readCostCenters>>,
  year: number,
): Promise<Map<string, number>> {
  try {
    const balances = await readLedgerBalances(companyId, costCenters, year);
    return new Map(
      Object.values(balances).map((b) => [
        b.costCenterId,
        Math.round(b.available * 100),
      ]),
    );
  } catch (error) {
    // Sem hierarquia válida não há como julgar, e a falta de saldo só marca.
    logger.error("API payables: invalid hierarchy", { error, companyId });
    return new Map();
  }
}

type Plan = {
  item: PayableInput;
  supplier: Entity;
  entityBankAccountId?: string;
  dueDate: string;
  budgetExceededReason?: string;
  similarTo?: string;
};

export async function processPayables(
  companyId: string,
  /** Nome da chave da API, para a auditoria dizer de onde veio. */
  via: string,
  input: { dryRun: boolean; requestedBy: SuiteActor; payables: unknown[] },
): Promise<PayableResult[]> {
  const results = new Map<number, PayableResult>();
  const done = () => input.payables.map((_, i) => results.get(i)!);
  const items = new Map<number, PayableInput>();

  const seen = new Set<string>();
  input.payables.forEach((raw, i) => {
    const parsed = payableSchema.safeParse(raw);
    const fail = (message: string) =>
      results.set(i, {
        externalRef: String(
          (raw as { externalRef?: unknown } | null)?.externalRef ?? "",
        ).slice(0, 120),
        result: "invalid",
        message,
      });
    if (!parsed.success) {
      const { path, message } = parsed.error.issues[0];
      fail([path.join("."), message].filter(Boolean).join(": "));
    } else if (seen.has(parsed.data.externalRef)) {
      fail("Referência repetida no mesmo pedido.");
    } else {
      seen.add(parsed.data.externalRef);
      items.set(i, parsed.data);
    }
  });

  // 1. O que já existe volta como está. Rejeitada conta como não lançada.
  const existing = await readPayables(companyId, [...seen]);
  for (const [i, { externalRef }] of items) {
    const e = existing.get(externalRef);
    if (e && e.status !== "rejected") {
      results.set(i, e);
      items.delete(i);
    }
  }
  if (!items.size) return done();

  // 2. Tudo o que o resto precisa, lido de uma vez.
  const todo = [...items.values()];
  const months = unique(todo.map((p) => p.month));
  const years = unique(months.map((m) => Number(m.slice(0, 4))));
  const [costCenters, accountSnaps, suppliers, monthLists] = await Promise.all([
    readCostCenters(companyId),
    adminDb.getAll(
      ...unique(todo.map((p) => p.accountId)).map((id) =>
        adminDb.collection("chart_of_accounts").doc(id),
      ),
    ),
    readSuppliers(companyId, unique(todo.map((p) => p.payee.document))),
    Promise.all(months.map((m) => readMonth(companyId, m))),
  ]);
  const balances = await Promise.all(
    years.map((y) => readAvailable(companyId, costCenters, y)),
  );
  const ccById = new Map(costCenters.map((c) => [c.id, c]));
  const parents = new Set(costCenters.map((c) => c.parentId));
  const accounts = new Map(
    accountSnaps.map((s) => [s.id, s.data() as ChartAccount | undefined]),
  );
  const used = new Set(
    monthLists.flat().flatMap((t) => (t.similarTo ? [t.similarTo] : [])),
  );

  // 3. O que fazer com cada uma. Nada é gravado aqui.
  const plans = new Map<number, Plan>();
  const newSuppliers = new Map<string, Entity>();
  const bankChanges = new Map<string, Payee>();

  for (const [i, item] of items) {
    const { externalRef, payee } = item;
    const stop = (
      result: PayableResult["result"],
      message: string,
      extra: Partial<PayableResult> = {},
    ) => results.set(i, { externalRef, result, message, ...extra });

    const cc = ccById.get(item.costCenterId);
    if (!cc) {
      stop("invalid", "Centro de custo não encontrado no Financeiro.");
      continue;
    }
    if (cc.archived) {
      stop("invalid", `O centro de custo ${cc.name} está arquivado.`);
      continue;
    }
    if (parents.has(cc.id)) {
      stop("invalid", `${cc.name} tem subcentros e não recebe despesa.`);
      continue;
    }
    const account = accounts.get(item.accountId);
    if (
      account?.companyId !== companyId ||
      account.archived ||
      account.type !== "analytic" ||
      !natureFitsSide(account.nature, "expense")
    ) {
      stop("invalid", "Esta conta do plano de contas não recebe despesa.");
      continue;
    }

    const registered = suppliers.get(payee.document) ?? [];
    const active = registered.filter((e) => e.active !== false);
    if (registered.length && !active.length) {
      stop("invalid", `${registered[0].name} está inativo no Financeiro.`);
      continue;
    }
    const known = active.find((e) => e.category !== "client") ?? active[0];
    const supplier: Entity =
      known ??
      newSuppliers.get(payee.document) ??
      ({
        id: supplierId(companyId, payee.document),
        companyId,
        name: payee.name,
        type: payee.document.length === 11 ? "individual" : "company",
        document: payee.document,
        category: "supplier",
        ...bankFieldsOf(payee),
      } as Entity);

    if (supplier.pendingBankChange) {
      stop(
        "bank_change",
        "Há uma troca de conta bancária deste fornecedor esperando aprovação no Financeiro.",
      );
      continue;
    }
    const bankAccount = matchingAccount(supplier, payee);
    if (!bankAccount) {
      bankChanges.set(supplier.id, payee);
      stop(
        "bank_change",
        input.dryRun
          ? "A conta bancária no Financeiro é outra. Ao lançar, a troca é pedida, e outra pessoa aprova lá."
          : "Troca da conta bancária pedida. Depois que outra pessoa aprovar no Financeiro, lance de novo.",
      );
      continue;
    }

    const similar = findSimilar(
      monthLists[months.indexOf(item.month)],
      {
        amountCents: item.amountCents,
        entityIds: registered.map((e) => e.id),
        names: [payee.name, ...registered.map((e) => e.name)],
      },
      used,
    );
    if (similar) {
      used.add(similar.id);
      if (!item.acceptSimilar) {
        const { id, description, dueDate, status } = similar;
        stop(
          "similar",
          "Já há no Financeiro uma conta do mesmo fornecedor, valor e mês, digitada à mão.",
          { similar: { id, description, dueDate, status } },
        );
        continue;
      }
    }

    // Contas do mesmo centro no mesmo pedido disputam o mesmo saldo.
    // ponytail: o trigger do razão roda depois da gravação, então o pedido
    // seguinte pode ainda não ver este gasto. É só a marca, não um bloqueio.
    const balance = balances[years.indexOf(Number(item.month.slice(0, 4)))];
    const left = balance.get(cc.id);
    let budgetExceededReason: string | undefined;
    if (left !== undefined) {
      if (item.amountCents > left) {
        budgetExceededReason = `${cc.name}: disponível ${formatCurrency(left / 100)}, necessário ${formatCurrency(item.amountCents / 100)}.`;
      }
      balance.set(cc.id, left - item.amountCents);
    }

    if (!known) newSuppliers.set(payee.document, supplier);
    const dueDate = dueDateOf(item.month);
    plans.set(i, {
      item,
      supplier,
      entityBankAccountId:
        bankAccount.id === MAIN_BANK_ACCOUNT ? undefined : bankAccount.id,
      dueDate,
      budgetExceededReason,
      similarTo: similar?.id,
    });
    results.set(i, {
      externalRef,
      result: "ready",
      amountCents: item.amountCents,
      dueDate,
      ...(budgetExceededReason && {
        budgetExceeded: true,
        budgetExceededReason,
      }),
    });
  }
  if (input.dryRun || (!plans.size && !bankChanges.size)) return done();

  // 4. Grava. Cada conta responde por si: a falha de uma não segura as outras.
  const requester = await finActor(input.requestedBy);
  const failed = new Set<string>();
  const guard = (document: string, write: Promise<void>) =>
    write.catch((error) => {
      failed.add(document);
      logger.error("API payables: supplier", { error, companyId });
    });

  await Promise.all([
    ...[...newSuppliers].map(([document, s]) =>
      guard(document, createSupplier(companyId, via, requester, s)),
    ),
    ...[...bankChanges].map(([entityId, payee]) =>
      guard(
        payee.document,
        (payee.confirmedBy
          ? finActor(payee.confirmedBy)
          : Promise.resolve(requester)
        ).then((actor) =>
          requestBankChange(companyId, via, actor, entityId, payee),
        ),
      ),
    ),
  ]);

  await Promise.all(
    [...items].map(async ([i, { externalRef, payee }]) => {
      const plan = plans.get(i);
      const supplierFailed = failed.has(payee.document);
      if (
        !plan &&
        !(supplierFailed && results.get(i)?.result === "bank_change")
      )
        return;
      try {
        if (supplierFailed || !plan) throw new Error("supplier not saved");
        results.set(i, await createPayable(companyId, via, requester, plan));
      } catch (error) {
        logger.error("API payables: create", { error, companyId, externalRef });
        results.set(i, {
          externalRef,
          result: "error",
          message: "O Financeiro não gravou esta conta. Tente de novo.",
        });
      }
    }),
  );
  return done();
}

async function createSupplier(
  companyId: string,
  via: string,
  actor: SuiteActor,
  { id, ...data }: Entity,
) {
  const ref = entities().doc(id);
  await adminDb.runTransaction(async (trx) => {
    if ((await trx.get(ref)).exists) return;
    trx.create(ref, {
      ...data,
      active: true,
      nameLower: data.name.toLowerCase(),
      nameNormalized: normalizeText(data.name),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    trx.create(
      adminDb.collection("audit_logs").doc(),
      auditDoc(companyId, actor, via, {
        action: "create",
        entity: "entity",
        entityId: id,
        subject: data.name,
        details: { name: data.name, type: data.type },
      }),
    );
  });
}

/** Mesma troca da tela de Cadastros: só vale depois que outra pessoa aprova. */
async function requestBankChange(
  companyId: string,
  via: string,
  actor: SuiteActor,
  entityId: string,
  payee: Payee,
) {
  const ref = entities().doc(entityId);
  const bankOf = (e: EntityBankDetails): Record<string, string> =>
    Object.fromEntries(
      ENTITY_BANK_FIELDS.flatMap((f) => (e[f] ? [[f, e[f]]] : [])),
    );
  await adminDb.runTransaction(async (trx) => {
    const current = (await trx.get(ref)).data() as Entity | undefined;
    if (!current) throw new Error("supplier not found");
    if (current.pendingBankChange || matchingAccount(current, payee)) return;
    const before = bankOf(current);
    const after = { ...before, ...bankOf(bankFieldsOf(payee)) };
    trx.update(ref, {
      pendingBankChange: {
        ...after,
        ...(current.extraBankAccounts?.length && {
          extraBankAccounts: current.extraBankAccounts,
        }),
        requestedBy: actor.uid,
        requestedByEmail: actor.email,
        requestedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    });
    trx.create(
      adminDb.collection("audit_logs").doc(),
      auditDoc(companyId, actor, via, {
        action: "request_bank_change",
        entity: "entity",
        entityId,
        subject: current.name,
        details: { changes: generateChanges(before, after) },
      }),
    );
  });
}

async function createPayable(
  companyId: string,
  via: string,
  actor: SuiteActor,
  plan: Plan,
): Promise<PayableResult> {
  const { item, supplier, dueDate, budgetExceededReason } = plan;
  const { externalRef } = item;
  return adminDb.runTransaction(async (trx) => {
    const refOf = (n: number) =>
      transactions().doc(payableId(companyId, externalRef, n));
    let snap = await trx.get(refOf(1));
    for (let n = 2; snap.get("status") === "rejected"; n++) {
      if (n > MAX_ATTEMPTS) throw new Error("too many attempts");
      snap = await trx.get(refOf(n));
    }
    if (snap.exists) return describe(externalRef, snap.id, snap.data()!);

    const amount = item.amountCents / 100;
    trx.create(
      snap.ref,
      stripUndefined({
        companyId,
        type: "payable",
        status: "draft",
        description: item.description,
        amount,
        dueDate: Timestamp.fromDate(atNoon(dueDate)),
        competence: item.month,
        supplierOrClient: supplier.name,
        entityId: supplier.id,
        entityBankAccountId: plan.entityBankAccountId,
        paymentMethod: item.payee.pix ? "pix" : "transfer",
        accountId: item.accountId,
        costCenterId: item.costCenterId,
        costCenterIds: [item.costCenterId],
        costCenterAllocation: [
          { costCenterId: item.costCenterId, percentage: 100, amount },
        ],
        budgetExceeded: budgetExceededReason ? true : undefined,
        budgetExceededReason,
        externalRef,
        similarTo: plan.similarTo,
        batchId: null,
        createdBy: actor.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }),
    );
    trx.create(
      adminDb.collection("audit_logs").doc(),
      auditDoc(companyId, actor, via, {
        action: "create",
        entity: "transaction",
        entityId: snap.id,
        subject: `${item.description} · ${supplier.name}`,
        details: { amount, description: item.description, externalRef },
      }),
    );
    return {
      externalRef,
      result: "created" as const,
      id: snap.id,
      status: "draft",
      amountCents: item.amountCents,
      dueDate,
      ...(budgetExceededReason && {
        budgetExceeded: true,
        budgetExceededReason,
      }),
    };
  });
}
