/**
 * Verificação dos 12 e-mails com a marca: todos saem na moldura, os avisos de
 * segurança continuam e o texto do usuário vai escapado.
 *   npm run check:email-templates [-- pasta]   (com a pasta, grava os HTML para abrir no navegador)
 * Falha com exceção na primeira regra quebrada.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@react-email/render";
import { createElement, type ComponentType } from "react";
import * as T from "../src/components/emails/EmailTemplates";

const link = "https://financeiro.exemplo/pagina/tok";
const lote = {
  batchName: "Lote 23/12 <b>teste</b>",
  batchId: "b1",
  transactionCount: 12,
  totalAmount: "R$ 48.230,15",
  senderName: "Ana Souza",
  companyName: "Hebron - Assessoria",
  link,
};
const aprovacao = {
  ...lote,
  firstDueDate: "26/12/2026",
  expiresAt: "25/12/2026 às 10:00",
  overdueCount: 2,
  budgetExceededCount: 1,
  topItems: [
    {
      supplier: "Construtora Exemplo",
      amount: "R$ 21.000,00",
      dueDate: "26/12",
    },
    { supplier: "Papelaria Exemplo", amount: "R$ 9.120,40", dueDate: "28/12" },
  ],
};
const resposta = {
  batchName: "Lote 23/12",
  companyName: "Hebron - Assessoria",
  approverLabel: "Carlos Lima",
};
const transacao = {
  transactionId: "tx123",
  description: "Energia elétrica",
  updatedBy: "Ana Souza",
  link,
};
const relatorio = {
  rdNumber: "RD-0042",
  employeeName: "João Pereira",
  period: "01/12/2026 a 15/12/2026",
  totalAmount: "R$ 512,30",
};

type Case = {
  component: unknown;
  props: Record<string, unknown>;
  /** Trechos do texto que não podem sumir. */
  has: string[];
  circles: boolean;
};
const cases: Record<string, Case> = {
  "aprovacao-transacao": {
    component: T.ApprovalRequestEmail,
    props: { ...transacao, amount: "R$ 380,00", requesterName: "Ana Souza" },
    has: ["não registra sua decisão"],
    circles: true,
  },
  "status-paga": {
    component: T.StatusUpdateEmail,
    props: { ...transacao, status: "paid" },
    has: ["Paga/Recebida"],
    circles: true,
  },
  "status-rejeitada": {
    component: T.StatusUpdateEmail,
    props: { ...transacao, status: "rejected", reason: "Nota ilegível" },
    has: ["Rejeitada", "Nota ilegível"],
    circles: false,
  },
  "lote-aprovar": {
    component: T.BatchApprovalEmail,
    props: aprovacao,
    has: ["não registra sua decisão", "não encaminhe", "2 já vencidas"],
    circles: true,
  },
  "lote-aprovar-por-resposta": {
    component: T.BatchApprovalEmail,
    props: { ...aprovacao, replyable: true },
    has: ["Ciente e de acordo", "não aprova nada", "não encaminhe"],
    circles: true,
  },
  "resposta-aprovou": {
    component: T.BatchReplyResultEmail,
    props: {
      ...resposta,
      approved: true,
      audience: "approver",
      transactionCount: 12,
      totalAmount: "R$ 48.230,15",
    },
    has: ["Se não foi você, avise"],
    circles: true,
  },
  "resposta-nao-aprovou": {
    component: T.BatchReplyResultEmail,
    props: {
      ...resposta,
      approved: false,
      audience: "sender",
      reason: "a resposta não era uma das frases",
      replyText: "aprovado, menos o item 3\nobrigado",
    },
    has: ["O lote continua como estava", "menos o item 3"],
    circles: false,
  },
  codigo: {
    component: T.ApprovalCodeEmail,
    props: { ...resposta, code: "482913", minutes: 10 },
    has: ["482913", "Não compartilhe este código"],
    circles: false,
  },
  "lote-autorizar": {
    component: T.BatchAuthorizationEmail,
    props: {
      ...lote,
      payees: aprovacao.topItems.map(({ supplier, amount }) => ({
        supplier,
        amount,
      })),
      approvedBy: "Bruno Lima",
      deadline: "14 de maio, às 10h",
    },
    has: [
      "não registra sua decisão",
      "vale por 48 horas",
      "Construtora Exemplo",
      "E mais 10 pagamentos",
      "Não reconheço este lote",
    ],
    circles: true,
  },
  "lote-nao-reconhecido": {
    component: T.BatchRefusedEmail,
    props: { ...lote, authorizerLabel: "Carla Dias" },
    has: ["Nada foi autorizado"],
    circles: false,
  },
  "lote-novas-transacoes": {
    component: T.BatchNewTransactionsEmail,
    props: { ...lote, newTransactionCount: 2, additionalAmount: "R$ 900,00" },
    has: ["não registra sua decisão", "expira em 48 horas"],
    circles: true,
  },
  "chamado-urgente": {
    component: T.FeedbackNotificationEmail,
    props: {
      heading: "Novo chamado",
      protocol: "CH-0107",
      urgent: true,
      feedbackTypeLabel: "Problema",
      title: "Não consigo importar o extrato",
      description: "Aparece um erro.\nTentei duas vezes.",
      userName: "Ana Souza",
      userEmail: "ana@exemplo.org",
      companyName: "Hebron",
      screen: "Conciliação",
      link,
    },
    has: ["pode atrasar um pagamento hoje"],
    circles: false,
  },
  "chamado-novidade": {
    component: T.FeedbackUpdateEmail,
    props: {
      protocol: "CH-0107",
      title: "Não consigo importar o extrato",
      message: "Corrigido. Pode tentar de novo?",
      link,
    },
    has: ["use o botão acima"],
    circles: true,
  },
  "reembolso-aprovar": {
    component: T.ReimbursementApprovalEmail,
    props: {
      ...relatorio,
      transactionCount: 4,
      senderName: "Ana Souza",
      approveLink: `${link}?action=approve`,
      rejectLink: `${link}?action=reject`,
    },
    has: ["?action=approve", "?action=reject", "expira em 7 dias"],
    circles: true,
  },
  "reembolso-aprovado": {
    component: T.ReimbursementApprovedEmail,
    props: { ...relatorio, approvedBy: "Carlos Lima", systemLink: link },
    has: ["pendente de pagamento"],
    circles: true,
  },
  fechamento: {
    component: T.CashClosingEmail,
    props: {
      companyName: "Hebron - Assessoria",
      headline: "Novembro fechou com R$ 120.400,00 e confere com o banco",
      senderName: "Ana Souza",
      version: 1,
      expires: "22/01/2027",
      link,
    },
    has: ["não o encaminhe", "responda a este e-mail"],
    circles: true,
  },
};

async function main() {
  const covered = new Set(Object.values(cases).map((c) => c.component));
  assert.deepEqual(
    Object.entries(T).filter(([, c]) => !covered.has(c)),
    [],
    "modelo sem verificação",
  );

  const dir = process.argv.slice(1).find((a) => a !== "--");
  if (dir) mkdirSync(dir, { recursive: true });

  for (const [name, c] of Object.entries(cases)) {
    const html = await render(
      createElement(c.component as ComponentType<object>, c.props),
    );
    if (dir) writeFileSync(join(dir, `${name}.html`), html);
    // O HTML quebra linha dentro das frases e separa os trechos com <!-- -->.
    const text = html.replace(/<!-- -->/g, "").replace(/\s+/g, " ");
    assert.equal(html.match(/<html/g)?.length, 1, name);
    assert.match(html, /alt="Hebron ASEEC"/, name);
    assert.match(text, /Enviado pelo Financeiro da Hebron ASEEC/, name);
    assert.doesNotMatch(text, /fin ?control(?!\.ia\.br)/i, name);
    assert.doesNotMatch(html, /<b>teste/, name);
    assert.equal(/circulos\.png/.test(html), c.circles, `${name}: círculos`);
    for (const s of c.has) assert.ok(text.includes(s), `${name}: "${s}"`);
  }
  // A prévia aparece na tela bloqueada: o código fica só no corpo.
  const code = await render(
    createElement(T.ApprovalCodeEmail, {
      code: "482913",
      batchName: "Lote",
      minutes: 10,
    }),
  );
  assert.equal(code.match(/482913/g)?.length, 1);

  console.log(`e-mails: ${Object.keys(cases).length} casos ok`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
