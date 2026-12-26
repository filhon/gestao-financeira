export type UserRole =
  | "admin"
  | "financial_manager"
  | "approver"
  | "releaser"
  | "auditor"
  | "user";

export type TransactionType = "payable" | "receivable";

export type TransactionStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "pending_authorization" // Prepare for bank / payment
  | "authorized" // Ready for payment
  | "paid"
  | "received" // receivable equivalent of "paid"
  | "rejected";

export type PaymentMethod =
  | "pix"
  | "boleto"
  | "transfer"
  | "credit_card"
  | "cash";

export type AttachmentType = "invoice" | "demand_proof" | "other";

export type RequestOriginType = "director" | "department" | "sector";

export interface SheetsSyncConfig {
  spreadsheetId: string;
  sheetName: string;
}

export interface Company {
  id: string;
  name: string;
  cnpj?: string;
  phone?: string;
  address?: string;
  logoUrl?: string;
  createdAt: Date;
  updatedAt: Date;

  // Batch auto-creation settings
  batchFrequencyDays?: number; // Default: 7
  lastBatchCreatedAt?: Date;

  // Google Sheets sync config
  sheetsSync?: SheetsSyncConfig;

  // Reimbursement report counter
  rdCounter?: number;

  /**
   * Exercício a partir do qual toda conta precisa de conta do plano de contas
   * (por ano de vencimento). Ausente: a classificação é opcional.
   */
  chartOfAccountsRequiredFrom?: number;

  /**
   * Início do controle de comprovantes: pagamentos anteriores não entram em
   * "Pagos sem comprovante". Ausente: o sistema sugere uma data.
   */
  receiptsStartDate?: Date;

  /**
   * Entidade de quem a receita mais depende (na Hebron, a mantenedora). A
   * Análise mede a concentração da receita contra ela. Ausente: só ranking.
   */
  analyticsAnchorEntityId?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;

  // Legacy role (kept for backward compatibility or global admin)
  role: UserRole;

  // Multi-Company Roles
  companyRoles?: Record<string, UserRole>;

  department?: string;
  createdAt: Date;
  updatedAt: Date;
  active: boolean; // Deprecated in favor of status, but kept for sync
  status: "pending_company_setup" | "pending_approval" | "active" | "rejected";

  // Pending access request (before admin approval)
  pendingCompanyId?: string;
  pendingRole?: UserRole;

  // Future: Subscription support
  subscriptionStatus?: "none" | "trial" | "active" | "expired";
  subscriptionValidUntil?: Date;
}

export interface CostCenter {
  id: string;
  companyId: string; // Tenant Isolation
  parentId?: string; // Hierarchy
  name: string;
  code: string;
  description?: string;
  budget?: number;
  budgetYear?: number;
  /** Fora dos formulários de despesa nova; histórico e envelope seguem valendo. */
  archived?: boolean;
  /** Recurso com restrição do doador: o centro só gasta o que veio para ele. */
  restricted?: boolean;
  /** Contas das receitas que financiam o centro. */
  restrictedAccountIds?: string[];
  /** Palavra na descrição da receita, para as que não têm conta. */
  restrictedText?: string;

  // Permissions
  allowedUserIds?: string[]; // Users allowed to create expenses
  approverEmail?: string; // Email of the person responsible for approval
  releaserEmail?: string; // Email of the person responsible for releasing payment

  // Balance from projected receivables
  allocatedToChildren?: number; // Amount allocated to child cost centers
  allocatedFromParent?: number; // Amount received from parent (for children)

  createdAt: Date;
  updatedAt: Date;
}

export interface Budget {
  id: string;
  costCenterId: string;
  year: number;
  amount: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Razão do orçamento por envelope — um documento por (centro de custo, ano).
 *
 * Substitui `Budget`, o campo legado `CostCenter.budget` e os campos
 * `allocatedToChildren`/`allocatedFromParent` do centro de custo. É a única
 * fonte de verdade de saldo: toda tela lê daqui, e toda mutação passa por
 * `runTransaction` sobre este documento.
 *
 * Saldo disponível = received + carryIn − allocatedToChildren − spentDirect
 *
 * `carryIn` não é persistido: é derivado do disponível do ano anterior na
 * leitura, para nunca dessincronizar quando o exercício anterior ainda muda.
 */
export interface CostCenterLedger {
  id: string; // `${companyId}_${costCenterId}_${year}`
  companyId: string;
  costCenterId: string;
  year: number;

  parentId: string | null; // desnormalizado — evita ler o CC ao validar
  isRoot: boolean;

  /** Raiz: receitas do ano. Filho: envelope recebido do pai. */
  received: number;
  /** Soma dos envelopes entregues aos filhos diretos. Zero em folhas. */
  allocatedToChildren: number;
  /** Despesas comprometidas no próprio CC (draft→paid). Zero em nós internos. */
  spentDirect: number;
  /** Parcela de `spentDirect` já paga. */
  spentDirectPaid: number;

  /**
   * `spentDirect` deste CC somado ao de todos os descendentes. Mantido em cada
   * ancestral a cada lançamento (profundidade ≤ 3, então ≤ 4 escritas).
   *
   * Serve a dois propósitos: alimenta a barra de consumo hierárquico sem varrer
   * a subárvore, e torna o carry-over uma leitura de um documento por exercício
   * — a sobra consolidada de um ano é `received + carryIn − subtreeSpent` no
   * raiz, já que alocações internas são transferência, não consumo.
   */
  subtreeSpent: number;
  subtreeSpentPaid: number;

  updatedAt: Date;
}

/** Saldo calculado de um centro de custo num exercício. */
export interface CostCenterBalance {
  costCenterId: string;
  year: number;
  isRoot: boolean;
  isLeaf: boolean;
  /** Raiz: sobra consolidada do exercício anterior. Zero para filhos. */
  carryIn: number;
  received: number;
  allocatedToChildren: number;
  spentDirect: number;
  spentDirectPaid: number;
  subtreeSpent: number;
  subtreeSpentPaid: number;
  /** received + carryIn − allocatedToChildren − spentDirect. Pode ser negativo. */
  available: number;
}

export type BudgetRequestStatus = "pending" | "approved" | "rejected";

/**
 * Pedido de suplementação: quem esbarrou no saldo de um centro pede mais
 * envelope, e o gestor decide. Criado pelo cliente; a decisão só passa pelo
 * callable `decideBudgetRequest`, que move o recurso do pai no mesmo commit.
 */
export interface BudgetRequest {
  id: string;
  companyId: string;
  costCenterId: string;
  year: number;
  amount: number;
  reason: string;
  status: BudgetRequestStatus;
  requestedBy: string;
  requestedByName: string;
  createdAt: Date;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: Date;
  decisionNote?: string;
}

/** Sintética agrupa e totaliza; só a analítica recebe lançamento. */
export type AccountType = "synthetic" | "analytic";

/**
 * Receita (entrada), despesa (saída) ou patrimonial: ativo e passivo, que
 * recebem entrada e saída (mútuo tomado e devolvido, compra e venda de bem).
 */
export type AccountNature = "revenue" | "expense" | "balance";

/** Linha da DRE gerencial em que a conta é apresentada. */
export type DreGroup =
  | "gross_revenue"
  | "revenue_deductions"
  | "direct_costs"
  | "operating_expenses"
  | "financial_revenue"
  | "financial_expenses"
  | "other_revenue"
  | "other_expenses"
  | "income_taxes"
  | "investments"
  | "financing";

/**
 * Conta do plano de contas gerencial.
 *
 * A hierarquia é o próprio código ("3.1.02" é filha de "3.1"), como no plano
 * estruturado contábil: não há `parentId` para dessincronizar.
 */
export interface ChartAccount {
  id: string;
  companyId: string;
  code: string;
  name: string;
  type: AccountType;
  nature: AccountNature;
  /** Obrigatório na analítica; opcional na sintética (só para exibição). */
  dreGroup?: DreGroup;
  description?: string;
  /** Fora dos seletores de lançamento novo; histórico segue válido. */
  archived?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CostCenterAllocation {
  costCenterId: string;
  percentage: number;
  amount: number;
}

// Alias for backward compatibility
export type TransactionAllocation = CostCenterAllocation;

export interface Attachment {
  id: string;
  url: string;
  name: string;
  type: string;
  category: AttachmentType;
}

// Alias for backward compatibility
export type TransactionAttachment = Attachment;

export interface TransactionRecurrence {
  isRecurring: boolean;
  frequency?: "daily" | "weekly" | "monthly" | "yearly" | "custom";
  interval?: number; // e.g., every 2 weeks
  intervalUnit?: "days" | "weeks" | "months" | "years";
  endDate?: Date;
}

export interface TransactionInstallments {
  current: number;
  total: number;
  groupId: string; // ID linking all installments
}

export interface RequestOrigin {
  type: RequestOriginType;
  name: string;
}

export interface ApprovalStep {
  approverId: string;
  status: "pending" | "approved" | "rejected";
  approvedAt?: Date;
  comment?: string;
}

/** Campos que dizem para onde o dinheiro vai: mudar qualquer um pede aprovação. */
export const ENTITY_BANK_FIELDS = [
  "bankAccountName",
  "bankName",
  "agency",
  "account",
  "accountType",
  "pixKeyType",
  "pixKey",
] as const;

export interface EntityBankDetails {
  /** Nome da conta ("Matriz", "Conta salário"): é o que se escolhe no lançamento. */
  bankAccountName?: string;
  bankName?: string;
  agency?: string;
  account?: string;
  accountType?: "checking" | "savings";
  pixKeyType?: "cpf" | "cnpj" | "email" | "phone" | "random";
  pixKey?: string;
}

/** Conta além da principal. O id fica no lançamento que a escolheu. */
export interface EntityBankAccount extends EntityBankDetails {
  id: string;
}

export type TaxRegime = "mei" | "simples" | "presumido" | "real" | "imune";

/**
 * Os campos bancários soltos no cadastro são a conta principal; as demais
 * ficam em `extraBankAccounts`. Trocar qualquer uma pede aprovação.
 */
export interface Entity extends EntityBankDetails {
  id: string;
  companyId: string;
  name: string;
  /** Nome fantasia: é o que costuma aparecer em boleto e comprovante. */
  tradeName?: string;
  type: "individual" | "company";
  document?: string; // CPF or CNPJ
  email?: string;
  phone?: string;
  /** Endereço em uma linha, montado a partir dos campos abaixo (relatórios leem este). */
  address?: string;
  zipCode?: string;
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  category: "supplier" | "client" | "both";
  /** Ausente = ativo. Inativo some dos formulários, mas o histórico fica. */
  active?: boolean;

  // Fiscal
  stateRegistration?: string;
  municipalRegistration?: string;
  taxRegime?: TaxRegime;
  /** Alíquotas de retenção na fonte, em %. Ausente = não retém. */
  withholdings?: {
    irrf?: number | null;
    pcc?: number | null;
    inss?: number | null;
    iss?: number | null;
  };

  // Padrões para lançamentos novos
  defaultAccountId?: string;
  defaultCostCenterId?: string;
  defaultPaymentMethod?: "pix" | "boleto" | "transfer" | "credit_card" | "cash";
  /** Prazo de pagamento em dias corridos a partir da emissão. */
  paymentTermDays?: number | null;

  /**
   * Troca de dados bancários à espera de outra pessoa aprovar. Até lá os
   * pagamentos usam os dados atuais. As rules exigem aprovador diferente de
   * quem pediu.
   */
  extraBankAccounts?: EntityBankAccount[];

  pendingBankChange?: EntityBankDetails & {
    extraBankAccounts?: EntityBankAccount[];
    requestedBy: string;
    requestedByEmail: string;
    requestedAt: Date;
  };
  /** Última troca de dados bancários aprovada: alerta no lote de pagamento. */
  bankDetailsChangedAt?: Date;

  // Encargos por atraso (padrão quando ausentes: 2% de multa + 1% a.m.)
  lateFeePercent?: number | null;
  monthlyInterestPercent?: number | null;

  /** Mantenedora, coligada ou outra ligada à organização (ITG 2002 / NBC TG 05). */
  relatedParty?: boolean;

  /**
   * Fornecedor de confiança: comprovante com valor exato e sem conflito é
   * confirmado sem revisão, mesmo identificado só pelo nome.
   */
  autoConfirmReceipts?: boolean;

  /**
   * Identificadores lidos em comprovantes que o usuário confirmou como deste
   * fornecedor. Valem como evidência no matching (server-authored).
   */
  receiptAliases?: {
    documents?: string[];
    pixKeys?: string[];
    names?: string[];
  };

  createdAt: Date;
  updatedAt: Date;
}

export interface Transaction {
  id: string;
  companyId: string;
  description: string;
  amount: number;
  type: "payable" | "receivable";
  status: TransactionStatus;
  dueDate: Date;
  paymentDate?: Date;
  finalAmount?: number;
  discount?: number;
  interest?: number;
  supplierOrClient?: string; // Legacy or fallback name
  entityId?: string; // Link to Entity
  /** Conta da entidade que recebe; ausente = a principal. */
  entityBankAccountId?: string;
  costCenterId?: string;
  costCenterAllocation?: CostCenterAllocation[];
  /** Conta analítica do plano de contas. */
  accountId?: string;
  recurrence?: TransactionRecurrence;
  installments?: TransactionInstallments;
  requestOrigin?: RequestOrigin;
  paymentMethod?: PaymentMethod;
  details?: string; // Texto livre escrito pelo usuário no cadastro
  notes?: string; // Observações — preenchidas automaticamente (IA/importação)
  barcode?: string; // Linha digitável do boleto
  /** Número da nota fiscal, fatura ou contrato. */
  documentNumber?: string;
  /** Mês de competência (yyyy-MM). Ausente: a DRE usa a data efetiva. */
  competence?: string;

  /**
   * Valor previsto: o valor com que o lançamento nasceu. Gravado só pelo
   * trigger de criação (ou pelo backfill) e imutável; editar `amount` é
   * revisão. Ausente: trigger ainda não rodou, a Análise usa `amount`.
   */
  plannedAmount?: number;
  /** De onde veio a previsão: criação, auditoria (backfill) ou valor atual. */
  plannedSource?: "create" | "audit" | "current";
  /** Nasceu já pago ou depois do vencimento: não fazia parte da previsão. */
  unplanned?: boolean;

  /**
   * Recorrência gerada pelo job noturno sem saldo no centro de custo.
   *
   * Ela é criada assim mesmo — um compromisso que vence não deixa de existir
   * por falta de orçamento — mas fica marcada para o gestor regularizar a
   * distribuição antes de a despesa seguir no fluxo de aprovação.
   */
  budgetExceeded?: boolean;
  budgetExceededReason?: string;

  /** Recorrência (modelo) que gerou este lançamento. */
  recurringTemplateId?: string;
  /** Valor estimado pelo modelo: confirmar antes de aprovar. */
  amountToConfirm?: boolean;

  // Attachments
  attachments?: Attachment[];

  // Metadata
  createdBy: string;
  approvedBy?: string;
  approvedAt?: Date;
  releasedBy?: string;
  releasedAt?: Date;
  rejectedBy?: string;
  rejectedAt?: Date;
  rejectionReason?: string | null;

  // Approval Token for Magic Links
  approvalToken?: string | null;
  approvalTokenExpiresAt?: Date | null;

  createdAt: Date;
  updatedAt: Date;
  batchId?: string;

  // Batch approval tracking
  batchRejectionReason?: string; // Why rejected from batch
  batchAdjustedAmount?: number; // Approver-adjusted amount
  batchAdjustmentReason?: string; // Why the approver reduced it

  // Reconciliation
  reconciled?: boolean;
  reconciledAt?: Date;
  externalId?: string; // ID from bank statement
  /** Referência de quem criou a conta pela API (ex.: "projetos:abc:1"). */
  externalRef?: string;
  reconciledBy?: string;
  /** Conta bancária por onde o dinheiro passou (gravada na conciliação). */
  bankAccountId?: string;

  // Dunning (Cobrança)
  dunningStatus?: {
    emailSent: boolean;
    whatsappSent: boolean;
  };

  // Comprovante de pagamento
  comprovanteId?: string;
  comprovanteUrl?: string; // legado — URL pública do Storage (não usar; usar comprovanteStoragePath)
  comprovanteStoragePath?: string; // caminho no Storage; resolva via /api/internal/storage-proxy

  // Reimbursement
  isReimbursement?: boolean;
  reimbursementReportId?: string;

  /** Pagamento suspenso (conta em disputa): não pode ser paga nem entrar em lote. */
  paymentHold?: {
    reason: string;
    by: string;
    byEmail?: string;
    at: Date;
  } | null;

  /** Data em que o cliente prometeu pagar (contas a receber). */
  paymentPromise?: {
    date: Date;
    note?: string;
    by: string;
    at: Date;
  } | null;
}

export type PaymentBatchStatus =
  | "open" // Being assembled by manager
  | "pending_approval" // Sent to approver, awaiting review
  | "approved" // Approver approved, ready for bank export
  | "pending_authorization" // Sent to releaser for bank confirmation
  | "authorized" // Releaser confirmed bank processing
  | "paid" // Manager confirmed payments complete
  | "rejected"; // Batch rejected

export interface PaymentBatch {
  id: string;
  companyId: string;
  status: PaymentBatchStatus;
  name: string; // e.g., "Pagamentos Semana 42"

  transactionIds: string[];
  totalAmount: number;

  startDate?: Date;
  endDate?: Date;

  // Creator
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;

  // Approval workflow
  approverId?: string;
  approverEmail?: string;
  approverName?: string | null;
  approvedBy?: string;
  approvedAt?: Date;
  approverComment?: string;
  sentForApprovalAt?: Date;

  // Authorization workflow (releaser = authorizer)
  authorizerId?: string;
  authorizerEmail?: string;
  authorizerName?: string | null;
  authorizedBy?: string;
  authorizedAt?: Date;
  sentForAuthorizationAt?: Date;
  sentForAuthorizationBy?: string;
  /** "Não reconheço este lote": volta a Aprovado, até o próximo envio. */
  authorizationRefusedAt?: Date | null;

  // Payment confirmation
  paidAt?: Date;
  paidBy?: string;

  // Revert (paid → open)
  revertedBy?: string;
  revertedAt?: Date;
  revertReason?: string;

  // Devolução pelo aprovador (pending_approval → open)
  returnedAt?: Date;
  returnReason?: string | null;

  // Rejected transaction IDs (for audit)
  rejectedTransactionIds?: string[];

  // Magic Link tokens
  approvalToken?: string | null;
  approvalTokenExpiresAt?: Date | null;
}

export interface Notification {
  id: string;
  userId: string;
  companyId: string;
  title: string;
  message: string;
  type: "info" | "warning" | "success" | "error";
  link?: string;
  read: boolean;
  createdAt: Date;
}

export interface AuditLog {
  id: string;
  companyId: string;
  userId: string;
  userEmail: string;
  userName?: string;
  action:
    | "create"
    | "update"
    | "delete"
    | "login"
    | "approve"
    | "reject"
    | "pay"
    | "authorize"
    | "release"
    | "confirm_match"
    | "auto_confirm_match"
    | "reject_match"
    | "remove_match"
    | "delete_comprovante"
    | "hold"
    | "release_hold"
    | "promise"
    | "close_period"
    | "reopen_period"
    | "close_month"
    | "send_closing"
    | "revoke_link"
    | "export"
    | "request_bank_change"
    | "approve_bank_change"
    | "reject_bank_change"
    | "deactivate"
    | "reactivate";
  entity:
    | "transaction"
    | "company"
    | "user"
    | "cost_center"
    | "entity"
    | "batch"
    | "recurrence"
    | "budget"
    | "comprovante"
    | "chart_account"
    | "bank_account"
    | "reconciliation_rule"
    | "cash_closing"
    | "audit_log";
  entityId: string;
  /** Nome legível do registro no momento da ação (sobrevive à exclusão). */
  subject?: string;
  /** Campos tocados; derivado de `details` ao gravar, para filtrar por campo. */
  changedFields?: string[];
  /** Outros registros afetados (lote, comprovante → transações). */
  relatedIds?: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  details: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
}

export interface RecurringTransactionTemplate {
  id: string;
  companyId: string;
  description: string;
  amount: number;
  type: "payable" | "receivable";
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number; // e.g. 1 = every month, 2 = every 2 months
  nextDueDate: Date;
  endDate?: Date;
  active: boolean;
  lastGeneratedAt?: Date;
  /** Quando foi encerrada de vez (distinto de pausada). */
  endedAt?: Date;
  /** Dias de antecedência com que o lançamento é criado. Padrão: 7 despesa, 0 receita. */
  advanceDays?: number;
  /** Conta variável (energia, DARF): o lançamento nasce marcado para confirmar o valor. */
  amountIsEstimate?: boolean;
  /**
   * Reajuste anual. Sem `percentage`, IPCA/IGPM usam o acumulado de 12 meses do
   * Banco Central; se a consulta falhar, o valor segue igual e o gestor é avisado.
   */
  adjustmentRule?: {
    type: "IPCA" | "IGPM" | "FIXED";
    percentage?: number;
    monthToApply: number; // 1-12
  };
  /** Último reajuste aplicado: evita aplicar duas vezes no mesmo ano. */
  lastAdjustment?: {
    year: number;
    from: number;
    to: number;
    percentage: number;
  };
  /** Última falha do gerador; some quando uma geração dá certo. */
  lastError?: { message: string; at: Date };
  baseTransactionData: Partial<Transaction>; // Stores cost centers, category, etc.
  createdAt: Date;
  updatedAt: Date;
}

// Feedback System Types
export type FeedbackType = "bug" | "improvement" | "question" | "praise";
export type FeedbackStatus =
  | "pending"
  | "in_review"
  | "waiting_user"
  | "resolved"
  | "wont_fix";
export type FeedbackPriority = "low" | "medium" | "high" | "critical";

export type SystemFeature =
  | "dashboard"
  | "contas_pagar"
  | "contas_receber"
  | "centros_custo"
  | "recorrencias"
  | "lotes"
  | "relatorios"
  | "configuracoes"
  | "cadastros"
  | "outro";

/** O que acompanha o chamado sem a pessoa digitar. O usuário vê antes de enviar. */
export interface FeedbackContext {
  screen: string;
  url: string;
  browser: string;
  viewport: string;
  /** Preenchido pelo servidor, a partir da sessão. */
  role?: string;
  errors: { message: string; at: string }[];
}

export interface FeedbackEvent {
  id: string;
  kind: "message" | "status";
  from: "user" | "team";
  authorName: string;
  text?: string;
  status?: FeedbackStatus;
  at: Date;
}

export interface Feedback {
  id: string;
  /** Ausente em chamados abertos antes do protocolo. */
  protocol?: string;
  userId: string;
  userEmail: string;
  userName: string;
  companyId?: string;
  companyName?: string;

  // Content
  type: FeedbackType;
  priority: FeedbackPriority;
  /** "Isso pode atrasar um pagamento hoje?" */
  blocksPayment?: boolean;
  /** Só em chamados antigos. */
  relatedFeatures?: SystemFeature[];
  title: string;
  description: string;
  screenshotUrl?: string;
  context?: FeedbackContext;

  // Error context of older tickets (new ones use context.errors)
  errorContext?: {
    message: string;
    url: string;
    timestamp: Date;
  };

  // Status
  status: FeedbackStatus;
  read: boolean;
  /** Há novidade que quem abriu ainda não viu. */
  userUnread?: boolean;
  dueAt?: Date;
  events?: FeedbackEvent[];
  /** A correção saiu e está descrita em Novidades. */
  fixedAt?: Date;
  /** Resposta a "Isso resolveu?". */
  solved?: boolean;
  mergedInto?: string;
  mergedIntoProtocol?: string;

  // Resposta única dos chamados antigos; os novos usam `events`.
  adminResponse?: string;
  respondedBy?: string;
  respondedByEmail?: string;
  respondedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

// Comprovantes (Payment Receipts)

export type ComprovanteMatchStatus =
  | "matched"
  | "pending_review"
  | "unmatched"
  | "rejected_match"
  | "needs_manual"; // arquivo não legível (scan/imagem sem OCR)

export type ComprovanteConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

/** Candidato alternativo ao match sugerido, ranqueado pelo algoritmo. */
export interface ComprovanteMatchAlternative {
  transactionId: string;
  transactionIds: string[];
  isConsolidated: boolean;
  score: number;
  confidenceLevel: ComprovanteConfidenceLevel;
  entityName?: string | null;
  reason?: string | null;
}

export interface ComprovanteMatchSignals {
  /** Diferença em reais entre o valor lido e o do título. */
  amountDelta?: number;
  /** barcode | document | pix_key | bank_account | name | ... | none */
  entityEvidence: string;
  /** Conflitos aplicados: documento_divergente, ja_conciliada, soma_ambigua, metodo_divergente. */
  penalties: string[];
}

export interface Comprovante {
  id: string;
  companyId: string;
  uploadBatchId: string; // Agrupa as páginas de um mesmo envio (todos os arquivos)
  pageNumber: number; // 1-based page index in the original PDF
  totalPages: number; // Total pages in the original PDF
  storageUrl?: string; // Firebase Storage download URL (legado — use proxy em vez disto)
  storagePath: string; // Firebase Storage full path
  fileSize: number; // Size in bytes

  // Match data
  matchStatus: ComprovanteMatchStatus;
  transactionId?: string; // Primary linked transaction (first in group for consolidated)
  transactionIds?: string[]; // All linked transaction IDs (multiple for consolidated matches)
  suggestedTransactionId?: string; // Best single-match suggestion from algorithm
  suggestedTransactionIds?: string[]; // All IDs in suggested consolidated group
  isConsolidated?: boolean; // True when comprovante covers a sum of multiple transactions
  matchConfidence?: number; // 0-100
  matchConfidenceLevel?: ComprovanteConfidenceLevel;
  matchedAmount?: number; // Amount found in extracted text
  matchedDate?: Date; // Date found in extracted text
  matchedEntity?: string; // Beneficiary found in extracted text
  matchReasons?: string[]; // Evidências que sustentam a sugestão (server-authored)
  matchIsAmbiguous?: boolean; // Outro candidato tem evidência equivalente
  matchAlternatives?: ComprovanteMatchAlternative[]; // Próximos colocados, para revisão manual
  matchSignals?: ComprovanteMatchSignals; // Evidência estruturada (server-authored)
  possibleDuplicateOf?: string; // Outro comprovante com mesmo valor, data e beneficiário
  autoConfirmed?: boolean; // Confirmado pela regra automática, sem revisão humana
  autoConfirmReason?: string;
  /** Campos corrigidos pelo usuário (valem sobre a leitura automática). */
  manualFields?: {
    amount?: number;
    date?: Date;
    entityId?: string;
    entityName?: string;
    by: string;
    at: Date;
  };
  extractedText?: string; // Raw text extracted from the PDF page
  fileHash?: string; // SHA-256 of the page blob — used to detect duplicate uploads
  controlNumber?: string; // Número de controle lido: não importa o mesmo duas vezes

  // Metadata
  uploadedBy: string; // User ID
  uploadedAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  notes?: string;

  createdAt: Date;
  updatedAt: Date;
}

// Reconciliation Types

export type ReconciliationStatus =
  | "matched"
  | "unmatched"
  | "ignored"
  | "potential_match";

export interface ReconciliationMatchCandidate {
  id: string;
  score: number; // 0-100
  reasons: string[]; // explicações do match
  transaction: Transaction;
  entityName?: string;
}

export interface BankTransaction {
  id: string; // generated unique id for session
  date: Date;
  amount: number;
  description: string;
  documentNumber?: string; // check number, etc.
  type: "credit" | "debit";
  /** Ausente em linhas importadas antes de existir conta bancária. */
  bankAccountId?: string;

  // Matching State
  status: ReconciliationStatus;
  matchedTransactionId?: string; // ID of the system transaction (Legacy/Single)
  matchedTransactionIds?: string[]; // IDs for bundled matches
  matchedDetails?: Transaction; // Full transaction object for display
  matchedBundleDetails?: Transaction[]; // Full transaction objects for bundled matches
  matchCandidates?: ReconciliationMatchCandidate[]; // Top candidates for manual review
  confidence?: number; // 0-100 score of match quality
  /** Sugestão (ou conciliação) que veio de uma regra, não de um título. */
  ruleId?: string;
  /** Por que a linha não pede lançamento; vai para a auditoria do fechamento. */
  ignoreReason?: "transfer" | "investment" | "duplicate" | "other";
  /**
   * Como a linha foi conciliada, para o desfazer saber o que reverter:
   * "launched" criou o lançamento, "settled" deu baixa num título aberto,
   * "transfer" casou com a outra ponta de uma transferência entre contas.
   */
  resolution?: "launched" | "settled" | "transfer";
  /** Status do título antes da baixa pelo extrato; o desfazer volta para ele. */
  previousStatus?: TransactionStatus;
  /** Idem, por título, quando uma linha baixou várias contas. */
  previousStatuses?: Record<string, TransactionStatus>;
  /**
   * O que o motor sugeriu e o que a pessoa fez com isso; mede o acerto por
   * faixa de pontuação (ver `accuracyByBand`).
   */
  suggestedIds?: string[];
  suggestedScore?: number;
  feedback?: "accepted" | "changed" | "undone";
  /** Transferência: id da linha da outra ponta e a conta dela. */
  transferId?: string;
  transferAccountId?: string;
  /**
   * Linha criada pelo sistema, não importada: a ponta espelho de uma
   * transferência, o rendimento reconhecido de uma aplicação ou o IR retido
   * nos resgates dela. Desfazer apaga.
   */
  origin?: "transfer" | "yield" | "tax";
  /** Aplicação com taxa diferente da cadastrada na conta (% do CDI). */
  cdiPercent?: number;
}

/** Fechamento de conciliação: até `through` o saldo do sistema bateu com `balance`. */
export interface BankAccountClosing {
  through: Date;
  balance: number;
  closedBy: string;
  closedAt: Date;
}

export type InvestmentProduct =
  | "cdb"
  | "lci_lca"
  | "fund"
  | "treasury"
  | "savings"
  | "auto"
  | "other";

export interface BankAccount {
  id: string;
  companyId: string;
  /** Apelido exibido nas telas ("Itaú movimento"). */
  name: string;
  /**
   * Aplicação: o saldo informado é o bruto do banco, e a diferença para o
   * sistema é o rendimento, reconhecido ao fechar. Ausente = conta corrente.
   */
  kind?: "checking" | "investment";
  product?: InvestmentProduct;
  liquidity?: "daily" | "maturity";
  /** Conta corrente de onde vêm as aplicações; aparece primeiro ao transferir. */
  linkedAccountId?: string;
  /** Conta contábil do rendimento lançado ao fechar. */
  yieldAccountId?: string;
  /** Taxa contratada em % do CDI (100 = 100% do CDI); cada aplicação pode ter a sua. */
  cdiPercent?: number;
  /** Quanto foi aplicado do saldo de abertura (custo); ausente = o próprio saldo. */
  openingPrincipal?: number;
  /** Entidade imune ou isenta: o banco não retém IR nos resgates. */
  taxExempt?: boolean;
  /** Onde vai o IR/IOF retido nos resgates, lançado ao fechar. */
  taxAccountId?: string;
  taxCostCenterId?: string;
  bankName?: string;
  /** Código do banco (BANKID do OFX), usado para reconhecer o extrato. */
  bankCode?: string;
  agency?: string;
  /** Número da conta (ACCTID do OFX), usado para reconhecer o extrato. */
  accountNumber?: string;
  /** Saldo ao fim do dia `openingBalanceDate`, ponto de partida da conciliação. */
  openingBalance: number;
  openingBalanceDate: Date;
  /** Saldo final do último extrato importado (LEDGERBAL ou informado). */
  statementBalance?: number;
  statementBalanceDate?: Date;
  /** Em ordem; o último é o período fechado vigente. */
  closings?: BankAccountClosing[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Regra de conciliação: linha do extrato cujo histórico contém `pattern` vira
 * sugestão — ignorar, ou lançar com o modelo. Nunca aplica sozinha: a sugestão
 * passa pela confirmação, como qualquer outra.
 */
export interface ReconciliationRule {
  id: string;
  companyId: string;
  /** Normalizado (minúsculo, sem acento nem dígitos); procurado no histórico. */
  pattern: string;
  direction: "debit" | "credit";
  action: "ignore" | "create" | "transfer";
  /** Ação "transfer": a outra conta. */
  transferAccountId?: string;
  /** Modelo do lançamento; valor e data vêm da linha do extrato. */
  template?: {
    description: string;
    supplierOrClient: string;
    costCenterId: string;
    accountId?: string;
  };
  active: boolean;
  createdBy: string;
  createdAt: Date;
}

// ─── Reimbursement Reports ────────────────────────────────────────────────────

/**
 * "paid" é legado (marcação manual antiga): o pagamento agora vem dos itens.
 * Trate como "approved" no fluxo.
 */
export type ReimbursementReportStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "paid"
  | "rejected";

export interface ReimbursementReport {
  id: string;
  companyId: string;
  rdNumber: string; // e.g., "RD-0001"
  rdSequence: number;

  // Employee (pessoa física entity)
  employeeId: string;
  employeeName: string;
  employeeDocument?: string;
  employeeEmail?: string;

  // Period
  periodStart: Date;
  periodEnd: Date;

  // Transactions
  transactionIds: string[];
  totalAmount: number;

  // Status
  status: ReimbursementReportStatus;
  notes?: string;

  // Approval via magic link (só o hash fica no banco; o token vai no e-mail)
  approvalTokenHash?: string | null;
  approvalTokenExpiresAt?: Date | null;
  approverEmail?: string;
  sentForApprovalAt?: Date;
  sentBy?: string;
  approvedBy?: string;
  approvedAt?: Date;
  rejectedBy?: string;
  rejectedAt?: Date;
  rejectionReason?: string;

  // Payment confirmation
  paidBy?: string;
  paidAt?: Date;

  // Audit
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Link pessoal do funcionário para enviar notas sem login. O id do documento
 * é o SHA-256 do token; o token fica para o gestor copiar de novo.
 */
export interface ReimbursementLink {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName: string;
  token: string;
  createdBy: string;
  createdAt: Date;
}

export type ExpenseSubmissionStatus = "pending" | "launched" | "refused";

/** Nota enviada pelo funcionário, à espera de o financeiro lançar ou recusar. */
export interface ExpenseSubmission {
  id: string;
  companyId: string;
  employeeId: string;
  employeeName: string;
  linkId: string;
  status: ExpenseSubmissionStatus;
  attachment: {
    id: string;
    url: string;
    name: string;
    type: string;
    path: string;
  };
  description: string;
  amount: number | null;
  date: Date | null;
  supplierName: string | null;
  supplierDocument: string | null;
  accessKey: string | null;
  confidence: number;
  /** O funcionário corrigiu o que a IA leu. */
  edited?: boolean;
  /** "Para que foi", escrito pelo funcionário. */
  note?: string;
  flags: import("@/lib/reimbursement/receiptChecks").ReceiptFlag[];
  createdAt: Date;
  transactionId?: string;
  refusedReason?: string;
  decidedBy?: string;
  decidedAt?: Date;
}
