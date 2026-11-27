# Plano — Base operacional real (sem simulações no produto)

Pedido: sistema funcionando de verdade no localhost, Super Admin configurando a Evolution API, WhatsApp real por QR, envios e
automações reais, cobranças com link real, segurança/LGPD e documentos legais preliminares. Sem reconstruir nem redesenhar.

## Diagnóstico (verificado no código)
- **WhatsApp**: o padrão de toda conta é o provedor de SIMULAÇÃO (MOCK), com QR inventado, "simular leitura" e caixa de simulação.
  O Evolution real existe, mas cada empresa precisa informar o PRÓPRIO servidor e chave; não há configuração global.
- **Pagamento**: o único "banco" é o simulado (Pix `FAKE-PIX`), com botões "simular pagamento" em dev. Não há página de cobrança
  para os clientes finais (`/p/:token` não existe); `{link_pagamento}` vira "Chave Pix: ...".
- **Placeholders**: número `+5500000000000` ao conectar na simulação; `webhookUrl` em Configurações aponta para rota inexistente.
- **Super ADM**: processo separado (porta 3002, adm.db + plataforma.db); não existe configuração global de integrações.
- **Evolution real**: não está instalada nesta máquina. Exige Node 20+ e PostgreSQL ou MySQL (Redis recomendado). Sem Docker aqui
  e sem PostgreSQL funcionando (tentativa anterior, T41). Fonte: README/.env/compose do repositório oficial `evolution-foundation/evolution-api`.

## Bloqueio externo (depende de você)
**Instalar a Evolution API real.** Opções:
1. **Docker Desktop** (recomendado): eu preparo o `docker-compose` (Evolution + PostgreSQL + Redis, só em 127.0.0.1) e o script; você instala o Docker Desktop.
2. **Sem Docker**: PostgreSQL instalado no Windows + Evolution rodando com Node 20/22 (a máquina tem Node 26; pode precisar de outra versão).
Sem uma das duas, o QR real não pode ser gerado. Nenhum download é feito sem sua autorização.

## Tarefas (cada uma: testes, lint, build, navegador, commit)
- [x] **O1 · Configuração GLOBAL da Evolution pelo Super Admin — FEITA.** Endereço + API Key global gravados pelo Super ADM em `plataforma.db`,
  selados com chave pública X25519 derivada da CHAVE_COFRE (`lib/selo.js`; o api-adm só sela; só o api-app/worker abrem). O endereço vai
  DENTRO do selo (trocar só a coluna não redireciona a chave). Tela "Plataforma › Integrações": salvar e remover (com senha + código),
  "Verificar agora", estado real. A verificação é feita pelo worker: `GET /instance/fetchInstances` com `apikey` (rota e cabeçalho conferidos
  no código oficial); só o código HTTP é usado. Estados: Não configurado, Verificando, OK, Chave recusada, Indisponível, Endereço recusado,
  Chave do sistema mudou, Resposta inesperada. Auditoria em `audit_log` e nos eventos do Super ADM. Limite conhecido: a Evolution também aceita
  em `fetchInstances` um token de INSTÂNCIA (quando guarda instâncias no banco); a prova de que é a chave GLOBAL vem na O2, ao criar instância.
- [x] **O2 · Instância por empresa, criada pelo sistema — FEITA (falta só o teste com a Evolution real instalada).** Novo método `EVOLUTION_SISTEMA` no cartão de QR Code (padrão quando a plataforma configurou a Evolution global; o Evolution próprio vira
  "Avançado"). Ao conectar, o backend reserva um nome `g<conta>-<aleatório>` (sem o nome da empresa), grava o TOKEN da instância no cofre
  da empresa (tipo do sistema, fora das rotas do cofre) ANTES de chamar `POST /instance/create` com a chave GLOBAL (única chamada que a usa),
  já com o webhook (URL com o nome da instância + segredo no cabeçalho `x-gestor-webhook`, só o hash no banco). QR, estado, número
  (`ownerJid` de `fetchInstances`), envio, sair e apagar usam o token da INSTÂNCIA. Idempotente: resposta perdida → o próximo clique
  reconhece a instância pelo nosso token e regrava o webhook; nome de outra instância nunca é adotado. Estados reais: Criando, Criada,
  Aguardando leitura, Conectando, Conectado (número da Evolution), Desconectado, QR recusado (limite), Erro (instância apagada por fora →
  "Recriar conexão"). Chave global recusada ao criar → a empresa vê o motivo e o Super ADM vê "Chave recusada". Tudo conferido no código
  oficial (instance.controller.ts, auth.guard.ts, webhook.controller.ts, instance.dto.ts). `WHATSAPP_WEBHOOK_BASE` define o endereço
  que a Evolution usa para chamar a api (Docker: `http://host.docker.internal:3001`, na O9). O QR lido no celular depende da Evolution instalada.
- [x] **O3 · Bloqueio emergencial — FEITA.** Empresa: botão "Desligar e desconectar agora" (desliga envios, cancela a fila, logout no
  provedor; sempre permitido; registrado na auditoria da plataforma como metadado). Super ADM (Plataforma › Integrações › Controle de
  emergência): bloquear o WhatsApp de uma conta (zero envios, não conecta nem liga; o worker desconecta o número em segundos e marca
  "aplicado") e PAUSA GERAL (nenhuma conta envia, ninguém é desconectado). Motivo + senha + código em toda ação; audit_log + eventos do
  Super ADM; só metadados (conta, motivo, datas). Tabelas no plataforma.db; a guarda fica colada aos provedores (api-app e worker), conferida
  em avaliarEnvio e de novo em cada envio. A empresa vê o motivo do bloqueio ou da pausa.
- [x] **O4 · Fim das simulações no produto — FEITA.** Simulação de WhatsApp e banco simulado deixam de existir na interface e no padrão
  (continuam só nos testes automatizados). Sem número inventado. Corrigir `webhookUrl` inexistente. Conta nova começa
  "WhatsApp não configurado", não "simulação".
- [x] **O5 · Pix em dois modos — FEITA (o adaptador do banco espera a documentação).**
  - **Manual:** a mensagem leva "Chave Pix: ...". Em Cobranças, "Marcar como paga" registra o pagamento do serviço (renova pela regra dele;
    só a cobrança do vencimento atual; serviço-espelho segue pelo "Renovar" do cliente).
  - **Automático:** a mensagem (régua e envio manual) leva o link `/p/:token` da cobrança — token aleatório de 256 bits, guardado só em hash
    + cifrado; sempre o MESMO link. A página pública mostra empresa, primeiro nome, serviço, valor e vencimento (nunca contato nem nome
    completo; noindex). "Gerar Pix" pede o Pix ao banco NA HORA com o valor exato; reaproveita o Pix válido sem chamar o banco; um Pix vivo
    por cobrança (índice único); chave de idempotência estável entre tentativas. Webhook `/api/webhooks/pagamento/:token` (a URL de
    Configurações agora existe): evento autenticado pelo adaptador, baixa UMA vez; valor diferente ou serviço já alterado → revisão manual
    + aviso no painel. "Copiar link" em Cobranças.
  - **Sem adaptador (hoje):** a página diz "pagamento automático ainda não configurado", o webhook responde 503, Configurações avisa e sugere
    o modo Manual. O contrato do adaptador está em `server/lib/pagamento-empresa.js`; falta escrevê-lo com a documentação do banco.
- [x] **O6 · Envios e histórico — FEITA.** Tela **Mensagens** (só admin): histórico por mensagem com as etapas reais — pedida, aceita
  pelo WhatsApp, entregue, lida (essas duas só quando o provedor informa) — ou falhou/não enviada com o motivo em português; filtro por
  situação; o texto nunca aparece. **Reprocessar** aviso automático que esgotou as tentativas (as falhas deixam de contar; a régua tenta de
  novo na próxima passada, com todas as guardas, se o aviso ainda for o do dia). Mensagem manual não guarda texto: reenviar pela ficha.
  **Agendar** envio manual (modal "Enviar mensagem" › Agendar): 8h–20h no fuso da empresa, de 5 min a 60 dias, até 200 por conta; texto
  CIFRADO até sair; o worker envia pelo mesmo serviço do envio manual (todas as guardas na hora), reserva antes de enviar, fora da janela
  espera, bloqueio vira "Não enviada" com motivo e pode "Tentar de novo"; resultado incerto não é reenviado. **Cancelar** agendado
  apaga o texto. Cliente anonimizado: agendados cancelados. Falha/bloqueio guardam o texto por 7 dias.
- [x] **O7 · Estado do sistema — FEITA.** Empresa: tela **Estado do sistema** (só admin; atualiza a cada 30 s) com banco, automação (último
  sinal), WhatsApp (método, conexão, envios, bloqueio/pausa da plataforma, fila pausada), pagamento (modo e se está pronto), contadores de
  24 h (enviadas, falhas, bloqueadas, agendadas) e **pendências** com o botão "Resolver" que leva à tela certa. Super ADM: tela **Estado da
  plataforma** com worker ativo/parado, Evolution global, pausa geral e, por conta, só metadados e números (situação, WhatsApp conectado,
  pagamento configurado, bloqueio, enviadas/falhas 24 h). O worker publica isso a cada minuto (plataforma.db). Corrigido: o "WhatsApp
  conectado" das contas nunca era publicado (aparecia sempre "não" para o Super ADM); "pagamento configurado" agora vale para o modo manual
  (chave Pix) também.
- [x] **O8 · Documentos legais preliminares — FEITA (rascunhos para revisão jurídica).** `public/termos.html` e `public/privacidade.html`
  reescritos para o sistema atual (WhatsApp por QR/Evolution e API oficial, Pix nos dois modos, página de pagamento, bloqueios, Super Admin sem
  acesso a conteúdo); novo `public/aviso-whatsapp.html` (métodos, dados que passam, quem vê o quê, riscos, desconexão e emergência),
  ligado nos Termos e no aviso de risco do QR Code. `docs/legal/lacunas-lgpd.md`: dados institucionais faltando, decisões jurídicas e 15
  lacunas técnicas/operacionais. Nenhum dado institucional inventado (tudo marcado [ENTRE COLCHETES]); não afirma conformidade com a LGPD.
- [x] **O9 · Um comando para iniciar — FEITA (Evolution no Docker ainda não testada: Docker não instalado aqui).** `npm run iniciar` sobe site,
  api, área restrita e worker, tudo só em 127.0.0.1 (testado: responde no 127.0.0.1, recusa pelo IP da rede; Ctrl+C/parar libera as portas).
  `npm run evolution:preparar|subir|parar|estado|logs`: compose em `docker/evolution/` baseado no oficial, API só em 127.0.0.1:8080, Postgres e
  Redis sem porta publicada, sem o painel manager, sem reinício automático; `.env` gerado com API Key e senha aleatórias (fora do git) e a
  Evolution guardando só a instância (sem mensagens, contatos, conversas nem histórico; telemetria desligada; log só erro/aviso) — fecha a
  lacuna 3.5 da O8. Guia em `docs/INICIAR.md`. Pendente de teste real: os eventos do Docker chegarem à api via `host.docker.internal`.
- [x] **Checkpoint final — FEITO.** Suíte completa (726 + 81), lint, build e audit limpos; 18 telas varridas sem erro de console; sondagem de
  segurança na api rodando (401/404/403/429 e cabeçalhos ok); nenhum segredo em log ou banco. Relatório: `tasks/relatorio-final.md`.

## Ordem
O4 → O1 → O2 → O3 → O5 → O6 → O7 → O8 → O9 → checkpoint. O2 só termina de verdade (QR lido no celular) com a Evolution instalada.

## O que já fica fora (precisa de você)
API do banco (confirmação automática de pagamento), conta Meta (API oficial), domínio/hospedagem, revisão jurídica.
