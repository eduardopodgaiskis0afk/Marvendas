# Tarefas: atualização pontual do painel

Plano e decisões em `tasks/plan-atualizacao.md`. Cada tarefa termina com: testes novos (primeiro vermelho, depois verde), suíte completa, lint, build, conferência no navegador e este arquivo atualizado. **Fora do escopo (não tocar):** WhatsApp/templates/régua, Configurações, pagamentos/Pix/credenciais, tela Assinatura.

## Fase A — Correções e navegação

- [x] **U1 · Bug dos campos: foco pulando para o Nome** (S)
  - *Causa:* `Modal.jsx` refaz o foco a cada re-render porque `aoFechar` está nas dependências do `useEffect`.
  - *Aceite:* digitar em qualquer campo de qualquer modal nunca muda o foco nem o conteúdo de outro campo; foco inicial só ao abrir; devolve o foco a quem abriu só ao fechar; Esc, Tab preso e rolagem bloqueada continuam funcionando; sem mudar a API do `Modal`.
  - *Verificação:* teste que reproduz o defeito (renderização com `aoFechar` novo a cada render não pode refocar), conferência **digitando de verdade** em: cliente (nome, WhatsApp, vencimento, telas, notas), serviço (valor, datas, recorrência, validade), plano, despesa, template/mensagem, nos modos computador e celular (viewport 375×812). Auditar máscaras (`formatarContato`), `type=number/date` e `Campo` para outras causas.
  - *Arquivos:* `src/ui/Modal.jsx`, teste em `src/ui/`.
  - ✔ Feito (26/11/2026): `Modal.jsx` agora guarda `aoFechar` numa ref e o efeito de foco tem dependências vazias (roda só ao abrir/fechar). Teste `src/ui/modal-foco.test.js` (vermelho no código antigo, verde no novo). Conferido **digitando de verdade**: cliente (nome, WhatsApp, telas, notas: cada valor no seu campo, foco onde o cursor está), despesa no celular 375×812 (descrição e valor corretos); Esc fecha, devolve o foco ao botão e libera a rolagem. Auditoria: campos têm estado próprio, `Campo` é estável (nada definido dentro de componente); sem outra causa. Alteração: só `src/ui/Modal.jsx` + teste. A mesma correção vale para Planos, Serviços, Templates, Mensagem e demais modais (mesmo componente).

- [x] **U2 · Listas reais do dashboard (back-end)** (M)
  - *Aceite:* `GET /api/dashboard/lista?tipo=total|inadimplentes|ativos|expiram-hoje`; mesmas definições dos contadores; campos: total (nome, WhatsApp, nº de serviços, status, próximo vencimento); inadimplentes (cliente, serviço, valor pendente, vencimento, dias de atraso, status da cobrança — só cobrança PENDENTE vencida de serviço ativo; pago/cancelado/suspenso fora); ativos (clientes com serviço ativo e situação); expiram hoje (cliente, serviço, data, status, situação do pagamento). Dia "hoje" no fuso da empresa. Só da conta da sessão; operador recebe sem valores em dinheiro (mesma regra do dashboard).
  - *Verificação:* **para cada tipo, `contador === lista.length`** em base semeada com bordas (vence hoje, ontem, serviço pago, cancelado, suspenso, cliente removido, outra empresa); teste de isolamento entre empresas; rota entra na tabela de política (`rotas.test.js`).
  - *Arquivos:* `server/services/metricas.js`, `server/routes/dashboard.js`.

  - ✔ Feito (26/11/2026): `services/metricas.js` ganhou `situacaoDoCliente` (usada pelos contadores E pelas listas) e `listarDashboard`; rota `GET /api/dashboard/lista?tipo=total|inadimplentes|ativos|expiram-hoje` (`dashboard:ler`; valores em dinheiro só com `financeiro:ler`, senão `null`; `cripto` só para ler o WhatsApp). Decisões: o cartão conta CLIENTES e a lista de inadimplentes/expiram hoje traz uma linha por SERVIÇO (clientes distintos da lista = número do cartão, testado); inadimplente = serviço vivo com vencimento anterior a hoje (pago/cancelado/suspenso/removido/cortesia ficam fora: cortesia tem o 1º vencimento já no ciclo seguinte); valor pendente = cobrança em aberto > ajuste 'só a próxima' > valor do serviço; status da cobrança = PENDENTE | REVISAO_MANUAL | SEM_COBRANCA (ainda não gerada). Os contadores do dashboard mantêm exatamente o comportamento anterior (18 testes antigos + 8 novos). 614 testes verdes; mutação: 11 mutações, 2 sobreviventes iniciais viraram testes (serviço que vence hoje não é atraso; cobrança vale mais que ajuste), 2 equivalentes.
- [x] **U3 · Indicadores clicáveis e dashboard reorganizado** (M)
  - *Aceite:* os 4 cartões viram botões (mesmo visual, foco visível, teclado, `aria`), cada um abre a lista correspondente (modal/painel) com colunas do pedido, ordenação e estado vazio sem `NaN`; indicadores no topo; vencimentos próximos e cobranças próximas mantidos e funcionando como hoje; **Resumo financeiro movido para o fim**; nada removido.
  - *Verificação:* navegador (clique em cada cartão, número = linhas da lista), teclado (Enter/Espaço), celular; teste do que o dashboard renderiza na ordem.
  - *Arquivos:* `src/painel/Dashboard.jsx`, `src/ui/blocos.jsx` (CartaoNumero aceita `onClick`), novo componente de lista.
  - *Dependências:* U1, U2.
  - ✔ Feito (26/11/2026): `CartaoNumero` aceita `aoClicar` (vira botão com o mesmo visual, foco visível, `aria-haspopup`, Enter/Espaço); nova `ListaDashboard.jsx` (modal com o `DataTable` existente: ordenar, buscar, escolher colunas, paginação) com as colunas pedidas para cada cartão e estados vazio/erro; ordem da página: indicadores → próximos vencimentos → estatísticas/transações → relatórios de ganhos → Resumo financeiro no fim. **Única mudança fora do pedido literal:** o botão 'Ocultar valores' subiu para o cabeçalho da página (antes ficava dentro do Resumo, que desceu; ele controla também Transações e Relatórios). Próximos vencimentos e demais blocos inalterados. Conferido no navegador (computador e celular 375×812): 4 cartões, listas com dados reais, Enter abre, Esc fecha e devolve o foco ao cartão. Testes estáticos de ordem/cartões em `src/painel/dashboard-ordem.test.js`. Dados de exemplo (Rita Atrasada, Beto Hoje, Lia Longe) criados no banco de DEMONSTRAÇÃO para ver as listas.

### ★ Checkpoint A
- [ ] Testes, lint, build verdes; **você** confirma no seu celular e no computador que digitar no cadastro de cliente não pula mais de campo e que o dashboard está como quer.

## Fase B — Clientes

- [x] **U4 · Limite de telas no plano** (M)
  - *Aceite:* campo opcional "Limite de telas" no plano (vazio = sem limite; planos existentes ficam sem limite, nenhum valor alterado); criar/editar cliente com `telas` acima do limite do plano é recusado no **servidor** (mensagem clara com o limite) e a tela mostra o limite; trocar de plano valida de novo; clientes já cadastrados acima de um limite novo **não** são alterados (a validação roda só quando o campo `telas` ou o plano muda).
  - *Verificação:* testes de borda (igual ao limite, +1, vazio, plano sem limite, trocar plano, importação CSV respeita o limite, outra empresa), migração preserva dados.
  - *Arquivos:* migração `produtos.limite_telas`, `server/routes/produtos.js`, `server/routes/clientes.js`, `clientes-lote.js`, `Planos.jsx`, `Clientes.jsx`.
  - *Dependências:* U1.
  - ✔ Feito (26/11/2026): privado migração 026 (`produtos.limite_telas` NULL = sem limite, nenhum plano existente muda; gatilhos `clientes_telas_limite_ins/upd` — o de edição só dispara quando telas ou plano MUDAM). Servidor: `limiteTelas` no plano (1–99, ausente na edição = mantém, null = remove), 400 `LIMITE_TELAS` com o limite na mensagem ao criar/editar cliente e linha inválida na importação CSV; baixar o limite devolve `clientesAcimaDoLimite` e não altera ninguém. Front: campo no plano, coluna 'Limite de telas', dica e `max` no cadastro do cliente. 7 testes novos; 621 verdes (1 teste antigo atualizado para o campo novo); mutação: 9, sobreviventes equivalentes (gatilho do banco cobre a checagem de troca de plano; contagem com limite nulo). Conferido no navegador: limite 2 salvo e mostrado; 3 telas barrado; 2 telas salvo. **Interpretação:** limite por PLANO do cliente (não por empresa).

- [x] **U5 · Ficha individual do cliente e dos serviços** (M)
  - *Aceite:* clicar no **nome** do cliente abre a ficha com nome, WhatsApp, nº de serviços e status; seção **Serviços contratados** lista todos (nome, valor, vencimento, recorrência, status) sem misturar valores/vencimentos/pagamentos; cada serviço abre os detalhes: nome, valor, início, próximo vencimento, validade, recorrência, status, **histórico de pagamentos, cobranças pendentes, histórico de renovações**. Cliente com 3+ serviços funciona. Reaproveitar o que já existe (`Servicos`, `DetalheServico`); acrescentar só o que faltar.
  - *Verificação:* auditoria escrita do que já cobria o pedido; teste de API que cada serviço devolve só os próprios pagamentos/cobranças/renovações (cliente com 3 serviços de valores diferentes); isolamento entre clientes e empresas; navegador com a Cláudia do exemplo (Musculação, Yoga, Dança).
  - *Arquivos:* `src/painel/Clientes.jsx` (nome clicável), `Servicos.jsx`, `DetalheServico.jsx`, rotas de leitura em `server/routes/contratacoes.js` (se faltar histórico).
  - *Dependências:* U1.
  - ✔ Feito (26/11/2026). **Auditoria:** já existiam a tela de serviços do cliente, o histórico de alterações e a lista de cobranças por serviço (sem data de pagamento, sem separar pendentes/renovações) e o modal 'Detalhes do cliente' (sem lista de serviços). **Feito:** (1) `GET /api/clientes/:id/ficha` (nome, WhatsApp, telas, nº de serviços ativos/total, status pela MESMA função do dashboard, próximo vencimento; sem dinheiro; 404 para outra empresa/removido); (2) nome do cliente clicável abre `FichaCliente` com os dados e a seção SERVIÇOS CONTRATADOS (um cartão por serviço com valor, próximo vencimento, recorrência, início e situação; cancelados/encerrados em bloco recolhível; botão 'Gerenciar serviços' leva à tela existente); (3) `DetalheServico` ganhou resumo do contrato (valor, início, próximo vencimento, validade, recorrência, situação) e abas Pagamentos, Pendentes, Renovações (mantidas 'Todas as cobranças' e 'Histórico'); abas de dinheiro só para quem tem permissão financeira. **Bug achado e corrigido nos testes/navegador:** `pagoEm` das cobranças vinha inválido (ISO com Z recebia outro Z) → `instanteUtc` aceita os dois formatos. 5 testes de servidor + 3 de front (`ficha.js`); 626 verdes. Conferido no navegador com a Cláudia (Musculação R$ 100 dia 10, Yoga R$ 80 dia 20, Dança R$ 50 a cada 15 dias, 1 pagamento): serviços separados, 'Pago em 26/11/2026', renovação 10/12/2026 → 10/01/2027.

- [x] **U6 · Entradas de "Enviar cobrança" na ficha e nos serviços** (S)
  - *Aceite:* botão "Enviar cobrança" na ficha do cliente e em cada serviço, abrindo o **modal de envio manual que já existe** com o serviço pré-selecionado; mostra "faltam N dias" calculado pelo vencimento real; respeita todas as guardas atuais. **Nenhuma mudança** em templates, conexão, régua ou `services/mensagens.js`.
  - *Verificação:* navegador (cliente com vencimento em 15 dias → texto com 15 dias e a data), caixa de simulação recebe; teste existente de mensagens segue verde sem alteração.
  - *Dependências:* U5.

  - ✔ Feito (26/11/2026): **nenhuma mudança no servidor, nos templates, na régua nem no WhatsApp** (`git diff` de `server/` vazio nesta tarefa; `mensagens.test.js` segue verde). Só front: botão 'Enviar cobrança' em cada serviço da ficha (e no rodapé da ficha, que usa o serviço que vence primeiro) e no detalhe do serviço, todos abrindo o modal de envio que já existia, com o serviço pré-selecionado; cada serviço mostra 'Faltam N dias para o vencimento' (de `diasRestantes` do servidor); só aparece para admin e para serviço ativo/agendado. A tela 'Serviços' e o botão 'Enviar mensagem' da lista de clientes foram preservados. Conferido no navegador com a Yoga da Cláudia (vence 20/12, 24 dias): a mensagem saiu 'Olá, Cláudia Ferreira! A Academia Demo lembra que Yoga vence em 24 dias (20/12/2026). Valor: R$ 80,00. Pague por aqui: Chave Pix: demo@pix.com' e caiu na caixa de simulação (envio com 'link' = chave Pix até a integração do banco, como já era). 1 teste novo de front (`prazoDoServico`); 52 de front verdes.
### ★ Checkpoint B
- [ ] Testes verdes; revisão da ficha e do limite de telas com você.

## Fase C — Financeiro

- [ ] **U7 · Custos do plano, lucro e margem** (M)
  - *Aceite:* seção opcional **Custos do serviço** em criar/editar plano: itens com nome, valor, descrição opcional (vários; valor 0 permitido); mostra valor de venda, total de custos, lucro estimado e margem em tempo real (cálculo conferido no servidor); exemplos do pedido: 100 − 10 = 90 (90%) e 300 − 35 = 265; custos congelados na cobrança na criação (`cobrancas.custo_centavos`); editar custos não reescreve cobranças antigas; **privado**: só `financeiro:ler` (admin); operador recebe `null`; nunca aparece em mensagem/template, link de pagamento, página pública, caixa de simulação ou resposta de rota de cliente final.
  - *Verificação:* testes de cálculo (inteiros, margem com 1 casa, preço 0, custo maior que o preço = lucro negativo), snapshot, permissões por papel, teste que varre respostas/mensagens procurando custo/lucro, migração aditiva.
  - *Arquivos:* migração `produto_custos` + `cobrancas.custo_centavos`, `server/routes/produtos.js`, `server/services/cobranca-ciclo.js` (só o snapshot), `Planos.jsx`.
  - *Dependências:* U1.

- [ ] **U8 · Despesas: categorias, vínculo e observação** (M)
  - *Aceite:* mantém tudo que existe; categorias passam a incluir energia, água, internet, aluguel, manutenção, equipamentos, marketing, despesas gerais, outros (e as antigas continuam válidas); campos nome (o atual), categoria, valor, data, **descrição opcional**; **vínculo opcional** a cliente e/ou serviço (da própria empresa); despesa sem vínculo = geral; com vínculo = custo associado; filtros por categoria e tipo; resumo continua somando.
  - *Verificação:* migração com dados antigos (todas as linhas preservadas, mesma soma do mês), validações (vínculo de outra empresa recusado por gatilho), testes de permissão (operador não vê), navegador.
  - *Arquivos:* migração `despesas` (recriação copiando linhas), `server/routes/despesas.js`, `Despesas.jsx`.
  - *Dependências:* U1.

- [ ] **U9 · Relatório financeiro (back-end)** (M)
  - *Aceite:* `GET /api/financeiro/relatorio` com filtros dia/semana (seg–dom)/mês/ano/personalizado + plano + cliente; devolve total recebido, total pendente, despesas gerais, custos de serviço (snapshot + despesas vinculadas), lucro estimado, faturamento por serviço, faturamento por período (série); regra única do plano; **sem dupla contagem** (custo do plano nunca vem de `despesas`); faturamento ≠ lucro; fuso da empresa; só `financeiro:ler`.
  - *Verificação:* cenário fechado com resultado conhecido (inclui os dois exemplos do pedido), bordas de período (virada de mês/ano, semana), filtro por plano/cliente, empresa isolada, operador 403, dados vazios sem `NaN`/`Infinity`, o "Resumo financeiro" do dashboard continua igual ao de antes para o mesmo mês.
  - *Arquivos:* `server/services/financeiro.js` (novo), `server/routes/financeiro.js` (novo), política de rotas.
  - *Dependências:* U7, U8.

- [ ] **U9b · Relatório financeiro (tela)** (M)
  - *Aceite:* aba **Relatório** na página Despesas (sem novo item de menu), filtros de período/plano/cliente, cartões (recebido, pendente, despesas gerais, custos de serviço, lucro estimado), tabela por serviço e por período; explica a regra ("faturamento é o recebido; lucro = faturamento − despesas − custos"); valores ocultáveis como no dashboard; visual igual ao existente.
  - *Verificação:* navegador com dados reais da demonstração, celular, números idênticos aos da API.
  - *Dependências:* U9.

### ★ Checkpoint C
- [ ] Testes, lint, build, `npm audit` verdes; sondagem de vazamento de custo/lucro (operador, rotas públicas, mensagens); revisão dos números com você.

## Fase D — Fecho

- [ ] **U10 · Revisão final e relatório** (S)
  - *Aceite:* lista das alterações feitas, bugs corrigidos e testes executados; explicação da seção Assinaturas (já em `plan-atualizacao.md`); confirmação de que WhatsApp, Configurações, pagamentos e Assinatura **não** foram alterados (diff dos arquivos proibidos vazio); pendências que exigem integração/credenciais, se houver.
  - *Verificação:* `git diff` limitado aos arquivos permitidos; suíte completa.
