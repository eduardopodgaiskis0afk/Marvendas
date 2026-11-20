# Plano de Implementação: Gestor de Mensalidades (Recarga) — Estabilização, Segurança, Pagamentos e WhatsApp

Spec de origem: não existe SPEC.md; os requisitos vêm do briefing do usuário (4 pilares: mensalidades, WhatsApp anti-banimento, pagamento Link→QR→baixa automática, vitrine/planos).

## 1. Diagnóstico do estado atual (lido do código)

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

## 2. Pontos clássicos de bug/race condition para este tipo de sistema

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

## 3. Estratégia anti-bloqueio do WhatsApp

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

## 4. Segurança (anti-fraude e proteção de dados)

**Dados pessoais / LGPD**
- Base legal e finalidade documentadas (execução de contrato / legítimo interesse); política de privacidade; endpoint de exportação e exclusão/anonimização do titular; retenção definida.
- Telefone normalizado E.164; **criptografia em repouso** do campo telefone (AES-256-GCM, chave fora do banco, em variável de ambiente/secret manager) + `telefone_hash` (HMAC-SHA256) para busca/deduplicação; criptografar disco/backup.
- **Mascaramento em logs** (`+55 11 9****-1234`), nunca logar body completo, tokens, assinatura ou QR/“copia e cola”.
- **RBAC**: papéis `admin`, `operador` (somente leitura/cobrança), com checagem **no servidor** por rota; toda query escopada por `owner_id` (multi-tenant lógico) → evita IDOR.
- TLS obrigatório, HSTS, cookies `Secure`.

**Pagamento (anti-burla)**
- Baixa **somente** por: (a) webhook com assinatura/mTLS válidos, ou (b) reconciliação server-to-server consultando o banco. **Nunca** por "já paguei" do front.
- Validar: assinatura (HMAC/mTLS conforme o banco — **a confirmar na doc**), timestamp, `txid` conhecido, valor == cobrado, status == pago na consulta de confirmação (não confiar só no corpo do webhook), conta/chave de destino == a nossa.
- Idempotência por `provider_txid` UNIQUE; comparação de assinatura em tempo constante (`crypto.timingSafeEqual`); corpo bruto (raw body) para verificar assinatura.
- **Link de pagamento**: token opaco aleatório (≥128 bits, `crypto.randomBytes`), armazenado como hash, com expiração e uso vinculado a **uma** cobrança; sem IDs sequenciais na URL; rate limit por IP/token; página mostra o mínimo (primeiro nome, valor, vencimento); o servidor decide valor e vencimento — o cliente não envia nenhum valor.
- Reconciliação diária, trilha de auditoria imutável (`eventos_pagamento` append-only) e alerta em divergência.

**Hardening geral**
- Injeção: queries parametrizadas (já usadas — manter), validação de schema (zod) em toda entrada.
- XSS: React escapa por padrão; proibir `dangerouslySetInnerHTML`; CSP restritiva via `helmet`.
- CSRF: sessão em cookie `HttpOnly; Secure; SameSite=Lax/Strict` + token CSRF (ou header customizado + checagem de Origin) nas rotas mutantes.
- Brute force: `express-rate-limit` + lockout progressivo por conta/IP no login; resposta uniforme (já existe `HASH_FALSO`, bom); fechar/gatear `/api/cadastro` (convite ou desativar em produção); cadastro sem enumeração de e-mail.
- Senhas: bcrypt custo ≥ 12 (hoje 10) ou argon2id; recuperação por token de uso único com expiração curta.
- Segredos: `.env` fora do git (já ignorado), `.env.example`, rotação de chaves, nunca no bundle do front (só `VITE_` público).
- `npm audit` e lockfile no CI; limite de body (`express.json({limit:'10kb'})`); CORS por allowlist via env.

## 5. Decisões de arquitetura

- **Manter** Express + SQLite por ora; schema versionado com migrações (`server/migrations/*.sql`) para trocar por Postgres depois sem reescrever domínio.
- **Servidor é a fonte da verdade** para datas, valores, status e baixa. Front só exibe e solicita.
- **Dinheiro em centavos inteiros**; datas de vencimento como `YYYY-MM-DD`.
- **Camadas** no server: `routes → services (regras) → repositories (SQL)`; provedores externos (`BankProvider`, `MessageProvider`) atrás de interfaces para testar com mocks.
- **Worker separado** (`server/worker.js`) para fila WhatsApp e reconciliação.
- **Testes**: Vitest/node:test no server (regras de vencimento, máquina de estados, webhook). Front: testar apenas utilitários extraídos.
- Dependências do banco/WhatsApp **ainda indefinidas**: ver Perguntas Abertas.

## 6. Grafo de dependências

```
D3 (restaurar auth) ─► D4 (deps server) ─► Schema+migrações
                                              │
              ┌───────────────────────────────┤
              ▼                               ▼
     Sessão/RBAC/owner_id            Clientes/Produtos persistidos (API)
              │                               │
              └──────────────┬────────────────┘
                             ▼
              Cobranças (mensalidade, estados, vencimento no servidor)
                             │
         ┌───────────────────┼───────────────────────┐
         ▼                                           ▼
 Pagamento: link→QR→webhook→baixa            Outbox + worker WhatsApp
 (depende da doc do banco)                   (depende da escolha do provedor)
         │                                           │
         └───────────────┬───────────────────────────┘
                         ▼
        Link de pagamento enviado na mensagem
                         ▼
              Vitrine / planos (independente; pode ir em paralelo na Fase 5)
```

## 7. Lista de tarefas

Detalhe completo (critérios de aceite e verificação) em `tasks/todo.md`.

### Fase 0 — Destravar (bloqueantes)
- [ ] T1: Restaurar/confirmar telas de auth e fazer o build passar
- [ ] T2: Corrigir dependências do server e padronizar configuração (.env, porta, caminho do DB)

### Fase 1 — Estabilização (persistência e correção de regras)
- [ ] T3: Schema versionado + migrações (usuarios, clientes, produtos, cobrancas)
- [ ] T4: Sessão segura + proteção de rotas (cookie HttpOnly, logout, F5 mantém login)
- [ ] T5: Produtos persistidos (CRUD API + UI) com valor em centavos
- [ ] T6: Clientes persistidos (CRUD API + UI) com telefone normalizado
- [ ] T7: Vencimento e renovação calculados no servidor (corrige D7/D8), com testes

### Checkpoint A — Estabilização
### Fase 2 — Segurança base
- [ ] T8: Rate limit, lockout, helmet, CORS por env, limite de body, fechar cadastro aberto
- [ ] T9: RBAC + escopo por `owner_id` em todas as queries (teste anti-IDOR)
- [ ] T10: Criptografia do telefone, mascaramento de logs, endpoints LGPD (exportar/excluir)
- [ ] T11: Recuperação de senha segura (token único com expiração)

### Checkpoint B — Segurança base
### Fase 3 — Pagamentos (bloqueada pela doc do banco)
- [ ] T12: Cobrança com máquina de estados + link seguro com token
- [ ] T13: Geração de QR/Pix via `BankProvider` (mock primeiro, depois real)
- [ ] T14: Webhook assinado, idempotente, com baixa transacional
- [ ] T15: Job de reconciliação + trilha de auditoria + revisão manual de divergência

### Checkpoint C — Pagamentos
### Fase 4 — WhatsApp confiável (bloqueada pela escolha do provedor)
- [ ] T16: Outbox + worker + `MockProvider` + cadência de avisos
- [ ] T17: Throttling, janela de envio, opt-out, circuit breaker e painel de saúde
- [ ] T18: `CloudApiProvider` real + webhook de status/respostas

### Checkpoint D — WhatsApp
### Fase 5 — Vitrine e experiência
- [ ] T19: Página pública (como funciona + funcionalidades)
- [ ] T20: Comparativo de planos (a partir das referências do usuário)
- [ ] T21: Refatorar `Home.jsx` em componentes/hooks e remover lógica duplicada

### Checkpoint E — Release (revisão de segurança final, checklist de lançamento)

## 8. Riscos e mitigações

| Risco | Impacto | Mitigação |
|-------|---------|-----------|
| Usar WhatsApp não oficial e ter número banido | Alto | Cloud API oficial; se o usuário insistir em não oficial, aceitar risco por escrito e isolar atrás de `MessageProvider` |
| Doc do banco diferir das suposições (mTLS vs HMAC, Pix imediato vs cobrança com vencimento) | Alto | Fase 3 só inicia após ler a doc; `BankProvider` + mock desacoplam |
| Migrar dados de memória → banco (não há dados a migrar, estado atual é volátil) | Baixo | Sem migração necessária |
| SQLite sob concorrência de webhook + worker | Médio | WAL, transações curtas; plano de migrar para Postgres |
| Alterar auth quebrar o login existente | Médio | Manter contrato de `/api/login`; adicionar cookie sem remover o corpo até o front migrar |
| Mudança em `Home.jsx` grande causar regressão | Médio | Refatorar só na Fase 5, após testes das regras no servidor |

## 9. Perguntas abertas (precisam de resposta antes das fases 3 e 4)

1. As telas de auth foram apagadas de propósito, ou restauro com `git restore`?
2. Qual banco/PSP e qual modalidade (Pix cobrança imediata `cob`, com vencimento `cobv`, boleto)? A doc define assinatura do webhook, ambiente sandbox e formato do `txid`.
3. WhatsApp: aceita usar a **API oficial da Meta** (templates + custo por conversa) ou pretende QR/Baileys (risco de banimento)? Número já existe?
4. Sistema é de **um só dono** (você cobra seus clientes) ou **multi-tenant** (vários lojistas, vitrine vende o SaaS)? Define `owner_id`, planos e RBAC.
5. Onde vai hospedar (VPS/Render/etc.) e qual domínio? Afeta HTTPS, cookies e webhook público.
6. Recorrência: mensalidade gera cobrança automaticamente todo ciclo, ou só quando você renova?
