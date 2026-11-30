# Registro de atalhos `ponytail:`

> 30/11/2026. Item 6 da §8.5 de `PLANO_SUITE_HEBRON.md`. Levantamento dos comentários `ponytail:` no FinControl (`main`, 9fb571d) e no `hebron-suite` (`dev`).
> Cada atalho foi **aceito** (o teto está escrito e ainda não foi atingido) ou virou **item** da §8.5, com dono. Os números "hoje" foram contados em produção (`gestao-financeira-799e6`, empresa Hebron) em 30/11, só com leitura.
> Dono de todos os itens: Filipe (único desenvolvedor).
> Para refazer: buscar `ponytail:` nos dois repos, fora de `node_modules` e `docs/`, e conferir cada linha nova contra esta tabela.

## Resultado

- 65 marcadores encontrados: 8 no `hebron-suite` e 57 no FinControl.
- 2 estavam desatualizados e foram corrigidos no código:
  - `expense-submission/route.ts` dizia que o limite diário era contado em memória, mas ele é contado nas notas gravadas;
  - `functions/src/transactionLedger.ts:45` mandava remover a leitura do ping se não houvesse ganho. Os logs de 05/11 mostraram ganho, então o marcador saiu e ficou o número.
- 6 marcadores viraram itens 9 a 12 da §8.5: a CSP nos 3 apps (o gatilho, a entrada do SDK do Firebase na F3, já passou) e 3 tetos já ultrapassados.
- Os outros 58 ficam aceitos.

## Viraram item (§8.5)

| Marcador | Teto | Hoje | Item |
| -------- | ---- | ---- | ---- |
| `hebron-suite/apps/contas/next.config.ts:5`, `apps/tarefas/next.config.ts:5`, FinControl `next.config.ts:95` | CSP sem `script-src`/`connect-src` | o gatilho ("quando entrar o SDK do Firebase", F3) já passou | 9 |
| `src/lib/services/transactionService.ts:100` | `array-contains-any` corta o filtro em 30 centros de custo | "Global" tem 43 na subárvore: filtrar por ele em Relatórios ou na lista corta 13 centros, sem aviso | 10 (feito 30/11: raiz = sem filtro; acima de 30 dá erro) |
| `src/lib/api/batchApprovalAdmin.ts:84` | histórico do fornecedor lê 200 lançamentos, sem ordem | o maior fornecedor tem 510: os alertas de 1º pagamento e de valor acima do padrão saem de uma amostra arbitrária | 11 |
| `src/lib/services/dashboardService.ts:403` | o Início agrupa as 100 vencidas mais antigas | há 274 contas a pagar vencidas e abertas (a tela avisa que o grupo é parcial) | 12 |

## Aceitos: `hebron-suite`

| Marcador | Atalho e teto | Gatilho para rever |
| -------- | ------------- | ------------------ |
| `apps/contas/src/app/exclusoes/page.tsx:20` | fila de exclusões LGPD lida inteira | centenas de pedidos |
| `apps/contas/src/app/usuarios/actions.ts:241` | anonimização num batch só (500 escritas) | titular com mais de ~490 registros. A execução falha inteira e não grava pela metade |
| `apps/contas/src/app/usuarios/page.tsx:16` | lista de usuários lida inteira | alguns milhares de usuários (hoje, poucos) |
| `apps/tarefas/src/app/api/webhooks/contas/route.ts:13` | webhook sem rate limit | não há gatilho de volume. A assinatura é conferida antes de ler o banco, então uma chamada sem assinatura não custa leitura. Aceito assim |
| `apps/tarefas/src/lib/live.ts:42` | todas as tarefas não excluídas em memória | alguns milhares de tarefas |
| `apps/tarefas/src/lib/people.ts:7` | `users` lida inteira | alguns milhares de usuários |

## Aceitos: FinControl

### Volume (o teto é um número; hoje está longe)

| Marcador | Teto | Hoje |
| -------- | ---- | ---- |
| `src/app/(dashboard)/cadastros/entidades/page.tsx:195` | paginação no cliente; voltar ao cursor com alguns milhares | 327 entidades |
| `src/app/(dashboard)/financeiro/recorrencias/page.tsx:506` | idem | 63 recorrências |
| `src/lib/services/transactionService.ts:602` | 2.000 por aba no caminho em memória (vários centros e aba de abertas) | maior aba nesse caminho: 450 rascunhos em Missões |
| `src/lib/services/transactionService.ts:711` | 3.000 recebimentos pagos em 12 meses | 216 |
| `src/lib/services/transactionService.ts:842` | 5.000 contas abertas | 633 |
| `src/lib/services/comprovanteService.ts:278` | 2.000 comprovantes decididos | 1.357. **Rever ao passar de 1.800** |
| `src/lib/services/paymentBatchService.ts:251` | 500 lotes ativos | 51 lotes ao todo |
| `src/lib/cashClosing.ts:21` | 3.000 linhas por fechamento (documento de 1 MiB) | um mês tem centenas |
| `src/app/api/internal/search/route.ts:272` | cache por instância; índice externo acima de 10.000 documentos | 4.489 lançamentos |
| `src/app/api/internal/roadmap/similar/route.ts:68` | roadmap inteiro no prompt | algumas centenas de itens |
| `src/app/api/internal/comprovantes/auto-confirm/route.ts:24`, `rebalance/route.ts:24` | 300 por chamada; a tela chama de novo | por desenho |
| `src/lib/matching/statement.ts:45` | somatório até 40 itens e 50 mil estados; acima, baixa à mão | por desenho |
| `src/lib/matching/learn.ts:13` | 20 padrões por fornecedor, sem rotação | quando um fornecedor encher |
| `scripts/audit-bank-statements.mjs:277` | subset-sum até 20 candidatos | script de auditoria, uso manual |

### Comportamento conhecido (sem número; aceito como está)

| Marcador | Atalho | Gatilho para rever |
| -------- | ------ | ------------------ |
| `functions/src/index.ts:498` | dia útil = seg. a sex.; no feriado o aviso de fechamento chega cedo | reclamação |
| `functions/src/transactionLedger.ts:237` | aprovação ignora o carry-over (só a raiz tem, e a raiz não recebe despesa) | despesa direta na raiz |
| `scripts/pdf-analytics.tsx:245` | reserva pelo saldo bruto; a tela usa o líquido de IR | quando o PDF for para fora da diretoria |
| `src/app/(dashboard)/centros-custo/[id]/page.tsx:406` | ritmo linear do envelope, sem sazonalidade | orçamento mensal no envelope |
| `src/app/(dashboard)/relatorios/page.tsx:701` | 90 dias além do período para casar partes de um recebimento | recebimento dividido com mais de 90 dias entre as partes |
| `src/app/api/internal/expense-submission/route.ts:29` | limite de 60 notas/24 h pelas notas gravadas, mais o `limitAi` | abuso de um link |
| `src/app/api/internal/forecast-accuracy/route.ts:29` | cache de 30 min por instância | — (a medição muda uma vez por semana) |
| `src/app/api/webhooks/contas/route.ts:4` | sem rate limit; assinatura antes de ler o banco | aceito assim, como no Tarefas |
| `src/components/features/finance/CostCentersScreen.tsx:647` | aviso de rascunho só ao recarregar ou fechar a aba | perda de rascunho relatada |
| `src/components/features/finance/TransactionList.tsx:559` | ordenar por outra coluna reordena só as páginas carregadas | reclamação |
| `src/components/features/finance/TransactionList.tsx:569` | duplicata comparada só na aba carregada | duplicata que escape |
| `src/components/features/finance/reconciliation/BalanceStrip.tsx:273` | fechamento mostra quando, não quem | pedido |
| `src/components/features/finance/reconciliation/ReconciliationDashboard.tsx:798` | só quem edita entidades ensina o motor | — (regra das rules) |
| `src/components/features/finance/reconciliation/ReconciliationDashboard.tsx:1777` | fila de aprovadas inteira, sem janela | fila longa (hoje 633 abertas ao todo) |
| `src/components/features/finance/reconciliation/RulesSheet.tsx:33` | regra de conciliação sem edição | editar virar rotina |
| `src/components/providers/AuthProvider.tsx:72` | limpar cache do Firestore falha se outra aba o segura | — (sai no próximo logout) |
| `src/hooks/useSearch.ts:105` | buscas salvas no `localStorage` | valer entre aparelhos ou equipe |
| `src/lib/analytics.ts:270` | saldo de implantação reconhecido pela descrição | outra variação de descrição |
| `src/lib/analytics.ts:1035` | "repasse" = entrada ≥ 10% da despesa média | projeção com contraparte |
| `src/lib/analyticsServer.ts:121` | cache por instância; `fresh=1` passa por cima | — |
| `src/lib/api/suiteSession.ts:62` | cópia da sessão em memória até 30 s na navegação | — (a revogação do Firebase já vale) |
| `src/lib/bankReconciliation.ts:54` | linha de saldo detectada por "SALDO"/"SDO" | banco com movimento que comece assim |
| `src/lib/banks.ts:3` | lista estática de bancos | banco novo |
| `src/lib/costCenterTree.ts:114` | sigla em nome todo maiúsculo vira minúscula | incomodar |
| `src/lib/dashboardRules.ts:115` | sem feriados estaduais e municipais | pedido |
| `src/lib/feedback.ts:69` | prazo de chamado conta só fim de semana | calendário no servidor |
| `src/lib/investment.ts:197` | saldo de abertura como um lote só (IR a mais, nunca a menos) | — |
| `src/lib/investment.ts:339` | tolerância fixa de 0,05% (mín. R$ 1) | produto que oscile mais |
| `src/lib/matching/brazilian.ts:207` | número de controle só no formato do Itaú | comprovante de outro banco |
| `src/lib/matching/score.ts:124` | 5 dias entre agendamento e baixa | — |
| `src/lib/search/query.ts:438` | "sem conta" olha só a falta do campo | — |
| `src/lib/services/cnpjService.ts:42` | consulta de CNPJ direto do navegador (3/min por IP) | o limite incomodar |
| `src/lib/services/dashboardService.ts:193` | baixa sem conta conta só depois do extrato mais recente | conta obrigatória na baixa |
| `src/lib/services/dashboardService.ts:278` | soma lendo documentos (92% sem `finalAmount`) | backfill dos campos |
| `src/lib/services/paymentBatchService.ts:971` | lote anterior a 25/10/2026 sem `releasedBy` | — (dado antigo) |
| `src/lib/services/reimbursementReportService.ts:150` | relatório antigo sem vínculo nos itens | — (dado antigo) |
| `src/lib/services/transactionService.ts:349` | e-mail de aprovação se perde se a aba fechar em ~1 s | e-mail perdido relatado; mover para trigger `onCreate` |
