# Relatório final — atualização pontual (U1–U10)

Escopo respeitado: nada refeito, nenhuma funcionalidade removida, migrações só aditivas (026, 027, 028), nenhum dado existente apagado, nenhum dado fictício.

## 1. Alterações realizadas (por item do pedido)

| Item | O que foi feito | Commit |
|---|---|---|
| 1 Dashboard | Quatro indicadores clicáveis (total, inadimplentes, ativos, expiram hoje) abrindo listas reais do banco; resumo financeiro movido para o fim; vencimentos próximos e cobranças próximas mantidos. | afad69a, bd82df7 |
| 2 Bug dos campos | Causa raiz: o foco inicial do Modal roubava a digitação e a jogava no campo Nome. Corrigido no `Modal` (afeta todos os formulários) com teste. | de838c4 |
| 3 Telas e limites | Limite de telas definido no plano, validado no servidor e por trigger no banco; limites existentes não foram alterados. | 3a241d8 |
| 4 Ficha do cliente | Ficha individual (nome, WhatsApp, nº de serviços, status) com seção Serviços contratados; detalhe de cada serviço (valor, início, próximo vencimento, validade, recorrência, status, pagamentos, pendentes, renovações), sem misturar valores. | 39d29c8 |
| 5 Envio manual | Botão "Enviar cobrança" na ficha e nos serviços, reaproveitando o envio manual existente (sem mexer em WhatsApp/templates). | 83254b2 |
| 6 Custos do plano | Seção opcional "Custos do serviço" (vários itens), com lucro e margem calculados (100−10=90, 90%; 300−35=265, 88,3%). Só com permissão financeira; custo congelado no pagamento. | ccb37f4 |
| 7 Despesas | Novas categorias, nome, descrição opcional, vínculo opcional a cliente/serviço; despesas gerais × vinculadas × custos de plano sem dupla contagem. | 62901f5 |
| 8 Relatório financeiro | Endpoint `GET /api/financeiro/relatorio` e aba **Relatório** em Despesas: recebido, pendente, despesas gerais, custos de serviço, lucro, margem, faturamento por serviço e por período; filtros dia/semana/mês/ano/personalizado, plano e cliente. | 45f81f6, 188732f |
| 9–11 | WhatsApp, Configurações e pagamentos: preservados. | — |
| 12 Assinaturas | Apenas explicado (abaixo). | — |

## 2. Bugs corrigidos
- Digitação indo para o campo Nome em formulários (foco do Modal) — causa corrigida, não só o sintoma.
- Despesas antigas preservadas na migração 028 (inclusive as removidas logicamente).
- Durante os testes: caso de pagamento logo após o fim do período e parâmetros repetidos na URL do relatório tratados.

## 3. Testes executados
- Servidor: **645 testes passando**, 0 falhas (suíte completa, ~5 min).
- Front: **62 testes passando**.
- Lint limpo, build de produção ok, `npm audit` com 0 vulnerabilidades (front e servidor).
- Testes de mutação nos controles novos (limite de telas, custos, vínculo de despesas, relatório); sobrou um mutante equivalente, documentado.
- Sondagem de privacidade: custo, lucro e margem não aparecem para operador, clientes, cobranças, templates, mensagens enviadas, caixa de simulação, notificações nem rotas públicas; relatório sem login responde 401.
- Navegador com dados da demonstração: números do relatório = API = tela de Despesas; celular, tema escuro, sem `NaN`/`Infinity`.

## 4. Arquivos protegidos
Comparando o início da atualização (aae721d) com o estado atual, **nenhuma alteração** em: telas de WhatsApp (conexão, provedor, saúde, automação), Templates, Configurações, Assinatura, templates/régua/WhatsApp/jobs do servidor, rotas de configuração e de pagamento.
Única observação: `server/lib/assinatura.js` ganhou **1 linha** que traduz o erro "telas acima do limite" em mensagem em português (parte do item 3). Não altera regra de assinatura, cobrança nem a tela Assinatura.

## 5. Item 12 — o que é "Assinatura" (sem alterações)
- É o contrato **da empresa com a plataforma**, não a cobrança dos clientes finais: mostra o plano da plataforma, valor, vencimento, histórico e permite renovar por Pix.
- Serve para manter a conta ativa (ATIVO/PENDENTE/TEMPORÁRIO/DESATIVADO); conta sem acesso só alcança a renovação e carrega o limite de clientes.
- Vínculos: planos comerciais da plataforma — sim; cobranças dos clientes — não (fluxos separados); empresas que contratam a plataforma — sim.
- Necessária para vender/renovar a plataforma e como trava de vencimento; sem relação com a aba Planos (planos que a empresa vende aos clientes).

## 6. Pendências que dependem de você
- Documentação da API do banco (pagamento real/Pix), teste real da instância Evolution, marca/logo/planos e preços, domínio e hospedagem, confirmação de licenciamento dos serviços, documentação FPanel/Qpanel.
- ~~Confirmar no celular e computador que o cadastro recebe a digitação (item 2)~~ — CONFIRMADO pelo usuário no celular; computador conferido na sessão.
- Decisão de design a validar: com filtro de plano ou cliente no relatório, as despesas gerais ficam de fora (a tela avisa).
- Custos de plano não são aplicados retroativamente a cobranças já pagas (decisão anterior).
