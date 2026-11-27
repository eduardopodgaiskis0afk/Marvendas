# Relatório — WhatsApp em duas modalidades (W1–W7)

Escopo respeitado: modelos de mensagem, dias de aviso, regras de cobrança/renovação, módulos de Cobranças e Notificações, régua e a tela
de Assinatura **não foram alterados** (comparado com o estado anterior à W1). Migrações só aditivas (029, 030, 031), nenhum dado apagado.

## O que foi entregue
| Etapa | Entrega | Commit |
|---|---|---|
| W1 | Migração 029: método `META_CLOUD`, identificadores e hash de webhook da Meta, tipos novos no cofre (`meta_token`, `meta_segredo_app`). Dados antigos copiados sem alteração. | e390bc5 |
| W2 | Provedor da API oficial (Cloud API): validação real de credencial (códigos distintos), envio de texto, token só no cofre, HTTP seguro. | 2ceca86 |
| W3 | Webhook da Meta: GET de verificação (`hub.challenge`) e POST com assinatura `X-Hub-Signature-256`; entrega/leitura, PARAR; último evento (migração 030). | 314692d |
| W4 | Tela de escolha entre os dois métodos, vantagens/limites, tabela comparativa, só um método ativo, troca com confirmação sem apagar a configuração do outro. | 291fb77 |
| W5 | Tutorial guiado de 10 etapas da API oficial; identificadores, token e segredo (cofre, write-only); webhook; testar conexão; teste de envio por modelo; ativar. | ace8bf4 |
| W6 | Aviso de risco obrigatório do QR (texto 7.4, versão 2, caixa obrigatória); tutorial de 7 etapas; estados reais; queda e botão Reconectar (migração 031). | c26d9e6 |
| W7 | Trava contra envio manual duplicado (clique duplo e reenvio em 30 s); auditoria de segredos em respostas, banco e logs. | (este commit) |

## Verificação
- Servidor: **679 testes** passando; front: **79**; lint e build limpos; `npm audit` com 0 vulnerabilidades.
- Testes de mutação nos controles novos (assinatura do webhook, número do evento, validação, queda, anti-duplicidade). Mutante equivalente
  documentado: contar falha/bloqueio como "enviado" não muda nada, porque eles nunca têm data de envio.
- Navegador (escuro, claro e celular): escolha de método, confirmação de troca, tutorial da Meta (salvar, webhook, teste de conexão sem token
  mostra "Erro de credencial"), aviso de risco (botão desabilitado até marcar), tutorial do QR (erro real do provedor, sem QR falso).
- Segredos: token da Meta, segredo do app, chave do Evolution e token do webhook não aparecem em nenhuma resposta, em nenhuma coluna do banco
  nem nos logs (teste automatizado com controles positivos).

## O que NÃO foi testado contra o serviço real
Tudo da Meta foi testado contra uma **Meta simulada** (segue a documentação pública) e tudo do QR contra um **Evolution simulado**. Falta,
quando você tiver as credenciais: conta Meta Business + número + token (Meta) e um servidor Evolution com instância (QR).

## Pendências e limites conhecidos
1. **Avisos de vencimento pela API oficial fora da janela de 24 h** exigem **modelos aprovados pela Meta**; o envio por modelo ainda não existe
   (hoje só o modelo de teste `hello_world`). Esses envios falham com o motivo `FORA_JANELA`, sem esconder.
2. **Imagem do plano** não é enviada pela API oficial (vai só o texto).
3. **Falha de entrega avisada depois** (status `failed` do webhook da Meta) ainda não altera o status da mensagem: mexer nisso muda as
   estatísticas de saúde do envio (área preservada). Decidir com você.
4. **Versão da Graph API**: padrão `v23.0` (ajustável por `META_GRAPH_VERSAO`); conferir a versão atual na documentação oficial.
5. **Webhook da Meta** só funciona com endereço https público (em computador local a Meta não alcança).
6. **Preços da Meta** mudam por trimestre: a tela aponta para a página oficial em vez de fixar valores.
7. **Provedor de QR**: Evolution (já integrado, código aberto, roda no servidor do comprador). Outros (WAHA, UltraMsg, Whapi.Cloud) não foram
   avaliados a fundo; nenhum serviço foi contratado e nenhuma conta foi criada.
8. O aviso de risco e o sistema reduzem o risco do QR, **não o eliminam**; a tela diz isso.
