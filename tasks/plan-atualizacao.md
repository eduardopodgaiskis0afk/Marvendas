# Plano: atualização pontual do painel (dashboard, clientes, planos, despesas, relatórios)

Fonte: solicitação "ATUALIZAÇÃO PONTUAL DO SISTEMA" (13 itens). Plano em **arquivos separados** de `tasks/plan.md`/`tasks/todo.md`, que continuam intactos (Fase 5, T38+ em aberto).

**Regra do escopo:** só o que está autorizado. Não refazer páginas, não mudar o design geral, não tocar em WhatsApp (conexão, templates, API, régua), Configurações, integração financeira/Pix/credenciais nem em Assinaturas. Migrações só aditivas (colunas/tabelas novas); nenhum dado existente é apagado ou reescrito; nada de dados fictícios.

## O que a análise do código mostrou (leitura apenas)

| Item | Situação atual | Consequência |
|---|---|---|
| 2 · Bug dos campos | **Causa encontrada:** `src/ui/Modal.jsx` tem um `useEffect` com `[aoFechar]` nas dependências. As telas passam `aoFechar={() => ...}` (função nova a cada render). A cada tecla o estado muda, a tela re-renderiza, o efeito roda de novo: o *cleanup* devolve o foco ao botão que abriu o modal e o efeito seguinte foca o campo `data-foco-inicial` (o **Nome**). Resultado: o que se digita depois da 1ª letra de WhatsApp/data/nota cai no Nome. | Um conserto na causa (Modal) cura todos os formulários em modal (clientes, planos, despesas, serviços, templates, mensagem). Os campos já têm estado próprio. |
| 1 · Dashboard | 4 cartões (`CartaoNumero`) não clicáveis; "Resumo financeiro" no meio; números vêm de `server/services/metricas.js` (`calcularDashboard`). | Listas novas devem usar **as mesmas definições** dos contadores (um só lugar), senão número e lista divergem. |
| 3 · Telas | `clientes.telas` (1–99) é campo livre, sem vínculo com o plano. | Falta o **limite de telas no plano** (coluna nova, `NULL` = sem limite, para não mudar nenhum plano existente) e a verificação no servidor. |
| 4 · Ficha do cliente | Existe um modal de detalhe do cliente e telas de serviço (S5–S7: `Servicos`, `DetalheServico`, `AcaoServico`, histórico por contratação). | Auditar o que já cobre o pedido (nome, WhatsApp, nº de serviços, status, serviços separados, histórico de pagamentos, pendentes, renovações) e **completar só as lacunas**. |
| 5 · Envio manual | `EnviarMensagem.jsx` + `services/mensagens.js` já existem (finalidade sugerida pelo nº de dias, `{dias_restantes}`, link = chave Pix até a Fase 5). | **Não mexer** no envio. Só acrescentar pontos de entrada ("Enviar cobrança") na ficha e em cada serviço, se faltarem. |
| 6 · Custos do plano | `produtos` sem custos. | Tabela nova de itens de custo por plano + cálculo de lucro/margem. |
| 7 · Despesas | `despesas`: 5 categorias fixas (`servidor, marketing, taxas, pessoal, outros`), sem vínculo com cliente/serviço, sem descrição extra. | Ampliar categorias e adicionar vínculo opcional e observação (migração que **preserva** as linhas). |
| 8 · Relatório | Só o "Resumo financeiro" do mês no dashboard. | Endpoint de relatório com filtros + tela. |
| 12 · Assinaturas | Ver "Análise" abaixo. | Só explicar. |

## Regra financeira única (decisão de projeto; ver Perguntas)

- **Faturamento** = soma do valor das cobranças **PAGAS** no período (data do pagamento).
- **Pendente** = cobranças PENDENTES (no período de vencimento filtrado).
- **Despesas gerais** = despesas **sem** vínculo com cliente/serviço.
- **Custos de serviço** = (a) custos do plano congelados em cada cobrança no momento em que ela é criada (`cobrancas.custo_centavos`, snapshot: mudar o plano depois não reescreve o passado) **mais** (b) despesas lançadas **com** vínculo a cliente/serviço.
- **Lucro estimado** = faturamento − despesas gerais − custos de serviço.
- **Sem dupla contagem:** os custos do plano **nunca** são copiados para a tabela de despesas; entram na apuração só pelo snapshot da cobrança. Despesa com vínculo é um lançamento manual à parte e a tela avisa que os custos do plano já são contados sozinhos.
- Só cobranças **criadas depois** de o plano ter custos recebem snapshot (histórico anterior fica com custo 0: não se inventa dado).
- Tudo financeiro (custos, lucro, margem, relatório) só para quem tem `financeiro:ler` (admin). O operador não recebe esses campos; nada disso entra em mensagem, link de pagamento, página pública ou WhatsApp (teste dedicado).

## Análise do item 12 — "Assinatura" (somente explicação, nada será alterado)

- **O que é:** a tela **Assinatura** (menu, só admin) é o contrato **da empresa com a plataforma** — não é a cobrança dos clientes finais. Mostra o plano da plataforma da empresa, valor, vencimento, histórico de pagamentos e permite **renovar** por Pix (T22).
- **Para que serve:** manter a conta ativa. A situação (ATIVO / PENDENTE / TEMPORÁRIO / DESATIVADO) vem do `plataforma.db`; conta sem acesso só alcança renovação (as demais rotas respondem 402) e não cadastra clientes nem envia mensagens. Também carrega o **limite de clientes** da empresa.
- **Vínculos:** (1) **Planos comerciais da plataforma** (`planos_sistema`, os da vitrine pública) — sim, a renovação escolhe um desses planos; (2) **Cobranças dos clientes** — não; são tabelas e fluxos separados (`pedidos_renovacao` × `cobrancas`); (3) **Empresas que contratam a plataforma** — sim, é exatamente isso (`contas`, `uso_conta`).
- **É necessária?** Para o funcionamento diário de cobrar clientes, só como "trava" e aviso de vencimento. Para vender e renovar a plataforma, sim. Não tem relação com os "Planos" do menu (esses são os planos que a empresa vende aos clientes dela).

## Grafo de dependências

```
U1 Modal (foco) ──► (todos os formulários; destrava testar U4, U7, U8)
U2 Listas do dashboard (back) ──► U3 Dashboard clicável + reordenado
U4 Limite de telas no plano ──► (cadastro de cliente)
U5 Ficha do cliente (lacunas) ──► U6 Entradas de envio manual
U7 Custos do plano (+ snapshot na cobrança) ──► U9 Relatório financeiro ◄── U8 Despesas (categorias, vínculo)
U10 Fecho: relatório final + explicação de Assinaturas
```

## Decisões de arquitetura

- Correção do bug na **causa** (Modal usa ref para `aoFechar`, efeito de foco roda só na abertura/fechamento), sem mexer nas telas uma a uma.
- Contadores e listas do dashboard compartilham funções (`services/metricas.js`), com teste que compara contagem × tamanho da lista.
- Migrações só aditivas: `produtos.limite_telas`, `produto_custos`, `cobrancas.custo_centavos`, `despesas.cliente_id/contratacao_id/detalhes` e ampliação das categorias (recriação de tabela copiando as linhas, como a migração 023).
- Cálculos em centavos inteiros no servidor; a tela só formata. Margem em pontos percentuais com 1 casa.
- Permissões: custos/lucro/relatório = `financeiro:ler` (já existente, só admin); gravação de custos = `produtos:escrever`.
- Nada de alterar `routes/whatsapp.js`, templates, `services/regua.js` (régua), `routes/config.js`, pagamentos/cofre e a tela Assinatura.

## Lista de tarefas

(Detalhe, critérios e verificação em `tasks/todo-atualizacao.md`.)

### Fase A — Correções e navegação
- U1 · Bug dos campos (Modal) — S
- U2 · Listas reais do dashboard (back-end) — M
- U3 · Indicadores clicáveis + dashboard reorganizado — M
- ★ **Checkpoint A** (você testa o cadastro de cliente no celular e no computador e o dashboard)

### Fase B — Clientes
- U4 · Limite de telas no plano — M
- U5 · Ficha individual do cliente e dos serviços (completar lacunas) — M
- U6 · Entradas de "Enviar cobrança" na ficha e nos serviços — S
- ★ **Checkpoint B**

### Fase C — Financeiro
- U7 · Custos do plano, lucro e margem (+ privacidade) — M
- U8 · Despesas: categorias, vínculo e observação — M
- U9 · Relatório financeiro (back-end com a regra única) — M
- U9b · Relatório financeiro (tela com filtros) — M
- ★ **Checkpoint C**

### Fase D — Fecho
- U10 · Revisão final e relatório (alterações, bugs corrigidos, testes) — S

## Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Alterar o `Modal` (usado em ~15 telas) quebrar foco/Esc em outras | Médio | Teste estático + verificação no navegador em todos os modais; manter API do componente idêntica |
| Número do cartão diferente da lista | Alto (confiança) | Mesma função para contar e listar + teste de igualdade |
| Dupla contagem de custo | Alto (dinheiro) | Regra única, custos do plano só por snapshot, teste de cenário fechado (exemplos do pedido: 100−10=90 e 300−35=265) |
| Recriar tabela `despesas` perder dados | Alto | Migração copia linhas e é testada com dados antigos; cópia do banco antes de rodar em ambiente real |
| Vazamento de custo/lucro para operador ou mensagem | Alto | Campos `null` para quem não tem `financeiro:ler`; teste que varre respostas de rotas públicas/mensagens/templates |
| Limite de telas bloquear clientes já existentes acima do limite | Médio | Validar só ao criar/editar o campo `telas`; nunca apagar nem rebaixar valores existentes |

## Perguntas em aberto (assumi o padrão indicado; me diga se for diferente)

1. **Limite de telas:** entendi como limite **por plano** (campo no plano; vazio = sem limite). Se a ideia for também um limite por **empresa** (no contrato com a plataforma), é outra tarefa.
2. **Custos antigos:** custos do plano valem só para cobranças **criadas depois** de cadastrados. Quer que valham também para pagamentos já feitos? (Retroativo mudaria lucros do passado.)
3. **Onde fica o relatório:** como aba "Relatório" dentro de **Despesas** (sem novo item de menu). Prefere um item de menu próprio?
4. **Inadimplente × cortesia:** vou reutilizar a regra que o sistema já usa (cobrança PENDENTE vencida de serviço ATIVO). Se houver uma noção de "cortesia" a mais, preciso saber qual.
5. **Semana do relatório:** segunda a domingo.
