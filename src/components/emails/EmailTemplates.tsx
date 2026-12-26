import * as React from "react";
import { Button, EmailFrame, Facts, INK, P, Quote } from "./EmailFrame";

/** A resposta vai para uma pessoa: sem o aviso, quem responde "aprovado" acha que aprovou. */
const ReplyNotice = () => (
  <P small>
    A resposta vai para quem fez o pedido e não registra sua decisão. Use o
    botão acima.
  </P>
);

/** Só aparece quando a resposta aprovaria de fato ao chegar. */
const ReplyApprovalNotice = ({ senderName }: { senderName: string }) => (
  <div
    style={{
      margin: "0 0 16px",
      padding: "14px 16px 6px",
      border: "1px solid #d9dcea",
      borderRadius: "8px",
    }}
  >
    <P small style={{ fontWeight: "bold", color: INK }}>
      Prefere responder por aqui?
    </P>
    <P small>
      Se está tudo certo com o lote inteiro, responda da mesma conta de e-mail
      com uma destas frases na primeira linha: <strong>Aprovado</strong>,{" "}
      <strong>Aprovo</strong>, <strong>De acordo</strong> ou{" "}
      <strong>Ciente e de acordo</strong>. Sua assinatura pode ficar embaixo.
      Depois, mandamos um e-mail confirmando a aprovação.
    </P>
    <P small>
      Se a confirmação não chegar em alguns minutos, abra o botão acima: a
      página mostra se o lote já foi aprovado.
    </P>
    <P small>
      Qualquer outra resposta não aprova nada e vai para {senderName}: uma
      dúvida, um pedido de ajuste ou &quot;aprovado, menos o item 3&quot;. Para
      mudar valores ou tirar itens, use o botão.
    </P>
  </div>
);

interface ApprovalRequestEmailProps {
  transactionId: string;
  description: string;
  amount: string;
  requesterName: string;
  link: string;
}

export const ApprovalRequestEmail: React.FC<
  Readonly<ApprovalRequestEmailProps>
> = ({ transactionId, description, amount, requesterName, link }) => (
  <EmailFrame
    title="Nova solicitação de aprovação"
    preview={`${requesterName} pede sua aprovação: ${description}, ${amount}.`}
  >
    <P>Olá,</P>
    <P>Uma nova transação requer sua aprovação.</P>
    <Facts
      rows={[
        ["Solicitante", requesterName],
        ["Descrição", description],
        ["Valor", amount],
        ["ID", transactionId],
      ]}
    />
    <Button href={link}>Ver detalhes</Button>
    <ReplyNotice />
  </EmailFrame>
);

interface StatusUpdateEmailProps {
  transactionId: string;
  description: string;
  status: string;
  /** Motivo da rejeição. */
  reason?: string;
  updatedBy: string;
  link: string;
}

export const StatusUpdateEmail: React.FC<Readonly<StatusUpdateEmailProps>> = ({
  transactionId,
  description,
  status,
  reason,
  updatedBy,
  link,
}) => {
  const statusText =
    {
      approved: "Aprovada",
      rejected: "Rejeitada",
      paid: "Paga/Recebida",
    }[status] || status;

  return (
    <EmailFrame
      title="Atualização de status"
      preview={`A transação ${description} foi ${statusText}.`}
      circles={status !== "rejected"}
    >
      <P>
        A transação <strong>{description}</strong> foi{" "}
        <strong>{statusText}</strong>.
      </P>
      <Facts
        rows={[
          ["Atualizado por", updatedBy],
          ["Motivo", reason],
          ["ID", transactionId],
        ]}
      />
      <Button href={link}>Ver transação</Button>
    </EmailFrame>
  );
};

// ============================================
// Batch Email Templates
// ============================================

/** Para quem vai o dinheiro e quanto, um pagamento por linha. */
const Payments = ({
  items,
}: {
  items: { supplier: string; amount: string; dueDate?: string }[];
}) => (
  <table
    role="presentation"
    width="100%"
    cellPadding={0}
    cellSpacing={0}
    style={{ margin: "0 0 24px", borderTop: "1px solid #d9dcea" }}
  >
    <tbody>
      {items.map((item, i) => (
        <tr key={i}>
          <td style={{ borderBottom: "1px solid #d9dcea" }}>
            <P small style={{ margin: "8px 12px 8px 0", color: INK }}>
              {item.supplier}
              {item.dueDate && ` · venc. ${item.dueDate}`}
            </P>
          </td>
          <td align="right" style={{ borderBottom: "1px solid #d9dcea" }}>
            <P
              small
              style={{ margin: "8px 0", whiteSpace: "nowrap", color: INK }}
            >
              {item.amount}
            </P>
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

interface BatchApprovalEmailProps {
  batchName: string;
  batchId: string;
  transactionCount: number;
  totalAmount: string;
  senderName: string;
  link: string;
  companyName?: string;
  firstDueDate?: string;
  expiresAt?: string;
  topItems?: { supplier: string; amount: string; dueDate: string }[];
  /** Já vencidas no envio e criadas sem saldo: o que o aprovador olha primeiro. */
  overdueCount?: number;
  budgetExceededCount?: number;
  replyable?: boolean;
}

export const BatchApprovalEmail: React.FC<
  Readonly<BatchApprovalEmailProps>
> = ({
  batchName,
  transactionCount,
  totalAmount,
  senderName,
  link,
  companyName,
  firstDueDate,
  expiresAt,
  topItems = [],
  overdueCount = 0,
  budgetExceededCount = 0,
  replyable = false,
}) => {
  const attention = [
    overdueCount > 0 &&
      (overdueCount === transactionCount
        ? "todas já vencidas"
        : `${overdueCount} já ${overdueCount === 1 ? "vencida" : "vencidas"}`),
    budgetExceededCount > 0 &&
      `${budgetExceededCount} ${budgetExceededCount === 1 ? "criada" : "criadas"} sem saldo no centro de custo`,
  ].filter(Boolean);

  return (
    <EmailFrame
      title="Lote de pagamentos aguardando sua aprovação"
      preview={`${senderName} enviou o lote ${batchName}, de ${totalAmount}, para você aprovar.`}
    >
      {companyName && <P small>{companyName}</P>}
      <P>
        <strong>{senderName}</strong> enviou o lote abaixo para você aprovar.
      </P>
      <Facts
        rows={[
          ["Lote", batchName],
          ["Transações", transactionCount],
          ["Primeiro vencimento", firstDueDate],
          ["Total", totalAmount],
        ]}
      />

      {attention.length > 0 && (
        <P
          style={{
            padding: "10px 14px",
            backgroundColor: "#fff4d6",
            borderRadius: "8px",
            color: "#6b4300",
          }}
        >
          Atenção: {attention.join(" · ")}.
        </P>
      )}

      {topItems.length > 0 && (
        <>
          <P small>Maiores pagamentos</P>
          <Payments items={topItems} />
        </>
      )}

      <P>
        Na página você vê documento, anexos e para onde vai cada pagamento. Pode
        reduzir valores ou rejeitar itens com motivo, ou devolver o lote ao
        gestor.
      </P>
      <Button href={link}>Revisar e aprovar</Button>
      {replyable ? (
        <ReplyApprovalNotice senderName={senderName} />
      ) : (
        <ReplyNotice />
      )}
      <P small>
        {expiresAt
          ? `O link vale até ${expiresAt} e é só seu: não encaminhe.`
          : "O link vale por 48 horas e é só seu: não encaminhe."}{" "}
        Não reconhece este pedido? Não clique e avise o gestor financeiro.
      </P>
    </EmailFrame>
  );
};

interface BatchReplyResultEmailProps {
  batchName: string;
  companyName?: string | null;
  approverLabel: string;
  /** Para quem enviou o lote leva o texto recebido; para o aprovador, não. */
  audience: "approver" | "sender";
  approved: boolean;
  reason?: string;
  transactionCount?: number;
  totalAmount?: string;
  replyText?: string;
}

export const BatchReplyResultEmail: React.FC<
  Readonly<BatchReplyResultEmailProps>
> = ({
  batchName,
  companyName,
  approverLabel,
  audience,
  approved,
  reason,
  transactionCount,
  totalAmount,
  replyText,
}) => (
  <EmailFrame
    title={
      approved
        ? "Lote aprovado por resposta de e-mail"
        : "A resposta não aprovou o lote"
    }
    preview={`Lote ${batchName}.`}
    circles={approved}
  >
    {companyName && <P small>{companyName}</P>}
    <P>
      Lote <strong>{batchName}</strong>
      {approved && totalAmount
        ? ` · ${transactionCount} ${transactionCount === 1 ? "transação" : "transações"} · ${totalAmount}`
        : ""}
      .
    </P>
    {approved ? (
      <P>
        {audience === "approver"
          ? "Sua resposta registrou a aprovação do lote inteiro. Se não foi você, avise o gestor financeiro agora."
          : `${approverLabel} aprovou o lote inteiro respondendo ao e-mail.`}
      </P>
    ) : (
      <P>
        Motivo: {reason}.{" "}
        {audience === "approver"
          ? "Para decidir, use o botão do e-mail original."
          : "O lote continua como estava."}
      </P>
    )}
    {audience === "sender" && replyText && (
      <>
        <P small>Resposta recebida de {approverLabel}</P>
        <Quote>{replyText}</Quote>
      </>
    )}
  </EmailFrame>
);

interface ApprovalCodeEmailProps {
  code: string;
  batchName: string;
  companyName?: string | null;
  minutes: number;
}

export const ApprovalCodeEmail: React.FC<Readonly<ApprovalCodeEmailProps>> = ({
  code,
  batchName,
  companyName,
  minutes,
}) => (
  <EmailFrame
    title="Código para confirmar a decisão sobre o lote"
    // Sem o código: a prévia aparece na tela bloqueada do celular.
    preview={`Lote ${batchName}. Vale por ${minutes} minutos.`}
    circles={false}
  >
    {companyName && <P small>{companyName}</P>}
    <P>
      Lote <strong>{batchName}</strong>. Digite o código na página de aprovação:
    </P>
    <P
      style={{
        fontFamily: "'Courier New',monospace",
        fontSize: "32px",
        lineHeight: "40px",
        fontWeight: "bold",
        letterSpacing: "8px",
      }}
    >
      {code}
    </P>
    <P small>
      Vale por {minutes} minutos. Não compartilhe este código. Se você não
      pediu, alguém abriu o seu link de aprovação: avise o gestor financeiro.
    </P>
  </EmailFrame>
);

/** Dos links que valem 48 horas. */
const LinkExpiry = () => (
  <P small>
    Este link expira em 48 horas. Se você não reconhece esta solicitação, por
    favor ignore este email.
  </P>
);

interface BatchAuthorizationEmailProps {
  batchName: string;
  transactionCount: number;
  totalAmount: string;
  senderName: string;
  payees?: { supplier: string; amount: string }[];
  approvedBy?: string;
  deadline?: string;
  link: string;
}

export const BatchAuthorizationEmail: React.FC<
  Readonly<BatchAuthorizationEmailProps>
> = ({
  batchName,
  transactionCount,
  totalAmount,
  senderName,
  payees = [],
  approvedBy,
  deadline,
  link,
}) => {
  const count = `${transactionCount} ${transactionCount === 1 ? "pagamento" : "pagamentos"}`;
  const more = transactionCount - payees.length;
  return (
    <EmailFrame
      title={`Autorize o pagamento de ${totalAmount}`}
      preview={`${senderName} pediu a sua autorização para ${count}${deadline ? `. O link vale até ${deadline}` : ""}.`}
    >
      <P>
        <strong>{senderName}</strong> pediu a sua autorização para {count}
        {payees.length > 0 ? ":" : "."}
      </P>
      {payees.length > 0 && <Payments items={payees} />}
      {payees.length > 0 && more > 0 && (
        <P small>
          E mais {more} {more === 1 ? "pagamento" : "pagamentos"}. A lista
          inteira está na página.
        </P>
      )}
      <Facts
        rows={[
          ["Lote", batchName],
          ["Total", totalAmount],
          ["Já aprovado por", approvedBy],
        ]}
      />
      <Button href={link}>Conferir e autorizar</Button>
      <P small>
        O link vale por 48 horas{deadline ? `, até ${deadline},` : ""} e uma só
        vez. É só seu: não encaminhe.
      </P>
      <P small>
        Não reconhece este pedido? Na página, escolha &quot;Não reconheço este
        lote&quot;: nada é autorizado, e o gestor financeiro recebe um aviso.
      </P>
      <ReplyNotice />
    </EmailFrame>
  );
};

interface BatchRefusedEmailProps {
  batchName: string;
  totalAmount: string;
  authorizerLabel: string;
  link: string;
}

/** "Não reconheço este lote": vai para quem pediu a autorização. */
export const BatchRefusedEmail: React.FC<Readonly<BatchRefusedEmailProps>> = ({
  batchName,
  totalAmount,
  authorizerLabel,
  link,
}) => (
  <EmailFrame
    title="O autorizador não reconheceu o lote"
    preview={`Nada foi autorizado. O lote ${batchName} voltou para você.`}
    circles={false}
  >
    <P>
      <strong>{authorizerLabel}</strong> abriu o pedido de autorização do lote{" "}
      <strong>{batchName}</strong>, de {totalAmount}, e respondeu que não o
      reconhece.
    </P>
    <P>
      Nada foi autorizado, e o link deixou de valer. O lote voltou a Aprovado.
      Fale com a pessoa antes de enviar de novo.
    </P>
    <Button href={link}>Ver o lote</Button>
    <P small>
      Se ninguém da equipe montou este lote, confira quem tem acesso ao
      Financeiro.
    </P>
  </EmailFrame>
);

// ============================================
// Batch New Transactions Email
// ============================================

interface BatchNewTransactionsEmailProps {
  batchName: string;
  newTransactionCount: number;
  additionalAmount: string;
  senderName: string;
  link: string;
}

export const BatchNewTransactionsEmail: React.FC<
  Readonly<BatchNewTransactionsEmailProps>
> = ({
  batchName,
  newTransactionCount,
  additionalAmount,
  senderName,
  link,
}) => (
  <EmailFrame
    title="Novas transações adicionadas ao lote"
    preview={`O lote ${batchName} mudou e precisa da sua aprovação de novo.`}
  >
    <P>Olá,</P>
    <P>
      <strong>{senderName}</strong> adicionou{" "}
      {newTransactionCount === 1
        ? "uma nova transação"
        : `${newTransactionCount} novas transações`}{" "}
      ao lote <strong>{batchName}</strong> que você havia aprovado
      anteriormente. Por favor, revise as alterações e aprove novamente.
    </P>
    <Facts
      rows={[
        ["Lote", batchName],
        ["Novas transações", newTransactionCount],
        ["Valor adicional", additionalAmount],
      ]}
    />
    <P>
      Clique no botão abaixo para revisar todas as transações do lote (incluindo
      as novas) e aprovar novamente.
    </P>
    <Button href={link}>Revisar e aprovar lote</Button>
    <ReplyNotice />
    <LinkExpiry />
  </EmailFrame>
);

// ============================================
// Feedback Email Template
// ============================================

interface FeedbackNotificationEmailProps {
  heading: string;
  protocol: string;
  urgent: boolean;
  userName: string;
  userEmail: string;
  companyName: string;
  screen: string;
  feedbackTypeLabel: string;
  title: string;
  description: string;
  link: string;
}

export const FeedbackNotificationEmail: React.FC<
  Readonly<FeedbackNotificationEmailProps>
> = ({
  heading,
  protocol,
  urgent,
  userName,
  userEmail,
  companyName,
  screen,
  feedbackTypeLabel,
  title,
  description,
  link,
}) => (
  <EmailFrame
    title={heading}
    preview={`${userName}: ${title}`}
    circles={!urgent}
  >
    {urgent && (
      <P style={{ fontWeight: "bold", color: "#b91c1c" }}>
        O usuário informou que isso pode atrasar um pagamento hoje.
      </P>
    )}
    <P>
      <strong>{title}</strong>
    </P>
    <Quote>{description}</Quote>
    <Facts
      rows={[
        ["Protocolo", protocol],
        ["Tipo", feedbackTypeLabel],
        ["Enviado por", userName],
        ["E-mail", userEmail],
        ["Onde", [companyName, screen].filter(Boolean).join(" · ")],
      ]}
    />
    <Button href={link}>Abrir chamado</Button>
    <P small>Este é um email automático dos chamados do Financeiro.</P>
  </EmailFrame>
);

export const FeedbackUpdateEmail: React.FC<
  Readonly<{ protocol: string; title: string; message: string; link: string }>
> = ({ protocol, title, message, link }) => (
  <EmailFrame title="Novidade no seu chamado" preview={message}>
    <P>
      {protocol && (
        <>
          <strong>{protocol}</strong> ·{" "}
        </>
      )}
      {title}
    </P>
    <Quote>{message}</Quote>
    <Button href={link}>Ver chamado</Button>
    <P small>Para responder, use o botão acima.</P>
  </EmailFrame>
);

// ============================================
// Reimbursement Report Emails
// ============================================

interface ReimbursementApprovalEmailProps {
  rdNumber: string;
  employeeName: string;
  period: string;
  totalAmount: string;
  transactionCount: number;
  senderName: string;
  approveLink: string;
  rejectLink: string;
}

export const ReimbursementApprovalEmail: React.FC<
  Readonly<ReimbursementApprovalEmailProps>
> = ({
  rdNumber,
  employeeName,
  period,
  totalAmount,
  transactionCount,
  senderName,
  approveLink,
  rejectLink,
}) => (
  <EmailFrame
    title={`Relatório de despesas ${rdNumber}: aprovação necessária`}
    preview={`${senderName} encaminhou o relatório de ${employeeName}, de ${totalAmount}.`}
  >
    <P>
      <strong>{senderName}</strong> encaminhou um Relatório de Despesas para sua
      aprovação.
    </P>
    <Facts
      rows={[
        ["Funcionário", employeeName],
        ["Período", period],
        ["Lançamentos", transactionCount],
        ["Total do reembolso", totalAmount],
      ]}
    />
    <Button href={approveLink}>Aprovar reembolso</Button>
    <Button href={rejectLink} secondary>
      Recusar
    </Button>
    <ReplyNotice />
    <P small>
      Este link expira em 7 dias. Em caso de dúvidas, acesse o Financeiro.
    </P>
  </EmailFrame>
);

interface ReimbursementApprovedEmailProps {
  rdNumber: string;
  employeeName: string;
  period: string;
  totalAmount: string;
  approvedBy: string;
  systemLink: string;
}

export const ReimbursementApprovedEmail: React.FC<
  Readonly<ReimbursementApprovedEmailProps>
> = ({
  rdNumber,
  employeeName,
  period,
  totalAmount,
  approvedBy,
  systemLink,
}) => (
  <EmailFrame
    title="Reembolso aprovado"
    preview={`${rdNumber}: ${totalAmount}, pendente de pagamento.`}
  >
    <P>
      Olá <strong>{employeeName}</strong>,
    </P>
    <P>
      Seu Relatório de Despesas foi aprovado por <strong>{approvedBy}</strong> e
      está pendente de pagamento.
    </P>
    <Facts
      rows={[
        ["Relatório", rdNumber],
        ["Período", period],
        ["Total aprovado", totalAmount],
      ]}
    />
    <Button href={systemLink}>Ver no sistema</Button>
  </EmailFrame>
);

interface CashClosingEmailProps {
  companyName: string;
  /** A conclusão da síntese: saldo e conferência com o banco. */
  headline: string;
  senderName: string;
  message?: string;
  version: number;
  expires: string;
  link: string;
}

export const CashClosingEmail: React.FC<Readonly<CashClosingEmailProps>> = ({
  companyName,
  headline,
  senderName,
  message,
  version,
  expires,
  link,
}) => (
  <EmailFrame
    title={headline}
    preview={`${companyName}. Enviado por ${senderName}.`}
  >
    <P small>{companyName}</P>
    {message ? (
      <P style={{ whiteSpace: "pre-wrap" }}>{message}</P>
    ) : (
      <P>
        O fechamento do mês está pronto, com a síntese em PDF, a planilha e os
        documentos dos lançamentos.
      </P>
    )}
    <Button href={link}>Abrir o fechamento</Button>
    <P small>
      Versão {version}. O link é pessoal, vale até {expires} e registra cada
      acesso: não o encaminhe. Enviado por {senderName}; dúvidas, responda a
      este e-mail.
    </P>
  </EmailFrame>
);
