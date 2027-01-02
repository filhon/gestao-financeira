# Sistema de Gestão Financeira (Multi-Empresa)

Uma plataforma completa de gestão financeira desenvolvida com **Next.js 16**, **TypeScript** e **Firebase**, projetada para controlar múltiplos CNPJs (Holding), gerenciar centros de custo hierárquicos, aprovações de pagamentos e relatórios gerenciais em tempo real.

## 🚀 Funcionalidades Principais

### 🏢 Gestão Multi-Empresa & Segurança

- **Multi-CNPJ**: Gerencie múltiplas empresas (Holding) em uma única interface.
- **Controle de Acesso (RBAC)**:
  - **Admin**: Acesso total.
  - **Gerente Financeiro**: Gestão operacional completa.
  - **Aprovador**: Aprova despesas de seus centros de custo.
  - **Pagador (Releaser)**: Realiza a baixa (pagamento) de transações aprovadas.
  - **Auditor**: Apenas visualização.
- **Log de Auditoria**: Rastreabilidade completa de ações (quem fez, quando e o que mudou).

### 💰 Gestão Financeira

- **Contas a Pagar e Receber**: Controle total de fluxo de caixa.
- **Parcelamento e Recorrência**: Criação automática de parcelas e gestão de assinaturas/mensalidades.
- **Lotes de Pagamento (Batches)**: Agrupamento de transações para aprovação e pagamento em massa.
- **Rateio de Custos**: Distribuição de uma despesa entre múltiplos centros de custo.
- **Anexos**: Upload de comprovantes e documentos fiscais.

### 📊 Painéis e Relatórios (BI)

- **Dashboard Executivo**: KPIs em tempo real (Receita, Despesa, Saldo, Pendências).
- **Gráficos Interativos**: Fluxo de Caixa (6 meses) e Distribuição por Centro de Custo.
- **Relatórios Exportáveis**:
  - **Fluxo de Caixa (PDF)**: Extrato detalhado.
  - **DRE Gerencial (PDF)**: Visão de resultado operacional.
  - **Exportação CSV/Excel**: Dados brutos para análise externa.

### ⚙️ Cadastros e Configurações

- **Centros de Custo Hierárquicos**: Estrutura em árvore (Pai/Filho) com orçamentos anuais.
- **Entidades (CRM)**: Cadastro unificado de Clientes e Fornecedores com dados bancários.
- **Usuários**: Convite e gestão de permissões por empresa.
- **Perfil do Usuário**: Visão centralizada de tarefas e responsabilidades.

### 🛠️ Recursos Avançados

- **Busca Global**: Pesquise transações, entidades ou páginas de qualquer lugar.
- **Notificações**: Alertas em tempo real para aprovações e vencimentos.
- **Modo Escuro (Dark Mode)**: Suporte nativo a temas (Claro/Escuro).
- **Layout Responsivo**: Interface otimizada para desktops e tablets.

---

## 💻 Tech Stack

- **Framework**: [Next.js 16](https://nextjs.org/) (App Router)
- **Linguagem**: [TypeScript](https://www.typescriptlang.org/)
- **Estilização**: [Tailwind CSS](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/)
- **Backend / Database**: [Firebase](https://firebase.google.com/) (Firestore, Auth, Storage)
- **Gerenciamento de Estado**: [Zustand](https://github.com/pmndrs/zustand)
- **Formulários**: [React Hook Form](https://react-hook-form.com/) + [Zod](https://zod.dev/)
- **Gráficos**: [Recharts](https://recharts.org/)
- **Relatórios**: [jsPDF](https://github.com/parallax/jsPDF) + [jspdf-autotable](https://github.com/simonbengtsson/jsPDF-AutoTable)
- **Ícones**: [Lucide React](https://lucide.dev/)

---

## 🎨 Padrão visual

O "Visual 2" da suíte: o design system do ClickUp com as cores e as fontes da Hebron ASEEC (Parkinsans nos títulos, Titillium no resto, valores inclusive). A receita completa está no README do `hebron-suite`, "Visual 2", e vale aqui. Este repositório tem cópia própria dos tokens (`src/app/globals.css`, classe `.ds-v2` no `<html>`), dos componentes (`src/components/ui`) e da moldura (`src/components/layout`): mudança lá precisa ser trazida para cá. Em tela nova:

- título com `<Titulo>` e o resumo na mesma linha de base; as peças prontas estão em `src/components/ui/tela.tsx` (`Titulo`, `Bloco`, `Campo`, `Chip`, `LINK`, `FOCO`, `ROTULO`);
- tela de lista: `className={TELA}` e `data-larga` na raiz, filtros fora do cartão, tabela dentro de `QUADRO` (cabeçalho fixo, linha de 40px em uma linha de texto, só a tabela rola), linha que abre grupo com `GRUPO`. A `<table>` crua vai dentro de um `div data-slot="table-container"`. Tela larga em que a página inteira rola: `data-larga="rola"`;
- filtro ativo leva `data-ativo={condição}` no `SelectTrigger` e fica tingido;
- raios por papel (`rounded-chip`, `rounded-control`, `rounded-field`, `rounded-card`), cartão só com borda, sombra só no que flutua (`shadow-float`, `shadow-dialog`); nada de pílula;
- rótulo e cabeçalho de tabela em `text-xs font-semibold text-muted-foreground`, sem maiúsculas;
- situação com `Chip`; azul como texto é `text-link`; `variant="gradient"` só para o que a IA faz;
- valores com `font-financial` (algarismos de largura fixa);
- troca de apps no menu lateral (`AppSwitcher.tsx`): trilho à esquerda com o menu aberto, ícone com a lista quando recolhido, nome do app no celular. É cópia do `app-switcher.tsx` do `hebron-suite`; a lista de apps e a dos que ainda vêm ficam em `src/lib/suite.ts`. Mudou lá, muda aqui.

### Painel, diálogo ou página

A regra da suíte está no README do `hebron-suite`, "Painel, diálogo ou página". A pergunta é se a pessoa precisa do que está atrás. As peças daqui:

- **Painel** (ver ou editar um item da lista): `Sheet formato="painel"`. Fica ao lado da lista, sem escurecer, e fecha pelo X, Esc ou Voltar, nunca pelo clique fora. A partir de 1440px (1280px com o menu recolhido) a tela cede o espaço; o que muda no layout nessa hora usa a variante `ao-lado:`. Um painel não abre outro por cima: o segundo toma o lugar do primeiro, com o caminho de volta;
- **Criar ou decidir:** `Sheet formato="criar"` ou `ResponsiveModal criar`, no centro e com fundo escuro; no celular, a tela inteira. Cabeçalho e rodapé fixos, só o meio rola;
- **Página:** trabalho longo, como a conferência de comprovante (`?comprovante=`);
- **Na URL:** `usePainelNaUrl`, `abrirNaUrl` e `fecharNaUrl` (`src/hooks/usePainelNaUrl.ts`). Painel novo entra na lista de chaves de lá. Trocar de item não cria passo no histórico;
- **Nada escrito se perde:** `useRascunho` e `sairDaTela` (`src/components/ui/descarte.tsx`) perguntam antes de fechar, trocar de item ou sair. O Cancelar passa pelo mesmo caminho;
- **Voltar:** `src/lib/voltar.ts` fecha o que estiver aberto antes de sair da tela. O que já está na URL leva `data-na-url`, para não ser tratado duas vezes.

## 🏁 Como Iniciar

### Pré-requisitos

- Node.js 18+ instalado.
- Conta no Firebase configurada.

### Instalação

1. **Clone o repositório:**

   ```bash
   git clone https://github.com/seu-usuario/gestao-financeira.git
   cd gestao-financeira
   ```

2. **Instale as dependências:**

   ```bash
   npm install
   # ou
   yarn install
   ```

3. **Configure as Variáveis de Ambiente:**
   Crie um arquivo `.env.local` na raiz do projeto com suas credenciais do Firebase:

   ```env
   NEXT_PUBLIC_FIREBASE_API_KEY=seu_api_key
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=seu_auth_domain
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=seu_project_id
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=seu_storage_bucket
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=seu_messaging_sender_id
   NEXT_PUBLIC_FIREBASE_APP_ID=seu_app_id
   ```

4. **Execute o servidor de desenvolvimento:**

   ```bash
   npm run dev
   ```

5. **Acesse:** Abra [http://localhost:3000](http://localhost:3000) no seu navegador.

---

## 📂 Estrutura do Projeto

```
src/
├── app/                  # Rotas e Páginas (App Router)
│   ├── (auth)/          # Rotas de Autenticação (Login, Registro)
│   ├── (dashboard)/     # Rotas Protegidas (Painel Principal)
│   └── api/             # API Routes (se necessário)
├── components/           # Componentes Reutilizáveis
│   ├── features/        # Componentes específicos de negócio (Financeiro, CRM, etc)
│   ├── layout/          # Layouts (Sidebar, Header)
│   ├── providers/       # Context Providers (Auth, Theme, Company)
│   └── ui/              # Componentes Base (Botões, Inputs, Cards)
├── lib/                  # Lógica de Negócio e Utilitários
│   ├── firebase/        # Configuração do Firebase
│   ├── services/        # Camada de Serviço (Chamadas ao Banco de Dados)
│   ├── validations/     # Schemas de Validação (Zod)
│   └── utils.ts         # Funções auxiliares
└── styles/               # Estilos Globais
```

---

## 🔐 Níveis de Acesso (Detalhado)

| Perfil                 | Descrição                                                                             |
| :--------------------- | :------------------------------------------------------------------------------------ |
| **Admin**              | Acesso total a todas as configurações e dados de todas as empresas.                   |
| **Gerente Financeiro** | Pode criar, editar e excluir transações, gerenciar entidades e visualizar relatórios. |
| **Aprovador**          | Responsável por validar despesas lançadas em seus Centros de Custo. Não pode pagar.   |
| **Pagador (Releaser)** | Responsável por efetivar o pagamento (baixa) de despesas já aprovadas.                |
| **Auditor**            | Acesso somente leitura a todos os dados para conferência.                             |

---

## 📄 Licença

Este projeto é privado e proprietário. Todos os direitos reservados.
