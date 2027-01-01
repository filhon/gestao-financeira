/**
 * Verificação das regras das contas a pagar criadas pela API v1.
 *   npm run check:payables
 * Falha com exceção na primeira regra quebrada.
 */
import assert from "node:assert/strict";
import {
  dueDateOf,
  findSimilar,
  isApiPayable,
  matchingAccount,
  payableId,
  payableSchema,
} from "../src/lib/api/payables";
import {
  cleanDocument,
  formatCpfCnpj,
  maskCpfCnpj,
  validateCnpj,
} from "../src/lib/validations/cnpj";

// Vencimento: último dia útil do mês, com os feriados bancários.
assert.deepEqual(
  Array.from({ length: 12 }, (_, i) =>
    dueDateOf(`2027-${String(i + 1).padStart(2, "0")}`).slice(5),
  ),
  "01-29 02-26 03-31 04-30 05-31 06-30 07-30 08-31 09-30 10-29 11-30 12-31".split(
    " ",
  ),
);

// CNPJ: o numérico de sempre e o alfanumérico (exemplo da Receita Federal).
assert.equal(validateCnpj("11.222.333/0001-81"), true);
assert.equal(validateCnpj("11.222.333/0001-82"), false);
assert.equal(validateCnpj("12.ABC.345/01DE-35"), true);
assert.equal(validateCnpj("12.abc.345/01de-35"), true);
assert.equal(validateCnpj("12.ABC.345/01DE-36"), false);
assert.equal(validateCnpj("00000000000000"), false);
assert.equal(cleanDocument("12.abc.345/01de-35"), "12ABC34501DE35");
assert.equal(cleanDocument("CPF 529.982.247-25"), "52998224725");
assert.equal(formatCpfCnpj("12ABC34501DE35"), "12.ABC.345/01DE-35");
assert.equal(formatCpfCnpj("52998224725"), "529.982.247-25");
assert.equal(maskCpfCnpj("12ABC"), "12.ABC");
assert.equal(maskCpfCnpj("529982247"), "529.982.247");

// Mesma referência, mesmo id; outra empresa, tentativa ou parcela, outro.
const id = payableId("c1", "projetos:p1:1", 1);
assert.equal(id, payableId("c1", "projetos:p1:1", 1));
assert.equal(isApiPayable(id), true);
assert.equal(
  new Set([
    id,
    payableId("c2", "projetos:p1:1", 1),
    payableId("c1", "projetos:p1:1", 2),
    payableId("c1", "projetos:p1:11", 1),
    payableId("c1", "projetos:p1:2", 1),
  ]).size,
  5,
);

// Conta bancária: só os números contam.
const supplier = {
  bankName: "001 - Banco do Brasil",
  agency: "0123-4",
  account: "00045.678-X",
  pixKey: "+55 (83) 99999-0000",
  extraBankAccounts: [{ id: "x2", agency: "77", account: "88-9" }],
};
const bank = { name: "BB", agency: "1234", account: "45678x" };
assert.equal(matchingAccount(supplier, { bank })?.id, "main");
assert.equal(
  matchingAccount(supplier, { bank, pix: { key: "83999990000" } })?.id,
  "main",
);
assert.equal(
  matchingAccount(supplier, { bank: { agency: "077", account: "889" } })?.id,
  "x2",
);
assert.equal(
  matchingAccount(supplier, { bank: { ...bank, account: "45679x" } }),
  null,
);
// Conta igual com Pix diferente é outro destino.
assert.equal(
  matchingAccount(supplier, { bank, pix: { key: "a@b.com" } }),
  null,
);
assert.equal(matchingAccount({}, { bank }), null);

// Conta parecida: mesmo fornecedor e valor, digitada à mão, e uma vez só.
const manual = { id: "t1", amount: 1500.1, status: "draft", entityId: "e1" };
const item = {
  amountCents: 150010,
  entityIds: ["e1"],
  names: ["Igreja São José"],
};
const used = new Set<string>();
assert.equal(findSimilar([manual], item, used)?.id, "t1");
used.add("t1");
assert.equal(findSimilar([manual], item, used), null);
const none = new Set<string>();
assert.equal(findSimilar([{ ...manual, id }], item, none), null);
assert.equal(
  findSimilar([{ ...manual, status: "rejected" }], item, none),
  null,
);
assert.equal(findSimilar([{ ...manual, entityId: "e2" }], item, none), null);
assert.equal(findSimilar([{ ...manual, amount: 1500 }], item, none), null);
assert.ok(
  findSimilar(
    [
      {
        ...manual,
        entityId: undefined,
        supplierOrClient: "igreja sao jose ",
      },
    ],
    item,
    none,
  ),
);

// O pedido sem conta nem Pix, ou com centavos quebrados, não passa.
const valid = {
  externalRef: "projetos:p1:1",
  description: "2027-0001 · parcela 1 de 2",
  amountCents: 300000,
  month: "2027-03",
  costCenterId: "cc1",
  accountId: "a1",
  payee: { cnpj: "11.222.333/0001-81", name: "Igreja", bank },
};
const payeeOf = (payee: object) =>
  payableSchema.safeParse({ ...valid, payee }).data?.payee;
assert.equal(payeeOf(valid.payee)?.document, "11222333000181");
// Pessoa física: o CPF no lugar do CNPJ, nunca os dois.
const person = { cpf: "529.982.247-25", name: "Maria", bank };
assert.equal(payeeOf(person)?.document, "52998224725");
assert.equal(payeeOf({ ...person, cpf: "529.982.247-26" }), undefined);
assert.equal(payeeOf({ ...person, cnpj: valid.payee.cnpj }), undefined);
assert.equal(payeeOf({ name: "Maria", bank }), undefined);
for (const bad of [
  { amountCents: 10.5 },
  { amountCents: 0 },
  { month: "2027-13" },
  { externalRef: "projetos" },
  { costCenterId: "a/b" },
  { payee: { ...valid.payee, bank: undefined } },
  { payee: { ...valid.payee, cnpj: "11222333000182" } },
]) {
  assert.equal(payableSchema.safeParse({ ...valid, ...bad }).success, false);
}

console.log("check-payables: ok");
