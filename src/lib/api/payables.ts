/**
 * API v1: regras das contas a pagar criadas por outro app da suíte.
 *
 * Sem Firebase de propósito: `npm run check:payables` roda isto direto no Node.
 * Leitura e gravação ficam em `payablesAdmin.ts`.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { bankAccountsOf } from "../entityBankAccounts";
import { lastBusinessDay } from "../dashboardRules";
import { normalizeText } from "../utils";
import {
  cleanDocument,
  validateCnpj,
  validateCpf,
} from "../validations/cnpj";
import type { Entity, EntityBankDetails } from "@/lib/types";

/** Contas por pedido. */
export const MAX_PAYABLES = 50;

const docId = z.string().regex(/^[\w-]{1,128}$/, "id inválido");
const text = (max: number) => z.string().trim().min(1).max(max);

/** Pessoa do Contas (uid de lá) que fez a ação no app de origem. */
const actorSchema = z.object({ uid: docId, email: z.email().max(200) });
export type SuiteActor = z.infer<typeof actorSchema>;

export const externalRefSchema = z
  .string()
  .max(120)
  .regex(/^[\w-]+(:[\w-]+)+$/, 'externalRef deve ter o formato "app:id:n"');

export const payableSchema = z.object({
  externalRef: externalRefSchema,
  description: z.string().trim().min(3).max(200),
  amountCents: z.number().int().positive().max(100_000_000_000),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "mês inválido"),
  costCenterId: docId,
  accountId: docId,
  /** "Lançar assim mesmo": a conta parecida foi vista e não é a mesma. */
  acceptSimilar: z.boolean().optional(),
  payee: z
    .object({
      cnpj: z
        .string()
        .transform(cleanDocument)
        .refine(validateCnpj, "CNPJ inválido")
        .optional(),
      /** Pessoa física, no lugar do CNPJ. */
      cpf: z
        .string()
        .transform(cleanDocument)
        .refine(validateCpf, "CPF inválido")
        .optional(),
      name: text(200),
      bank: z
        .object({
          name: text(80).optional(),
          agency: text(20),
          account: text(30),
          type: z.enum(["checking", "savings"]).optional(),
        })
        .optional(),
      pix: z
        .object({
          key: text(120),
          type: z.enum(["cpf", "cnpj", "email", "phone", "random"]).optional(),
        })
        .optional(),
      /** Quem confirmou a conta: a troca no cadastro é pedida em nome dele. */
      confirmedBy: actorSchema.optional(),
    })
    .refine((p) => p.bank || p.pix, "Informe a conta bancária ou o Pix")
    .refine((p) => !p.cnpj !== !p.cpf, "Informe o CNPJ ou o CPF")
    .transform(({ cnpj, cpf, ...p }) => ({
      ...p,
      /** Só letras e números: 14 no CNPJ, 11 no CPF. */
      document: (cnpj ?? cpf)!,
    })),
});
export type PayableInput = z.infer<typeof payableSchema>;
export type Payee = PayableInput["payee"];

export const payablesRequestSchema = z.object({
  /** Só diz o que faria, sem gravar nada. */
  dryRun: z.boolean().default(false),
  requestedBy: actorSchema,
  // Cada conta é validada sozinha: uma inválida não derruba as outras.
  payables: z.array(z.unknown()).min(1).max(MAX_PAYABLES),
});

export type PayableOutcome =
  /** Gravada agora, em rascunho. */
  | "created"
  /** Já existia com esta referência: nada foi gravado. */
  | "exists"
  /** Só no dryRun: seria criada. */
  | "ready"
  /** A conta bancária do fornecedor espera aprovação. */
  | "bank_change"
  /** Há uma conta digitada à mão igual a esta. */
  | "similar"
  | "invalid"
  | "error";

export interface PayableResult {
  externalRef: string;
  result: PayableOutcome;
  message?: string;
  id?: string;
  status?: string;
  amountCents?: number;
  dueDate?: string;
  paymentDate?: string;
  /** O que saiu do banco, com juros ou desconto; só na paga. */
  paidCents?: number;
  rejectionReason?: string;
  budgetExceeded?: boolean;
  budgetExceededReason?: string;
  similar?: {
    id: string;
    description: string;
    dueDate: string;
    status: string;
  };
}

const APP_ID_PREFIX = "api_";
const hash = (...parts: (string | number)[]) =>
  APP_ID_PREFIX +
  createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);

/**
 * Id da conta a pagar. Sai da referência, então repetir o pedido cai no mesmo
 * documento. A conta rejeitada fica no histórico e a próxima é outra tentativa.
 */
export const payableId = (
  companyId: string,
  externalRef: string,
  attempt: number,
) => hash(companyId, externalRef, attempt);

/** Id do fornecedor criado pela API: dois pedidos juntos não criam dois. */
export const supplierId = (companyId: string, document: string) =>
  hash(companyId, "supplier", document);

export const isApiPayable = (id: string) => id.startsWith(APP_ID_PREFIX);

/** Último dia útil do mês ("2027-01" → "2027-01-29"). */
export function dueDateOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = lastBusinessDay(new Date(y, m, 0));
  return `${month}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Instante gravado: meio-dia de Brasília, o mesmo dia em qualquer fuso do país. */
export const atNoon = (day: string) => new Date(`${day}T12:00:00-03:00`);

/** Dia (yyyy-MM-dd) em Brasília de um instante. */
export const isoDay = (d: Date) =>
  d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// ── Conta do fornecedor ──────────────────────────────────────────────────────

/** Agência e conta: só letras e números, sem zeros à esquerda. */
const accountKey = (v: string | undefined) =>
  (v ?? "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/^0+/, "");

/** Chave Pix: e-mail como é; o resto sem pontuação, e telefone sem o +55. */
const pixKeyOf = (v: string | undefined) => {
  const k = (v ?? "").trim().toLowerCase();
  if (k.includes("@")) return k;
  return k.replace(/[^0-9a-z]/g, "").replace(/^55(?=\d{10,11}$)/, "");
};

/**
 * A conta do cadastro que é a mesma do pedido, ou null. Compara só os números:
 * o nome do banco e a pontuação mudam de um sistema para o outro.
 */
export const matchingAccount = (
  entity: Partial<Entity>,
  { bank, pix }: Pick<Payee, "bank" | "pix">,
) =>
  bankAccountsOf(entity).find(
    (a) =>
      (!pix || pixKeyOf(a.pixKey) === pixKeyOf(pix.key)) &&
      (!bank ||
        (accountKey(a.agency) === accountKey(bank.agency) &&
          accountKey(a.account) === accountKey(bank.account))),
  ) ?? null;

/** Dados bancários do pedido nos campos do cadastro. */
export const bankFieldsOf = ({
  bank,
  pix,
}: Pick<Payee, "bank" | "pix">): EntityBankDetails => ({
  ...(bank && {
    agency: bank.agency,
    account: bank.account,
    ...(bank.name && { bankName: bank.name }),
    ...(bank.type && { accountType: bank.type }),
  }),
  ...(pix && { pixKey: pix.key, ...(pix.type && { pixKeyType: pix.type }) }),
});

// ── Conta parecida ───────────────────────────────────────────────────────────

export interface MonthPayable {
  id: string;
  amount: number;
  status: string;
  entityId?: string;
  supplierOrClient?: string;
  /** Conta digitada que o usuário disse não ser esta ("Lançar assim mesmo"). */
  similarTo?: string;
}

/**
 * Conta do mesmo mês, fornecedor e valor digitada à mão. `used` guarda as que
 * já foram associadas a outra conta da API: cada uma serve a uma só.
 */
export function findSimilar<T extends MonthPayable>(
  monthPayables: T[],
  item: { amountCents: number; entityIds: string[]; names: string[] },
  used: Set<string>,
): T | null {
  const names = new Set(item.names.map((n) => normalizeText(n.trim())));
  return (
    monthPayables.find(
      (t) =>
        !isApiPayable(t.id) &&
        !used.has(t.id) &&
        t.status !== "rejected" &&
        Math.round(t.amount * 100) === item.amountCents &&
        (t.entityId
          ? item.entityIds.includes(t.entityId)
          : names.has(normalizeText((t.supplierOrClient ?? "").trim()))),
    ) ?? null
  );
}
