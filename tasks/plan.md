# Implementation Plan: Plataforma SaaS de mensalidades (Super ADM × ADMs compradores)

Source spec: briefing do usuário (iterações de 2026-11-20); não há SPEC.md. **Plano v5, aprovado pelo usuário.** Tarefas e critérios em `tasks/todo.md` (T12–T42). Substitui as antigas Fases 3–5.

## Context

Sistema atual (Fases 1–2 prontas, T1–T11, 177 testes, commitado em `minha-branch`): gestor de **uma conta** num único processo e num único banco SQLite. Objetivo: plataforma vendável e auditável com dois níveis autenticados: **Super ADM** (você, único) e **ADM** (cada comprador, ambiente isolado). **Regra central desta versão:** o Super ADM administra **assinaturas e métricas agregadas**, e **não consegue** alcançar clientes finais, serviços, WhatsApp (QR, sessão, mensagens) nem credenciais dos compradores, e isso é **imposto por barreiras técnicas**, não por boa conduta do código.

Decisões já tomadas: substituir as Fases 3–5 antigas por este plano; PSP = **seu banco** (documentação a enviar, então pagamento real fica bloqueado e o resto usa provedor de teste); escopo **Núcleo** primeiro; WhatsApp atrás de interface (Evolution primeiro, API oficial depois).

---


## Atualização v6 (vigente): painel unificado, visual moderno e ordem UI-first

> Esta seção **prevalece** sobre o v5 no que mudar a ordem das tarefas e as telas. O restante do documento (isolamento, privacidade, fluxo do cliente final, fases 5 a 8) continua valendo.

### Contexto do v6

**Por que este plano.** As Fases 1–2 e as tarefas T12–T14 (isolamento em 3 bancos/processos, login do Super ADM com 2FA, recuperação, contas com 4 situações, ponte de identidade) estão prontas e verificadas (313 testes, mutação e sondagem adversarial), mas são **fundações quase invisíveis**: o que você abre no navegador ainda é o app antigo (Início/Clientes/Produtos/Lembretes) e uma tela de segurança. Você reenviou as 8 imagens de referência e pediu: visual **moderno e diferente** do original, **um painel único** para o Super Admin (Super + Admin juntos), **botão de mensagem manual** com template já selecionado, **automação confiável e visível**, e o fluxo do cliente final via WhatsApp → link → Pix → renovação → notificação.

**Decisão confirmada por você: o Super Admin e o Revendedor usam exatamente o MESMO layout (mesmo shell, menu e visual); só as funções mudam.** O revendedor vê as telas de Admin; o Super Admin vê as mesmas telas do seu negócio mais a seção **Plataforma**. Não há segundo layout nem "modo".

**Decisões já tomadas por você (esta rodada):** menu inclui **Cobranças** (e **Revendedores** só para o Super Admin); visual **claro com verde-azulado e tema escuro opcional**; cadastro de cliente **só com o essencial** (sem dados de acesso/IPTV; Campanhas, Indicações e Tutoriais ficam fora desta fase). Decisões anteriores mantidas: PSP = seu banco (pagamento real bloqueado até a documentação; até lá, provedor de teste), WhatsApp atrás de interface (Evolution primeiro, oficial depois).

**Continua valendo do plano v5** (já em `tasks/plan.md`): isolamento físico (3 bancos, 3 processos, chaves separadas), matriz de privacidade (o Super Admin **nunca** vê clientes finais, planos/serviços, WhatsApp, credenciais ou templates **dos revendedores**), autenticação/recuperação do Super Admin, estados de conta, fluxo do cliente final, pagamentos reais (Fase 5), anti-banimento (Fase 6), IPTV (Fase 7) e lançamento (Fase 8). Este v6 **muda a ordem** (telas visíveis primeiro) e **acrescenta** o painel unificado, o design system e o envio manual.

---

#### 1. O que muda em relação ao v5

| # | Mudança | Efeito |
|---|---|---|
| 1 | **Painel único para o Super Admin** (Super + Admin) | Sem "modo" para alternar: ao entrar, você vê o seu negócio (clientes, planos, WhatsApp, API de pagamento, templates) **e** a seção **Plataforma** (Revendedores, Segurança). O botão "Meu ambiente" some: a entrada é automática. |
| 2 | **Design system novo** e telas como nas referências | Sidebar + topbar com busca `Ctrl+/` e tema, tabelas com ordenar/buscar/colunas/paginação, modais, cartões e gráficos próprios. Visual claro, teal, sem copiar as cores antigas. |
| 3 | **Cliente sem login**: removidos "Código de Acesso (Área do Cliente)" e "URL de Login para Clientes" | Cadastro só com nome, WhatsApp, vencimento, notificações, plano, valor, nº de telas e notas. |
| 4 | **Envio manual** com mensagem pré-selecionada + **modo Simulação** | Testa mensagens e régua sem WhatsApp real: uma "Caixa de simulação" mostra o que seria enviado. |
| 5 | **Automação visível** | Indicador "Automação ativa · última verificação há N min", botão "Simular régua agora" e reinício automático do worker. |
| 6 | **Ordem UI-first** com **revisões visuais com você** | Duas paradas obrigatórias para você aprovar o visual antes de continuar. |

---

#### 2. Design system (visual moderno e profissional)

- **Tokens CSS** (um único lugar): cores, tipografia, espaçamento 4/8 px, raio 12, sombras sutis; tema por `data-theme` (claro padrão, escuro opcional pelo botão da lua; preferência salva só como conveniência).
- **Paleta (claro):** fundo `#F6F8F9`, superfície `#FFFFFF`, borda `#E2E8EC`, texto `#0F1B22` / secundário `#5B6B76`, **primária teal `#0D9488`** (hover `#0F766E`), sucesso verde, alerta âmbar, perigo rosa-vermelho. **Escuro:** fundo `#0B1215`, superfície `#121C21`, primária `#2DD4BF`. Um teste calcula o **contraste** dos pares texto/fundo e exige ≥ 4,5:1 nos dois temas.
- **Tipografia** Inter 14 px; hierarquia clara (título de página, seção, rótulo, ajuda). Muito espaço em branco; nada de blocos escuros pesados.
- **Componentes** (em `src/ui/`): `Shell` (sidebar recolhível + drawer no celular, topbar), `Paleta de busca (Ctrl+/)`, `DataTable` (ordenar, buscar, escolher colunas, paginação, seleção múltipla, estados vazio/carregando/erro), `Modal`, `Campo`, `Badge de situação`, `StatCard`, `Toast`, `Esqueleto`, gráficos **SVG próprios** (barras e linhas, sem biblioteca nova: menos dependência, menos risco).
- **Acessibilidade e responsivo:** foco visível, navegação por teclado, `aria-*`, tabelas roláveis, layout 1 coluna no celular.
- **Estados vazios honestos:** nunca `Infinity`/`NaN`/gráfico quebrado (a imagem 15 mostra `Infinity`); cada tela sem dados explica o próximo passo.

#### 3. Mapa das telas de referência → telas deste sistema

| Referência | Tela nova (o que fica / muda) |
|---|---|
| **Dashboard** (1–2) | Aviso "Seu acesso expira em N dias" + **Renovar** (só revendedor); saudação; **Total / Inadimplentes / Ativos / Expiram hoje**; **Resumo Financeiro** (Recebido, Despesas, Lucro Real, A Receber, ocultar valores); Estatísticas e **Transações**; **Relatórios de Ganhos** (Pedidos/Receita/Ganhos por dia); feed de **renovações**. Bloco **Plataforma** só para o Super Admin. Sai o cartão "Suporte & Comunidade" (não pedido). |
| **Clientes** (3–4, 16) | Tabela: ID, Cliente, WhatsApp, Vencimento (com selo *vencido/hoje/em N dias*), Notificações, Plano, Valor, Notas, **Ações: Enviar mensagem ▸ / Renovar / Editar / Excluir**. Filtro por vencimento, busca, selo **Limite de clientes** (uso/limite), Importar/Exportar CSV, excluir selecionados, salvar colunas visíveis. Modal só com o essencial; **busca de cliente existente** mantida. Sem código de acesso, sem URL de login, sem IPTV. |
| **WhatsApp / Conexões** (5, 10) | Número, status, **chave Ativar/Desativar**, QR de pareamento (só o dono), **aviso de risco com ciência** (quando o provedor tem risco de banimento), "Enviar teste", e a **Caixa de simulação**. |
| **Planos** (6, 11) | Nome, Preço, Duração, Dias totais, **Clientes, Receita**, Imagem do plano, Ações. |
| **Templates** (7, 12) | Nome, Finalidade, Plano (opcional), Imagem, Conteúdo (prévia); **15 padrões semeados** (cobrança manual, 7/5/3/2/1 dias antes e depois, vencimento hoje, pagamento confirmado); formato de data configurável; variáveis `{nome} {plano} {data} {valor} {dias_restantes} {link_pagamento} {empresa}`. |
| **Configurações** (8, 13) | Empresa, WhatsApp da empresa, logos claro/escuro e favicon; **Pagamento** (credencial da API do banco no cofre, chave Pix manual, método **Automático/Manual**, URL do webhook); **Evolution** (URL/chave no cofre). Campos de segredo: em branco = manter; nunca devolvidos. Sem "Saldo de Indicações", "Qpanel" e "ipinfo" nesta fase. |
| **Notificações** | Sino com não lidas + tela; texto de renovação com **dia da semana, data, hora (SP)** e **antecipada / no vencimento / em atraso**. |
| **Cobranças** (menu) | Lista de cobranças: pendentes, pagas, expiradas, em revisão; filtros; ação "Reenviar link". |
| **Despesas** | Lançamento mínimo (descrição, valor, data, categoria) que alimenta o Resumo Financeiro. |
| **Revendedores** *(só Super Admin)* | Usuários do sistema: nome, WhatsApp de contato, plano do SaaS, valor, **vencimento**, **situação** (Ativo/Pendente/Temporário/Desativado), `5 / 10 em uso`, checklist WhatsApp/pagamento. Ações: ativar/editar manualmente (quem pagou direto com você), com motivo e auditoria. **Nunca** mostra clientes, planos, mensagens ou chaves deles. |

---

#### 4. Painel unificado do Super Admin: arquitetura e segurança

**Como funciona sem quebrar as barreiras.** O seu "negócio" é uma **conta de comprador normal** (a conta de uso próprio) no `privado.db`. O Super Admin entra pelo caminho restrito (senha + 2FA); **no mesmo passo** o front pede o bilhete da ponte e abre a sessão dessa conta, e o shell mostra **tudo junto**:

- **Principal:** Dashboard, Clientes, Cobranças, Despesas, WhatsApp, Notificações, Planos, Templates, Configurações (falam com a `api-app`, só da sua conta).
- **Plataforma** *(só aparece para o Super Admin)*: Revendedores, Planos do sistema, Segurança da conta (falam com a `api-adm`, só metadados e números).

**Garantias mantidas (testadas):**
1. As telas de **Plataforma** nunca recebem dados de comprador (a API não os tem). O isolamento gerado (T14) é estendido às novas rotas.
2. O **código** das telas exclusivas do Super Admin vai num *chunk* separado, baixado só no caminho restrito; o bundle dos compradores continua sem caminho nem texto delas (teste de build).
3. O **login do Super Admin já conta como confirmação de identidade** (senha + 2FA acabaram de ser usados): a ponte funciona de imediato, sem pedir outro código.
4. **Sessão da ponte alinhada à do Super Admin:** 2 h no máximo e 20 min sem uso (a sessão normal de comprador dura 12 h); **sair** encerra as duas; se a do Super Admin cair, a do app cai junto. Nova coluna `origem` na sessão do app.
5. **A conta de uso próprio não tem senha de login** (`npm run conta:uso-proprio -- --criar` cria o administrador com hash inutilizável): só se entra nela pela ponte. Não existe segundo ponto de ataque.
6. Os **revendedores** usam o mesmo shell, **sem** a seção Plataforma (o servidor, não o front, é quem recusa).

#### 5. Envio manual de mensagem e automação

**Botão "Enviar mensagem" (Clientes):** abre um modal com a **mensagem já escolhida** (resolução plano + finalidade → finalidade da conta → padrão; variáveis preenchidas com os dados do cliente: nome, plano, valor, vencimento, dias restantes, link), **prévia** (texto + imagem do plano), campo para **editar o texto**, aviso se `notificações = Não` (pede confirmação) e botão Enviar.
- **Servidor:** `POST /api/clientes/:id/mensagens/previa` e `POST /api/clientes/:id/mensagens`. O destino **sempre** vem do cadastro do cliente (nenhuma rota aceita número livre); o envio passa pela **mesma fila e as mesmas guardas** do automático (chave ligada, conexão, ciência vigente, opt-out, assinatura ativa, cadência); guarda só o `hash` do texto.
- **Modo Simulação** (`MockProvider`): enquanto não há Evolution, as mensagens "saem" para a **Caixa de simulação** (tela do WhatsApp) com texto, imagem e link: você testa tudo sem risco para o seu número.

**Motor de automação:** o `worker` roda a régua (T35) a cada minuto de forma **idempotente** (`UNIQUE(cobranca_id, tipo)`), grava um **heartbeat** (`automacao_status`: última execução, próximas, erros) e é **reiniciado sozinho** se cair (supervisor no `dev:tudo`; em produção, o gerenciador de processos). A tela mostra "Automação ativa · última verificação há 2 min", **Simular régua agora** (mostra o que seria enviado, sem enviar) e **Executar agora** (envia de verdade, respeitando as guardas). Chave desligada = zero envios, inclusive da fila pendente.

---

#### 6. Nova ordem de execução (UI primeiro)

Já feitas: T1–T14. Tarefas abaixo mantêm a numeração do `todo.md`; as **novas** têm letra.

##### Fase U — Painel unificado e telas (nova ordem)
- **T23 · Design system + shell** (M): tokens, tema claro/escuro, `Shell`, `DataTable`, `Modal`, `StatCard`, `Toast`, roteamento por caminho (History API), desmembrar `Home.jsx` em telas. *Aceite:* telas atuais (clientes, produtos) migradas **sem perder função**; contraste ≥ 4,5:1 nos dois temas (teste); navegação por teclado; mobile com drawer; lint/build limpos. *Dependências:* T14.
- **T23b · Painel unificado do Super Admin** (M): login restrito → ponte automática → shell com seção Plataforma; sessão da ponte (2 h/20 min, coluna `origem`); sair encerra as duas; `conta:uso-proprio --criar`; remover "Meu ambiente". *Aceite:* um login abre tudo; revendedor **não** vê Plataforma e as rotas dela dão 401/404; bundle dos compradores sem menção; teste de cair/expirar em conjunto. *Dependências:* T23, T14.
- **★ Revisão visual 1 (com você):** shell + telas atuais nos dois temas e no celular, antes de continuar.
- **T16 · Cofre write-only + `audit_log` (antecipada)** (M): necessária para Configurações. *Aceite:* nenhuma rota/log/exportação devolve segredo; `api-adm` sem a chave.
- **T24 · Dashboard** (M): `metricas` com **uma definição por métrica** (fuso SP), Despesas mínimas, gráficos SVG, estados vazios sem `Infinity`/NaN; bloco Plataforma (Super Admin). *Aceite:* base semeada confere com os números esperados; testes de fronteira de data.
- **T25 · Clientes completo** (M): colunas, filtros, busca, modal essencial, limite, import/export CSV seguro (≤ 500, proteção a fórmula), excluir selecionados; **teste de que não existe rota de login do cliente final**.
- **T26 · Planos com imagem** (M): CRUD + clientes/receita por plano; upload seguro (PNG/JPEG/WebP por conteúdo, limites, **recodificação**, nome aleatório, nunca URL pública).
- **T27 · Templates** (M): 15 padrões semeados, resolução plano → conta → padrão, `com_imagem`, limite de caracteres no pior caso (≤ 1024 com imagem, ≤ 4096 sem), prévia, formato de data.
- **T28 · Configurações** (M): empresa, logos/favicon (mesmo upload seguro), formato de data, pagamento e Evolution via cofre (em branco = manter), URL do webhook, status das integrações.
- **T29 · Notificações** (M): estruturadas, sino, texto com dia da semana/data/hora SP e tipo antecipada/no vencimento/em atraso.
- **T29b · Cobranças (lista)** (S): pendentes/pagas/expiradas/revisão, filtros, "Reenviar link".
- **T34 · WhatsApp: conexões, chave, aviso de risco, Mock + Caixa de simulação** (M).
- **T35a · Envio manual com mensagem pré-selecionada** (M) e **T35b · Régua automática + status da automação** (M): outbox, worker, sete guardas, heartbeat, "Simular régua agora".
- **★ Revisão visual e funcional 2 (com você):** dashboard, clientes, envio manual e simulação ponta a ponta.
- **T18 · Limite atômico + `uso_conta`/`status_servicos`** → **T19 · Revendedores (lista e situação)** → **T20 · Ativação/edição manual (venda direta)** (M cada).

##### Fase V — Venda automática do SaaS e pagamentos
T15 (planos do sistema + vitrine pública), T17 (checkout → pendente → ativo com `FakeBankProvider`), T21 (templates gerais do sistema), T22 (renovação logado), **Checkpoint C**; depois a **Fase 5** (bloqueada pela documentação do banco: T30–T33, página `/p/:token`, baixa única, notificação) e o resto da **Fase 6** (T36 anti-banimento, T37 Evolution real, T38 API oficial), **Fase 7** IPTV (adiada), **Fase 8** lançamento (T41–T42).

**Checkpoints:** além dos já definidos (C–G), **Checkpoint U** após T29b e após T35b: testes, lint, build, `npm audit`, mutação nos controles novos, sondagem adversarial das rotas novas, grep de dados sensíveis em logs e bytes, e **sua aprovação visual**.

---

#### 7. Arquivos e reaproveitamento

- **Front:** novos `src/ui/*` (design system), `src/painel/*` (telas compartilhadas por revendedores e Super Admin), `src/gestao/*` (chunk só do Super Admin: Revendedores, Segurança); `Home.jsx` (1090 linhas) é desmembrado; reaproveitar `src/api.js`, `src/lib/datas.js`, `src/lib/dinheiro.js` e o roteador por caminho de `src/main.jsx`.
- **Servidor:** reaproveitar `lib/ponte.js` + `routes/ponte.js` (T14), `sessao.js` (sessão do app; ganha `origem`/TTL), `lib/contas.js`, `lib/uso-proprio.js` (ganha `--criar`), `routes/clientes.js`/`produtos.js`, `lib/protecao-dados.js`, `lib/plataforma.js`, `worker.js` + `jobs/`, `rotas-util.js` e `isolamento.test.js` (estender a cada rota nova), `seguranca.js`.
- **Novos no servidor:** `services/metricas.js`, `lib/imagem.js`, `lib/templates.js`, `lib/csv.js`, `lib/whatsapp/{provider,mock}.js`, `services/{regua,envio}.js`, `routes/{dashboard,despesas,templates,config,notificacoes,whatsapp,cobrancas}.js`.

#### 8. Verificação (por tarefa e por checkpoint)

- **Por tarefa:** teste vermelho → verde, suíte completa, lint, build, `npm audit`; **conferência no navegador** (com capturas nos dois temas e no celular) e comparação com a referência.
- **Visual:** teste de contraste, e a sua revisão nos marcos ★.
- **Isolamento:** `isolamento.test.js` estendido (toda rota nova entra sozinha); bundle dos compradores sem texto/caminho do Super Admin; revendedor sem seção Plataforma (servidor recusa).
- **Mutação** nos controles novos (sessão da ponte, guardas do envio, resolução de template, upload, cofre).
- **Sondagem adversarial** em modo produção: envio manual (destino livre, XSS no template, texto gigante, `notificações=Não`), upload malicioso (SVG, polyglot), CSV com fórmula, rotas de configuração (segredo nunca devolvido).
- **Ponta a ponta com a simulação:** cadastrar cliente → vencer → régua cria cobrança → mensagem na Caixa → (com `FakeBankProvider`) pagar → renovação → notificação.

#### 9. Decisões em aberto (padrão assumido) e o que preciso que você envie

**Padrões assumidos:** Campanhas, Indicações, Tutoriais e Servidores/IPTV fora desta fase; envio manual com `notificações = Não` pede confirmação; **pagamento em atraso**: novo vencimento conta a partir do dia do pagamento; formato de data por presets; Evolution com credencial por instância no cofre (ou Evolution próprio do comprador).

**Preciso que você envie, quando puder:**
1. **Documentação da API do banco** (destrava a Fase 5): autenticação, cobrança Pix, QR/Copia e Cola, webhook, sandbox.
2. **Evolution:** versão, onde roda e a decisão sobre a credencial (por instância ou o comprador traz o dele).
3. **Marca:** nome do produto, logo (claro/escuro), favicon, planos e preços do SaaS, textos da vitrine e dos templates padrão.
4. **Domínio e hospedagem** (para HTTPS e a página de pagamento em host dedicado).
5. Confirmação de que os serviços revendidos são **licenciados** (gateways e a Meta bloqueiam contas ligadas a conteúdo não licenciado).
6. Documentação do FPanel/Qpanel só quando for à Fase 7.

#### 10. Saída ao aprovar

Atualizar **em lugar** `tasks/plan.md` (acrescentar este v6) e `tasks/todo.md` (reordenar a Fase U, inserir T23b, T29b, T35a/T35b e as duas revisões ★, marcar a antecipação da T16) e começar pela **T23**. Nenhum código antes da aprovação.

---

## Atualização v7 (vigente): contratações individuais (serviços por cliente), vencimentos personalizados e isolamento entre empresas

> Esta seção **prevalece** sobre o v5/v6 no que tocar em vencimento, renovação, cobrança, régua e métricas. Origem: módulo obrigatório pedido em 25/11/2026. **Não é opcional nem "mais uma tela"**: ele muda o modelo de dados central, e por isso entra **antes** de Templates, Cobranças, Envio e Pagamentos, que passam a se apoiar nele.

### 1. O problema em uma frase

Hoje **o cliente tem 1 plano e 1 vencimento** (`clientes.produto_id`, `clientes.vencimento`) e a renovação soma os dias do plano. O pedido é: **o plano é só um modelo; cada serviço contratado por um cliente tem as suas próprias regras** (valor, início, primeiro vencimento, recorrência, validade, avisos), e o mesmo cliente pode ter **vários serviços**.

### 2. Modelo de dados (decisão central)

```
empresa (owner_id)  ──<  cliente (pessoa)  ──<  contratacao (serviço do cliente)  ──<  cobranca (1 por ciclo)  ──<  pagamento/evento
                  └──<  produto (plano = MODELO; só preenche os padrões da contratação)
```

- **Empresa**: já existe (`owner_id` = conta). Toda tabela filtra por ela; todo id é gerado pelo servidor.
- **Cliente** = a pessoa daquela empresa (nome, WhatsApp cifrado, notificações, notas). **Nome e WhatsApp nunca são chave**: dois clientes com o mesmo nome/número, na mesma empresa ou em empresas diferentes, são registros separados. Possível duplicado na mesma empresa gera **aviso para conferência** (nunca mescla, nunca bloqueia).
- **Contratação** (`contratacoes`, nova): `owner_id`, `cliente_id`, `produto_id` (opcional, só origem), `nome_servico`, `valor_centavos`, **`inicio`**, **`validade_inicio`**, **`primeiro_vencimento`**, `proximo_vencimento` (a data que manda na cobrança e na régua), `modalidade` (`DATA_FIXA_MENSAL` · `INTERVALO_DIAS` · `INTERVALO_MESES` · `UNICA` · `PERSONALIZADA`), `dia_fixo` / `intervalo`, `validade_dias`, `periodo_inicial` (`INTEGRAL` · `PROPORCIONAL` · `CORTESIA`) + `valor_primeiro_centavos`, avisos (`antes: [7,3,1]`, `no_vencimento`, `apos: [1,3,7]`), `status` (`AGENDADA` · `ATIVA` · `SUSPENSA` · `CANCELADA` · `ENCERRADA`), `versao` (compare-and-swap).
- **Histórico** (`contratacao_historico`, **append-only por gatilho**): quem, quando, campo, antes, depois, escopo (`PROXIMA` | `FUTURAS`), motivo. Nada é sobrescrito sem rastro.
- **Cobrança**: ganha `contratacao_id`, `periodo_inicio`, `periodo_fim`, `ciclo`. **`UNIQUE(contratacao_id, vencimento_ref)` para cobranças vivas** = impossível duplicar a cobrança de um ciclo. Cobrança **PAGA é imutável** (gatilhos recusam alterar valor/vencimento/vínculo e recusam apagar).
- **Os 3 campos separados** (como você pediu): `inicio` (começa a usar) ≠ `primeiro_vencimento` (primeiro pagamento) ≠ `proximo_vencimento` (a próxima data após cada baixa). **Validade ≠ intervalo entre vencimentos**: `validade_dias` diz até quando o acesso vale depois de pago; a recorrência diz quando cobrar de novo. São campos independentes.
- **Plano-modelo** (`produtos`): ganha só os **padrões** (modalidade, dia/intervalo, validade, avisos). Mudar o plano **nunca** altera contratações existentes; mudar a contratação **nunca** altera o plano nem os outros clientes.
- **Legado**: cada cliente atual com plano vira 1 contratação (`INTERVALO_DIAS` pela validade do plano, `proximo_vencimento` = vencimento atual), em migração testada (nenhum vencimento muda). `clientes.vencimento` vira **cache derivado** (o menor `proximo_vencimento` entre as ativas) para as telas antigas não quebrarem durante a transição.

### 3. Motor de recorrência (puro, testável, sem banco)

`lib/recorrencia.js` calcula `proximoVencimento(regra, ancora)` só com datas de calendário (`YYYY-MM-DD`), no **fuso da empresa** (novo campo; padrão São Paulo; validado por `Intl`):

| Modalidade | Regra | Cuidado testado |
|---|---|---|
| Mensal por data fixa (dia D) | mesmo dia todo mês | **dia 29/30/31 vira o último dia do mês curto** e **volta ao dia D** no mês seguinte (a âncora é o dia D, não a data anterior): 31/01 → 28/02 → 31/03 |
| A cada N dias | data + N | N = 1…365; atravessa mês/ano/bissexto |
| A cada M meses | mesmo dia, M meses depois, com o mesmo ajuste de fim de mês | 30/11 + 3 → 28/02 (ou 29) |
| Pagamento único | sem próximo; ao pagar → `ENCERRADA` | não gera ciclo 2 |
| Personalizada | **você informa a próxima data a cada ciclo** (ou uma lista de datas) | nunca inventa data |

Regras de ciclo (decisões assumidas; ver perguntas no fim):
- **Nada de cobrança imediata** se `primeiro_vencimento` está no futuro: sem cobrança até lá (o caso Cláudia: início 01/12, primeiro vencimento 10/12 → cobrança só em 10/12, depois todo dia 10).
- **Período inicial**: `INTEGRAL` cobra o valor cheio; `PROPORCIONAL` cobra `valor_primeiro_centavos` (sugerido: valor × dias do 1º período ÷ dias do ciclo, você pode editar); `CORTESIA` não gera cobrança, o 1º período fica **registrado como cortesia** e **não é cobrado de novo**; o ciclo seguinte segue a recorrência.
- **Após pagar**: o próximo vencimento sai da **recorrência ancorada na data prevista** (calendário estável: pagar adiantado não "perde" dias e pagar atrasado não desloca o dia fixo). Para **intervalo de dias**, quem paga **atrasado** recomeça a contagem do dia do pagamento (regra que já usamos hoje). Configurável por contratação (`politica_atraso`).
- **Quando a cobrança nasce**: na data do **primeiro aviso** (ou no vencimento, se não há aviso antes), de forma idempotente. Nunca no cadastro.

### 4. Alterações com escopo (o que acontece ao editar)

Editar valor, duração, recorrência, data de início, próximo vencimento ou regra de renovação pergunta: **"só na próxima cobrança" ou "nesta e nas futuras"**.
- **Só na próxima** → grava um *ajuste pontual* (consumido na próxima cobrança); a regra da contratação não muda.
- **Futuras** → altera a contratação (com `versao` + histórico).
- **Cobrança pendente do ciclo**: sem tentativa de pagamento (sem `txid`) → atualizada com histórico; **com** tentativa de pagamento → **cancelada como `SUBSTITUIDA`** e uma nova nasce no lugar, **sem duplicar** (índice único) e **sem apagar nada**.
- **Suspender** (para de cobrar e de avisar), **reativar** (pede o novo próximo vencimento, sugerido = hoje ou o antigo, o que for maior), **cancelar**. Toda transição com compare-and-swap e histórico; **suspensa/cancelada nunca gera cobrança nem aviso**.
- **Reprogramação dos avisos**: a régua **recalcula a partir do estado** (não guarda fila antiga). A chave do aviso é `(contratacao, vencimento_ref, tipo)`: mudou o vencimento → chave nova; os avisos do vencimento antigo são cancelados; cobrança **paga cancela todos os avisos pendentes dela**.

### 5. Isolamento e pagamento (empresa × empresa)

- Cada cobrança carrega `owner_id` + `cliente_id` + `contratacao_id` + o id da transação do banco. A baixa **só** atualiza a contratação ligada àquela cobrança, em **uma transação**: evento único → cobrança `PAGA` → compare-and-swap na contratação (`proximo_vencimento` ainda é o da cobrança) → próximo ciclo → notificação. **Valor pago ≠ valor do snapshot → `REVISAO_MANUAL`**, nunca renova. Webhook repetido não renova de novo (`UNIQUE` do evento e de `renovacoes(cobranca_id)`).
- **Link individual** `/p/:token`: token aleatório de 256 bits (só o hash fica no banco), amarrado a **uma** cobrança; a página mostra só empresa, serviço, valor, vencimento e primeiro nome. Trocar o endereço não leva a outro cliente nem a outra empresa (resposta neutra).
- **Cada empresa recebe na sua conta**: credencial de pagamento no cofre **da própria empresa**; o `txid` roteia para a cobrança certa; preços, templates, recorrências e datas são por empresa por construção.
- **Mensagens**: o nome da empresa vai **sempre** na mensagem (a validação do template exige `{empresa}` ou injeta o cabeçalho), então o cliente que recebe cobranças de duas empresas no mesmo WhatsApp vê claramente quem cobra.
- Teste dedicado (S7): mesma pessoa (mesmo nome **e** mesmo WhatsApp) em duas empresas; nenhuma vê nada da outra; acesso por id de outra empresa devolve 404; links cruzados falham.

### 6. Reflexos nas tarefas que já existiam

| Tarefa | O que muda |
|---|---|
| T24 Dashboard | métricas passam a contar **contratações**: Ativos/Inadimplentes/Expiram hoje por cliente (o pior serviço manda); A receber = valor das contratações com vencimento no mês; "sem serviço" aparece à parte |
| T25 Clientes | cadastro rápido (cliente + plano) **cria a 1ª contratação** com os padrões do plano; duplicado vira **aviso** (não bloqueio); CSV segue 1 linha por cliente+plano |
| T26 Planos | plano ganha os padrões de recorrência/validade/avisos (modelo) |
| T27 Templates | variáveis novas `{servico}`, `{empresa}`; `{empresa}` obrigatório |
| T29b Cobranças | lista por serviço e ciclo; "Reenviar link" |
| T32a/b/c | token por cobrança; baixa avança **a contratação**; valor conferido |
| T35a/b | envio manual **por serviço**; régua **por contratação** com a chave de aviso acima |
| T33 Fraude | acrescenta: baixa de cobrança já substituída, valor divergente, token de outra empresa |

### 7. Novas tarefas (Fase S, **antes da T27**)

Detalhe e critérios em `tasks/todo.md`. Ordem: **S1 → S2 → S3 → S4 → ★Checkpoint S → S5a → S5b → S6 → S7**.

- **S1** Motor de recorrência + fuso da empresa (puro).
- **S2** Modelo de dados: contratações, histórico, vínculo da cobrança, gatilhos e migração do legado.
- **S3** API: criar/pré-visualizar/listar contratações (primeiro vencimento personalizado, período inicial, sem cobrança imediata).
- **S4** API: alterar com escopo, suspender, reativar, cancelar, cobrança pendente sem duplicar.
- **S5a** Tela "Serviços do cliente" + **Adicionar serviço** (tela completa com **prévia dos próximos vencimentos**). **S5b** Editar com pergunta de escopo, suspender/reativar/cancelar, histórico.
- **S6** Reflexos: renovar manual, métricas/dashboard, CSV, plano-modelo, aviso de duplicado.
- **S7** Isolamento entre empresas e testes de identificadores (mesmo nome/número).

**Fixtures de aceite (os seus exemplos viram testes de ouro):** Cláudia/Yoga (início 01/12/2026, 1º vencimento 10/12, todo dia 10, sem cobrança em 01/12) e os clientes A–E (dia 10 · 1º vencimento 15/12 e depois dia 15 · a cada 30 dias · a cada 15 dias · a cada 3 meses).

### 8. Checkpoint S (parada para você ver)

Testes, lint, build, mutação nos controles novos (âncora do dia fixo, índice único do ciclo, imutabilidade da PAGA, CAS da baixa), sondagem adversarial (IDOR entre empresas, token cruzado, alteração concorrente), e **demo no navegador** com os cenários acima. Só depois seguem T27 em diante.

### 9. Perguntas em aberto (padrão assumido se você não responder)

1. **Pagou atrasado:** dia fixo mantém o calendário (ex.: sempre dia 10); intervalo de dias recomeça no dia do pagamento. *(padrão)*
2. **"Personalizada":** você informa a próxima data a cada ciclo (ou uma lista de datas). *(padrão; "a cada X semanas" já é "a cada 7×X dias")*
3. **Reativar após suspensão:** pede a nova data do próximo vencimento (sugerida = hoje ou a antiga). *(padrão)*
4. **Fuso:** um fuso por empresa, padrão São Paulo, editável em Configurações (T28).
5. **Limite de avisos por ciclo:** até 12 mensagens por contratação por ciclo (proteção contra spam/banimento).

---

## 1. Resumo direto: o que é bloqueado e o que fica visível para o Super ADM

**Bloqueado (não existe rota, tabela nem chave para o Super ADM):**
- **Clientes finais** dos compradores: lista, nomes, dados e **números de WhatsApp**.
- **Serviços e operação** do comprador: planos/produtos, cadastros, cobranças, pagamentos dos clientes finais, despesas, notificações do painel dele, dados de acesso de streaming e **templates personalizados** dele.
- **WhatsApp do comprador:** **QR de pareamento**, sessão/instância conectada, estado detalhado, fila e **mensagens (ler ou enviar)**; nenhuma interação com a integração dele.
- **Credenciais:** tokens/chaves da **API de pagamento** e credenciais de WhatsApp/painel do comprador: nem ver, nem decifrar, nem **usar**.
- **Exportações e cópias** de dados privados de comprador.

**Visível e gerenciável (somente metadados e agregados):**
- Do **próprio comprador (assinante):** nome, **WhatsApp de contato dele**, e-mail, plano contratado no SaaS, valor, duração, **vencimento** e **status** (*Ativo*, *Pendente*, *Temporário*, *Desativado*).
- **Contadores e booleanos:** `5 / 10 em uso`; `WhatsApp: Conectado/Desconectado`; `API de Pagamento: Configurada/Pendente`. Nunca token, QR nem lista de destinatários.
- **Faturamento e assinaturas** da plataforma; **templates gerais do sistema** (criar, ver, editar: régua, `{nome}`, `{plano}`, `{data}`…); e o **seu ambiente de uso próprio** (seus clientes, templates e dados, como qualquer ADM).

---

## 2. Matriz de permissões (RBAC) com as proibições explícitas

Legenda: ✅ permitido · ⛔ **bloqueado em API + banco + chave** · ➖ não se aplica. "Dono" = o próprio ADM na sua conta.

| Recurso | Super ADM | ADM (dono da conta) | Operador | Cliente final |
|---|---|---|---|---|
| Dados do comprador como assinante (nome, WhatsApp de contato, plano SaaS, valor, vencimento, status) | ✅ ver/editar (motivo + auditoria) | ✅ ver os seus | ➖ | ➖ |
| Uso × limite, checklist booleano de serviços | ✅ só leitura | ✅ os seus | ➖ | ➖ |
| Faturamento e pagamentos da plataforma | ✅ | ⛔ | ⛔ | ⛔ |
| Planos do sistema e templates gerais | ✅ criar/editar | ✅ só lê o que recebeu por semente | ⛔ | ⛔ |
| **Clientes finais** (lista, nome, WhatsApp, dados) | ⛔ | ✅ | leitura/renovar | só o próprio link |
| **Planos/produtos/serviços do comprador**, cobranças, despesas | ⛔ | ✅ | leitura | ⛔ |
| Templates personalizados do comprador | ⛔ | ✅ | ⛔ | ⛔ |
| **WhatsApp do comprador:** QR, sessão/instância, mensagens, fila | ⛔ | ✅ (só ele vê o QR) | ⛔ | ⛔ |
| **Credenciais** (API de pagamento, WhatsApp, painel IPTV) | ⛔ (ver/decifrar/usar) | só **substituir/revogar/testar** (nunca ler) | ⛔ | ⛔ |
| Seu **ambiente de uso próprio** | ✅ (como ADM, só da conta dele) | ➖ | ➖ | ➖ |
| Equipe, configurações da conta | ⛔ (de outros) | ✅ | ⛔ | ⛔ |

**Nível de API:** o Super ADM tem uma **lista fechada** de rotas (`/api/adm/*`) num processo próprio: não existe rota para clientes, produtos, cobranças, WhatsApp, credenciais nem templates de comprador. O teste `rotas.test.js` ganha a matriz do Super ADM e **falha** se aparecer rota nova sem política ou qualquer campo proibido numa resposta.

## 3. Barreiras técnicas (6 camadas; cada uma sozinha já bloqueia)

1. **Bancos fisicamente separados.** Três arquivos SQLite:
   - **`adm.db`**: segurança do Super ADM (senha, TOTP, chaves de resgate, sessões, eventos). Só o processo `api-adm` abre.
   - **`plataforma.db`**: `contas` (metadados), `assinaturas`, `planos_acesso`, `pedidos_assinatura`, `pagamentos_plataforma`, `templates_sistema`, `uso_conta`, `status_servicos`, `convites`, `audit_log`. `api-adm` lê e escreve; o serviço de cobrança e o publicador de métricas escrevem só o necessário.
   - **`privado.db`**: tudo do comprador: usuários/sessões dele, clientes, produtos, cobranças, templates, WhatsApp (conexões, outbox, eventos), notificações, despesas, **cofre de credenciais**. **O processo do Super ADM não recebe esse arquivo** (nem caminho, nem permissão de sistema, nem volume montado).
   *Efeito:* `SELECT * FROM clientes` na conexão do Super ADM responde `no such table`. Consulta administrativa direta **não tem onde bater**. Teste automático abre a conexão do Super ADM e tenta cada tabela privada.
2. **Processos separados.** `api-adm` (Super ADM) · `api-app` (compradores, vitrine, checkout, webhooks) · `worker` (régua, WhatsApp, reconciliação). Mesmo código, entradas e variáveis de ambiente diferentes.
3. **Segredos separados.** `CHAVE_COFRE` e `CHAVE_DADOS` (decifram credenciais e contatos) existem **só** em `api-app`/`worker`; `CHAVE_ADM` (TOTP/e-mail do Super ADM) só em `api-adm`. Mesmo vazando bytes do banco ou com falha de injeção no Super ADM, nada de comprador é decifrável ali.
4. **Cofre sem leitura.** API estreita `usar(conta, tipo, fn)` dentro do `worker`/`api-app`; nenhuma função devolve o segredo; só substituir/revogar/testar.
5. **Métricas só como números.** O publicador escreve em `plataforma.db` apenas inteiros e booleanos (`clientes_em_uso`, `limite`, `whatsapp_conectado`, `pagamento_configurado`); teste do esquema garante que essas tabelas **não têm coluna de texto livre**. O limite real é imposto no `privado.db` (fonte da verdade); o contador do Super ADM é só exibição, reconciliado por job.
6. **PostgreSQL no lançamento:** esquemas `plataforma`/`privado`, papéis (`role_adm` **sem nenhum privilégio** no esquema `privado`), RLS por `conta_id`, teste de `permission denied`.

**WhatsApp do comprador, em detalhe.** Cada conta tem credencial **própria da instância** no cofre; o QR de pareamento sai só por rota autenticada **daquela conta**, direto da instância para a tela, sem gravar nem logar, e expira. O processo `api-adm` **não contém** cliente nem chave do Evolution. A chave global do Evolution (se houver servidor gerenciado) fica só no módulo de provisionamento do `worker`, nunca em rota do Super ADM; alternativa que elimina esse acesso: **o comprador traz o próprio Evolution** (URL + chave no cofre, com proteção anti-SSRF). **Envio cruzado impossível:** `mensagens_outbox.conta_id` precisa ser igual ao `conta_id` da conexão (restrição no banco + checagem no worker); avisos de assinatura aos compradores saem pela conexão **do próprio Super ADM**, usando o contato do comprador (dado de plataforma), nunca pela conexão dele.

**Ambiente de uso próprio.** O Super ADM autentica em `api-adm` (2FA) e entra em "Meu ambiente" por uma **ponte de identidade**: bilhete assinado, **uso único, 60 s**, que `api-app` só aceita se `conta_id` for a conta marcada `uso_proprio` (a dele). Esse bilhete **não serve** para nenhuma outra conta.

**Limite honesto:** quem tem acesso de administrador ao servidor/infraestrutura (root, volumes, ambiente) alcança arquivos e chaves de **todos** os processos. A barreira acima vale no nível de **aplicação, banco e chaves**; para fechar também a infraestrutura, usar hosts/volumes separados e KMS/HSM com papéis distintos (tarefa de lançamento).

---

## 3A. Fluxo do cliente final (sem login, sem site, só WhatsApp + link)

**Regra:** o cliente final **não tem conta, login, portal nem navegação**. Não existe rota de login para ele (teste garante). Toda interação é a **mensagem de WhatsApp** e a **página de pagamento** `/p/:token`. (Some, portanto, o "código de acesso" e a "URL de login do cliente" das telas de referência, e a antiga T41.)

**Ponta a ponta**
1. **Régua (worker, horário de São Paulo):** para cada cliente com `notificações=Sim`, conta ativa, WhatsApp ligado e conectado, calcula a etapa (−3, 0, +2 dias…) e cria, se ainda não existir, a **cobrança** com **snapshot** (valor, plano, `vencimento_ref`) e um **token de 256 bits** (hash para busca + versão cifrada para montar o link) com `expira_em`.
2. **Enfileira** em `mensagens_outbox` com `UNIQUE(cobranca_id, tipo)` (sem disparo duplicado).
3. **Escolhe o template:** (plano + finalidade) → (finalidade da conta) → padrão semeado pelo sistema. Renderiza **no envio** com allowlist `{nome} {plano} {data} {valor} {dias_restantes} {link_pagamento} {empresa}`; `{data}` no formato da conta, `{valor}` em R$.
4. **Sete guardas no instante do envio** e então envia a **imagem do plano com o texto como legenda** (≤ 1024 caracteres) ou só texto (≤ 4096), sempre com o link. Imagem ausente ou recusada pelo provedor → cai para **texto**, registrado (a cobrança nunca deixa de sair por causa da foto).
5. O cliente toca no link → **`GET /p/:token`**: página isolada com empresa, plano, valor, vencimento e status.
6. **"Pagar com Pix"** → `POST /p/:token/pix`: o servidor valida token/estado, **reaproveita** a cobrança Pix ativa ou cria uma no banco com a **credencial do ADM (cofre)** e o **valor do snapshot**; devolve QR + Copia e Cola + expiração. A página consulta `GET /p/:token/status` (só o estado) até confirmar; **ela nunca marca nada como pago**.
7. O banco chama o **webhook** (assinatura/autenticidade, janela de tempo, **confirmação do status na API do banco**, conferência de valor, `txid` e destino).
8. **Uma única transação** (`privado.db`): evento `UNIQUE(provider,txid,tipo)` → cobrança `PAGA` → **renovação por compare-and-swap** no vencimento → linha em `renovacoes` com `UNIQUE(cobranca_id)` → **notificação estruturada** → **confirmação** enfileirada (`UNIQUE(cobranca_id,'confirmacao')`).
9. O worker envia ao cliente a **mensagem de confirmação** (se o WhatsApp estiver ligado e passar nas guardas; a notificação do painel sai de qualquer forma).
10. O painel do **ADM** (ou do **Super ADM**, no uso próprio) mostra **"O cliente renovou"**.
11. **Falhas:** valor divergente → `REVISAO_MANUAL` + alerta; pagamento duplicado ou sem renovação possível (já renovado) → alerta para o ADM decidir/estornar; pagamento depois de expirar o link → aceito e sinalizado `pago_apos_expirar`; webhook perdido → reconciliação.

**Notificação de renovação (conteúdo obrigatório, gerado a partir de dados estruturados)**
- **Quem e o quê:** cliente + plano renovado (nome do plano no momento do pagamento).
- **Quando (exato):** **dia da semana, data e hora** do pagamento, em `America/Sao_Paulo`, a partir do **horário informado pelo banco** (se faltar, o do servidor).
- **Enquadramento:** compara a **data do pagamento em SP** com o `vencimento_ref` → **ANTECIPADA** (antes), **NO_VENCIMENTO** (mesmo dia) ou **EM_ATRASO** (depois), com `dias_diferenca`.
- **Novo vencimento** e valor pago. Exemplo: *"O cliente Carlos renovou o plano academia. Pago na sexta-feira, 20/11/2026 às 14:32 (antecipado em 3 dias). Novo vencimento: 20/12/2026."*
- Regra de cálculo do novo vencimento (como hoje): antecipado/no dia continua do vencimento atual, em atraso recomeça do dia do pagamento (decisão §10).

**Página de pagamento isolada (superfície pública mínima)**
- **Host dedicado** (ex.: `pague.<domínio>`) com proxy que só encaminha `/p/*` e `/webhooks/*`; **bundle próprio**, sem menus, sem links para painel ou rotas internas, sem scripts nem fontes de terceiros, **sem cookies**.
- Cabeçalhos: CSP restrita (`default-src 'none'`; só o necessário de `self`), `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Frame-Options: DENY`, `noindex`.
- Mostra só o mínimo: empresa, plano, valor, vencimento, **primeiro nome** do cliente e estado. Nunca o WhatsApp, o e-mail ou identificadores do cliente.
- Token desconhecido/expirado → mesma resposta neutra; limite por IP e por token em `/p/*`, `/pix` e `/status`; **no máximo N cobranças Pix por cobrança/hora** (evita inundar o banco).
- QR gerado no servidor a partir do payload (se o banco não devolver a imagem), sem serviço externo.

**Estruturas e validações (em `privado.db`)**
- **`arquivos`** (imagem do plano): `conta_id`, mime, bytes, sha256, largura/altura, caminho em disco com nome aleatório. Validação: só PNG/JPEG/WebP por **conteúdo** (não extensão), limite de tamanho e de dimensões, **recodificação** (remove metadados/EXIF e payloads escondidos), nunca servido por URL pública (o worker envia o arquivo ao provedor). `produtos.imagem_arquivo_id`.
- **`templates_mensagem`**: `conta_id`, `finalidade` (`cobranca_manual`, `vencimento_hoje`, `dias_futuro_N`, `dias_atraso_N`, `pagamento_confirmado`), `produto_id` (nulo = geral), `conteudo`, `variantes`, `com_imagem`, `versao`, `ativo`; **unicidade** por (conta, finalidade, produto). Validação ao salvar: só placeholders permitidos, sem lógica nem HTML, e **comprimento no pior caso** (variáveis no tamanho máximo) ≤ 1024 se houver imagem, ≤ 4096 senão; prévia com dados fictícios.
- **`cobrancas`** (acrescenta): `token_hash` UNIQUE, `token_cifrado`, `expira_em`, `vencimento_ref`, `valor_centavos` e `produto_id` (snapshot), `pix_txid` UNIQUE, `pix_expira_em`, `pago_em_banco`, `confirmado_em`, `pago_apos_expirar`, estado (`PENDENTE`/`PAGA`/`EXPIRADA`/`CANCELADA`/`REVISAO_MANUAL`).
- **`eventos_pagamento`** (append-only): `UNIQUE(provider, txid, tipo)` = idempotência do webhook.
- **`renovacoes`**: `cobranca_id` **UNIQUE** (uma renovação por cobrança, garantido pelo banco), cliente, plano (snapshot de nome e dias), valor, `vencimento_anterior`, `vencimento_novo`, `pago_em` (UTC), `tipo` (`ANTECIPADA`/`NO_VENCIMENTO`/`EM_ATRASO`), `dias_diferenca`, `origem` (`PIX_AUTOMATICO`/`MANUAL`).
- **`notificacoes_painel`**: `conta_id`, `tipo` (`RENOVACAO`, `PAGAMENTO_DIVERGENTE`, `PAGAMENTO_SEM_RENOVACAO`…), `dados` (JSON estruturado, sem texto livre), `criada_em`, `lida_em`. O texto é montado na exibição (dia da semana por `Intl` pt-BR em SP).
- **`mensagens_outbox`** (acrescenta): `tipo` (`cobranca`/`aviso`/`confirmacao`), `template_id`, `template_versao`, `hash_texto` (não guarda o texto: menos dado pessoal), `imagem_arquivo_id`, `imagem_enviada`.

**Validações e travas contra fraude/duplicidade:** valor sempre do **snapshot** (nada vem do navegador); webhook autenticado e conferido na API do banco; **três cintos contra renovar duas vezes** (evento único + `renovacoes.cobranca_id` único + CAS no vencimento); baixa manual e webhook simultâneos resultam em uma renovação; datas e classificação em SP com testes de fronteira (23:59/00:00 e UTC); token de 256 bits só em hash no banco; nenhum dado pessoal em log; rate limit em toda rota pública.

**Validar também na doc do banco (efeitos nesta página):** expiração da cobrança/QR, se é possível reabrir a mesma cobrança, e se existe URL de retorno/redirecionamento exigida.

## 4. Modelo de dados por banco (dinheiro em centavos; datas `YYYY-MM-DD` em `America/Sao_Paulo`)

**`adm.db`** (só `api-adm`): `adm_usuario` (usuário único, `senha_hash`), `adm_seguranca` (e-mail oficial cifrado+hash, e-mail pendente com carência 24 h, TOTP cifrado, último passo, `setup_concluido_em`), `adm_chaves_resgate` (hash scrypt, prefixo, uso), `adm_sessoes`, `adm_login_pendente`, `adm_recuperacoes` (OTP em HMAC), `adm_tentativas`, `adm_eventos_seguranca` (**append-only** por trigger).

**`plataforma.db`**: `contas` (`status` ∈ ATIVO/PENDENTE/TEMPORARIO/DESATIVADO, `origem` site/manual, `temporario_ate`, nome e **WhatsApp/e-mail de contato do comprador**, `uso_proprio`), `planos_acesso`, `assinaturas` (snapshot de valor/duração/limite, vencimento), `pedidos_assinatura` (`UNIQUE(provider,txid)`), `pagamentos_plataforma` (PIX/MANUAL, idempotência), `eventos_pagamento` (append-only), `templates_sistema`, `config_global`, `convites` (token em hash; o comprador define a própria senha), **`uso_conta`** e **`status_servicos`** (só números/booleanos), `audit_log`.

**`privado.db`** (nunca no `api-adm`): usuários/sessões/recuperação dos compradores · `clientes` (contato cifrado + hash, vencimento, `notificacoes`, dados de acesso cifrados) · `produtos` (planos do ADM) · `cobrancas` · `templates_mensagem` + `regua_regras` · `config_conta` (empresa, logos, `formato_data`) · `whatsapp_conexoes` (`ativo`, provider) · `whatsapp_ciencia_risco` · `mensagens_outbox` (`UNIQUE(cobranca_id,tipo)`, `conta_id` = o da conexão) · `mensagens_eventos` · `notificacoes_painel` · `despesas` · `servidores` · **`cofre_credenciais`** (segredo cifrado, `configurado_em`, `testado_em`, `revogado_em`).

*Integridade entre arquivos:* `conta_id` é só um número (SQLite não tem chave estrangeira entre arquivos); criação de conta em `plataforma.db` primeiro, depois no `privado.db`; **job de reconciliação** detecta órfãos e divergências de contagem.

## 5. Autenticação do Super ADM (resumo; detalhe das fatias em T13)

Rota própria `/acesso-restrito` (configurável, `noindex`, lista de IPs opcional) fora do `/login` dos compradores, que nunca a cita; `/api/login` recusa o Super ADM como credencial errada. **Setup único por comando** (`npm run adm:setup`: usuário, senha ≥ 14, e-mail oficial, **TOTP** confirmado, **10 chaves de resgate** exibidas uma vez e guardadas só como hash), sem credencial no código. Login em 2 etapas (senha → TOTP com anti-replay), cookie `__Host-adm` `SameSite=Strict`, 2 h + 20 min ocioso, bloqueio progressivo, respostas e tempos neutros, **alertas** por e-mail com link "Não fui eu". **Recuperação sem tocar em banco/código:** e-mail oficial + **OTP de 8 dígitos (10 min, 5 tentativas)** **+ TOTP** na mesma chamada, resposta sempre neutra ("Se o e-mail estiver autorizado, as instruções foram enviadas"); **chave de resgate substitui só o fator perdido** (perdeu o app: chave + OTP do e-mail; perdeu o e-mail: chave + código do app); perda total: `npm run adm:resgate` no servidor. **Painel "Segurança da Conta"** (senha atual + 2FA em cada ação): trocar usuário/senha/e-mail (e-mail novo vale para recuperação só após 24 h, aviso ao antigo), reconfigurar 2FA, **regenerar chaves** (as antigas morrem), ver e revogar sessões, **encerrar todas**, histórico. O código por e-mail **não** vale como 2FA (senão a recuperação vira um fator só).

## 6. Estados e regras de negócio

`PENDENTE` (checkout sem pagamento; sem login) → `ATIVO` (pago ou **ativado manualmente** pelo Super ADM na venda direta, com pagamento manual registrado, idempotente, e e-mail para o **comprador definir a própria senha**) · `TEMPORARIO` (provisório até uma data e limite definidos, vira `DESATIVADO` sozinho) · `DESATIVADO` (login só para renovar; sem WhatsApp/automações; **nada é apagado**). Tolerância configurável antes de desativar. Pedido com **snapshot**; limite contado **na mesma transação** do cadastro de cliente (no `privado.db`). Mudanças manuais exigem motivo, senha + 2FA e geram `audit_log`.

## 7. Plano de implementação (fatias verticais; checkpoints com mutação, sondagem adversarial e revisão independente)

Fases 1–2 concluídas; antigas T12–T21 absorvidas.

**Fase 3: Isolamento, Super ADM e fundação** *(desbloqueada)*
- **T12 Isolamento físico dos dados e processos** (pré-requisito de tudo): três bancos, processos `api-adm`/`api-app`/`worker`, variáveis de ambiente separadas, migração dos dados atuais para `privado.db` (tabelas sem chave estrangeira para fora do arquivo), adaptação da suíte. *Aceite:* conexão do `api-adm` não vê nenhuma tabela privada (`no such table`); sem `CHAVE_COFRE`/`CHAVE_DADOS` no ambiente dele; 177 testes verdes; app atual funciona igual.
- **T13 Autenticação do Super ADM** (`adm.db`): **T13a** rotas por caminho (`/login` sem menção ao Super ADM; `/acesso-restrito`); **T13b** setup por comando; **T13c** login 2 etapas, sessões, bloqueios, alertas, step-up; **T13d** recuperação (e-mail+OTP+TOTP, chaves de resgate, `adm:resgate`); **T13e** painel Segurança da Conta. *Aceite:* sem credencial no código; setup roda uma vez; 2FA anti-replay; respostas neutras; recuperação exige os dois fatores; chave de resgate só com o fator restante; encerrar sessões derruba na hora.
- **T14** `contas` (4 status) + conta de **uso próprio** + **ponte de identidade** + teste gerado de isolamento (todas as tabelas/rotas; 2 contas + Super ADM).
- **T15** Planos do sistema (1/2/3 meses e/ou por limite) + **vitrine pública**.
- **T16** **Cofre write-only** (substituir, revogar, testar, status) + `audit_log`. *Aceite:* nenhuma rota/log/exportação devolve segredo; `api-adm` não tem a chave.
- **T17** Checkout → `PENDENTE` → webhook de teste → `ATIVO` (`FakeBankProvider`); convite para o comprador definir a senha.
- **T18** Limite atômico + `uso_conta`/`status_servicos` (só números/booleanos) + `TEMPORARIO`/`DESATIVADO` + expiração. *Aceite:* 20 criações simultâneas no limite−1 → 1 sucesso; teste de esquema sem texto livre.
- **T19** **Painel Super ADM:** compradores, filtros por status, `5 / 10 em uso`, checklist booleano, edição auditada. *Aceite:* teste de matriz e de resposta provam que nada privado aparece.
- **T20** **Ativação/edição manual (venda direta)** + pagamento manual no faturamento + convite por e-mail.
- **T21** **Templates gerais do sistema** + configurações globais (semeiam contas novas; formato de data configurável).
- **T22** Renovação logado + histórico + aviso de expiração. **Checkpoint C.**

**Fase 4: Painel do ADM:** **T23** layout/menu/tema claro-escuro · **T24** dashboard (`metricas` único + Despesas mínimas) · **T25** clientes (WhatsApp, vencimento, `notificações`, limite, filtros, CSV seguro; **sem** código de acesso nem URL de login do cliente) · **T26** planos do ADM **com imagem por plano** (upload seguro, recodificação, `arquivos`) · **T27** templates do ADM **por plano e por régua** (resolução plano → conta → padrão; `com_imagem`; limite de caracteres no pior caso; `{nome} {plano} {data} {valor} {dias_restantes} {link_pagamento}`; formatos de data) · **T28** configurações (empresa, logos, pagamento via cofre, URL de webhook) · **T29** notificações no painel (estruturadas, com dia da semana/data/hora e tipo antecipada/no vencimento/em atraso). **Checkpoint D.**

**Fase 5: Pagamentos reais** *(bloqueada até a doc do banco)*: **T30** `BankProvider` real (sandbox) · **T31** webhook assinado + idempotência + reconciliação (roteia assinatura × cliente final por `txid`) · **T32** cobrança do cliente final: **página `/p/:token` isolada** (host dedicado, sem cookies, CSP estrita), **Pix sob demanda idempotente**, polling só de estado, **transação única de baixa** (evento único + `renovacoes` único + compare-and-swap), notificação estruturada, mensagem de confirmação, divergência e pagamento duplicado sinalizados · **T33** testes de fraude. **Checkpoint E.**

**Fase 6: WhatsApp:** **T34** conexões por conta (credencial própria da instância, **QR só para o dono**), interruptor, **aviso de risco condicional com ciência registrada** (só quando o provedor tem risco de banimento), Mock · **T35** outbox + worker + régua + **envio de imagem com legenda (fallback para texto)** + **sete guardas** no envio (interruptor, conexão, ciência vigente, `notificações=Sim`, opt-out, assinatura ativa, cadência/janela; `conta_id` da mensagem = o da conexão) · **T36** throttling, janela, rampa, circuit breaker, saúde, opt-out · **T37** Evolution real · **T38** Cloud API (depois). **Checkpoint F.**

**Fase 7: Painel IPTV** *(bloqueada até a doc do FPanel/Qpanel)*: **T39** servidores + anti-SSRF · **T40** preencher/sincronizar.

**Fase 8: Lançamento:** **T41** PostgreSQL com esquemas, papéis e RLS · **T42** checklist de produção (HTTPS, `TRUST_PROXY`, CSP, backup/restore, hosts/volumes separados, KMS) + **auditoria final independente**.

**Grafo:** T12 → T13 → T14 → T15/T16 → T17 → T18 → T19 → T20/T21 → T22 → T23 → T24–T29 → T30–T33 → T34–T38 → T39–T40 → T41–T42. A Fase 6 depende de T18/T27/T28/T29 e roda em paralelo à 5.

## 8. Validar na documentação da API de pagamento (quando você enviar)

**Autenticação** (OAuth/chave/mTLS, validade do token, sandbox × produção, limites, **como cada comprador obtém credencial própria** e se há "conectar conta" por OAuth) · **Cobrança Pix** (imediata ou com vencimento, regras do `txid` e idempotência, expiração, referência externa, limites) · **QR/Copia e Cola** (vem pronto ou geramos a partir do payload) · **Consulta e conciliação** (por `txid`, por período, devolução, parcial/duplicado/a maior) · **Webhook** (cadastro por conta ou por cobrança, **autenticação** por assinatura/mTLS/segredo/IP, payload com **valor e destino**, política de reenvio, resposta e prazo, simulação no sandbox) · **Multi-conta** (o mesmo banco serve a você e a cada comprador? um webhook por conta recebe tudo?) · **Operacional** (taxas, liquidação, PF/MEI, credenciais de teste).

## 9. Reaproveitamento e verificação

Reaproveita `server/lib/datas.js`, o compare-and-swap de `routes/clientes.js`, `lib/cripto.js` e `lib/protecao-dados.js` (base do cofre), `permissoes.js` + `rotas.test.js`, `seguranca.js`, `sessao.js`, `lib/logger.js`, `lib/email.js`, `routes/senha.js`, `test-utils.js` e a sondagem adversarial.
**Verificação:** por tarefa, testes + lint + build + `npm audit` + fluxo no navegador; por checkpoint, mutação, sondagem adversarial em modo produção, grep de dados sensíveis em logs e bytes dos bancos e revisão do `security-auditor`. Específicos: **barreira do Super ADM** (conexão sem tabelas privadas; ambiente sem chaves; nenhuma resposta com campo proibido; esquema de métricas sem texto livre), isolamento (2 contas + Super ADM), dinheiro (concorrência, replay, valor adulterado, fuso), WhatsApp (QR só do dono; envio cruzado impossível; interruptor/ciência/opt-out ⇒ zero chamadas), venda direta idempotente, templates × formatos de data.

## 10. Decisões em aberto (padrão assumido)

1. **Isolamento:** separação física (3 bancos + 3 processos) **agora**, PostgreSQL com papéis no lançamento. Custo: refatoração e suíte adaptada (T12). Alternativa mais fraca: um banco com fronteira só no código (não impede consulta direta).
2. **Evolution:** padrão = credencial por instância no cofre, com a chave global só no provisionamento do `worker`; alternativa mais privada = **o comprador traz o próprio Evolution**. Qual prefere?
3. 2FA = TOTP obrigatório; formato de data por presets (`20/11/2026`, `20/NOV/2026`, `20 nov 2026`, `20 de novembro de 2026`); limite conta clientes não excluídos; **Temporário** com data de fim e limite definidos por você; Desativado após tolerância de 3 dias; downgrade bloqueia só novos cadastros; **pagamento em atraso**: o novo vencimento conta a partir do dia do pagamento (antecipado ou no dia continua do vencimento atual), com opção futura por plano de "manter o ciclo"; **página de pagamento** em host dedicado; troca de e-mail de comprador pelo Super ADM só com step-up, motivo, auditoria e aviso aos dois e-mails.

## 11. O que preciso que você envie

1. **Documentação da API do banco** (checklist da seção 8): desbloqueia a Fase 5. 2. Documentação do FPanel/Qpanel (Fase 7; pode ficar para depois). 3. Evolution: versão e onde roda (e a decisão 2); hospedagem, domínio e HTTPS. 4. Marca própria, planos/preços, textos da vitrine, do aviso de risco e dos templates padrão. 5. Confirmação da seção 10 e de que os serviços revendidos são **licenciados** (gateways e Meta bloqueiam contas ligadas a conteúdo não licenciado).

---

## Apêndice A: Estratégia anti-bloqueio do WhatsApp (mantida; base das T35–T37)

**Decisão central (a validar com você — ver Perguntas Abertas):** qualquer biblioteca não oficial (Baileys/whatsapp-web.js, "QR de celular") **viola os Termos do WhatsApp e tem risco real de banimento permanente**, que não se elimina com técnicas de cadência. A única abordagem que reduz o risco "drasticamente" é a **WhatsApp Business Platform (Cloud API oficial da Meta, direto ou via BSP)** com templates aprovados.

**Arquitetura (independente do provedor):**
- **Camada `MessageProvider`** (interface: `send(template, destino, vars)`); implementações: `CloudApiProvider` (recomendado) e `MockProvider` (dev/testes). Trocar de provedor não toca no domínio.
- **Outbox + fila**: o domínio só insere linhas em `mensagens_outbox` (`status`, `tentativas`, `agendada_para`, `UNIQUE(cobranca_id, tipo)`); um **worker separado** consome. Nunca enviar direto do handler HTTP.
- **Rate limit/throttling**: token bucket global (ex.: ≤ 1 msg/3–8 s, com jitter aleatório) e por destinatário (máx. 1 aviso/dia, 3 por ciclo). Janela de envio apenas 09h–19h (fuso do cliente), sem domingo/feriado.
- **Rampa (warm-up)**: se o número for novo, começar com ≤ 20–30 msgs/dia e subir ~30% ao dia só se a taxa de falha/denúncia ficar baixa.
- **Cadência de cobrança**: D-3 (lembrete), D0 (vencimento), D+2 (atraso), D+7 (último aviso) — depois **parar** e marcar para contato manual. Nunca insistir indefinidamente.
- **Opt-in/opt-out**: guardar consentimento (`consentimento_whatsapp_em`, origem). Respeitar "PARAR/SAIR" (webhook de mensagem recebida) → `opt_out=true`, bloqueio imediato e permanente no worker.
- **Templates e variação**: com a Cloud API, usar templates aprovados (categoria *utility*) com 3–5 variantes de redação alternadas; variáveis (nome, valor, data, link) mudam o conteúdo naturalmente. Sem links encurtados genéricos (bit.ly) — usar domínio próprio.
- **Circuit breaker + alertas de risco**: se taxa de erro/`undelivered` > limite (ex. 5% em 50 envios) ou qualidade do número cair ("Medium/Low" na API), **pausar a fila automaticamente** e avisar o admin no painel. Backoff exponencial em 429/erros transitórios; erros permanentes (número inválido/sem WhatsApp) marcam o cliente, não reenviam.
- **Contingência**: fallback para e-mail (campo já existe) / aviso no painel para contato manual; número reserva apenas como processo manual, nunca rotação automática de números (isso é padrão de spam).
- **Painel de saúde**: enviadas, entregues, lidas, falhas, opt-outs, status da fila (pausada/ativa).

## Apêndice B: Pontos clássicos de bug/race condition (continuam valendo nas Fases 3–8)

1. **Baixa duplicada**: webhook do banco reenviado (at-least-once) + usuário clicando "renovar" → renovação em dobro. *Mitigação:* tabela `pagamentos` com `UNIQUE(provider_txid)` e transição de estado numa única transação SQLite (`BEGIN IMMEDIATE`).
2. **Webhook antes do registro local**: banco notifica antes de gravarmos a cobrança. *Mitigação:* criar a cobrança local **antes** de chamar a API do banco; webhook desconhecido → 200 + log/alerta, reconciliar depois.
3. **Webhook perdido**: *Mitigação:* job de reconciliação que consulta o banco (GET da cobrança) para cobranças `PENDENTE` com mais de N minutos.
4. **Estado inválido**: máquina de estados explícita `PENDENTE → PAGA | EXPIRADA | CANCELADA`; `PAGA` é terminal; transições ilegais rejeitadas no servidor.
5. **Valor divergente**: o valor pago pode diferir do esperado (pagamento parcial/alterado). Comparar `valor_pago == valor_cobrado` em centavos; divergente → `REVISAO_MANUAL`, nunca baixa automática.
6. **Mudança de produto/preço durante cobrança aberta**: congelar `valor_centavos` e `vencimento_ref` na cobrança (snapshot).
7. **Virada de mês/fuso**: vencimento dia 31, fevereiro, horário de verão. Guardar datas como `DATE` (YYYY-MM-DD, fuso America/Sao_Paulo) calculadas no servidor.
8. **Envio duplicado de WhatsApp** por reinício do worker: chave de idempotência `(cobranca_id, tipo_aviso)` com `UNIQUE`.
9. **Clock skew em replay**: validar timestamp do webhook (janela ±5 min) + nonce/idempotência.
10. **SQLite concorrente**: ativar `journal_mode=WAL`, `busy_timeout`, `foreign_keys=ON`. Escritas curtas; um único processo de servidor (ou migrar para Postgres antes de escalar).

## Apêndice C: Diagnóstico inicial (histórico; resolvido nas Fases 0–2)

**Stack:** React 19 + Vite + Tailwind (front, `src/`), Express + node:sqlite (embutido; better-sqlite3 não compila no Node 26) + bcryptjs (`server/index.js`, 88 linhas). Um commit só.

| # | Achado | Gravidade |
|---|--------|-----------|
| D1 | **Clientes e produtos vivem só em `useState`** (`Home.jsx:804-805`). Recarregar a página apaga tudo. Não existe tabela de clientes/produtos/cobranças no banco. | Crítico (perda de dados) |
| D2 | **Não há sessão.** `/api/login` devolve `{id,nome,email}` e o front guarda em `useState`. Sem cookie/JWT, nenhuma rota futura tem como saber quem chama (risco de IDOR assim que existirem rotas de dados). F5 desloga. | Crítico |
| D3 | **Arquivos de auth apagados no working tree** (`git status`: `Login.jsx`, `Register.jsx`, `password.jsx` com `D`), mas `App.jsx` ainda os importa → build quebra. Recuperar com `git restore` ou confirmar se foi intencional. | Bloqueante |
| D4 | `server/package.json` não declara `express`, `cors`, `bcryptjs`, `better-sqlite3` como dependências (o `package.json` do server não tem `dependencies`). `npm install` limpo não roda. | Alto |
| D5 | Sem rate limit/lockout em `/api/login` e `/api/cadastro` (brute force, enumeração de e-mail via 409 no cadastro). Sem `helmet`, sem limite de body, CORS fixo em localhost. `/api/cadastro` é aberto: qualquer um cria conta de "ADM". | Alto |
| D6 | Fluxo de recuperar senha é só tela (sem endpoint no servidor). | Médio |
| D7 | Vencimento calculado no **cliente** (`toISOString()` de `new Date()` + dias, `Home.jsx`), com fuso do navegador; `diasAteVencimento` mistura UTC (ISO) e horário local → off-by-one perto da meia-noite. Dinheiro/prazo nunca devem ser decididos no front. | Alto (bug) |
| D8 | "Renovar" é um botão manual que apenas empurra a data (`renovarCliente`): clicar 2x renova 2x (sem idempotência), não há registro de pagamento, nem histórico. Renovação deve partir do vencimento atual (não de "hoje") para não perder/ganhar dias. | Alto (bug/financeiro) |
| D9 | `id: Date.now().toString()` — colide em criação rápida; IDs devem ser gerados no banco. | Médio |
| D10 | Valor monetário como `valor` digitado em string (`SecaoProdutos`); sem regra de armazenar em **centavos inteiros**. | Alto (financeiro) |
| D11 | Telefone/contato é texto livre (aceita e-mail ou telefone); sem normalização E.164, sem consentimento/opt-out — pré-requisito para WhatsApp e LGPD. | Alto |
| D12 | `Home.jsx` tem 973 linhas misturando menu, regras de negócio e UI; lógica de vencimento duplicada em 3 lugares (`aVencer`, `proximosVencimentos`, `clientesAtivos`). | Médio (manutenção) |
| D13 | `recarga.db` é criado relativo ao CWD do processo (muda conforme onde roda `node index.js`); `.gitignore` já cobre `*.db` (ok), mas não há backup nem migrações versionadas. | Médio |

## Apêndice D: Histórico das Fases 0–2 (concluídas)

T1–T11 entregues e commitados em `minha-branch`: restauração do build, API com persistência (SQLite, migrações), sessão segura, produtos e clientes persistidos, renovação idempotente, endurecimento (limites, bloqueio progressivo, helmet), RBAC admin/operador, contato cifrado + logger mascarado + LGPD, recuperação e troca de senha por e-mail. Checkpoints A e B aprovados (152→177 testes; sondagem adversarial 149/149). Detalhes no `tasks/todo.md` (Fases 0–2) e em `docs/privacidade.md`.
