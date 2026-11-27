# Plano — WhatsApp em duas modalidades (API oficial da Meta + QR Code)

Escopo: aba WhatsApp. Não mexer em templates, dias de aviso, régua, cobranças, renovação nem notificações (item 7.8).
Reaproveitar: interface de provedor (`lib/whatsapp/provider.js`), Evolution (QR), Mock, cofre write-only, ciência de risco, fila/guardas de envio, webhook com token.

## O que já existe (verificado no código)
- Escolha Simulação × Evolution, QR real do Evolution, ciência com checkbox, interruptor, teste de envio, status, webhook `connection.update`, saúde/rampa/disjuntor.
- Cofre cifrado (AES-256-GCM) para a chave do Evolution; token de webhook com hash.
## O que falta
- Provedor **Cloud API da Meta** (não existe: nem código, nem coluna, nem webhook).
- Tela de **escolha** com as duas opções, comparação e avisos; **tutoriais** (não existem).
- Ciência de risco **por método** (hoje é única); texto do aviso conforme 7.4.
- Teste de credencial real; reconexão guiada; idempotência do envio manual; troca de método com confirmação.

## Decisões a confirmar
1. **Provedor do QR Code:** manter o **Evolution API** (já integrado, código aberto, roda no servidor do próprio comprador, sessão separada por empresa) ou avaliar outro (WAHA, UltraMsg, Whapi.Cloud). Recomendado: Evolution, sem contratar nada.
2. **Meta:** exige conta Meta Business, número, token e modelos aprovados. Eu implemento o código e o tutorial; **o teste real só acontece quando você tiver as credenciais**. Sem elas, nenhuma conexão é simulada (a tela mostra "não validado").

## Tarefas (cada uma termina com testes, lint, build, conferência no navegador, commit)
- [x] **W1 · Migração aditiva + modelo de dados (S) — FEITA.** Recriar `whatsapp_conexoes` aceitando `META_CLOUD`; guardar `metodo_ativo`, ciência por método, ids da Meta (phone_number_id, waba_id) e `webhook_meta_hash`; tipos novos no cofre (`meta_token`, `meta_segredo_app`). Nada apagado. *Aceite:* dados atuais intactos; teste de migração.
- [x] **W2 · Provedor Meta Cloud API (M) — FEITA (testada contra Meta falsa; envio por modelo e imagem ficam para depois).** `lib/whatsapp/meta.js` pela interface existente; envio de texto/modelo, validação de credencial real (`GET` do número), via `http-seguro` (anti-SSRF). *Aceite:* testes com servidor Meta falso (só para teste automatizado); erros de credencial/configuração/comunicação distintos.
- [x] **W3 · Webhook da Meta (M) — FEITA.** Rota pública com `hub.challenge` e verificação de assinatura `X-Hub-Signature-256`; eventos de status e PARAR. *Aceite:* assinatura inválida = 401; evento repetido não duplica.
- [x] **W4 · Tela de escolha + comparação (M) — FEITA (botão "Configurar API Oficial" e tutorial entram na W5).** Dois cartões (Meta preferencial, QR alternativa), vantagens, limitações, tabela do item 7.6, confirmação ao trocar de método, sem apagar a configuração anterior, só um método ativo por vez (sem envio duplo). *Aceite:* troca preserva dados; trava de duplicidade testada.
- [x] **W5 · Tutorial da API oficial (M) — FEITA.** 10 etapas com links apenas para `developers.facebook.com`, cada campo com "onde achar"; campos seguros (mostrar/ocultar, validação, não devolver segredo após gravar), testar conexão com 5 resultados distintos, teste de envio, ativação só após validação.
- [x] **W6 · Aviso de risco do QR + tutorial do QR (M) — FEITA.** Tela de aviso 7.4 (checkbox obrigatório, Voltar/Continuar), ciência por método e com hash; tutorial de 7 etapas; QR sempre real (sem QR fictício fora do modo Simulação, que fica rotulado como tal); estados aguardando/expirado/conectado/desconectado/falha; **Reconectar WhatsApp** (novo QR real).
- [x] **W7 · Robustez (S) — FEITA.** Idempotência no envio manual, status real sem exibir "conectado" quando caiu, logs sem segredos, isolamento entre empresas.
- **Checkpoint:** suíte completa, lint, build, `npm audit`, sondagem de segredos em logs/respostas, conferência no navegador (claro/escuro/celular).

## Limites desta fase (sem inventar)
- Preços da Meta mudam por trimestre; a tela aponta a página oficial de preços em vez de fixar valores.
- Sem conta Meta/servidor Evolution, os testes reais ficam pendentes e o sistema diz isso.
- Não criar contas, contratar nem pagar nada sem sua autorização.
