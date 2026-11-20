# Tarefas — Gestor de Mensalidades (Recarga)

Contexto e decisões em `tasks/plan.md`. Comandos de verificação atuais: front `npm run build` e `npm run lint` (raiz); server `node server/index.js`. Testes do server serão adicionados na T7 (`node --test`).

## Fase 0 — Destravar

- [x] **T1: Restaurar auth e fazer o build passar** (XS) — feito: `git restore src/pages/auth`, `npm run build` ok
  - Aceite: `Login.jsx`, `Register.jsx`, `password.jsx` existem (restaurados via `git restore` se não foi intencional); `npm run build` passa.
  - Verificação: `npm run build`; abrir `#login`, `#cadastro`, `#recuperar`.
  - Dependências: nenhuma · Arquivos: `src/pages/auth/**`, `src/App.jsx`

- [x] **T2: Dependências e configuração do server** (S) — feito; driver trocado para `node:sqlite` (better-sqlite3 não compila no Node 26)
  - Aceite: `server/package.json` lista express, cors, bcryptjs, better-sqlite3; `npm install` limpo no server sobe a API; porta, origem CORS e caminho do DB vêm de `.env` (+ `.env.example`); DB em caminho absoluto.
  - Verificação: clonar em pasta nova → `npm install && npm start` → `POST /api/login` responde.
  - Dependências: T1 · Arquivos: `server/package.json`, `server/index.js`, `server/.env.example`

### Checkpoint 0
- [ ] Build do front ok, API sobe do zero, git com commit limpo

## Fase 1 — Estabilização

- [x] **T3: Schema versionado e migrações** (M) — feito: `server/db.js`, `server/migrations/001-002`, `npm test` no server (11 testes)
  - Aceite: migrações SQL numeradas criam `usuarios`, `produtos` (valor em centavos, dias de validade), `clientes` (telefone, consentimento, opt_out), `cobrancas` (estado, valor_centavos, vencimento DATE); `PRAGMA foreign_keys=ON`, WAL, busy_timeout; todas com `owner_id`.
  - Verificação: rodar migrações 2x (idempotente); inspecionar schema.
  - Dependências: T2 · Arquivos: `server/migrations/*.sql`, `server/db.js`

- [x] **T4: Sessão segura e proteção de rotas** (M) — feito: sessões no servidor (hash SHA-256), cookie HttpOnly, /me, /logout, checagem de Origin; 23 testes + verificado no navegador
  - Aceite: login emite cookie `HttpOnly; SameSite; Secure(prod)`; `GET /api/me`, `POST /api/logout`; middleware `exigirLogin`; F5 mantém logado; sem cookie → 401.
  - Verificação: teste de rota protegida sem/com cookie; manual: F5 e logout.
  - Dependências: T3 · Arquivos: `server/auth.js`, `server/index.js`, `src/App.jsx`, `src/pages/auth/Login/Login.jsx`

- [x] **T5: Produtos persistidos** (M) — feito: `server/routes/produtos.js` (CRUD, owner, centavos, arquivar), `src/api.js`, `src/lib/dinheiro.js`; 31 testes + verificado no navegador
  - Aceite: CRUD `/api/produtos` escopado ao dono; valor em centavos inteiros (rejeita negativo/NaN); UI de `SecaoProdutos` usa a API; dados sobrevivem a F5 e reinício.
  - Verificação: criar produto → reiniciar server → continua; testes de validação.
  - Dependências: T4 · Arquivos: `server/routes/produtos.js`, `src/pages/main/Home/Home.jsx`

- [x] **T6: Clientes persistidos** (M) — feito: `server/routes/clientes.js`, `server/lib/contato.js` (E.164), `server/lib/datas.js`, `src/lib/datas.js`; 54 testes + verificado no navegador. Renovar ficou desativado até a T7
  - Aceite: CRUD `/api/clientes`; telefone normalizado E.164 (BR) ou e-mail validado no servidor; ids do banco (remove `Date.now()`); excluir cliente não quebra cobranças (soft delete).
  - Verificação: testes de normalização; criar/editar/excluir pela UI e recarregar.
  - Dependências: T5 · Arquivos: `server/routes/clientes.js`, `server/lib/telefone.js`, `Home.jsx`

- [x] **T7: Vencimento e renovação no servidor** (M) — feito: `POST /api/clientes/:id/renovar` com compare-and-swap, `diasRestantes` do servidor, relógio injetável; 69 testes + verificado no navegador. Obs.: abas/contadores filtram no front usando `diasRestantes` do servidor
  - Aceite: data calculada no servidor em America/Sao_Paulo (`YYYY-MM-DD`); renovar parte do vencimento atual (ou de hoje se já vencido); renovação idempotente (2 cliques = 1 renovação); lista de vencidos/a vencer vem da API; casos de borda testados (dia 31, fev, virada de meia-noite).
  - Verificação: `node --test` com os casos acima; UI mostra os mesmos números do servidor.
  - Dependências: T6 · Arquivos: `server/services/vencimento.js`, `server/routes/cobrancas.js`, `Home.jsx`, testes

### Checkpoint A — Estabilização
- [x] Testes passam (69/69), lint e build limpos, `npm audit` sem vulnerabilidades (front e server)
- [x] Dados persistem após reiniciar: instalação limpa (`npm ci`) + fluxo real pela rede com reinício do processo (10/10 verificações: sessão, produto, cliente, 8 renovações simultâneas = 1, novo ciclo, logout revoga)
- [ ] Revisão com o usuário antes da Fase 2 (aguardando aprovação)

**Achados do checkpoint (entram na T8):** (1) JSON malformado devolve página HTML com stack trace e caminho do disco; (2) 12 logins errados seguidos sem nenhum 429; (3) rota inexistente responde HTML, não JSON.

## Fase 2 — Segurança base

- [x] **T8: Endurecimento do servidor** (M) — feito: `server/seguranca.js` (bloqueio progressivo 1→2→4→8→15 min, limite por IP, modos de cadastro, handlers de erro), `helmet` com CSP estrita, bcrypt 12 com rehash, cadastro sem enumeração; 94 testes + mutação + verificado no navegador. Pendente: CSP do FRONT (quem servir o HTML em produção) e `TRUST_PROXY` conforme a hospedagem
  - Aceite: **handler de erro global em JSON sem stack/caminho (JSON inválido → 400 genérico; erro interno → 500 genérico, detalhe só no log); rotas `/api/*` inexistentes → 404 JSON;** `helmet` + CSP; `express-rate-limit` em login/cadastro/recuperação; lockout progressivo por conta; `express.json({limit})`; CORS por allowlist em env; cadastro fechado em produção (convite/flag); bcrypt custo ≥ 12; cadastro não revela e-mail existente.
  - Verificação: script faz 20 logins errados → 429; cadastro com flag desligada → 403; headers presentes (`curl -I`).
  - Dependências: T4 · Arquivos: `server/index.js`, `server/security.js`

- [x] **T9: RBAC e anti-IDOR** (M) — feito: papéis `admin`/`operador` + conta (migração 005 com triggers), `server/permissoes.js` (nega por padrão), `server/routes/equipe.js`; 111 testes + mutação + verificado no navegador. Obs.: o front ainda não tem tela de Equipe (a API está pronta); Lembretes/cobranças herdarão as permissões
  - Aceite: papéis `admin`/`operador` checados no servidor; toda query filtra por `owner_id`; usuário A não lê/edita/exclui dados do B.
  - Verificação: teste automatizado com 2 usuários tentando acessar ids do outro → 404/403.
  - Dependências: T5, T6 · Arquivos: `server/rbac.js`, rotas

- [x] **T10: Proteção de dados pessoais (LGPD)** (M) — feito: contato AES-256-GCM (AAD por conta, chave via HKDF, rotação) + hash HMAC por conta, triggers que barram claro, `lib/logger.js` com máscara, `GET /api/clientes/:id/exportar`, `POST /api/clientes/:id/anonimizar`, retenção de 30 dias, `docs/privacidade.md`; 144 testes + 7 mutações + conferido nos bytes do .db e nos logs reais. Pendente: telas de Equipe/Privacidade, rota de exclusão da conta admin e descarte de cobranças antigas (listados em docs/privacidade.md)
  - Aceite: telefone criptografado AES-256-GCM (chave em env) + `telefone_hash` HMAC para busca; logger mascara telefone/e-mail/tokens; `GET /api/clientes/:id/exportar` e exclusão/anonimização; política de retenção documentada.
  - Verificação: abrir o `.db` e confirmar que o telefone não está legível; grep nos logs sem dados sensíveis.
  - Dependências: T6 · Arquivos: `server/lib/cripto.js`, `server/lib/logger.js`, rotas de clientes

- [x] **T11: Recuperação de senha segura** (M) — feito: `POST /api/senha/esqueci|redefinir|alterar` (token 256 bits só como SHA-256, uso único por compare-and-swap, 30 min, e-mail enviado depois de responder, link montado de `APP_URL` e nunca do Host, sessões derrubadas, anti-bombardeio 2 min/5 por hora), provedores de e-mail `lib/email.js` (SMTP via nodemailer, arquivo em dev, nulo), telas `#recuperar`/`#redefinir/<token>` (token apagado da URL) e modal de alterar senha; 177 testes + 11 mutações + sondagem 149/149 + fluxo real no navegador
  - Aceite: token aleatório de uso único, guardado como hash, expira em 30 min; resposta idêntica exista ou não o e-mail; invalida sessões ao trocar a senha; rate limit.
  - Verificação: testes de reuso/expiração; manual com provedor de e-mail em modo log.
  - Dependências: T8 · Arquivos: `server/routes/senha.js`, `src/pages/auth/passaword-reset/password.jsx`

### Checkpoint B — Segurança base
- [x] `npm audit` zerado (front com dev, front prod e server): corrigidas 8 vulnerabilidades de ferramentas de dev (4 altas: vite, brace-expansion, source-map-js, zod) com `npm audit fix`, só no lockfile
- [x] Anti-IDOR e força bruta passam: 152 testes, mais a matriz `rotas.test.js` (toda rota real × sem login / operador / admin; rota nova sem política falha a suíte)
- [x] Revisão de segurança **inline** (não pelo subagente `security-auditor`; oferecer ao usuário): varredura estática + sondagem adversarial contra servidor real em modo produção, **135/135 verificações** (cookie, injeção/tipos, autorização, CSRF/CORS, cabeçalhos/vazamento, enumeração/tempo, força bruta)
- [x] Achado corrigido: cookie com `%` malformado derrubava em **500** (qualquer visitante, sem login) por `decodeURIComponent` em `sessao.js`; agora → 401, com teste que falha sem a correção
- [x] Endurecimentos: `tratadoresDeErro` não tem mais `console.error` cru como padrão; aviso `trust_proxy_nao_configurado` em produção
- [x] Fase 2 completa: T11 feita (recuperação por e-mail, troca de senha logado e revogação de sessões ao trocar)
- [ ] **Bloqueio:** ler doc do banco e escolher provedor de WhatsApp antes da Fase 3/4

**Riscos aceitos / a decidir antes de produção** (detalhe na resposta do checkpoint): bloqueio de conta pode ser usado para travar o login de outra pessoa por até 15 min; limites por IP ficam em memória (reiniciar zera); CSP do front depende de quem servir o HTML; `TRUST_PROXY` conforme a hospedagem; sem 2FA para admin; sem CI rodando `npm audit`; logs sem trilha de auditoria persistente.

## Fase 3 — Pagamentos (requer doc do banco)

- [ ] **T12: Cobrança com máquina de estados e link seguro** (M)
  - Aceite: estados `PENDENTE→PAGA|EXPIRADA|CANCELADA|REVISAO_MANUAL`, `PAGA` terminal; valor/vencimento congelados na cobrança; link `/pagar/:token` com token ≥128 bits armazenado como hash, expira, rate limit; página mostra só dados mínimos; transição ilegal → erro.
  - Verificação: testes da máquina de estados; token inválido/expirado → 404 uniforme.
  - Dependências: T7, T9 · Arquivos: `server/services/cobranca.js`, `server/routes/pagar.js`, `src/pages/pagar/**`

- [ ] **T13: QR/Pix via `BankProvider`** (M)
  - Aceite: interface `BankProvider` com `MockProvider` e implementação real conforme a doc (sandbox); cobrança local criada **antes** de chamar o banco; `txid` salvo; QR exibido na página; falha do banco → estado coerente e retry.
  - Verificação: fluxo no mock e no sandbox; teste de falha de rede.
  - Dependências: T12 + doc do banco · Arquivos: `server/providers/bank/*.js`, página de pagamento

- [ ] **T14: Webhook assinado, idempotente e baixa transacional** (M)
  - Aceite: verifica assinatura/mTLS sobre o corpo bruto com `timingSafeEqual`; janela de timestamp; confirma status na API do banco; confere valor, txid e chave de destino; `UNIQUE(provider_txid)`; baixa e renovação na mesma transação; reenvio do mesmo webhook = sem efeito; valor divergente → `REVISAO_MANUAL`; front nunca marca como pago.
  - Verificação: testes: assinatura inválida (401), replay (idempotente), valor errado (revisão), webhook duplicado simultâneo (1 baixa).
  - Dependências: T13 · Arquivos: `server/routes/webhook.js`, `server/services/baixa.js`

- [ ] **T15: Reconciliação e auditoria** (S)
  - Aceite: job consulta cobranças `PENDENTE` antigas no banco e baixa as pagas; tabela `eventos_pagamento` só de inserção; alerta de divergência no painel.
  - Verificação: simular webhook perdido → job baixa em ≤ 1 ciclo.
  - Dependências: T14 · Arquivos: `server/jobs/reconciliar.js`

### Checkpoint C — Pagamentos
- [ ] Ponta a ponta no sandbox: cobrar → pagar → baixa automática → renovação; testes de fraude (replay, valor adulterado, token adivinhado) passam; revisão de segurança

## Fase 4 — WhatsApp confiável (requer decisão de provedor)

- [ ] **T16: Outbox, worker e cadência** (M)
  - Aceite: `mensagens_outbox` com `UNIQUE(cobranca_id, tipo)`; `server/worker.js` separado; `MessageProvider` + `MockProvider`; cadência D-3/D0/D+2/D+7 e depois para; reiniciar o worker não duplica envios.
  - Verificação: teste com relógio simulado; matar/reiniciar worker no meio → sem duplicatas.
  - Dependências: T12 · Arquivos: `server/worker.js`, `server/services/avisos.js`, `server/providers/message/*.js`

- [ ] **T17: Throttling, opt-out, circuit breaker e painel de saúde** (M)
  - Aceite: token bucket com jitter (global e por destinatário); janela 09–19h e sem domingo; rampa para número novo; "PARAR" → opt-out permanente; circuit breaker pausa a fila se falhas > limite; painel mostra enviadas/entregues/falhas/opt-outs e status da fila.
  - Verificação: testes de taxa com relógio falso; simular 10 falhas → fila pausa e alerta aparece.
  - Dependências: T16 · Arquivos: `server/services/throttle.js`, `Home.jsx` (aba Lembretes)

- [ ] **T18: `CloudApiProvider` real** (M)
  - Aceite: envio por templates aprovados com variantes; webhook de status (sent/delivered/read/failed) e mensagens recebidas com verificação de assinatura; link de pagamento no template.
  - Verificação: envio de teste para número do próprio usuário; status chegam e atualizam a outbox.
  - Dependências: T17 + credenciais Meta · Arquivos: `server/providers/message/cloudapi.js`, `server/routes/whatsapp-webhook.js`

### Checkpoint D — WhatsApp
- [ ] Mensagem de teste ponta a ponta com link de pagamento; limites de taxa respeitados; opt-out funcionando

## Fase 5 — Vitrine e experiência

- [ ] **T19: Página pública "como funciona"** (M) — Aceite: rota pública responsiva e acessível com passos e funcionalidades; sem dados sensíveis; Lighthouse ≥ 90 em acessibilidade. Dependências: T1 · Verificação: build + revisão visual mobile/desktop.
- [ ] **T20: Comparativo de planos** (S) — Aceite: tabela de planos a partir das referências do usuário (conteúdo vindo de arquivo de dados, não hardcoded no JSX). Dependências: T19 + referências do usuário.
- [ ] **T21: Refatorar `Home.jsx`** (M) — Aceite: separar em componentes/hooks (menu, clientes, produtos, painel); regra de vencimento em um único lugar; comportamento idêntico. Dependências: T7 · Verificação: lint + build + fluxo manual completo.

### Checkpoint E — Release
- [ ] Todos os aceites cumpridos, `npm audit` limpo, backup do banco configurado, checklist de lançamento, revisão final do `security-auditor`
