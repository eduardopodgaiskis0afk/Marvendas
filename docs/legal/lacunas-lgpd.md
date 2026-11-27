# Lacunas de LGPD e pontos para a revisão jurídica

**Rascunho técnico — para revisão jurídica.** Lista o que o sistema **ainda não** faz, ou que depende de decisão jurídica ou
operacional, para tratar dados pessoais de forma adequada. Foi levantado a partir do código (O1–O8). **Não é parecer jurídico** e
**não** afirma conformidade com a LGPD.

Documentos relacionados (todos rascunhos):
- `public/termos.html` — Termos de uso
- `public/privacidade.html` — Política de privacidade
- `public/aviso-whatsapp.html` — Aviso sobre a integração com o WhatsApp
- `docs/privacidade.md` — descrição técnica do tratamento (cifragem, logs, retenção)

## 1. Dados institucionais que faltam (não inventados)

| Item | Onde aparece |
|---|---|
| Razão social, CNPJ, endereço, e-mail de contato | Termos, Privacidade |
| Encarregado de dados (DPO): nome e canal | Privacidade |
| Provedor de hospedagem e país dos servidores | Privacidade (transferência internacional, art. 33) |
| Planos, preços, regras de cancelamento/reembolso/arrependimento | Termos |
| Foro | Termos |
| Prazo de guarda de cobranças e de logs | Privacidade |
| Data de cada versão dos documentos | Todos |

## 2. Decisões jurídicas pendentes

1. **Base legal dos avisos por WhatsApp** — consentimento (art. 7º, I) ou legítimo interesse (art. 7º, IX, com teste de
   balanceamento). Hoje o sistema **não coleta consentimento na tela de cadastro do cliente**: o campo
   `clientes.consentimento_whatsapp_em` existe mas nenhuma tela o preenche. O que existe: "notificações sim/não" por cliente e o
   pedido de parar ("PARAR") pelo WhatsApp.
2. **Papel da plataforma** — operadora para os dados dos clientes das empresas e controladora para os dados de conta. Confirmar e
   formalizar em **contrato de tratamento de dados (DPA)** com as empresas contratantes.
3. **Servidor de WhatsApp da plataforma (Evolution global)** — as mensagens das empresas passam por esse servidor, operado pela
   plataforma. Definir: suboperação, o que o servidor pode guardar e por quanto tempo, e como isso é informado.
4. **Cláusulas de responsabilidade** — limitação de responsabilidade e incidência do Código de Defesa do Consumidor.
5. **Prazo de guarda de cobranças** (fiscal/defesa) e o que fazer depois.

## 3. Lacunas técnicas e operacionais

| # | Lacuna | Situação hoje | Sugestão |
|---|---|---|---|
| 1 | Registro de consentimento de WhatsApp | Campo existe, sem tela | Checkbox no cadastro/edição do cliente com data, se a base for consentimento |
| 2 | Opt-out manual | O admin não tem campo para marcar "não quer mensagens" (só "notificações não" e o "PARAR" pelo WhatsApp) | Campo de opt-out no cadastro, auditado |
| 3 | Exclusão da conta da empresa | Não há rota para a empresa excluir a própria conta e os dados | Fluxo de encerramento com exportação, prazo e anonimização |
| 4 | Descarte de cobranças antigas | Não há descarte automático | Rotina após o prazo definido no item 2.5 |
| 5 | Dados guardados pela Evolution | **Resolvido no ambiente local (O9):** `docker/evolution/.env.example` grava só a instância; mensagens, contatos, conversas e histórico não são gravados; telemetria desligada | Em produção, repetir essa configuração e informar no aviso do WhatsApp |
| 6 | Opt-out de cliente anonimizado | Ao anonimizar, perde-se o registro de "PARAR"; o mesmo número recadastrado poderia voltar a receber | Guardar só o hash do número em lista de supressão |
| 7 | Retenção de logs | O sistema não grava arquivo de log; o prazo depende da hospedagem | Definir e configurar na hospedagem |
| 8 | Backup cifrado | Fora do código | Habilitar cifragem de disco e de backup; guardar as chaves separadas do backup |
| 9 | Plano de resposta a incidentes | Só orientação técnica em `docs/privacidade.md` | Procedimento formal com responsáveis e prazos de comunicação (ANPD/titulares) |
| 10 | Relatório de impacto (RIPD) | Não existe | Avaliar necessidade (envio em massa de mensagens, dados de cobrança) |
| 11 | Registro das operações de tratamento (art. 37) | Parcial (`docs/privacidade.md`) | Inventário formal por finalidade |
| 12 | Contratos com terceiros | Não há | DPA/termos com hospedagem, provedor de e-mail, banco (Pix automático) e Meta (API oficial) |
| 13 | Página de pagamento pública | Mostra primeiro nome, serviço, valor e vencimento a quem tiver o link | Validar se é aceitável; o link é aleatório (256 bits), não indexado e não traz contato |
| 14 | Acesso de suporte da plataforma às contas | Não existe (Super Admin só vê metadados); se vier a existir, precisa de justificativa, consentimento da empresa e auditoria | Manter assim ou desenhar o fluxo com o jurídico |
| 15 | Idade dos titulares | Não há controle | Avaliar se o serviço pode atender menores e como (art. 14) |

## 4. O que já existe (para a revisão saber o ponto de partida)

- Contato do cliente cifrado (AES-256-GCM) e índice cego por conta; banco recusa gravar contato em claro.
- Exportação (acesso/portabilidade) e anonimização de cliente pelo admin; registros sem dado pessoal.
- Anonimização automática de cliente removido após 30 dias.
- Texto das mensagens não é guardado (só hash); mensagem agendada guardada cifrada até sair e apagada depois.
- Logs mascarados; log de acesso sem corpo, cabeçalhos, IP ou query string.
- Separação de bancos e processos: a área do Super Admin não tem acesso aos dados das empresas nem às chaves que os decifram.
- Credenciais de integração cifradas e sem leitura de volta; chave global da Evolution selada (só o servidor a abre).
- Bloqueio emergencial (empresa e plataforma), auditoria das ações sensíveis com motivo.
- Respeito a "PARAR", limites e janela de envio no WhatsApp; aviso de risco do QR Code com registro de ciência.
- Cookie de sessão essencial apenas; sem cookies de publicidade ou rastreamento.
