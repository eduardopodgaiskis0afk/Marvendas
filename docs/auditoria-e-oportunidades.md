# Auditoria do sistema e oportunidades (21/11/2026)

## 1. O que foi encontrado e corrigido nesta rodada

| Achado | Onde | Correção |
|---|---|---|
| Ícone do raio **escuro sobre o verde** (baixo contraste) | Login, Cadastro, Recuperar/Redefinir senha, cabeçalho, área restrita | Ícones dentro do chip verde passam a usar a cor própria do botão (`text-primary-fg`) |
| Texto de versão antiga: "continuar carregando", "começar a carregar" | Login e Cadastro | Textos novos sobre clientes e cobranças |
| **Links mortos** (`href="#"`) em Privacidade, Termos e Ajuda | Rodapé das telas de entrada | Rodapé só com o que existe |
| Aceite de "Termos de uso" e "Política de privacidade" com **botões sem ação** | Cadastro | Páginas reais `/termos.html` e `/privacidade.html` (rascunhos marcados para revisão jurídica) |
| Botão "Carregando…" no login | Login | "Entrando…" |
| Erros 500 no console | Demonstração | Não é bug do site: era o proxy do Vite com a API reiniciando |

Conferido sem problema: 10 rotas do painel (sem erro, sem rolagem horizontal, título certo, 404 amigável), nos dois temas e no celular; cadastro de cliente com telefones em vários formatos, e-mail, lixo, nome de 5 000 caracteres e valor negativo (a API recusa com mensagem clara).

## 2. O que você pediu × situação

| Pedido | Situação |
|---|---|
| Visual moderno, claro/escuro, menu como nas referências | **Pronto** (T23) |
| Super Admin = Super + Admin num painel só, mesmo layout | **Pronto** (T23b) |
| Revendedores: ver quem usa, situação (Ativo/Pendente/Temporário/Desativado) | **Pronto**; falta editar prazo/valor/vencimento e ativar quem pagou direto (T19, T20) |
| Meus clientes, meus planos | **Básico pronto**; faltam filtros, importar/exportar, imagem do plano (T25, T26) |
| Dashboard como nas imagens (contadores, resumo financeiro, gráficos) | **Falta** (T24) |
| Templates com variáveis e formato de data | **Falta** (T27) |
| Configurações (empresa, logos, pagamento, webhook) | **Falta** (T28; cofre das chaves antes, T16) |
| WhatsApp: conexão, chave liga/desliga, aviso de risco com ciência | **Falta** (T34) |
| Botão de mensagem manual com template pré-selecionado + simulação | **Falta** (T35a) |
| Automação contínua da régua, com status visível | **Falta** (T35b) |
| Página de pagamento do cliente, Pix (QR e Copia e Cola), webhook, renovação e notificação detalhada | **Falta**; bloqueado pela documentação do banco (Fase 5) |
| Planos do sistema, vitrine e checkout | **Falta** (T15, T17) |
| Segurança: isolamento, login, bloqueios, criptografia de contatos | **Pronto**; 2FA desligado por decisão sua (religar antes de produção); criptografia das chaves de API depende do cofre (T16) |

## 3. Ideias úteis da pesquisa (ainda não estavam no plano)

Fontes: [Asaas](https://blog.asaas.com/sistema-de-cobranca-via-whatsapp/amp/), [InfinitePay](https://www.infinitepay.io/gestao-de-cobranca), [Conta Azul](https://www.contaazul.com/funcionalidades/contratos-recorrentes/), [Mercado Pago](https://www.mercadopago.com.br/blog/automacao-cobrancas-lembretes-pagamento), [Zenvia](https://zenvia.com/blog/cobranca-whatsapp/), [Wati](https://www.wati.io/geo-brazil-pt/estrategia-pratica-para-segmentar-cobrancas-no-whatsapp), [Workana (briefing de gestão IPTV)](https://www.workana.com/pt/job/gestao-de-clientes-iptv).

| Ideia | De onde | Valor | Esforço |
|---|---|---|---|
| **Juros e multa por atraso** configuráveis por plano, calculados no link de pagamento | InfinitePay | Recupera receita de atrasados | M |
| **Reajuste de preço em lote** (por plano, com aviso prévio ao cliente) | Conta Azul | Evita editar cliente por cliente | M |
| **Régua segmentada** (antes, 1–7 dias, 8–30 dias, "pagamento identificado") e **parar de cobrar** quem já pagou | Wati, Zenvia | Menos mensagens inúteis e menos risco de bloqueio | P |
| **Registro de todas as mensagens enviadas** e consentimento por cliente | Mercado Pago, Zenvia | Prova e LGPD (já previsto: outbox e opt-in) | P |
| **Tom da mensagem**: modelos educados e sem expor a dívida a terceiros | Mercado Pago, Inter | Menos reclamações | P |
| **Relatórios**: receita por plano, renovações por origem, churn, previsão do mês (MRR), exportar CSV | Workana, Conta Azul | Decisão de negócio | M |
| **Atividade por usuário** (log de quem fez o quê na equipe) | Workana | Auditoria e confiança | P |
| **Teste grátis** para revendedor novo (usa o status Temporário já pronto) | painéis de revenda | Conversão | P |
| **Acordo/parcelamento** de quem está muito atrasado | Wati | Recupera dívida antiga | M |
| **Pix recorrente / automático** | Mercado Pago | Menos inadimplência (depende do banco) | G |
| **Comissão e sub-revendedores** | Workana | Escala de vendas | G |
| **Campanhas em massa** | referência (Gestor V5) | Já decidido deixar para depois (risco de banimento) | G |

## 4. Próximos passos recomendados

1. T24 (Dashboard) → T16 (cofre) → T25, T26, T27, T28 → T34, T35a/b (revisão ★V2).
2. Incluir na T27 a régua segmentada e os modelos com tom educado; na T35, "parar de cobrar quem pagou".
3. Backlog: juros/multa, reajuste em lote, relatórios, atividade por usuário.
