# Tarefas — Gestor de Mensalidades (Recarga)

Contexto e decisões em `tasks/plan.md` (**plano v5, aprovado**). Fases 0–2 (T1–T11) concluídas e commitadas. As **Fases 3–8 abaixo substituem as antigas Fases 3–5** (T12–T42). Verificação: `npm test` (em `server/`), `npm run lint` e `npm run build` (raiz), `npm audit`.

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
- [x] Build do front ok, API sobe do zero, git com commit limpo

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
- [x] Revisão com o usuário antes da Fase 2 (aprovada)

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
- [x] Decisões tomadas no plano v5: WhatsApp atrás de interface (Evolution primeiro, API oficial depois); PSP = banco do usuário. **Bloqueio que resta:** documentação da API do banco (Fase 5) e do FPanel/Qpanel (Fase 7)

**Riscos aceitos / a decidir antes de produção** (detalhe na resposta do checkpoint): bloqueio de conta pode ser usado para travar o login de outra pessoa por até 15 min; limites por IP ficam em memória (reiniciar zera); CSP do front depende de quem servir o HTML; `TRUST_PROXY` conforme a hospedagem; sem 2FA para admin; sem CI rodando `npm audit`; logs sem trilha de auditoria persistente.

## Fase 3 — Isolamento, Super ADM e fundação SaaS *(desbloqueada; usa provedor de pagamento de teste)*

> **Ordem de execução (v6, UI primeiro):** T12 ✔ → T13 ✔ → T14 ✔ → **T23 → T23b → ★V1 → T16 → T24 → T25 → T26 → S1 → S2 → S3 → S4 → ★Checkpoint S → S5a → S5b → S6 → S7 → T27 → T28 → T29 → T29b → T34 → T35a → T35b → ★V2 → T18 → T19 → T20 → T15 → T17 → T21 → T22 → Checkpoint C** → Fase 5 → resto da Fase 6 → Fase 7 → Fase 8. As marcas ★ são revisões visuais e funcionais **com o usuário**. Layout **único** para Super Admin e Revendedor (só as funções mudam).

- [x] **T12: Isolamento físico dos dados e processos** (L → 4 fatias) — feito: `server/bancos.js` (3 bancos, cada processo abre só os seus), `config-processo.js` (chaves por processo; o ADM recusa subir com chave de dados), `app-adm.js`/`index-adm.js`/`worker.js`/`jobs/`, `lib/plataforma.js` (contas + uso só em números + reconciliação), bloqueio de `ATTACH`; 209 testes (eram 177) + 7 mutações + verificado com 3 processos reais e nos bytes dos bancos; `docs/arquitetura-isolamento.md`. A adoção do `recarga.db` legado só ocorre no local padrão
  - **T12a** Camada de conexões com 3 bancos (`adm.db`, `plataforma.db`, `privado.db`), configuração por processo e entradas separadas (`index-adm.js`, `index-app.js`, `worker.js`), variáveis de ambiente por processo (`CHAVE_COFRE`/`CHAVE_DADOS` só em app/worker; `CHAVE_ADM` só em adm).
  - **T12b** Migrar as tabelas atuais para `privado.db` (usuários, sessões, recuperação, clientes, produtos, cobranças) **sem chaves estrangeiras para fora do arquivo** (recriar tabelas), criar `contas` em `plataforma.db` a partir dos admins existentes preservando os ids (`owner_id`), adaptar `test-utils.js` e a suíte.
  - **T12c** Barreira e testes: a conexão do `api-adm` responde `no such table` para **toda** tabela privada; ambiente do `api-adm` sem as chaves; teste estático que falha se código do Super ADM importar o módulo do `privado.db`; teste de esquema: `uso_conta`/`status_servicos` sem coluna de texto livre.
  - **T12d** Publicador de métricas (só inteiros/booleanos) e **job de reconciliação** entre arquivos (órfãos, contagens divergentes).
  - *Aceite:* as 177+ asserções atuais passam com o app dividido; nenhuma rota do Super ADM alcança dado privado; app atual (login, produtos, clientes, renovação, senha) funciona igual.
  - *Verificação:* `npm test`, `npm run lint`, subir os 3 processos e rodar a sondagem existente; abrir `adm.db`/`plataforma.db` e confirmar ausência de dado privado.
  - Dependências: nenhuma (Fases 1–2) · Arquivos: `server/db.js`, `server/app.js` (dividir), `server/index-*.js`, `server/worker.js`, `server/migrations/{adm,plataforma,privado}/`, `server/test-utils.js`, `docs/arquitetura-isolamento.md`

- [x] **T13: Autenticação do Super ADM** (L → 5 fatias; **revisão de segurança própria ao fim**) — concluída: 275 testes, 15 mutações pegas, sondagem adversarial em produção limpa; veja `docs/super-adm-acesso.md`
  - **T13a** Rotas por caminho: `/login` dos compradores **sem qualquer menção** ao Super ADM; `/acesso-restrito` (configurável por `VITE_ADM_PATH`, `noindex`, **chunk sob demanda**: o bundle dos compradores não contém o caminho nem o texto); `POST /api/login` recusa o Super ADM como credencial errada. *Aceite:* bundle e tela pública sem link/texto de acesso ADM; Super ADM não entra por `/api/login`.
  - **T13b** `npm run adm:setup` (prompt oculto): usuário, senha ≥ 14 (aceita frase, rejeita senhas comuns), e-mail oficial, **TOTP** confirmado com o 1º código, **10 chaves de resgate** exibidas uma vez (só hash scrypt no banco), trava definitiva, índice único. *Aceite:* varredura prova que não há credencial no código; setup roda uma vez; 2º superadmin impossível.
  - **T13c** Login em 2 etapas (senha → TOTP com janela ±1 e **anti-replay**), `adm_sessoes` (cookie `__Host-adm`, `SameSite=Strict`, 2 h + 20 min ocioso), bloqueio progressivo por usuário e IP, respostas e tempos neutros, **alertas** por e-mail com link "Não fui eu", **step-up** (senha + 2FA) para ações críticas, lista de IPs opcional.
  - **T13d** Recuperação: e-mail oficial + **OTP de 8 dígitos** (10 min, 5 tentativas, uso único) **+ TOTP** na mesma chamada, resposta sempre neutra; **chave de resgate substitui só o fator perdido**; `npm run adm:resgate` no servidor para perda total.
  - **T13e** Painel **Segurança da Conta**: trocar usuário/senha/e-mail (carência de 24 h + aviso ao antigo), reconfigurar 2FA, **regenerar chaves** (as antigas morrem), sessões ativas (revogar uma), **encerrar todas**, histórico (`adm_eventos_seguranca` append-only por trigger).
  - *Verificação:* testes por fatia + **mutação** nos controles + sondagem adversarial no `/acesso-restrito`; grep de segredos em log; teste do `adm:resgate`.
  - Dependências: T12 · Arquivos: `server/adm/*`, `server/routes/adm/*`, `server/scripts/adm-setup.js`, `server/scripts/adm-resgate.js`, `src/App.jsx`, `src/pages/adm/*`, `server/migrations/adm/`

- [x] **T14: `contas` com 4 status, conta de uso próprio e ponte de identidade** (M) — concluída: 313 testes, 15 mutações pegas; destino da ponte é autoritativo no `privado.db` (designação só por comando no servidor); veja `docs/super-adm-acesso.md` §4B
  - *Aceite:* `contas.status` ∈ ATIVO/PENDENTE/TEMPORARIO/DESATIVADO com transições validadas; conta do Super ADM marcada `uso_proprio`; **ponte**: bilhete assinado, uso único, 60 s, aceito pelo `api-app` **só** para a conta `uso_proprio`; **teste gerado de isolamento** percorre toda tabela e rota com 2 contas + Super ADM (404 e banco inalterado).
  - *Verificação:* `isolamento.test.js`, mutação na ponte (bilhete para outra conta deve falhar).
  - Dependências: T13 · Arquivos: `server/routes/adm/contas.js`, `server/lib/ponte.js`, `server/isolamento.test.js`

- [x] **T15: Planos do sistema + vitrine pública** (M) — absorve as antigas T19/T20
  - ✔ Feito: `planos_sistema` (plataforma migration 005, CAS por versão), `lib/planos-sistema.js`, `adm/rotas-planos.js`, `GET /api/vitrine` pública (campos fechados, cache 60 s), tela Super ADM `PlanosSistema.jsx`, vitrine `#planos` com link no Login. Limitação: telas do Super ADM com 2FA não vistas no navegador; seletor de plano na ativação manual fica para depois.
  - *Aceite:* Super ADM cria/edita plano (nome, preço em centavos, duração em meses/dias, limite de clientes, ativo, vitrine); vitrine pública lista só planos ativos, mostra "como funciona" e funcionalidades; plano inativo some.
  - *Verificação:* testes de API + navegador (criar plano no ADM → aparece na vitrine).
  - Dependências: T14 · Arquivos: `server/routes/adm/planos.js`, `server/routes/publico/vitrine.js`, `src/pages/vitrine/*`

- [x] **T16: Cofre de credenciais write-only + `audit_log`** (M)
  - Feito: `lib/cofre.js` (API só definir/revogar/status/usar/registrarTeste), chave própria `CHAVE_COFRE` (≠ dados; obrigatória em produção), migração 011 (cifrado AAD conta+tipo, apagado ao revogar, eventos append-only), rotas `/api/cofre` (senha atual exigida; ponte dispensa), publica `pagamento_configurado`. Mutação: 8/8 reais mortas. UI das credenciais vem na T28.
  - *Aceite:* AES-256-GCM, AAD `cofre:{conta}:{campo}`, chave própria; só **substituir/revogar/testar conexão**; a API devolve "configurado em …"; **nenhuma** rota, log ou exportação devolve segredo; `api-adm` não tem a chave; cada uso do segredo gera `cofre_uso` sem valor; `logger` remove `key/apikey/access_token`.
  - *Verificação:* testes + grep de segredos em logs e bytes do banco + mutação (função que devolve segredo deve quebrar teste).
  - Dependências: T12 · Arquivos: `server/lib/cofre.js`, `server/routes/app/integracoes.js`, `server/lib/logger.js`

- [x] **T17: Checkout → `PENDENTE` → webhook de teste → `ATIVO`** (M)
  - *Aceite:* visitante informa nome, e-mail e WhatsApp; **pedido com snapshot** (preço/duração/limite do servidor); `FakeBankProvider` + webhook de teste assinado; webhook repetido = 1 ativação; valor divergente → `REVISAO_MANUAL`; e-mail já existente não é revelado; comprador recebe **convite** para definir a própria senha; pendentes sem pagamento são limpos após prazo.
  - *Verificação:* testes de concorrência/idempotência + fluxo no navegador.
  - Dependências: T15, T16 · Arquivos: `server/routes/publico/checkout.js`, `server/lib/bank/{provider,fake}.js`, `server/routes/publico/convite.js`

  - ✔ Feito (26/11/2026): plataforma migração 006 (`pedidos_checkout` com snapshot, `eventos_pagamento` idempotente), `lib/bank/fake.js` (HMAC do corpo bruto, tempo constante), `lib/checkout.js`, `routes/checkout.js` (POST /api/checkout, GET /pedido/:token, POST /webhook, simulação só em dev), limitador próprio, job `pedidosAgora` (expira em 24 h; apaga expirados após 7 dias; revisão manual nunca é apagada), telas `Checkout.jsx` (#comprar/ID) e botão na vitrine. E-mail existente não é revelado: pedido igual e pagamento vai para REVISAO_MANUAL. 10 testes novos; mutação: 2 sobreviventes equivalentes (guarda de evento repetido, formato da assinatura — outras defesas cobrem). **Limitações:** plano gratuito não é vendido online; o Super ADM ainda não tem tela para pedidos em revisão (ficam no banco e na auditoria); em produção a venda fica desligada (503) até haver banco real (Fase 5) ou BANCO_FAKE=true; modo teste exibe botão 'simular pagamento' só no Vite dev.
- [x] **T18: Limite atômico, `uso_conta`/`status_servicos`, `TEMPORARIO`/`DESATIVADO` e expiração** (M)
  - *Feito (26/11/2026):* migração 022 (`assinatura_local` = cópia de status/limite do plataforma.db + gatilhos no `clientes`: assinatura inativa e limite impostos NA instrução que grava — 20 cadastros simultâneos com 1 vaga = 1 sucesso; vale para cadastro, importação e restauração); `lib/assinatura.js` (sincroniza a cada requisição e no worker; TEMPORARIO vencido já conta como DESATIVADO); middleware: conta PENDENTE/DESATIVADA só acessa /me, /conta, /logout, /login, senha (402 nas demais; nada apagado; conta de uso próprio/ponte nunca bloqueada); `GET /api/conta`; importação tudo-ou-nada pelas vagas; sem WhatsApp, régua nem cobranças para conta sem acesso (`ASSINATURA_INATIVA`); job `assinaturasAgora` (expira TEMPORARIO → DESATIVADO e sincroniza); painel: cartão "Limite de clientes", tela de renovação e aviso na importação. Mutação 12/12. **Falta (T22/T17):** o fluxo de renovar/pagar pela tela (hoje: "fale com o suporte"). A conta de uso próprio não pode ser desativada (trava do banco, confirmada na demonstração).
  - *Aceite:* criar/importar/restaurar cliente confere `assinatura ativa` e `contagem < limite` **na mesma transação** (no `privado.db`); 20 criações simultâneas no limite−1 resultam em exatamente 1 sucesso; `TEMPORARIO` vira `DESATIVADO` sozinho; desativado: login só para renovar, sem WhatsApp/automações, **nada apagado**; contadores só números/booleanos.
  - Dependências: T12, T17 · Arquivos: `server/services/limite.js`, `server/jobs/expiracao.js`, `server/routes/clientes.js`

- [x] **T19: Painel Super ADM — compradores** (M)
  - *Feito (26/11/2026):* plataforma.db migração 003 (plano, valor, duração, vencimento e contato comercial — o e-mail de LOGIN continua só no privado.db); `alterarAssinatura` + `POST /api/adm/contas/:id/assinatura` (senha + 2FA + motivo; só os 7 campos permitidos; null limpa; validação dupla com CHECK no banco; auditoria sem contato pessoal; nada grava se algo for inválido ou não mudou), `GET /contas?status=` (filtro validado) e `GET /contas/:id/historico`; lista com lista fechada de campos; tela Revendedores com filtros por situação, plano/valor/vencimento/contato, editar assinatura, alterar situação e histórico. Mutação 12/12. **Não conferido no navegador** (o login do Super ADM exige 2FA no processo adm). **Fica para T20/T17/T22:** nada age sobre `vence_em` ainda (renovação, ativação automática e venda são das próximas tarefas).
  - *Aceite:* lista com nome, WhatsApp de contato, e-mail, plano, valor, vencimento, status, **`5 / 10 em uso`** e checklist booleano; filtros por status; edição de vencimento/preço/duração/limite/status **com motivo + step-up + auditoria**; **teste de matriz e de resposta provam que nada privado aparece** (cliente final, produtos, mensagens, QR, credenciais).
  - Dependências: T14, T18 · Arquivos: `server/routes/adm/compradores.js`, `src/pages/adm/Compradores.jsx`, `server/rotas-adm.test.js`

- [x] **T20: Ativação/edição manual (venda direta)** (M)
  - *Feito (26/11/2026):* plataforma.db migração 004 (`convites_ativacao` com token só em hash e um pendente por e-mail, `pagamentos_manuais` imutável/sem delete, `trocas_email`); `lib/ativacao.js` + rotas adm (nova ativação por CONVITE idempotente por chave, reenviar/cancelar, pagamento manual idempotente que estende o vencimento e pode reativar, troca de e-mail só PEDIDA) — tudo com senha + 2FA + motivo + auditoria sem e-mail/contato; app: `POST /api/convite/verificar|aceitar` (público, resposta neutra, uso único, senha escolhida pelo comprador, contrato aplicado) e job do worker que aplica a troca de e-mail, encerra sessões e avisa o e-mail antigo (mascarando o novo) e o novo; telas: Nova ativação, Convites, Pagamento manual, Trocar e-mail (Revendedores) e página do convite (`#convite/<token>`, token removido da barra de endereço). Mutação 17/17. Conferido no navegador: o convite foi aceito e a conta criada. **Parte do Super ADM (modais) não vista na tela (exige 2FA).** O link do convite usa `APP_URL` do api-adm.
  - *Aceite:* Super ADM cadastra comprador, escolhe plano/duração/valor/vencimento e marca **Ativo**; cria **pagamento manual** no faturamento; **idempotente** (chave de idempotência); envia **convite** para o comprador definir a própria senha (o Super ADM nunca vê nem define a senha); troca de e-mail do comprador só com step-up + motivo + aviso aos dois e-mails.
  - Dependências: T19 · Arquivos: `server/routes/adm/ativacao-manual.js`, `server/lib/email.js`

- [x] **T21: Templates gerais do sistema + configurações globais + renderizador** (M)
  - *Aceite:* Super ADM cria/edita templates padrão (régua: dias antes, vencimento hoje, atraso, confirmação) que **semeiam** contas novas sem sobrescrever personalizações; **renderizador por allowlist** (`{nome} {plano} {data} {valor} {dias_restantes} {link_pagamento} {empresa}`), placeholder desconhecido rejeitado ao salvar; **formato de data** por presets (`20/11/2026`, `20/NOV/2026`, `20 nov 2026`, `20 de novembro de 2026`) aplicado à string `YYYY-MM-DD` sem passar por fuso; exemplo "Carlos / academia" sai preenchido.
  - *Verificação:* todos os presets × datas de borda (fim de mês/ano, bissexto).
  - Dependências: T14 · Arquivos: `server/lib/templates.js`, `server/routes/adm/templates.js`, `server/lib/formato-data.js`
  - ✔ Feito (26/11/2026): `lib/formato-data.js` (6 presets sobre a string AAAA-MM-DD, sem fuso; pior caso de 23 caracteres entra na validação de tamanho), migração privado 023 (recria `config_conta` com o CHECK novo, dados preservados), plataforma 007 `templates_sistema`, `lib/templates-sistema.js` (mesma validação dos textos das empresas, versão CAS, restaurar, prévia 'Carlos / academia'), rotas `/api/adm/textos-padrao` (nome sem 'template' para manter a trava de isolamento), `lib/semear-templates.js` (conta NOVA por cadastro ou convite recebe cópia; nunca sobrescreve), tela Super ADM 'Textos padrão'. 4 testes novos; mutação 9/9 (um sobrevivente apontado e coberto). **Não feito:** 'configurações globais' além dos textos e do formato de data (nada no aceite pedia mais); tela do Super ADM não vista no navegador (2FA). Mudança no texto padrão vale só para contas criadas depois.

- [x] **T22: Renovação logado + histórico + aviso de expiração** (S)
  - *Aceite:* comprador renova a própria assinatura (a partir do vencimento se vigente; de hoje se vencida); duplo clique = 1 renovação; banner de expiração no painel; histórico de pedidos.
  - Dependências: T17, T18 · Arquivos: `server/routes/app/assinatura.js`, `src/pages/main/Assinatura.jsx`
  - ✔ Feito (26/11/2026): plataforma migração 008 `pedidos_renovacao` (snapshot do plano, uma cobrança aberta por conta+plano), `lib/renovacao.js` (vigente soma a partir do vencimento; vencida, de hoje; idempotente; valor errado/tardio vai para revisão e a conta não muda; plano novo leva o limite dele, mesmo plano preserva o limite combinado), `routes/assinatura.js` (só admin da PRÓPRIA conta, liberada com assinatura vencida; GET /, POST /renovar, GET /pedidos/:id), mesmo webhook assinado da compra, permissão `assinatura:gerenciar`, histórico (Pix + pagamentos manuais, sem o motivo interno do suporte), `/api/conta` com plano e vencimento, job de expiração. Front: tela Assinatura, banner de vencimento (≤ 7 dias ou vencida), renovar direto na tela de conta inativa. 9 testes de servidor + 2 de front. Mutação: 13 mutações, 2 sobreviventes equivalentes/não cobertos. **Limitações:** nada desativa sozinho a conta por `vence_em` passado (só o aviso; a regra de bloqueio por atraso fica para decisão do produto); conta de uso próprio/ponte bloqueada na rota sem teste dedicado; pedidos de renovação em revisão manual ainda sem tela do Super ADM.

### Checkpoint C — Super ADM e fundação
- [x] Todos os testes verdes; mutação nos controles novos; **sondagem adversarial** estendida (`/acesso-restrito`, recuperação, ponte, vitrine/checkout) em modo produção; grep de dados sensíveis em logs e **bytes dos três bancos**; revisão do `security-auditor`; `npm audit` zerado.
  - ✔ Checkpoint C (26/11/2026): 571 testes de servidor + 44 de front verdes, lint limpo, `npm audit` = 0 vulnerabilidades (raiz e servidor). **Sondagem adversarial em produção** (processo real, NODE_ENV=production; scripts fora do repositório): app dos compradores — 503 sem banco, webhook 401 em 5 variações de assinatura, 15 webhooks simultâneos = 1 convite, valor divergente em análise, tokens inválidos 404, rotas do adm inexistentes (404), Origin estranha 403, corpo gigante 413, logs sem e-mail/telefone/nome/token/segredo, bancos sem token em claro; processo do Super ADM — 16 rotas protegidas 401, rotas de comprador 404, não abre privado.db. A sondagem achou **1 falha real nossa (corrigida):** o limitador do checkout/renovação nunca era aplicado (edição em seguranca.js não entrou) — agora a rota exige o limitador para subir e há teste (429). **Revisão do security-auditor:** nenhum achado alto; corrigidos: evento de pagamento consumido antes do efeito (agora desfeito em erro inesperado e a conta volta a ATIVO na mesma transação), corrida na criação de texto padrão (500→409), simulação de pagamento com falha fechada. **Pendências decididas para depois:** (a) troca de e-mail pelo Super ADM sem carência permite tomada de conta se ele for comprometido → exigir confirmação/carência de 72 h; (b) Super ADM conhece o token do convite (poderia aceitar com senha dele) → mover geração do token e envio do e-mail para o app/worker; (c) WhatsApp do comprador guardado sem uso em pedidos PAGO → não gravar ou apagar; (d) 2FA do Super ADM desligado por decisão atual (T42); (e) /api/adm/saude antes das proteções de IP, limitador faltando em /contas/:id/*, pagamento duplicado sem trilha de auditoria, sem TRUST_PROXY o limite por IP é compartilhado.
  - ✔ Pendências do Super ADM corrigidas (26/11/2026): plataforma migração 009. (a) **Troca de e-mail** só vale após carência de 72 h E depois de o e-mail ANTIGO ser avisado com link de cancelamento (token gerado pelo worker, só o hash no banco; Super ADM não o vê); `POST /api/troca-email/cancelar` pública e neutra, página `#cancelar-troca/…`; sem conseguir avisar, não aplica; conta que sumiu vira FALHOU. (b) **Convite**: o Super ADM só PEDE o envio (`envio_pendente`); o worker gera o token real e envia direto ao comprador (falha no envio volta a pendente; cancelado/vencido nunca é enviado; o processo ADM não tem mais e-mail de convite nem APP_URL). (c) WhatsApp do pedido zerado ao pagar. (e) limitador também em `/contas/*` do ADM; pagamento duplicado deixa trilha `pagamento_duplicado` na auditoria. 9 testes novos (adm/endurecimento) + ajustes; 577 testes verdes; mutação: 10 mutações, sobreviventes só equivalentes (formato do token já coberto pelo typeof/estado). **Ainda aberto:** 2FA do Super ADM desligado (T42); /api/adm/saude antes das proteções de IP; sem TRUST_PROXY o limite por IP é compartilhado.
- [ ] Revisão com o usuário antes da Fase 4.

## Fase 4 — Painel do ADM (comprador)

- [x] **T23: Design system + shell (layout único)** (M) — concluída: tokens CSS (claro/escuro, teal), `src/ui/*` (Shell, DataTable, Modal, Paleta Ctrl+/, Toast, Confirmar, blocos), roteamento por caminho, `Home.jsx` desmembrado em `src/painel/*`; Clientes e Planos reescritos com os componentes novos (mesmas funções); 16 testes (contraste WCAG nos dois temas, tabela, caminhos, menu por papel); bundle dos compradores sem menção ao Super Admin
  - *Aceite:* tokens CSS (tema claro padrão e escuro opcional, paleta teal); componentes `Shell` (sidebar recolhível, drawer no celular, topbar com busca `Ctrl+/`), `DataTable` (ordenar, buscar, colunas visíveis, paginação, seleção, estados vazio/carregando/erro), `Modal`, `Campo`, `StatCard`, `Toast`; roteamento por caminho; telas atuais (clientes, produtos) migradas **sem perder função**; **teste de contraste ≥ 4,5:1** nos dois temas; navegação por teclado; lint/build limpos.
  - Dependências: T14 · Arquivos: `src/ui/*`, `src/painel/*`, `src/pages/main/Home/*` (desmembrar), `src/css/*`

- [x] **T23b: Painel unificado do Super Admin** (M) — concluída: um login abre o painel completo (mesmo layout) + seção Plataforma (Revendedores, Segurança da conta); ponte automática; sessão da ponte 2 h/20 min; **2FA desligado por decisão do dono nesta fase** (chave `ADM_2FA`); falta só `conta:uso-proprio --criar`
  - *Aceite:* login restrito → **ponte automática** (o login já vale como confirmação de identidade) → mesmo shell com a seção **Plataforma** (Revendedores, Planos do sistema, Segurança); sessão da ponte de **2 h/20 min** (coluna `origem`), **sair encerra as duas**, queda de uma derruba a outra; `npm run conta:uso-proprio -- --criar` (administrador **sem senha de login**); botão "Meu ambiente" removido; revendedor **não** vê Plataforma e as rotas dela dão 401/404; bundle dos compradores sem menção.
  - Dependências: T23 · Arquivos: `src/gestao/*`, `server/sessao.js`, `server/routes/ponte.js`, `server/lib/uso-proprio.js`, `server/adm/rotas-auth.js`

- [ ] **★V1 — Revisão visual com o usuário:** shell e telas atuais nos dois temas e no celular, antes de continuar.

- [x] **T24: Dashboard com módulo `metricas` + Despesas mínimas** (M) — concluída: `services/metricas.js` (uma definição por métrica, dia de São Paulo), `GET /api/dashboard` (operador sem dinheiro), despesas (CRUD lógico), renovar passa a gravar cobrança PAGA na mesma transação, gráficos SVG sem NaN/Infinity; 11 testes do servidor + 3 do front
  - *Aceite:* cards (Total, Inadimplentes, Ativos, Expiram hoje), Resumo Financeiro (Recebido, Despesas, Lucro Real, A Receber), gráficos; **uma só definição de cada métrica** no servidor, fuso SP; base semeada com valores conhecidos bate com o esperado; estado vazio **sem `Infinity`/NaN**; Despesas = lançamento mínimo (descrição, valor, data, categoria).
  - Dependências: T23 · Arquivos: `server/services/metricas.js`, `server/routes/dashboard.js`, `server/routes/despesas.js`, `src/pages/main/Dashboard.jsx`

- [x] **T25: Clientes completo** (M)
  - Feito: campos notificações/telas/notas/vencimento manual (migração 012), CSV seguro (`lib/csv.js`: fórmula neutralizada, ≤300 mil caracteres, sem byte nulo), `GET /api/clientes/csv`, `POST /api/clientes/importar` (prévia + confirmar, ≤500, dedupe de contato), `POST /api/clientes/excluir-lote`, teste de que o cliente final não tem login. Mutação 12/12. **Pendente:** regra de limite de clientes (depende da T18).
  - *Aceite:* campos (WhatsApp, vencimento, `notificações` Sim/Não, plano, nº de telas, notas, dados de acesso **cifrados**), filtros por vencimento, busca, **import/export CSV seguro** (lotes ≤ 500, proteção a fórmula, mesma regra de limite, pré-visualização); **sem** código de acesso nem "URL de login do cliente"; teste de que **não existe rota de login do cliente final**.
  - Dependências: T18, T23 · Arquivos: `server/routes/clientes.js`, `server/lib/csv.js`, `src/pages/main/Clientes.jsx`

- [x] **T26: Planos do ADM com imagem por plano** (M)
  - Feito: `lib/imagem.js` (PNG/JPEG/WebP por conteúdo, reescreve o arquivo sem EXIF/texto/perfil/cauda, 500 KB, 32–2000 px; sem dependência nativa), migração 013 (`arquivos` + `produtos.imagem_arquivo_id`), rotas PUT/GET/DELETE de imagem (tipo fixo, nosniff, só da conta), clientes e receita por plano (receita só admin), editar plano. Verificado com PNG/JPEG/WebP reais do navegador. Obs.: é reescrita do contêiner, não decodificação completa.
  - *Aceite:* CRUD de planos (valor fixo, duração, vencimento) com clientes por plano e receita gerada; **upload de imagem**: só PNG/JPEG/WebP por conteúdo, limites de tamanho e dimensões, **recodificação** (remove EXIF e payloads), nome aleatório, nunca por URL pública; `produtos.imagem_arquivo_id`.
  - Dependências: T23 · Arquivos: `server/routes/produtos.js`, `server/lib/imagem.js`, `server/migrations/privado/*_arquivos.sql`

### Fase S — Contratações individuais *(v7; entra ANTES da T27: Templates, Cobranças, Envio e Pagamento dependem dela)*

> Cada serviço de cada cliente tem suas regras. Plano = modelo. Detalhe do modelo em `tasks/plan.md` (seção v7). Fixtures de ouro: Cláudia/Yoga e clientes A–E.

- [x] **S1: Motor de recorrência e fuso da empresa (puro)** (M)
  - Feito: `lib/recorrencia.js` (validarRegra, regraPadrao, proximoVencimento, gerarCalendario, valorProporcional, proximoAposPagamento, politicaPadrao), `lib/datas.js` com `hoje(agora, fuso)` e `fusoValido`; 16 testes (Cláudia, clientes A–E, propriedades com 500 sorteios, bissexto 2028, 31→28→31). Mutação 16/16. Decisões assumidas: dia fixo/meses mantêm o calendário; intervalo de dias recomeça no pagamento se atrasado; personalizada = datas informadas.
  - *Aceite:* `lib/recorrencia.js` sem banco: dia fixo (D=29/30/31 ajusta ao fim do mês curto e **volta ao D**: 31/01→28/02→31/03; bissexto), a cada N dias, a cada M meses (30/11+3→fim de fev), pagamento único, personalizada (datas informadas); `lib/datas.js` aceita `fuso` da empresa (validado por `Intl`; padrão São Paulo); **tabela de casos** com ≥ 60 datas (virada de mês/ano, 28/29/30/31, bissexto 2028) + teste de propriedade (a sequência é estritamente crescente e nunca passa do dia pedido); proporcional sugerido = valor × dias ÷ ciclo (arredondamento em centavos, sem perder centavo).
  - Verificação: `node --test server/recorrencia.test.js`; mutação (âncora do dia, clamp, +N/+M).
  - Dependências: T26 · Arquivos: `server/lib/recorrencia.js`, `server/lib/datas.js`, `server/recorrencia.test.js`

- [x] **S2: Modelo de dados das contratações + migração do legado** (M)
  - Feito: migração 014 (`contratacoes`, `contratacao_historico` append-only, vínculo/ciclo/motivo na cobrança, padrões no plano), backfill sem mudar vencimento (validado no banco do demo: 0 divergências, cobranças ligadas), gatilhos de empresa/PAGA imutável/ciclo único/remoção do cliente, `lib/contratacoes.js` (espelho + reconciliar na inicialização). Mutação 25/25. Decisões: "SUBSTITUIDA" virou **motivo** de cobrança CANCELADA (`cancelada_motivo`); intervalo de dias até 3650; o espelho (1 por cliente) vale até a S6 inverter a fonte da verdade.
  - *Aceite:* migração `contratacoes`, `contratacao_historico` (append-only por gatilho), `cobrancas.{contratacao_id, periodo_inicio, periodo_fim, ciclo}`, `UNIQUE(contratacao_id, vencimento_ref)` para cobranças vivas, **PAGA imutável** (gatilhos recusam UPDATE de valor/vencimento/vínculo e DELETE), CHECKs de modalidade/status/datas; `produtos` ganha os padrões; **backfill**: cada cliente com plano vira 1 contratação sem mudar nenhum vencimento; `clientes.vencimento` vira cache derivado; teste da migração sobre banco com dados antigos; ids gerados pelo servidor; nenhum índice/consulta sem `owner_id`.
  - Dependências: S1 · Arquivos: `server/migrations/privado/014_contratacoes.sql`, `server/lib/contratacoes.js`

- [x] **S3: API de contratações (criar, prévia, listar)** (M)
  - Feito: `POST /api/clientes/:id/contratacoes`, `POST /api/contratacoes/previa`, `GET /api/contratacoes` (filtros), `GET /api/contratacoes/:id`, `GET /api/clientes/:id/contratacoes`; permissões `contratacoes:ler/escrever` (operador só lê); `services/contratacoes.js` (validação, prévia, criação com histórico), `dataDeGeracao`, `ativarAgendadas`. Criar **não gera cobrança** (a cobrança nasce na data do primeiro aviso). Cortesia = 1º período de graça e 1ª cobrança no ciclo seguinte; proporcional calculado ou informado; sem primeiro vencimento = começa cobrando no início; envio duplo = 409. 14 testes, mutação 26/26. **Falta ligar `ativarAgendadas` ao worker (T35b).**
  - *Aceite:* `POST /api/clientes/:id/contratacoes` com plano-modelo + personalização (nome, valor, início, validade, **primeiro vencimento**, modalidade, período inicial integral/proporcional/cortesia, avisos); `POST /api/contratacoes/previa` devolve os **próximos N vencimentos e valores** (mesmo motor); `GET` por cliente e geral; **Cláudia: início 01/12 + 1º vencimento 10/12 ⇒ nenhuma cobrança em 01/12**; cortesia não cria cobrança e não é cobrada depois; valores/datas validados no servidor; admin apenas; `contratacao_historico` registra a criação; **clientes A–E** reproduzidos como testes.
  - Dependências: S2 · Arquivos: `server/routes/contratacoes.js`, `server/services/contratacoes.js`

- [x] **S4: Alterar com escopo, suspender, reativar, cancelar** (M)
  - Feito: `PATCH /api/contratacoes/:id` (escopo PROXIMA|FUTURAS, versão, motivo opcional), `POST .../suspender|reativar|cancelar`, `GET .../historico`, `GET .../cobrancas` (financeiro); `services/contratacao-edicao.js`, `services/cobranca-ciclo.js` (`gerarCobrancasDevidas`, idempotente), migração 015 (ajuste pontual "só a próxima", um aberto por serviço). Pendente sem tentativa de pagamento = atualizada no lugar; com `txid` = cancelada (`SUBSTITUIDA`) + nova; em revisão manual não se mexe; PAGA intocável; mover para data com cobrança viva = 409. Só serviço MANUAL (o espelho é só leitura até a S6). 20 testes, mutação 41/42 (1 equivalente). **Pendente:** ligar `gerarCobrancasDevidas`/`ativarAgendadas` ao worker e o cancelamento dos avisos na T35b (a régua calcula do estado, então reprograma sozinha).
  - *Aceite:* `PATCH` exige `escopo` (`PROXIMA` | `FUTURAS`) e `motivo`; **PROXIMA** grava ajuste pontual consumido uma vez, **FUTURAS** muda a regra; compare-and-swap por `versao` (duas abas = 1 vence, outra recebe 409 com o estado atual); **cobrança pendente**: sem `txid` é atualizada com histórico, com `txid` vira `SUBSTITUIDA` e nasce a nova **sem duplicar**; cobrança PAGA intocável; suspensa/cancelada não gera cobrança nem aviso; reativar pede novo próximo vencimento; avisos antigos do vencimento anterior são cancelados (chave `(contratacao, vencimento_ref, tipo)`).
  - Dependências: S3 · Arquivos: `server/routes/contratacoes.js`, `server/services/contratacoes.js`, `server/services/cobranca-ciclo.js`

### Checkpoint S — Contratações
- [x] Testes (432), lint, build, `npm audit` (0 vulnerabilidades) verdes; mutação feita em S1–S4; sondagem adversarial feita em 26/11/2026 contra a API de demonstração (IDOR em 6 rotas → 404, escopo/valor/versão inválidos → 400, edição concorrente → 200+409, serviço em cliente alheio → 404); cenários Cláudia, B, C, D, E, dia 31 e cortesia conferidos (sem cobrança na criação). Falta só a **validação do usuário** (a tela chega na S5; até lá, só pela API).

- [x] **S5a: Tela "Serviços do cliente" + Adicionar serviço** (M)
  - *Aceite:* na lista de Clientes, ação **Serviços** abre a lista de contratações do cliente (serviço, valor, próximo vencimento, situação); **Adicionar serviço** abre a **tela completa** (seções Serviço · Início · Cobrança · Validade · Avisos) com os padrões do plano preenchidos e editáveis e **prévia dos próximos vencimentos** ao vivo (chama `/previa`); mensagens de erro claras; teclado e celular.
  - Dependências: S3 · Arquivos: `src/painel/Servicos.jsx`, `src/painel/AdicionarServico.jsx`

- [x] **S5b: Editar com pergunta de escopo, situação e histórico** (M)
  - *Aceite:* editar abre a pergunta **"só na próxima cobrança" ou "nesta e nas futuras"**; suspender/reativar/cancelar com confirmação; aba **Histórico** (quem, quando, antes → depois, escopo, motivo); conflito de versão mostra o estado atual.
  - Dependências: S4, S5a · Arquivos: `src/painel/EditarServico.jsx`, `src/painel/HistoricoServico.jsx`

- [x] **S6: Reflexos no restante do sistema** (M)
  - *Feito (26/11/2026):* métricas e lista por serviço (cliente = pior serviço; `semServico` à parte; a receber soma serviços); `POST /api/contratacoes/:id/pagamento` (baixa única por versão, avança pela regra/política); aviso de duplicado no cadastro (mesma empresa; sem bloquear nem mesclar); padrões de recorrência no plano. **Ficou para depois:** inverter a fonte da verdade (o cadastro simples ainda cria o serviço-espelho), CSV de importação ainda recusa contato repetido (o aviso vale no cadastro um a um), mutação do S6.
  - *Aceite:* **renovar manual** passa a renovar a contratação (mesma baixa por compare-and-swap, sem renovação dupla); **métricas/Dashboard** contam contratações (cliente = pior serviço; "sem serviço" à parte) e batem com a base semeada; **cadastro rápido** (cliente + plano) cria a 1ª contratação com os padrões; **CSV** continua 1 linha por cliente+plano; **plano-modelo** com os padrões de recorrência/validade/avisos (mudar plano não altera contratações); **duplicado vira aviso** ("já existe cliente com este contato: adicionar serviço a ele?"), sem bloquear e sem mesclar.
  - Dependências: S4, S5a · Arquivos: `server/routes/clientes.js`, `server/services/metricas.js`, `server/routes/produtos.js`, `src/painel/*`

- [x] **S7: Isolamento entre empresas e identificadores** (S)
  - *Feito (26/11/2026):* `server/contratacoes-isolamento.test.js` (5 testes: mesma pessoa em duas empresas, cobranças/pagamentos/dashboard por empresa, identificadores internos, gatilhos do banco, régua por empresa); `isolamento.test.js` agora ataca `/api/contratacoes/:id` com recurso real e vigia o nome do serviço contra vazamento ao Super ADM. Mutação: filtros de empresa da edição e das métricas detectados. Links/tokens por cobrança ficam para a Fase 5 (não há página de pagamento ainda).
  - *Aceite:* mesma pessoa (mesmo nome **e** mesmo WhatsApp) em duas empresas ⇒ registros separados, nenhuma enxerga a outra; id de contratação/cobrança de outra empresa ⇒ 404; `isolamento.test.js` gerado cobre as rotas novas; nenhum identificador é derivado de nome/telefone; links/tokens amarrados a uma cobrança.
  - Dependências: S4 · Arquivos: `server/isolamento.test.js`, `server/contratacoes-isolamento.test.js`

- [x] **T27: Templates do ADM por plano e por régua** (M)
  - *Feito (26/11/2026):* migração 016 (`templates_mensagem`, único por empresa/finalidade/plano, gatilho de empresa); `lib/templates.js` (13 padrões no código, allowlist de 8 variáveis, `{empresa}` obrigatória, pior caso 1024/4096, renderização em uma passada, resolução plano → conta → padrão); rotas admin-only (CRUD com versão, prévia, resolver); tela Templates com chips, prévia ao vivo e contador. Mutação 8/8. **Fica para depois:** formato de data e nome da empresa vêm da T28 (hoje DD/MM/AAAA); o envio real usa `resolverTemplate`/`renderizar` na T35a/T35b.
  - *Aceite:* resolução **plano + finalidade → finalidade da conta → padrão do sistema**; `com_imagem`; validação ao salvar: placeholders permitidos, sem lógica/HTML, **comprimento no pior caso** ≤ 1024 com imagem e ≤ 4096 sem; prévia com dados fictícios; formato de data da conta.
  - **v7:** variáveis novas `{servico}` e `{empresa}`; a validação **exige `{empresa}`** (ou injeta o cabeçalho com o nome da empresa) para o cliente com serviços de duas empresas no mesmo WhatsApp saber quem cobra.
  - Dependências: T21, T26, **S4** · Arquivos: `server/routes/templates.js`, `server/lib/templates.js`

- [x] **T28: Configurações** (M)
  - *Feito (26/11/2026):* migração 017 (`config_conta`: empresa, WhatsApp, fuso do Brasil, formato de data, método de pagamento, chave Pix, token de webhook por conta, logos/favicon com gatilho de empresa); `GET/PUT /api/config` parcial e validado, `POST /api/config/webhook/regenerar` (pede senha), imagens pelo upload seguro, status das integrações lido do cofre (segredo nunca volta); tela Configurações; prévia dos templates usa nome e formato da empresa. Mutação 7/7. **Fica para depois:** o fuso configurado ainda não é lido pelas rotinas de data (T35); logos ainda não aparecem no menu; a rota do webhook em si é da Fase 5.
  - *Aceite:* dados da empresa, logos claro/escuro e favicon (mesmo upload seguro), formato de data, pagamento via **cofre** (campo em branco = manter; nunca devolvido), chave PIX manual, URL de webhook com segredo por conta, status das integrações.
  - Dependências: T16, T26 · Arquivos: `server/routes/config.js`, `src/pages/main/Configuracoes.jsx`

- [x] **T29: Notificações no painel (estruturadas)** (M)
  - *Feito (26/11/2026):* migração 018 (`notificacoes_painel`: só JSON de fatos, uma por cobrança, gatilho de empresa); `lib/notificacoes.js` (enquadramento antecipada/no vencimento/em atraso no fuso da empresa, texto com dia da semana, data e hora); geradas dentro da transação de `renovar` (cadastro) e de registrar pagamento do serviço; rotas `GET /api/notificacoes`, `/contagem`, `POST /:id/lida`, `/lidas` (admin e operador; operador sem dinheiro); nome lido do cadastro (anonimizado some); sino com contador e tela Notificações; vale também no ambiente de uso próprio do Super ADM (mesmo painel). Mutação 8/9 (1 equivalente). **Ficam para a Fase 5:** os tipos PAGAMENTO_DIVERGENTE e PAGAMENTO_SEM_RENOVACAO (já aceitos no banco e no texto) só serão gerados pelo webhook.
  - *Aceite:* tabela `notificacoes_painel` com `dados` JSON (sem texto livre), sino com não lidas, tela e marcar como lida; renderização com **dia da semana, data e hora em `America/Sao_Paulo`** e tipo antecipada/no vencimento/em atraso; disponível também no ambiente de uso próprio do Super ADM.
  - Dependências: T23 · Arquivos: `server/routes/notificacoes.js`, `server/lib/notificacoes.js`, `src/components/Notificacoes.jsx`

- [x] **T29b: Cobranças (lista)** (S)
  - *Feito (26/11/2026):* `GET /api/cobrancas` (financeiro:ler; filtros por situação inclusive "substituída", cliente, serviço, busca; paginada; resumo por situação; sem contato do cliente) e tela Cobranças (cartões, abas, busca, tabela por serviço/ciclo/período, histórico de substituídas); menu só para o admin. Mutação 7/7. **"Reenviar link" fica desativado** (com explicação na tela) até existirem o WhatsApp conectado (T34/T35) e a página de pagamento (Fase 5).
  - *Aceite:* pendentes/pagas/expiradas/em revisão com filtros e "Reenviar link"; só da conta do usuário (isolamento gerado cobre a rota nova).
  - **v7:** lista **por serviço e ciclo** (coluna Serviço, período), com cobranças `SUBSTITUIDA` visíveis como histórico.
  - Dependências: T23, T25, **S4** · Arquivos: `server/routes/cobrancas.js`, `src/painel/Cobrancas.jsx`

### Checkpoint D — Painel do ADM
- [ ] Testes, lint, build, `npm audit` verdes; dashboard confere com dados semeados; upload malicioso (SVG, polyglot, arquivo gigante) rejeitado; nenhum segredo em resposta; sondagem adversarial; revisão do `security-auditor`.

## Fase 5 — Pagamentos reais *(BLOQUEADA até a documentação do banco)*

- [ ] **T30: `BankProvider` real (sandbox)** (M)
  - *Aceite:* autenticação, criar cobrança Pix, obter QR/Copia e Cola, consultar por `txid`, conforme a doc; interface idêntica à do `FakeBankProvider`; credenciais por conta via cofre. *Verificação:* checklist da seção 8 do plano preenchido + testes contra o sandbox.
  - Dependências: doc do banco, T16, T17 · Arquivos: `server/lib/bank/<banco>.js`

- [ ] **T31: Webhook assinado, idempotente e reconciliação** (M)
  - *Aceite:* corpo bruto, assinatura/autenticidade conforme a doc, janela de tempo, **confirmação do status na API do banco**, conferência de valor/txid/destino, `UNIQUE(provider,txid,tipo)`, ack só após gravação durável, roteia **assinatura × cliente final** por `txid`, job de reconciliação para pendências antigas, `eventos_pagamento` append-only, divergência → `REVISAO_MANUAL`.
  - Dependências: T30 · Arquivos: `server/routes/publico/webhook.js`, `server/jobs/reconciliar.js`

- [ ] **T32: Cobrança do cliente final** (L → 3 fatias)
  - **T32a** Página **`/p/:token`** isolada (host dedicado, bundle próprio, sem cookies, CSP estrita, `no-referrer`, `no-store`, `noindex`, `X-Frame-Options: DENY`, sem links para o painel) + **Pix sob demanda idempotente** (reaproveita cobrança ativa; valor do snapshot; limite de cobranças/hora) + polling só de estado + QR gerado no servidor. *Aceite:* token desconhecido/expirado → resposta neutra; página mostra só empresa, plano, valor, vencimento, primeiro nome e estado.
  - **T32b** **Transação única de baixa (v7: avança a CONTRATAÇÃO da cobrança, nunca o cliente inteiro; valor pago diferente do snapshot → `REVISAO_MANUAL`; cobrança `SUBSTITUIDA` não baixa):** evento único → cobrança `PAGA` → **renovação por compare-and-swap** → `renovacoes` com `UNIQUE(cobranca_id)` → notificação estruturada (cliente, plano, dia da semana/data/hora SP, **ANTECIPADA/NO_VENCIMENTO/EM_ATRASO**, `dias_diferenca`, novo vencimento) → confirmação enfileirada. *Aceite:* webhook duplicado, baixa manual simultânea e retry resultam em **uma** renovação; testes de fronteira (23:59/00:00 SP e UTC); pagamento após expirar sinalizado; divergência e pagamento sem renovação possível geram alerta.
  - **T32c** Mensagem de **confirmação** ao cliente (template `pagamento_confirmado`, sujeita às guardas) e baixa manual do Pix manual com registro.
  - Dependências: T31, T27, T29 · Arquivos: `server/routes/publico/pagamento.js`, `server/services/baixa.js`, `src/pagamento/*` (bundle próprio)

- [ ] **T33: Testes de fraude** (S)
  - *Aceite:* replay, valor adulterado, token adivinhado, webhook forjado, corrida de baixa, cobrança duplicada no PSP: todos barrados e registrados. **v7:** baixa de cobrança já `SUBSTITUIDA`, token de outra empresa, pagamento de valor divergente, dois pagamentos do mesmo ciclo.
  - Dependências: T32 · Arquivos: `server/fraude.test.js`

### Checkpoint E — Pagamentos
- [ ] Ponta a ponta no sandbox (cobrar → pagar → baixa → renovação → notificação); testes de fraude verdes; sondagem adversarial nas rotas públicas; revisão do `security-auditor`.

## Fase 6 — WhatsApp confiável *(pode andar em paralelo à Fase 5)*

- [x] **T34: Conexões, interruptor, aviso de risco condicional e Mock** (M)
  - *Feito (26/11/2026):* migração 019 (`whatsapp_conexoes` com CHECK "ligado só se conectado" e ciência completa-ou-nenhuma; `whatsapp_simulacao`, últimas 200); `lib/whatsapp/{provider,mock,risco,conexao}.js` (contrato com `riscoBanimento` obrigatório, MockProvider, texto de risco versionado com hash, `avaliarEnvio` = guarda que a T35 usará); rotas admin-only: estado, QR só na memória/por empresa/60 s/uso único, desconectar, interruptor, ciência (versão+hash+quem+quando), teste (sempre para o WhatsApp da empresa), caixa de simulação; tela WhatsApp. Mutação 12/12. **Para a T35:** cancelar fila pendente como `CANCELADA_INTERRUPTOR` ao desligar (a fila ainda não existe); credencial da instância (cofre) só será usada pelo provedor Evolution (T37); `api-adm` continua sem nenhum desses módulos (teste de lista fechada).
  - *Aceite:* `whatsapp_conexoes` por conta com credencial própria da instância no cofre; **QR de pareamento só por rota daquela conta** (direto da instância, sem gravar nem logar, expira); `api-adm` sem cliente/chave do Evolution; **chave liga/desliga** (desligado ou desconectado = zero envios; fila pendente → `CANCELADA_INTERRUPTOR`); **aviso de risco só quando o provedor declara `riscoBanimento`**, com **ciência explícita registrada** (versão e hash do texto, usuário, data) para Super ADM e ADM; API recusa ativar sem ciência vigente; `MessageProvider` + `MockProvider`.
  - Dependências: T16, T18 · Arquivos: `server/lib/whatsapp/{provider,mock}.js`, `server/routes/whatsapp.js`, `src/pages/main/Whatsapp.jsx`

- [x] **T35a: Envio manual com mensagem pré-selecionada** (M)
  - *Feito (26/11/2026):* migração 020 (`mensagens_outbox`: só o hash do texto, estados ENVIADA/BLOQUEADA/FALHOU/…, gatilho de empresa, uma automática por cobrança e tipo; `whatsapp_simulacao.cliente_id`); `services/mensagens.js` + rotas `POST /api/clientes/:id/mensagens/previa` e `/mensagens` (admin; destino só do cadastro; mensagem pré-escolhida por situação do vencimento e preenchida; texto editável que precisa citar a empresa e não ter variável sobrando; guardas no envio: interruptor, conexão, ciência, opt-out, WhatsApp válido, nome da empresa, notificações=Não só com confirmação; 10/min; imagem do plano com fallback para texto; 404 antes de validar corpo); modal Enviar mensagem em Clientes e Serviços; anonimizar apaga as mensagens simuladas do cliente. Mutação 14/14. **Para a T35b:** reaproveitar `avaliar`/`enviar` e a fila; `link_pagamento` hoje = chave Pix (a página `/p/:token` é da Fase 5); guarda de assinatura ativa e janela/cadência (T36) ainda não aplicadas.
  - *Aceite:* botão **"Enviar mensagem"** em Clientes abre modal com o template já resolvido (plano + finalidade → conta → padrão), variáveis preenchidas, prévia (texto + imagem), texto editável, confirmação se `notificações = Não`; `POST /api/clientes/:id/mensagens/previa` e `/mensagens`; **destino sempre do cadastro** (nenhuma rota aceita número livre); mesma fila e **mesmas guardas** do automático; **Caixa de simulação** (MockProvider) mostra o que "saiu".
  - Dependências: T27, T34 · Arquivos: `server/routes/mensagens.js`, `server/lib/templates.js`, `src/painel/EnviarMensagem.jsx`

- [x] **T35b: Outbox, worker, régua automática e status da automação** (M)
  - *Feito (26/11/2026):* migração 021 (chave do aviso = cobrança+tipo+etapa+vencimento, só ENVIADA/PENDENTE ocupam; `automacao_heartbeat`); `services/regua.js` (idempotente, calculada do estado: ativa agendados, sincroniza cobranças, gera as devidas, UM aviso por etapa — a de hoje, nunca as atrasadas —, confirmação de pagamento em 24 h; guardas: interruptor/conexão/ciência, janela 8–20h no fuso da empresa, opt-out, notificações=Não, WhatsApp, nome da empresa, 30 por passada; falha repete até 3×; reserva PENDENTE contra duplicidade); vale também para o cadastro simples (renovar dá baixa na cobrança pendente); worker roda a cada minuto com batimento e nunca cai por erro de passada; `dev:tudo` reinicia o worker; desligar/desconectar cancela a fila (CANCELADA_INTERRUPTOR); `GET /api/automacao`, `/simular`, `/executar`; cartão Automação na tela WhatsApp. Mutação 20/22 (2 equivalentes em processo único). **Fica:** assinatura ativa e throttling avançado/circuit breaker (T36); fuso da empresa ainda não usado pelo gerador de cobranças (usa São Paulo); `link_pagamento` = chave Pix até a Fase 5.
  - *Aceite:* régua cria cobrança (snapshot, token) e enfileira com `UNIQUE(cobranca_id,tipo)`; **no instante do envio** confere: interruptor, conexão, ciência vigente, `notificações=Sim`, opt-out, assinatura ativa, cadência/janela; `conta_id` da mensagem = o da conexão (restrição no banco); **destino sempre derivado do cliente cadastrado** (nenhuma rota recebe número livre); **envio de imagem com legenda e fallback para texto**; guarda `hash_texto`, não o texto.
  - **v7:** a régua opera **por contratação**: calcula do estado (nunca de fila antiga); chave do aviso `(contratacao, vencimento_ref, tipo)`; vencimento alterado cancela os avisos do vencimento antigo; **cobrança paga cancela os avisos pendentes**; suspensa/cancelada = zero cobrança e zero aviso; máx. 12 mensagens por contratação por ciclo; cobrança nasce na data do primeiro aviso, de forma idempotente.
  - **Status da automação (v6):** heartbeat (`automacao_status`), indicador "Automação ativa · última verificação há N min", **Simular régua agora** (sem enviar) e **Executar agora**; worker reiniciado sozinho se cair.
  - Dependências: T27, T34, T35a, T18 · Arquivos: `server/worker.js`, `server/services/regua.js`, `server/services/envio.js`

- [x] **T36: Throttling, janela, rampa, circuit breaker, saúde e opt-out** (M)
  - *Aceite:* token bucket com jitter (global e por destinatário), janela 09–19h, rampa para número novo, circuit breaker que pausa a fila e alerta, backoff, resposta "PARAR" → opt-out permanente, painel de saúde. Estratégia detalhada: Apêndice A do plano.
  - Dependências: T35 · Arquivos: `server/services/throttle.js`, `server/routes/whatsapp-saude.js`
  - ✔ Feito (26/11/2026): privado migração 024 (`whatsapp_saude`; `clientes.opt_out_em/origem`), `lib/whatsapp/saude.js` (balde de 10 fichas com jitter de 3–8 s; rampa 20/dia +30% só em provedor com risco, sobe se usou ≥ metade e falha ≤ 5%, novo número recomeça; disjuntor: > 5% de falha nas últimas 50 (mín. 20) PAUSA régua, envio manual e teste até o admin retomar; backoff 2/4/8 min por aviso; 1 aviso por destinatário por dia de calendário no fuso da empresa), `lib/whatsapp/opt-out.js` (resposta PARAR/SAIR/STOP… só mensagem inteira, por empresa, cancela a fila do cliente, permanente), rotas `GET /api/whatsapp/saude`, `POST /saude/retomar`, `POST /simular-resposta` (só simulação), régua com os controles novos e espaçamento de 1–3 s em provedor com risco, painel "Saúde do envio" com banner de pausa e botão Retomar. 14 testes novos + ajustes nos de régua (ritmo e backoff); 589 testes; mutação: 21 mutações, 1 sobrevivente equivalente (limite de 200 caracteres da resposta). **Fica para a T37:** o webhook real de mensagem recebida e de status (entregue/lida) — a função de opt-out já está pronta para ele; sem entregues/lidas no painel até lá. Janela 8–20h e limite de 30 por passada seguem como estavam; sem domingo/feriado (não foi pedido na T36).

- [x] **T37: `EvolutionProvider` real + webhook de status** (M)
  - *Aceite:* envio de texto e de imagem, estado da instância, webhook de status autenticado; credencial por instância no cofre; chave global só no provisionamento do `worker` (ou Evolution do próprio comprador com **anti-SSRF**). *Verificação:* contra instância real de teste.
  - Dependências: T36, versão/hospedagem do Evolution · Arquivos: `server/lib/whatsapp/evolution.js`
  - ✔ Feito (26/11/2026) — **contra um Evolution FALSO, não contra instância real** (os caminhos seguem a documentação pública da Evolution API v2: `/instance/connect|connectionState|logout`, `/message/sendText|sendMedia`, `/webhook/set`, header `apikey`; confirmar com a sua instância quando houver uma): privado migração 025 (URL e instância na conexão; hash do webhook; `provedor_id/entregue_em/lida_em` na fila), `lib/whatsapp/http-seguro.js` (anti-SSRF: só https, sem usuário/parâmetros, portas 443/80/1024+, DNS resolvido e TODOS os IPs conferidos, conexão ao IP já conferido, IP do socket conferido, sem redirecionamento, limite de tempo e de tamanho; blocos 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, IPv6 interno e IPv4 mapeado), `lib/whatsapp/evolution.js` (QR, estado, logout, texto, imagem com legenda, webhook set; chave só dentro do cofre), `lib/whatsapp/webhook.js` + `POST /api/webhook/whatsapp/:token` (token de 256 bits, só o hash no banco; mensagem recebida→opt-out PARAR, status entregue/lida, conexão aberta/caída; ignora grupos e mensagens nossas), rotas `PUT /evolution`, `POST /evolution/webhook`, `PUT /provedor`, `POST /atualizar`, worker com o provedor Evolution e o cofre, painel com cartão Provedor, QR em imagem e entregues/lidas na saúde. Decisão assumida: **Evolution do próprio comprador** (URL + instância + chave da instância); sem chave global. 17 testes novos; 606 verdes; mutação: ~35 mutações, sobreviventes equivalentes (BlockList já cobre IPv4 mapeado; IP do socket é 2ª camada). Bug real achado e corrigido pelos testes: `imagemEnviada` dava verdadeiro com imagem inexistente. **Falta:** teste contra instância real; envio de imagem usa só a imagem do plano; criação automática da instância no Evolution; API oficial (T38).

- [ ] **T38: `CloudApiProvider` (API oficial da Meta)** (M) — *depois*
  - *Aceite:* mesma interface; templates aprovados; `riscoBanimento=false` (sem aviso). Dependências: T37 · Arquivos: `server/lib/whatsapp/cloudapi.js`

### Checkpoint F — WhatsApp
- [ ] Mensagem de teste ponta a ponta com imagem + link; com interruptor desligado, desconectado, sem ciência, `notificações=Não`, opt-out ou assinatura vencida ⇒ **zero chamadas ao provedor**; QR visível só para o dono; envio cruzado impossível; revisão do `security-auditor`.

- [x] **★V2 — Revisão visual e funcional com o usuário:** dashboard, clientes, envio manual e simulação ponta a ponta (antes de T18–T20 e da Fase V).
  - *Parte técnica feita (26/11/2026):* suíte 518, lint, build, `npm audit` (0 vulnerabilidades, app e servidor), varredura de segredos limpa, sondagem das rotas novas (CSRF por origem, corpo gigante, JSON quebrado, busca com SQL, parâmetros inválidos, XSS, sem login) sem falhas. **Falta só a validação visual do usuário** (roteiro na conversa).

## Fase 7 — Painel IPTV *(BLOQUEADA até a documentação do FPanel/Qpanel)*

- [ ] **T39: Servidores + proteção anti-SSRF** (M)
  - *Aceite:* CRUD de servidores (tipo, URL, API key no cofre); **só https, bloqueio de IP privado/loopback/link-local, DNS resolvido e fixado, sem redirects, timeout e limite de tamanho**; chave nunca devolvida.
  - Dependências: T16 · Arquivos: `server/lib/ssrf.js`, `server/routes/servidores.js`

- [ ] **T40: Preencher/Sincronizar com o painel** (M)
  - *Aceite:* `PanelProvider` (Fake primeiro, depois FPanel/Qpanel); "Preencher IPTV" e coluna "Sinc. Painel"; **falha de sync nunca bloqueia o cadastro do cliente**.
  - Dependências: T39, doc do painel · Arquivos: `server/lib/panel/*`

## Fase 8 — Lançamento e auditoria final

- [ ] **T41 (ADIADA por decisão do usuário; sem PostgreSQL na máquina; ~549 chamadas sync em 69 arquivos, 41 migrações, 48 triggers): Migração para PostgreSQL com esquemas, papéis e RLS** (L → fatiar na execução)
  - *Aceite:* esquemas `plataforma`/`privado`; **`role_adm` sem nenhum privilégio no `privado`** (`permission denied` testado); RLS por `conta_id`; transações com `FOR UPDATE` onde houver limite/saldo; suíte verde nos dois motores até o corte. Antes de dinheiro real.
  - Dependências: Checkpoint E · Arquivos: `server/db/*`, `server/migrations/pg/*`

- [ ] **T42: Checklist de produção e auditoria final independente** (M)
  - *Aceite:* **religar o 2FA do Super Admin (`ADM_2FA=ligado`) e revisar a política de senha com o dono (decisão: desligado durante o desenvolvimento)**, HTTPS, `TRUST_PROXY`, CSP do front, hosts/volumes separados, **backup e restauração testados**, alertas, KMS/HSM para o cofre, segredos só em ambiente, `npm audit` zerado, documentação de privacidade atualizada, revisão final do `security-auditor` e sondagem adversarial completa.
  - Dependências: T41

### Checkpoint G — Release
- [ ] Todos os critérios acima atendidos, ponta a ponta em produção de teste, e aprovação do usuário.

## Backlog vindo da pesquisa de mercado (21/11/2026; detalhes em `docs/auditoria-e-oportunidades.md`)
- [ ] Juros e multa por atraso configuráveis por plano (link de pagamento calcula o valor atualizado) — depois da Fase 5
- [ ] Reajuste de preço em lote por plano, com aviso prévio ao cliente
- [ ] Régua segmentada (antes / 1–7 / 8–30 dias / pagamento identificado) e "parar de cobrar quem já pagou" — junto da T27/T35
- [ ] Relatórios: receita por plano, renovações por origem, churn, previsão do mês; exportar CSV
- [ ] Atividade por usuário (quem fez o quê na equipe)
- [ ] Teste grátis para revendedor novo (reaproveita o status Temporário)
- [ ] Acordo/parcelamento de atrasados; Pix recorrente; comissão e sub-revendedores (depois)
