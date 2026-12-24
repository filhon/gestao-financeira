# Suíte Hebron ASEEC — plano de migração e app Tarefas

> 11/11/2026. Base: leitura de `filhon/hebron-aseec@fix/P-2.20-projetos-anexos-obrigatorios` (commit 0b99d21) e do FinControl (`main`, e2beeeb).
> Objetivo: backends separados por app no Firebase, comunicação por API e webhooks, visual do FinControl como referência, um app por vez já em produção. Primeiro app novo: **Tarefas**.

---

## 1. O que existe hoje

### hebron-aseec (Supabase)

- 9 apps Next.js 15, cerca de 142 mil linhas TS, 92 migrations, 102 tabelas, 314 policies RLS, um único Supabase com 10 schemas. Nenhum app em produção.
- **Acoplamento pelo banco.** Apps se falam por FK entre schemas e por `packages/integrations`, que grava direto na tabela do outro app usando o handle superuser. Exemplo: `createAutoTask` (`packages/integrations/src/tarefas.ts`) faz `insert` em `tarefas.tasks` com `db` superuser e "ator sistema". Flats, Intranet e Projetos chamam isso. É exatamente o acoplamento que a separação elimina.
- **A auditoria interna** (`AUDIT/05-RESUMO-EXECUTIVO.md`) deu NO-GO: 1 P0 (pedido de exclusão LGPD sem caminho de execução) e 15 P1. Os achados que importam para o novo desenho:
  - middleware de sessão em 1 de 9 apps;
  - mensagens de erro substituídas por "Something went wrong";
  - nenhum header de segurança (sem `frame-ancestors`);
  - nenhuma observabilidade;
  - integração crítica em "fogo e esquece";
  - `ON DELETE CASCADE` de `auth.users` apagando 17 tabelas;
  - impersonação que não impersona;
  - signed URL gerada sem checar sessão.
- **Lição central da auditoria:** regra imposta pelo banco não derivou, regra só no código derivou. No Firebase o equivalente é: rules + transação no servidor + teste no emulador. As três juntas, nunca uma só.

**O que aproveitar:**

- `BRAIN.md` §6 (regras de negócio) e os Q&As de `.docs/Respostas*.md`.
- Os testes de `apps/tarefas/src/__tests__` como **critérios de aceite**: recorrência 31/01 → 28 ou 29/02, anual no mês da regra, um único pedido de aprovação pendente por tarefa, tarefa automática nasce sem responsável, soft delete.
- `computeNextRun` (já corrigido) e os schemas Zod de `packages/validators/src/tarefas`.
- Os templates de e-mail `task-assigned` e `approval-request`.

**O que não levar:** Drizzle, RLS, migrations, Inngest, Upstash, os stubs de `packages/integrations` e `packages/jobs` (catálogo de jobs "planejados") e o formato de `PROMPTS.md`, com 900 KB e "arquivos permitidos". Foi esse formato que gerou o padrão "primitiva entregue sem chamador".

### FinControl (referência de segurança)

Já funciona e deve ser mantido:

- Firebase Auth + Firestore (SDK do cliente) + `firestore.rules` com 749 linhas, papéis por custom claims e fallback no banco;
- rotas de servidor com `verifyIdToken`;
- API v1 com HMAC-SHA256 (método, path, timestamp e hash do corpo, janela de ±5 min, `timingSafeEqual`), `apiRateLimit`, `limitAi` e `apiAudit`;
- webhook do Resend assinado;
- headers no `next.config.ts`;
- Cloud Functions com agendamento às 02:00 BRT.

Não copiar estes pontos:

- `auth_token` é o ID token num cookie legível por JS, e o `src/proxy.ts` só checa se o cookie existe. A verificação real fica nas rotas.
- O preview da Vercel usa o banco de produção.
- Nenhum teste de rules, e o CI só roda lint e build.

---

## 2. Arquitetura alvo

```
                    ┌──────────────────────────────┐
  navegador ───────►│ contas.fincontrol.ia.br      │  Firebase "hebron-contas"
   (login 1x)       │ login · MFA · usuários/papéis│  Auth + users + audit
                    └──────────┬───────────────────┘
          cookie de sessão     │ webhooks assinados (user.updated / user.disabled)
          Domain=.fincontrol…  ▼
  ┌──────────────────────────────┐        ┌──────────────────────────────┐
  │ tarefas.fincontrol.ia.br     │  API   │ financeiro.fincontrol.ia.br  │
  │ Firebase "hebron-tarefas"    │◄──────►│ Firebase atual (FinControl)  │
  │ Auth própria (custom token)  │ HMAC + │                              │
  │ Firestore/Storage/Functions  │webhook │                              │
  └──────────────────────────────┘        └──────────────────────────────┘
```

### 2.1 Um projeto Firebase por app, mais dev e prod

- Projetos `hebron-contas` e `hebron-tarefas` (mais `-dev` de cada). O FinControl continua no projeto atual.
- Isolamento real: a service account de um app não lê o banco de outro, cada app tem rules próprias e o custo de cada um aparece separado.
- A alternativa mais barata (um projeto com _named databases_) compartilha IAM e service accounts. Vazou uma chave, vazou tudo. Por isso não é a recomendada.

### 2.2 Contas: identidade mínima e nova

Contas é o pedaço do antigo Admin que a identidade exige, e nada além disso:

- Firebase Auth com e-mail+senha e link mágico. TOTP obrigatório para `super_admin` e `diretor` (exige ativar o Identity Platform; até 50 mil MAU é gratuito).
- `users/{uid}`: nome, e-mail, `roles[]` (os 8 papéis do BRAIN §3), designações (Gestor, Autorizador, Avaliador) e `status`.
- Os papéis vão para os custom claims (`setCustomUserClaims`), escritos só pelo servidor.
- Telas: login, primeiro acesso e MFA, usuários e papéis, convite.
- `audit_logs` gravado no servidor.

### 2.3 SSO por troca de token

1. O Contas cria um cookie de sessão Firebase (`createSessionCookie`) com as seguintes propriedades:
   - httpOnly, Secure, SameSite=Lax;
   - `Domain=.fincontrol.ia.br`;
   - duração de 5 dias;
   - nome `__hb` em prod e `__hb_dev` em dev.
2. Rota `/api/auth/session` do app:
   1. verifica o cookie localmente com o `projectId` do Contas (`verifySessionCookie`). Não precisa de credencial do Contas, só das chaves públicas do Google.
   2. lê `uid` e `roles` do cookie e rejeita se `auth_time` for anterior a `revocations/{uid}.revokedAt`.
   3. cria um custom token **no projeto do app** com `{ roles }` (`createCustomToken`).
3. O cliente faz `signInWithCustomToken` no Firebase do app. As rules do app leem `request.auth.token.roles`.
4. Mudou papel ou desativou usuário no Contas:
   - o Contas manda o webhook `user.updated` ou `user.disabled`;
   - o app grava `revocations/{uid}` e chama `revokeRefreshTokens(uid)`.

   A escrita fica bloqueada na hora, porque o servidor usa `verifyIdToken(..., true)`. A leitura cai em até 1 h, quando o ID token expira. O FinControl tem o mesmo limite hoje.

5. **Spike obrigatório no início da F2:** confirmar `verifySessionCookie` sem credencial e a persistência dos claims do custom token no refresh, antes de construir em cima.

### 2.4 Comunicação entre apps

- **Comando síncrono:** `POST https://<app>/api/v1/...` com o mesmo HMAC do FinControl (`src/lib/api/apiAuth.ts`) mais um header `Idempotency-Key`. Cada par origem→destino tem sua própria chave, guardada em env.
- **Evento assíncrono (webhook):**
  1. A mutação grava `outbox/{eventId}` no **mesmo batch** da escrita de negócio.
  2. Uma Cloud Function `onDocumentCreated` com `retry: true` entrega o evento assinado.
  3. O receptor grava `inbox/{eventId}` antes de agir. Com isso, entrega repetida não gera efeito em dobro (regra de CLAUDE.md: "worker tolera nova tentativa").
- Nenhum app lê ou escreve no banco de outro. O equivalente de `createAutoTask` vira `POST tarefas/api/v1/tasks` com ID determinístico (`auto_<origem>_<id>`): repetir a chamada devolve a mesma tarefa.

### 2.5 Hospedagem e ambientes

- Vercel, um projeto por app, como o FinControl. Firebase só para backend.
- Prod: `<app>.fincontrol.ia.br`, apontando para os projetos Firebase de prod.
- Dev/preview: domínio fixo `<app>-dev.fincontrol.ia.br`, apontando para os projetos `-dev`.
- URLs de PR (`*.vercel.app`) não fazem SSO. Só servem para revisão visual.
- **Ressalva:** enquanto prod e dev dividirem `fincontrol.ia.br`, o cookie de prod chega ao host de dev. Ele não é aceito lá (o `projectId` é outro), mas código de branch poderia lê-lo. Na migração para `hebronaseec.com.br`, prod sai do domínio e a ressalva acaba.

---

## 3. Visual: FinControl como referência

Pacote `@hebron/ui` no novo repo, **extraído do FinControl**:

- `src/app/globals.css`: tokens do rebrand de 08/11 (azul #202C85, laranja #EA5A06; verde e azul claro só como destaque), Parkinsans nos títulos, Titillium no corpo e IBM Plex em `.font-financial`.
- Os 40 componentes de `src/components/ui`.
- `src/components/layout`: `DashboardShell`, `Sidebar` + `navItems`, `Header`, `Breadcrumbs`, `MobileNav`, `NotificationBell`, `GlobalSearch` (Cmd+K), `QueryActivityBar`, `BatchRunTray`.
- Padrões de tela já decididos no FinControl:
  - formulário em painel lateral;
  - abas por situação;
  - largura total em telas densas;
  - progresso real (N de M, sem invenção);
  - `sonner` para avisos;
  - `date-fns` com `ptBR`;
  - atalhos `g`+tecla.

**Pré-requisito:** fechar o débito do rebrand no FinControl antes de extrair. São 17 arquivos com cores fixas `blue/indigo/violet/sky`. Extrair antes disso replica o débito em todos os apps.

**Componente novo:** o seletor de apps da suíte no `Header`. A lista vem do Contas, filtrada pelos papéis do usuário. O FinControl recebe o mesmo seletor.

O FinControl **não** importa `@hebron/ui` por enquanto: é outro repo, usa npm e está em produção. Regra até a eventual entrada dele no monorepo: toda mudança visual nasce num dos dois lados e é portada no mesmo dia.

O `packages/ui` antigo (`--hb-*`) e `design-refs/` ficam só como referência de marca.

---

## 4. Repositório

**Recomendação:** repo novo `hebron-suite`.

- pnpm + Turborepo, com as mesmas versões do FinControl: Next 16, React 19, Tailwind 4, firebase 12, firebase-admin 13, React Query 5, Zustand 5.
- Estrutura:

```
apps/contas/      apps/tarefas/        ← cada um com firebase/ próprio (firebase.json, rules, indexes, functions)
packages/ui/      ← extraído do FinControl
packages/suite/   ← contratos: Zod dos payloads de API/webhook, assinar/verificar HMAC, troca de sessão, entrega de outbox
```

- Pacote novo só quando houver o 2º consumidor. Copiar o `check:cross-app-imports` do repo antigo para o CI.
- O `hebron-aseec` vira arquivo somente leitura de especificação.

---

## 5. Tarefas no Firebase

### Regras de negócio (BRAIN §6.9)

- 6 workspaces fixos. Ficam no código, sem coleção.
- Colaborador cria e edita.
- Tarefa automática nasce sem responsável e o `super_admin` atribui.
- Diretor nunca recebe tarefa operacional (o servidor recusa). Ele recebe **pedidos de aprovação** para avançar o status.
- Recorrências: contas de consumo (mensal), IPTU (anual), limpeza do flat (semanal) e convite Capelowski (mensal).

### Modelo de acesso: leitura no cliente, escrita no servidor

- **Leitura** pelo SDK do cliente, em tempo real (`onSnapshot` no quadro), liberada pelas rules por papel.
- **Toda escrita** em Server Action ou Route Handler com Admin SDK, seguindo sempre a mesma sequência:
  1. `verifyIdToken(token, true)`;
  2. Zod;
  3. checagem de papel;
  4. transação ou batch;
  5. evento no histórico e `audit_logs` no mesmo batch.
- As rules ficam `allow write: if false` em tudo, menos o upload no Storage. Fica simples de testar.
- O ganho de segurança sobre o modelo misto do FinControl compensa a ida ao servidor. A interface responde na hora com atualização otimista no React Query.

### Coleções

| Coleção                                                                                          | Conteúdo                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tasks/{id}`                                                                                     | título, descrição, `workspace`, `status` (a_fazer/em_progresso/em_revisao/concluido), `priority`, `dueDate`, `assigneeIds[]`, `assignees[{uid,name}]`, `tagIds[]`, `subtasks[{id,title,done,assigneeId}]` (array no próprio doc: atômico, progresso calculado), `source{module,id}`, `needsManualAssignment`, `createdBy`, `createdAt/updatedAt/completedAt/deletedAt` |
| `tasks/{id}/comments`                                                                            | texto, `mentions[]`, autor                                                                                                                                                                                                                                                                                                                                             |
| `tasks/{id}/events`                                                                              | histórico (só servidor)                                                                                                                                                                                                                                                                                                                                                |
| `tasks/{id}/timeEntries`                                                                         | T3                                                                                                                                                                                                                                                                                                                                                                     |
| `approvalRequests/{id}`                                                                          | um pendente por tarefa, garantido por transação; fila do diretor por `approverId` + `status`                                                                                                                                                                                                                                                                           |
| `templates/{id}`                                                                                 | itens em array; recorrência embutida (`rule`, `nextRunAt`)                                                                                                                                                                                                                                                                                                             |
| `tags`, `notifications/{id}` (por usuário), `audit_logs`, `revocations/{uid}`, `outbox`, `inbox` |                                                                                                                                                                                                                                                                                                                                                                        |

- **Storage:** `tasks/{taskId}/{fileId}`, com tamanho e MIME limitados nas `storage.rules` e upload só por staff.
- **Functions:**
  - recorrência diária às 02:00 BRT com ID determinístico `<templateId>_<aaaammdd>`, para que rodar de novo não duplique;
  - entrega do outbox;
  - e-mail via Resend (atribuição, @menção, pedido de aprovação).

### Entregas (cada uma vai para produção)

|        | Escopo                                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T1** | CRUD, workspaces, lista e kanban (com teclado), subtarefas, responsáveis, etiquetas, prioridade, prazo, comentários com @menção, histórico, notificações (in-app + e-mail), pedido de aprovação ao diretor            |
| **T2** | anexos, templates, recorrência                                                                                                                                                                                        |
| **T3** | modo foco + pomodoro, time tracking, visão em árvore, Cmd+K                                                                                                                                                           |
| **T4** | `POST /api/v1/tasks` (tarefas automáticas) e webhook `task.completed`, construídos **quando existir o primeiro app produtor** (Flats, Projetos ou Intranet). O contrato fica definido em `packages/suite` desde a T1. |

---

## 6. Linha de base de segurança (vale para todo app; o CI barra se faltar)

1. Projetos Firebase dev e prod separados. Preview nunca toca o banco de prod.
2. Rules com _deny by default_ e **testadas no emulador** (`@firebase/rules-unit-testing`) no CI, com um teste por papel × operação.
3. Toda escrita no servidor segue a sequência verificar token → Zod → papel → transação → auditoria.
4. Sessão em cookie httpOnly. O proxy **verifica** o token, não só a presença do cookie.
5. Headers: CSP com `frame-ancestors 'none'`, HSTS, `X-Content-Type-Options`, `Referrer-Policy`.
6. HMAC + idempotência + rate limit em toda API entre apps. `limitAi` em toda rota de IA.
7. Erros em pt-BR que chegam ao usuário e a um log estruturado. Sentry desde o primeiro deploy.
8. Nada de hard delete de usuário: o Contas desativa e anonimiza, e os apps recebem o webhook `user.disabled`. O pedido de exclusão LGPD tem tela e dono desde a F2, o que fecha o P0 da auditoria antiga.
9. Credenciais só em env da Vercel e Secret Manager. Nada de `serviceAccountKey.json` em disco.
10. Backup: PITR do Firestore ligado em prod e alerta de orçamento por projeto.

---

## 7. FinControl → financeiro.fincontrol.ia.br

1. Na Vercel: adicionar `financeiro.fincontrol.ia.br` e criar um redirect 308 de `www.fincontrol.ia.br/*`. O 308 preserva o método, então os clientes da API v1 continuam funcionando, e o HMAC assina só o path.
2. Atualizar:
   - `NEXT_PUBLIC_APP_URL`;
   - os domínios autorizados no Firebase Auth;
   - a URL do webhook no Resend;
   - os links da documentação da API.
3. O cookie `auth_token` está preso ao host, então cada usuário entra uma vez de novo. Avisar antes.
4. Links já enviados por e-mail continuam valendo pelo redirect.
5. **Depois do Tarefas**, em fase própria: o FinControl passa a aceitar o login do Contas pela mesma troca de token da §2.3. Os usuários migram por convite no Contas, com vínculo pelo e-mail verificado (todos entravam por Google, sem hash de senha para exportar; ver §8.4), e os `companyRoles` são mapeados para os papéis da suíte.

---

## 8. Ordem de execução

| Fase                     | Entrega                                                                                                                                   | Pronto quando                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **F0** FinControl        | domínio novo (§7), cores fixas tokenizadas, preview apontando para projeto Firebase de dev                                                | o usuário acessa por `financeiro.`, o preview não altera dado real                           |
| **F1** Fundação          | repo `hebron-suite`, `@hebron/ui` extraído, projetos Firebase dev/prod, CI (lint, typecheck, build, testes de rules), Vercel com domínios | uma página "olá" com o visual do FinControl em `tarefas-dev.`                                |
| **F2** Contas            | login, MFA, usuários e papéis, convite, sessão SSO, webhook `user.*`, pedido LGPD                                                         | um diretor entra uma vez e é obrigado a cadastrar o TOTP                                     |
| **F3** Tarefas T1        | §5 T1                                                                                                                                     | colaborador cria e move tarefas, diretor aprova pelo e-mail ou pela fila, tudo em `tarefas.` |
| **F4** Tarefas T2/T3     | §5                                                                                                                                        | a recorrência do IPTU cai no mês certo, e rodar a function duas vezes não duplica            |
| **F5** FinControl no SSO | §7.5                                                                                                                                      | o mesmo login abre Financeiro e Tarefas, e desativar no Contas derruba os dois               |

### 8.1 Etapas da F2 (Contas)

Cada etapa vai para `contas-dev.` / `tarefas-dev.` antes de prod. Código em `hebron-suite`, branch `dev`.

| #   | Etapa                                                                                                                                         | Pronto quando                                                                       | Situação                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | Spike: `verifySessionCookie` sem credencial, papéis do custom token no refresh, `revokeRefreshTokens`                                           | os 4 testes passam contra os projetos dev                                           | feito 26/11 (revogação tem resolução de 1 s: comparar com `<=`)            |
| 2   | Contas: login por senha → cookie `__hb`/`__hb_dev`, proxy que verifica, saída, `audit_logs`, script do 1º `super_admin`                        | quem tem `users/{uid}` ativo entra em `contas-dev.` e vê os seus apps               | no ar em `contas-dev.` desde 28/11                    |
| 3   | Tarefas aceita a sessão: `/api/auth/session` (cookie → custom token), proxy verificando, `revocations/{uid}`; `packages/suite` com o cookie   | entrar no Contas abre `tarefas-dev.` sem novo login; sair no Contas derruba os dois | feito 28/11 (50db85b na `dev`; E2E 12/12 em `contas-dev.`/`tarefas-dev.` e conferido no navegador) |
| 4   | Usuários e papéis: lista, convite por e-mail (link mágico), editar papéis e designações, desativar; tudo no servidor com auditoria             | o `super_admin` convida um diretor e ele entra pelo link                            | feito 28/11 (bd8f9f2 na `dev`; convite real de diretor conferido pelo usuário em `contas-dev.`; `/usuarios`, `/convite`; E2E 11/11 local contra `hebron-contas-dev`; link por e-mail ligado no dev) |
| 5   | TOTP obrigatório para `super_admin` e `diretor` (Identity Platform)                                                                          | o diretor só recebe o cookie depois de cadastrar o TOTP                             | feito 28/11 (eb3474a na `dev`, CI verde, conferido pelo usuário no navegador em `contas-dev.`; TOTP ligado no `hebron-contas-dev`; `/api/session` recusa sem 2º fator, cadastro com QR no login e no convite, proxy/`verifyAdmin`/Tarefas recusam cookie antigo sem TOTP, "Redefinir autenticador" em `/usuarios`; E2E 18/18 local contra `hebron-contas-dev`) |
| 6   | Webhooks `user.updated` / `user.disabled`: outbox no Contas, inbox + `revokeRefreshTokens` no Tarefas                                         | mudar o papel no Contas muda o que o Tarefas permite, sem novo login               | feito 28/11 (78631cc na `dev`, CI verde; function `deliverOutbox` no `hebron-contas-dev` com `TAREFAS_WEBHOOK_SECRET` no Secret Manager e `CONTAS_WEBHOOK_SECRET` no Preview do `hebron-tarefas`; o Tarefas guarda papéis e `revokedAt` em `users/{uid}` (substitui `revocations/{uid}`) e aplica só o evento mais recente, então não precisou de `inbox`; E2E 8/8 em `contas-dev.`/`tarefas-dev.`) |
| 7   | Pedido de exclusão LGPD: tela do titular, fila com dono, anonimização + `user.disabled`                                                        | o pedido aparece para o responsável e, executado, o titular deixa de ser identificável | feito 28/11 (caf49a2 na `dev`, CI verde, no ar em `contas-dev.`/`tarefas-dev.`, conferido pelo usuário no navegador; E2E 32/32 local contra `hebron-contas-dev`/`hebron-tarefas-dev`): `/privacidade` (titular pede, `deletion_requests/{uid}`, prazo 15 dias), `/exclusoes` (fila do `super_admin`, contador pendente na home), execução troca nome/e-mail no `users`, no Auth (e-mail `<uid>@anonimizado.invalid`, desativado, sem claims nem TOTP), nos `audit_logs` e no `outbox`; `user.disabled` com `anonymized` faz o Tarefas apagar o nome/e-mail do histórico dele; anonimizado não pode ser editado nem reativado |
| 8   | Prod: `hebron-contas` (já criado), chave e env de Production, Identity Platform, CNAME `contas.`, Auth do `hebron-tarefas`, merge em `main`  | a linha "Pronto quando" da F2 vale em `contas.` e `tarefas.`                        | feito 28/11 (conferido pelo usuário no navegador em prod: senha → TOTP → `tarefas.` → convite de diretor): `main` = caf49a2 (fast-forward da `dev`), Production Ready em `contas.` e `tarefas.`; `hebron-contas` com TOTP e link por e-mail (igual ao dev), `TAREFAS_WEBHOOK_SECRET` no Secret Manager e `deliverOutbox` no ar; `hebron-tarefas` com Auth inicializado sem provedor, app web "Tarefas", env de Production (Firebase, chave, `CONTAS_WEBHOOK_SECRET`); 1º `super_admin` (`filipe@hebronaseec.com.br`) criado em prod; smoke test ok (redirect ao login, cookie falso/dev recusado, webhook sem assinatura 401, headers). **F2 concluída.** |

### 8.2 F3 (Tarefas T1)

Código em `hebron-suite`, branch `dev` (bca11b8). Decisões tomadas na implementação:

- A escrita usa o cookie da suíte (assinatura + revogação e papéis de `users/{uid}`, atualizados na hora pelo webhook) em vez de `verifyIdToken`: mesmo efeito, sem mandar token a cada action.
- Pessoas só por uid em tarefa, comentário e histórico (sem `assignees[{uid,name}]`): o nome vem de `users/{uid}`, que o Contas anonimiza. Nada a apagar no Tarefas num pedido LGPD.
- Pedir aprovação é opcional, por tarefa: com pedido pendente, o status só muda pela decisão do diretor (mover e excluir ficam bloqueados). "Aprovar pelo e-mail" = o e-mail leva ao painel da tarefa (`?tarefa=<id>`), com login e TOTP; sem link de um clique.
- `needsManualAssignment` fica para a T4, quando existir tarefa automática.

| # | Etapa | Situação |
| - | ----- | -------- |
| 1 | Modelo, rules por papel (97 testes no emulador), actions com histórico e auditoria, quadro com teclado, lista, painel, subtarefas, etiquetas, comentários com @menção, sino, fila do diretor | feito 28/11 (bca11b8 na `dev`, CI verde, Preview Ready em `tarefas-dev.`); rules e índice no `hebron-tarefas-dev`; E2E 47/47 + 3 no navegador, local contra os projetos dev |
| 2 | E-mail dos avisos (function `sendNotificationEmail`, Resend) | feito 28/11 no dev: Blaze ativo, `RESEND_API_KEY` (chave só de envio) no Secret Manager do `hebron-tarefas-dev`, function no ar; E2E confere `emailedAt` em todos os avisos |
| 3 | feito 28/11: usuário conferiu em `tarefas-dev.`; `hebron-tarefas` com rules, índice (READY), `RESEND_API_KEY` (chave só de envio) e `sendNotificationEmail`; `main` = bca11b8, CI verde, Production Ready em `tarefas.`; smoke test ok (redirect ao login do Contas, webhook sem assinatura 401, headers). **F3 concluída.** |

### 8.3 F4 (Tarefas T2/T3)

Código em `hebron-suite`, branch `dev` (10b238f). Decisões tomadas na implementação:

- **Modelo = uma tarefa pronta.** Os "itens" do modelo viram as subtarefas da tarefa criada, e não várias tarefas. Isso cobre contas de consumo (luz, água etc.), IPTU, limpeza do flat e convite Capelowski.
- **Repetição ancorada na 1ª data.** O usuário escolhe tipo, "a cada N" e a 1ª data. O dia da semana, o dia do mês e o mês saem dessa data. Por isso o dia 31/01 vira 28/02 e depois volta a 31/03. O cálculo é o `computeNextRun` do repo antigo, com os testes de aceite dele portados.
- **Function `recurringTasks`.** Roda às 02:00 BRT e cria a tarefa no dia da ocorrência. O prazo é esse dia + N dias. O ID é `<modelo>_<aaaammdd>`, e a transação relê o modelo, então rodar de novo não duplica. Responsável que saiu ou virou diretor fica de fora. Se a function passar dias parada, ela cria as ocorrências que faltaram, até 31 por execução. Um modelo pausado e depois retomado segue da próxima data, sem criar as atrasadas.
- **Anexos.** O navegador envia direto ao Storage, com progresso real em bytes. As `storage.rules` aceitam só `create` e conferem:
  - staff que escreve;
  - até 20 MB;
  - tipo da lista (sem HTML/SVG);
  - `uploadedBy` igual ao usuário;
  - tarefa existente e não excluída, via `firestore.get`.

  A action confere de novo e registra o anexo na tarefa. A remoção passa pelo servidor. O download só sai por `/api/anexos/...`, que verifica a sessão a cada pedido (sem URL assinada). Limite de 20 anexos por tarefa.
- **Tempo.** Um cronômetro por pessoa, em `activeTimers/{uid}`, que sobrevive a recarregar a página. Ao parar, o tempo vira um lançamento em `tasks/{id}/timeEntries` e soma em `timeSeconds`. Cronômetro esquecido conta no máximo 12 h. Também há lançamento manual por dia e minutos.
- **Modo foco.** Pomodoro de 25 min ligado ao cronômetro: o fim de cada pomodoro lança o tempo na tarefa e começa uma pausa de 5 min.
- **Árvore e Ctrl/Cmd+K.** A árvore mostra workspace → tarefa → subtarefas com `<details>` nativo. O Ctrl/Cmd+K leva às telas, cria tarefa e abre qualquer tarefa pelo título.

| # | Etapa | Situação |
| - | ----- | -------- |
| 1 | Tudo acima, com 141 testes no emulador (rules do Firestore e do Storage + recorrência) e 21 testes unitários | feito 29/11 (10b238f na `dev`). No `hebron-tarefas-dev`: Storage API ativada, bucket `hebron-tarefas-dev.firebasestorage.app` em southamerica-east1, papel `firebaserules.firestoreServiceAgent` para o agente do Storage (as rules leem a tarefa), rules, índice `templates(active, nextRunAt)` e functions. E2E de infra 11/11: o agendador disparado 2× gera 1 tarefa e o IPTU passa para o mesmo mês do ano seguinte. E2E no navegador 15/15. Falta o usuário conferir em `tarefas-dev.` |
| 2 | Prod: no `hebron-tarefas`, ativar Storage API, criar bucket SP, dar o papel ao agente do Storage, deploy de rules, índice e functions, depois `main` | feito 29/11: usuário conferiu em `tarefas-dev.`; `hebron-tarefas` com Storage API, bucket `hebron-tarefas.firebasestorage.app` (SP), papel `firebaserules.firestoreServiceAgent` ao agente do Storage, rules (Firestore + Storage), índice e `recurringTasks` (1ª tentativa, sem erro do Eventarc); `main` = 10b238f, CI verde, Production Ready em `tarefas.`; agendador disparado à mão rodou sem erro (0 tarefas, nenhum modelo). Falta o 1º anexo real em prod. **F4 concluída.** |

### 8.4 F5 (FinControl no SSO)

Código: FinControl na branch `feat/f5-suite-sso` (b6741f2, também publicada como `dev` → `financeiro-dev.`) e `hebron-suite` na `dev` (f358fea). Decisões tomadas na implementação:

- **Sem `auth:export/import`.** Os 3 usuários do Financeiro entram por Google, então não há hash de senha para levar. A migração é feita por convite no Contas, e o vínculo com a conta antiga sai do e-mail verificado.
- **Vínculo `suite_users/{uidContas}.finUid`.** Na 1ª troca vale, nesta ordem: o vínculo já gravado, a conta do Financeiro com o mesmo e-mail verificado e, por último, uma conta nova com o uid do Contas, criada com nome e e-mail. Um vínculo manual cobre o e-mail diferente (o do usuário: `filipe@hebronaseec.com.br` → admin antigo).
- **Papéis do Financeiro continuam no Financeiro.** O custom token não leva claims, e as rules seguem lendo `role`/`companyRoles` do usuário. O Contas só decide quem abre o app: `super_admin`, `diretor` e `colaborador`. Mapeamento dos atuais: admin → `super_admin`, `financial_manager` → `colaborador`.
- **Proxy verifica o cookie da suíte**: assinatura, `revokedAt` e papéis da cópia, além do TOTP. A cópia fica até 30 s em memória só na navegação, porque o Firestore está em nam5. A troca por token e o webhook leem sempre fresco. O `auth_token` continua existindo para as rotas internas.
- **Perder o acesso** (`user.disabled` ou papel sem Financeiro) gera `revokeRefreshTokens` na conta vinculada. As leituras e escritas pelo SDK do cliente caem quando o ID token expira, em até 1 h. As rules não checam revogação.
- **Login e cadastro próprios removidos.** `/login` leva ao `/dashboard`, que leva ao Contas. O "Sair" limpa o cache local e vai para `/sair` do Contas, que pede um clique para nenhum link de terceiro derrubar a sessão. A troca de conta no Contas é detectada pelo uid devolvido na troca e limpa o cache antes de entrar.
- **Fora de produção com o Firebase de prod**, o servidor recusa o cookie da suíte, para que o Contas de dev nunca abra dados reais. O dev local precisa do `.env.local` apontando para `hebron-financeiro-dev`.
- `deliverOutbox` entrega a cada destino com o seu segredo e, numa nova tentativa, só aos que faltam (`deliveredTo.<app>`).
- **Financeiro só da Hebron** (decisão do usuário, 29/11): a página inicial e o `/company-setup` saíram, e `/`, `/login` e `/company-setup` levam ao `/dashboard`. O 1º acesso já nasce `pending_approval`, e o admin escolhe o papel interno em Configurações › Usuários. Os status antigos de pendência caem no mesmo lugar. O `companyId` continua no código.
- **Rules endurecidas** (falha anterior à F5): antes, qualquer usuário logado criava `users/{qualquer uid}`, inclusive com `role: "admin"`. Agora o perfil novo só pode ser o próprio, com `role: "user"`, sem `companyRoles`, inativo e pendente. Empresa nova só pelo admin global.
- Pendente: anonimização LGPD nos registros do Financeiro. A cópia `suite_users` recebe o nome anonimizado, mas `users/{finUid}` e os nomes gravados em lançamentos e auditoria ficam; a retenção fiscal precisa ser decidida antes.

| # | Etapa | Situação |
| - | ----- | -------- |
| 1 | Troca de token, proxy, webhook, `/sem-acesso`, `/sair`, Financeiro na lista do Contas, outbox com 2 destinos | feito 29/11 no dev: `deliverOutbox` no `hebron-contas-dev` com `FINANCEIRO_WEBHOOK_SECRET`, `CONTAS_WEBHOOK_SECRET` no Preview do `fin-control`, proteção de deploy do `fin-control` desligada (decisão do usuário), domínio `financeiro-dev.` ligado à branch `dev`, Google e e-mail desligados no Auth do `hebron-financeiro-dev`. E2E 27/27 contra o preview. CNAME criado e login conferido pelo usuário em `financeiro-dev.`; `/sair` do Contas publicado (deploy disparado pela API: o push não acionou a Vercel) |
| 1b | Sem página inicial e sem criação de empresa; rules de `users`/`companies` | feito 29/11 (e3dbce7): rules no `hebron-financeiro-dev`, E2E 11/11 (rotas + rules com token real); usuário conferiu. Correção 625cf33: Usuários lista os pendentes sem empresa (`getAll(companyId)` os escondia), e o 1º acesso avisa os admins globais no sino, gravado na troca de token (o aviso antigo vinha do `/company-setup` e as rules de `notifications` o recusavam). E2E 4/4 em `financeiro-dev.` |
| 2 | Prod: segredo novo nos dois lados, convite do Wendel (`colaborador`), vínculo `filipe@hebronaseec.com.br` → admin antigo, `hebron-suite` `dev` → `main`, merge do FinControl, rules no `gestao-financeira-799e6`, `deliverOutbox` no `hebron-contas`, Google e e-mail desligados no `gestao-financeira-799e6` | feito 30/11: `hebron-suite` `main` = f358fea (Contas e Tarefas Production Ready); `FINANCEIRO_WEBHOOK_SECRET` novo no `hebron-contas` e `CONTAS_WEBHOOK_SECRET` no Production do `fin-control`; vínculo manual `filipe@hebronaseec.com.br` → admin antigo em `suite_users`; PR #11 mesclado (`main` = 911aa72, CI verde, Production Ready em `financeiro.`); rules no `gestao-financeira-799e6` (antes, prod = `main`); `deliverOutbox` no `hebron-contas`; Google e e-mail desligados no Auth do `gestao-financeira-799e6`; smoke test ok (raiz/login/company-setup → dashboard → login do Contas, cookie falso recusado, troca sem cookie 401, webhook sem assinatura 401, www → financeiro). Wendel: e-mail da conta antiga trocado para `wendel@hebronaseec.com.br` (Auth e `users`), então o vínculo sai do e-mail; convidado pelo usuário em `contas.` como `colaborador`, o evento chegou ao Tarefas e ao Financeiro e a cópia foi gravada. Login do usuário em `financeiro.` conferido. Falta: 1º login real do Wendel em `financeiro.` (grava o `finUid`). **F5 concluída.** |

### 8.5 Pendências depois da F5 (levantadas em 30/11)

As fases F0–F5 estão em produção, mas uma conferência da §6 e da §3 achou o que falta abaixo. Ordem sugerida: 1 → 2 → 3 → 4. Os itens 5 a 7 vêm depois, e o 8 depende de decisão. Os itens 9 a 12 saíram do item 6 (30/11). Por afetar relatório que vai à contabilidade, o 10 vem primeiro.

| # | Pendência | Onde | Pronto quando |
| - | --------- | ---- | ------------- |
| 1 | **Backup (§6.10).** PITR ligado no `hebron-contas` e no `hebron-tarefas`. Hoje só o `gestao-financeira-799e6` tem. Conferir também o alerta de orçamento de cada projeto, dev e prod | GCP (`gcloud firestore databases update --enable-pitr`) | os 3 bancos de prod com PITR `ENABLED`, e os 6 projetos com alerta de orçamento. **Feito 30/11:** PITR ligado no `hebron-contas` e no `hebron-tarefas` pelo `firebase firestore:databases:update` (retenção de 7 dias, como o `gestao-financeira-799e6`); dev segue sem PITR. Orçamentos (50/90/100%, e-mail aos administradores do faturamento): conta `018AF4…` com "Projeto <id>" de R$ 25 para cada um de `hebron-contas`, `hebron-tarefas`, `hebron-contas-dev` e `hebron-financeiro-dev`, mais o "Hebron Aseec Apps" de R$ 50 somados; `gestao-financeira-799e6` com R$ 25 e o teto de R$ 50 do console; `hebron-tarefas-dev`, numa conta de faturamento à parte (`01934C…`, porque a `018AF4…` chegou ao limite de projetos), com R$ 50. Para ler os orçamentos, a Billing Budget API foi ativada no `hebron-contas-dev` |
| 2 | **Credenciais (§6.9).** `serviceAccountKey.json` com a chave de prod está na raiz do FinControl. O arquivo fica fora do git, mas é lido por `src/lib/firebase/admin.ts` (fallback local) e por cerca de 10 scripts em `scripts/`. Trocar por `FIREBASE_SERVICE_ACCOUNT_KEY` na env ou ADC (`gcloud auth application-default login`), depois apagar o arquivo e revogar a chave no IAM | FinControl | nenhum `serviceAccountKey` no código nem no disco, a chave antiga revogada e o dev local funcionando. **Feito 30/11:** `admin.ts` só aceita `FIREBASE_SERVICE_ACCOUNT_KEY`; os scripts usam `scripts/admin-init.mjs` (env no dev, ADC com `GOOGLE_CLOUD_PROJECT` em prod); `.env.local` aponta para o `hebron-financeiro-dev` com a chave de dev. Chave nova `7a9f35…` no Production da Vercel (sensível) e no segredo `SHEETS_SERVICE_ACCOUNT` (versão 2; a 1 foi destruída), com deploy de `syncTransactionsToSheets`; a variável saiu do Development da Vercel. Chave antiga `2ac2b2…` revogada no IAM e arquivo apagado. Conferido depois da revogação: API v1 em `financeiro.` lendo o Firestore e Sheets com status ok. Houve cerca de 10 min de erro em `financeiro.` durante a troca (BOM gravado pelo pipe do PowerShell), revertido com rollback |
| 3 | **CSP no Financeiro (§6.5).** O Contas e o Tarefas enviam o header, e o Financeiro não. Copiar a política do Tarefas e liberar Firebase, Storage, Resend e Google GenAI. Testar no `financeiro-dev.` antes de prod, porque jsPDF, ExcelJS e os gráficos podem precisar de ajuste | FinControl `next.config` | `Content-Security-Policy` em `financeiro.` sem violação no console nas telas principais (dashboard, lançamentos, conciliação, relatórios). **Feito 30/11 no dev:** mesma política do Tarefas (`frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`), o storage-proxy segue com `frame-ancestors 'self'` para a prévia de comprovantes e o `X-Powered-By` saiu. Sem `script-src`/`connect-src` (exigiria nonce, como no Tarefas), por isso Firebase, jsPDF, ExcelJS e gráficos não precisaram de liberação. O usuário conferiu o console em `financeiro-dev.` sem violação. No teste apareceram dois problemas anteriores: as functions do Financeiro nunca tinham sido publicadas no `hebron-financeiro-dev` (publicadas, menos `syncTransactionsToSheets`) e a raiz não ganhava o 1º filho depois de uma receita (corrigido). **Em prod 30/11:** PR #13 mesclado (`main` = c332af4), Production Ready; em `financeiro.` a página e a API v1 recebem a CSP, o storage-proxy fica com `frame-ancestors 'self'`, sem `X-Powered-By` e sem `interest-cohort`, e o www segue com 308 |
| 4 | **Seletor de apps no header (§3).** O `SUITE_APPS` só aparece na home do Contas. Criar o componente no `packages/suite` e usar no header do Contas e do Tarefas. No Financeiro, que é outro repo, copiar a lista para `src/lib/suite.ts`, como já foi feito com as constantes | `hebron-suite` + FinControl | de qualquer app, um clique leva aos outros a que a pessoa tem acesso, e o que ela não acessa não aparece. **Feito 30/11:** o componente ficou em `@hebron/ui/app-switcher` (o Tailwind só varre `packages/ui`) e recebe a lista já filtrada por `switcherApps(roles)` do `@hebron/suite/roles`: "Minha conta" (Contas) sempre, mais os apps dos papéis. Está no header das 4 telas do Contas e no do Tarefas, no lugar do link "Minha conta". No Financeiro, a lista foi copiada para `src/lib/suite.ts` (o `canOpenFinanceiro` passou a sair dela), o componente para `src/components/layout/AppSwitcher.tsx` e os papéis vêm do `GET /api/auth/session` (cookie da suíte), para o layout não virar dinâmico. Teste de `switcherApps` no `packages/suite`. Conferido pelo usuário nos três `-dev.`. **Em prod 30/11:** `hebron-suite` `main` = ce9dd44 (Contas e Tarefas Production Ready), PR #14 mesclado (`main` = 038eb30, CI verde, Production Ready em `financeiro.`); smoke test ok (`GET /api/auth/session` sem cookie 401, Contas/Tarefas/Financeiro levam ao login, CSP mantida) |
| 5 | **Testes de rules do Financeiro no CI (§6.2).** Hoje o CI só roda lint e build. Começar pelas regras endurecidas na F5 (`users` create, `companies` create, `notifications`), no emulador como no Tarefas | FinControl | o CI do FinControl roda os testes de rules e barra a regressão da F5. **Feito 30/11:** `firestore.rules.test.mjs` (`@firebase/rules-unit-testing`, `node --test`) com 32 testes: `users` create (perfil próprio pendente; recusa admin, `companyRoles`, ativo, status, `pending*`, outro uid, anônimo; admin por claim e só no banco), `users` update/delete pelo dono, `companies` create só por admin global, `notifications` só as próprias (inclusive criar para outro). `npm run test:rules` roda no emulador e o CI instala Java 21 e `firebase-tools@15.37.0` antes. Contra as rules de antes da F5 (`e3dbce7^`), 4 testes falham: os buracos que a F5 fechou. As outras coleções (transações, lotes, entidades etc.) seguem sem teste; entram quando a rule delas mudar |
| 6 | **`/ponytail:ponytail-debt` (§9).** Não rodou em nenhuma fase. Há 8 arquivos com `ponytail:` no `hebron-suite`, e o FinControl tem os dele | os dois repos | cada atalho virou item com dono nesta tabela ou foi aceito por escrito. **Feito 30/11:** registro em `docs/PONYTAIL_DEBT.md`. São 65 marcadores (8 no `hebron-suite` e 57 no FinControl), e os tetos foram conferidos contra contagens em prod, feitas só com leitura. Dois comentários estavam desatualizados e foram corrigidos: o limite do link de despesas é contado nas notas gravadas, não em memória, e a leitura do ping ficou porque os logs de 05/11 mostraram ganho. Seis marcadores viraram os itens 9 a 12, e os outros 58 ficam aceitos, com o teto e o gatilho escritos |
| 7 | **Conferências reais.** O 1º anexo real em `tarefas.` (F4) e o 1º login do Wendel em `financeiro.` (F5) | uso | os dois acontecem sem erro no Sentry ou nos logs. **Login do Wendel feito 30/11:** às 15:08 BRT, `POST /api/auth/session` 200 e `/api/internal/audit/login` 200 em `financeiro.`, seguidos só de 200 na navegação (logs de requisição da Vercel). O `lastSignIn` da conta antiga (`RUlkq…`) é das 15:08, e `suite_users/{uid do Contas}.finUid` aponta para ela, então o vínculo saiu do e-mail, como previsto. Nenhum issue no Sentry (Contas e Tarefas) nas 24 h. Os 500 do dia (11:52–11:56 BRT) são da troca de chave do item 2, antes do login. O Financeiro não tem Sentry, e os logs de runtime da Vercel (plano Hobby) só guardam a última hora, então a conferência usou os logs de requisição. **Anexo: pendente.** Em 30/11, o `hebron-tarefas` de prod tinha 0 tarefas e nada em `tasks/` no Storage. Nenhum código falta: o item fecha quando alguém anexar um arquivo de verdade em `tarefas.` |
| 8 | **LGPD no Financeiro.** Anonimizar `users/{finUid}` e os nomes gravados em lançamentos e auditoria quando chega o `user.disabled` com `anonymized` | FinControl | **bloqueado:** antes, decidir o prazo de retenção fiscal (o que precisa ficar com nome e por quanto tempo) |
| 9 | **CSP com `script-src` e `connect-src`** (do item 6). Os 3 apps mandam só `frame-ancestors`/`base-uri`/`form-action`/`object-src`. O comentário dizia "nonce quando entrar o SDK do Firebase (F3)", e a F3 já passou. Precisa de nonce por requisição no proxy (scripts inline do Next) e da lista de Firebase, Storage, Sentry e Resend. Dono: Filipe | `hebron-suite` (Contas, Tarefas) + FinControl | CSP com `script-src 'nonce-…' 'strict-dynamic'` e `connect-src` explícito nos três `-dev.`, sem violação no console nas telas principais, depois em prod |
| 10 | **Filtro pelo centro "Global" corta 13 centros** (do item 6, `transactionService.ts:100`). O `array-contains-any` aceita 30 valores, e a subárvore do Global tem 43. Em Relatórios e em Contas a Pagar, escolher o Global perde, sem aviso, o que está nos 13 centros excedentes. Dono: Filipe | FinControl | escolher a raiz equivale a "todos" (sem filtro de centro), e uma subárvore acima de 30 avisa ou é dividida em consultas. **Feito 30/11 no código:** `ccFilterIds` (`costCenterTree.ts`) devolve "sem filtro" para a raiz da empresa e é usado em Relatórios e na lista de Contas a Pagar. Com o Global, o saldo de abertura do fluxo e da DFC volta a aparecer, porque o Global é a empresa inteira. O `costCenterConstraint` não corta mais: acima de 30 centros, dá erro com a mensagem "filtre por um deles". Em prod, a maior subárvore fora da raiz tem 13 centros, e não há centros restritos. O caso entrou em `check:transaction-tabs`. Conferido pelo usuário no preview. PR #16 mesclado (`main` = 22fc2ac) |
| 11 | **Histórico do fornecedor na aprovação de lote** (do item 6, `batchApprovalAdmin.ts:84`). Lê 200 lançamentos sem ordem, e o maior fornecedor tem 510. Os alertas de 1º pagamento e de valor acima do padrão saem de uma amostra arbitrária. Dono: Filipe | FinControl | consulta por `entityId` + `status == paid` ordenada por data, com índice, pegando os mais recentes |
| 12 | **Início agrupa só as 100 vencidas mais antigas** (do item 6, `dashboardService.ts:403`). Hoje há 274 contas a pagar vencidas e abertas. A tela avisa que o agrupamento é parcial. Dono: Filipe | FinControl | agrupamento por fornecedor completo, agregado no servidor, ou decisão escrita de manter o aviso |

Fora desta lista de propósito: a T4 (tarefas automáticas e `task.completed`), que espera o 1º app que as produza (§5), e a migração para `hebronaseec.com.br` (§2.5), que não é fase.

---

## 9. Como usar o ponytail aqui

- Uma sessão por passo pequeno, com `/ponytail:ponytail`. Cada sessão entrega **código + teste + quem chama**. Primitiva sem chamador não conta como feito (padrão A da auditoria).
- O critério de aceite é escrito do ponto de vista de quem usa ("o diretor consegue aprovar"), nunca do artefato ("o teste passa").
- **Onde o ponytail não corta:** rules, verificação de token e HMAC, transações de invariantes, testes de rules, auditoria. "Menos código" nunca remove uma das três camadas.
- Atalho deliberado leva um comentário `ponytail:`. Ao fim de cada fase, rodar `/ponytail:ponytail-debt` e transformar o que sobrar em item de fase, com dono.
- Nada de stubs, catálogo de "planejados" ou pacote com um único consumidor.

---

## 10. Decisões para confirmar

1. Um projeto Firebase por app, com o Contas como identidade e troca de token (§2.1–2.3).
2. Tarefas com leitura no cliente e escrita só no servidor (§5).
3. Repo novo `hebron-suite`, com `hebron-aseec` só como especificação (§4).
4. Tarefas single-tenant: só a Hebron, sem `companyId`.
5. Hospedagem na Vercel; o Firebase fica só como backend.
6. Domínios de dev `<app>-dev.fincontrol.ia.br`.
