# Privacidade e proteção de dados (LGPD)

Documento técnico de como o sistema trata dados pessoais. Descreve o que o **código faz hoje**.
Não é parecer jurídico: bases legais, prazos e textos para o titular devem ser validados com um advogado
antes de ir para produção.

> **O8:** textos para o público (rascunhos para revisão jurídica) em `public/termos.html`, `public/privacidade.html` e
> `public/aviso-whatsapp.html`. Lacunas e decisões pendentes em `docs/legal/lacunas-lgpd.md`.

## 1. Papéis

- **Controlador:** quem usa o sistema para cobrar os próprios clientes (o "admin" da conta).
- **Operador (LGPD):** este sistema, tratando os dados em nome do controlador. Não confundir com o papel
  `operador` do sistema (funcionário do admin, com permissões reduzidas).
- **Titulares:** os clientes finais do admin e os usuários do sistema (admin e operadores).

## 2. Que dados são tratados

| Dado | Onde | Finalidade | Proteção em repouso |
|---|---|---|---|
| Nome do cliente | `clientes.nome` | Identificar quem recebe a cobrança | Texto simples (necessário para exibir/ordenar) |
| **Telefone ou e-mail do cliente** | `clientes.contato` | Enviar avisos e links de pagamento | **AES-256-GCM** |
| Hash do contato | `clientes.contato_hash` | Buscar/deduplicar sem guardar o contato | HMAC-SHA256 (irreversível sem a chave) |
| Consentimento e opt-out de WhatsApp | `clientes.consentimento_whatsapp_em`, `opt_out_whatsapp` | Comprovar autorização e respeitar "PARAR" | Texto simples (não identifica sozinho) |
| Plano, vencimento, cobranças | `clientes`, `cobrancas` | Executar a cobrança contratada | Sem dado pessoal direto |
| Nome e e-mail de admin/operador | `usuarios` | Autenticar e atribuir ações | Senha em **bcrypt** (custo 12); e-mail em texto (é o login) |
| Sessões e tentativas de login | `sessoes`, `tentativas_login` | Segurança de acesso | Token só como SHA-256; e-mail da tentativa só como SHA-256 |
| Links de redefinição de senha | `senha_resets` | Recuperar o acesso à conta | Token só como SHA-256 (o token em si só existe no e-mail enviado) |

O sistema **não** coleta CPF, endereço, dados de cartão nem dados sensíveis (art. 5º, II). O pagamento
é feito no ambiente do banco/PSP; aqui só chegam o identificador da cobrança e o status.

## 3. Bases legais (a validar com o jurídico)

- Cobrança dos clientes: **execução de contrato** (art. 7º, V).
- Avisos por WhatsApp: **consentimento** (art. 7º, I) registrado em `consentimento_whatsapp_em`, com
  **opt-out** a qualquer momento. Sem consentimento registrado, o envio deve ser bloqueado (Fase 4).
- Guarda de cobranças pagas: **obrigação legal/regulatória** (art. 7º, II) e exercício regular de direitos.
- Logs de segurança: **legítimo interesse** (art. 7º, IX), sem dado pessoal em claro (seção 6).

## 4. Criptografia

- **Contato do cliente:** AES-256-GCM, IV aleatório por gravação, autenticado (adulteração é detectada).
  O texto cifrado é amarrado à **conta** dona (AAD): copiar o contato de uma conta para outra não decifra.
- **Hash de busca:** HMAC-SHA256 com subchave própria e **incluindo a conta** na entrada, então o mesmo
  telefone em contas diferentes gera hashes diferentes (sem correlação entre contas).
- **Chave:** `CHAVE_MESTRA` (32+ bytes, base64) vem do ambiente e **nunca** do banco nem do front.
  Dela derivam, por HKDF, a chave de cifra e a de hash. **Em produção o servidor não sobe sem ela.**
- **Banco recusa claro:** triggers impedem gravar `contato` que não seja texto cifrado.
- **Rotação:** coloque a chave nova em `CHAVE_MESTRA` e a antiga em `CHAVE_MESTRA_ANTERIOR`; na próxima
  inicialização todos os contatos são recifrados e os hashes recalculados. Depois remova a antiga.
- **Perda da chave = perda dos contatos** (ficam ilegíveis; o sistema avisa e segue funcionando sem eles).
  Guarde a chave em cofre/gerenciador de segredos e faça backup **separado** do backup do banco.
- **Em trânsito:** TLS é obrigatório em produção (HSTS ativo; cookie `Secure`/`__Host-`). O TLS é
  terminado na hospedagem/proxy, fora deste código.
- **Disco/backup:** habilite criptografia de disco e de backup na hospedagem. O arquivo SQLite não
  é cifrado por inteiro; só os campos acima.

## 5. Direitos do titular (art. 18) — como atender

O titular pede ao controlador (o admin). O admin usa:

| Direito | Como |
|---|---|
| Confirmação e acesso / portabilidade | `GET /api/clientes/:id/exportar` → JSON com todos os dados e cobranças, como anexo |
| Eliminação | `POST /api/clientes/:id/anonimizar` → apaga nome, contato, hash e consentimento; o cliente sai das listagens |
| Correção | `PUT /api/clientes/:id` |
| Revogar consentimento (WhatsApp) | Campo de opt-out (e resposta "PARAR"), na Fase 4 |

- Somente o papel **admin** pode exportar e anonimizar (o `operador` recebe 403).
- Toda exportação e anonimização gera um registro de log (`lgpd_exportacao`, `lgpd_anonimizacao`) com o id do
  usuário e do cliente, **sem** o dado pessoal.
- As **cobranças** do cliente anonimizado são mantidas: não contêm dado pessoal e há dever de guarda (seção 7).

## 6. Logs

Os logs são linhas JSON e **mascaram dados pessoais antes de serem escritos**:

- e-mail → `a***@g***.com`; telefone → `+5511*******78`; nome → `A*** S***`;
- senha, token, cookie, convite, chave e hash → `[removido]`; qualquer sequência longa (32+ caracteres) → `[token]`;
- mensagens de erro também passam pelo mascaramento (erros de JSON trazem pedaços do corpo da requisição).

O log de acesso registra só: método, **rota genérica** (`/api/clientes/:id`), status, duração e id do usuário.
**Nunca** corpo, query string, cabeçalhos, cookies nem IP. Nível configurável em `LOG_NIVEL`.

## 7. Retenção

| Dado | Prazo | Como é aplicado |
|---|---|---|
| Cliente ativo | Enquanto durar a relação comercial | — |
| Cliente **excluído** (removido pelo admin) | **30 dias** (`RETENCAO_EXCLUIDOS_DIAS`) e depois é **anonimizado** | Rotina automática na inicialização e a cada 24 h |
| Cliente anonimizado | Permanece só como registro vazio ligado às cobranças | — |
| Cobranças e comprovantes de pagamento | **5 anos** (sugestão para fins fiscais/defesa; confirmar com o contador) | Ainda **não** há descarte automático: decisão a tomar na Fase 3 |
| Sessões | 12 h (ou 30 dias com "lembrar-me"); expiradas são apagadas | Limpeza a cada login |
| Contador de tentativas de login | 24 h sem nova falha | Limpeza automática |
| Links de redefinição de senha | **30 min** de validade, uso único; registro apagado após 1 dia | Limpeza a cada novo pedido |
| Logs de aplicação | **30 dias** na hospedagem | Configurar a rotação no provedor (o sistema não grava arquivo de log) |
| Conta de usuário (admin/operador) | Até a exclusão da conta | Operador é removido pelo admin; **a exclusão da conta do admin ainda não tem rota** |

## 8. Compartilhamento (subprocessadores)

- **Provedor de e-mail (SMTP):** e-mail dos usuários e texto de recuperação de senha e convites. Sem dado de cliente final.
- **WhatsApp:** telefone do cliente e texto do aviso, pela API oficial da Meta ou pela Evolution API (servidor da plataforma —
  O1/O2 — ou servidor próprio da empresa). O servidor Evolution pode guardar dados conforme a configuração dele (veja
  `docs/legal/lacunas-lgpd.md`, item 3.5).
- **Banco da empresa (Pix automático, O5):** valor e identificador da cobrança. O adaptador ainda não existe.

Listar e informar ao titular, e assinar os contratos de tratamento de dados com cada um.

## 9. Incidentes

Em caso de vazamento: isolar, trocar `CHAVE_MESTRA` e segredos, revogar sessões (apagar a tabela
`sessoes`), avaliar o risco e comunicar a ANPD e os titulares quando houver risco relevante, no prazo que a
regulamentação vigente exigir (validar com o jurídico). Como o contato é cifrado, um vazamento **só do arquivo do
banco** não expõe telefones/e-mails dos clientes, mas expõe nomes, e-mails de login e dados de cobrança.

## 10. Pendências conhecidas

- Telas para o admin exportar/anonimizar (hoje só pela API) e para gerir a equipe.
- Rota para o admin excluir a própria conta e seus dados.
- Descarte automático de cobranças após o prazo de guarda.
- Registro do consentimento de WhatsApp na tela de cadastro do cliente (Fase 4).
- Um cliente anonimizado que havia feito opt-out perde o registro do opt-out: se o mesmo número for cadastrado de
  novo, o admin precisa colher novo consentimento.
