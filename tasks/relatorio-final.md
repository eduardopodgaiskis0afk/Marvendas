# Relatório final — Base operacional real (O1–O9)

Data do checkpoint: 27/11/2026. Escopo: o pedido "base funcional real" (sistema rodando de verdade no localhost, sem simulações no
produto). Este relatório separa o que foi **verificado de verdade** do que **ainda depende de você**. Não é uma declaração de que o
sistema está pronto para produção nem de conformidade com a LGPD.

## 1. Resumo

| Etapa | Commit | Situação |
|---|---|---|
| O4 · Fim das simulações no produto | `7dfce94` | Feita |
| O1 · Evolution global configurada pelo Super Admin | `20bef9c` | Feita (verificação real; sem Evolution instalada → "Serviço indisponível") |
| O2 · Instância de WhatsApp por empresa, criada pelo sistema | `d5edc79` | Feita; **QR lido no celular não testado** (precisa da Evolution no Docker) |
| O3 · Bloqueio emergencial (empresa e Super Admin) | `f7a1326` | Feita |
| O5 · Pix em dois modos | `066650b` | Manual completo; automático pronto **menos o adaptador do banco** (precisa da documentação) |
| O6 · Histórico, reprocessar e agendar envios | `2c6fe5b` | Feita |
| O7 · Estado do sistema e da plataforma | `e98da32` | Feita |
| O8 · Documentos legais preliminares | `b67982d` | Rascunhos para revisão jurídica |
| O9 · Um comando para iniciar + Evolution no Docker | `e997c52` | `npm run iniciar` testado; **Docker não testado** (não instalado) |

105 arquivos alterados nesta fase (+4.708 / −278 linhas).

## 2. Sistema (como rodar)

- `npm run iniciar` sobe site (5173), api (3001), área restrita (3002) e worker. Tudo só em **127.0.0.1**.
- Guia: `docs/INICIAR.md`. Evolution: `npm run evolution:preparar` e `npm run evolution:subir` (precisa do Docker Desktop).
- **Verificado:** sobe com um comando; responde em 127.0.0.1; **recusa** conexões pelo IP da rede local; ao parar, as portas são liberadas.

## 3. WhatsApp

- **Três métodos:** API oficial da Meta; QR Code pelo servidor do sistema (padrão quando a plataforma configurou); QR Code pelo servidor
  Evolution da própria empresa (avançado).
- **Evolution global (O1):** o Super Admin informa endereço e API Key em Plataforma › Integrações. A chave é **selada** (X25519 + AES-GCM):
  a área restrita grava mas não consegue ler de volta; só a api e o worker abrem. Verificação real (`GET /instance/fetchInstances`).
- **Instância por empresa (O2):** o sistema cria a conexão de cada empresa (`POST /instance/create`, única chamada com a chave global);
  o token da empresa fica no cofre dela; QR, estado, número, envio e saída usam esse token. Webhook com segredo no cabeçalho.
  Rotas, campos e cabeçalhos conferidos no **código oficial** da Evolution v2.
- **Bloqueio (O3):** botão "Desligar e desconectar agora" (empresa); bloqueio por conta e pausa geral (Super Admin), com motivo, senha,
  código e auditoria. A guarda vale em todo envio (api e worker).
- **Envios (O6):** histórico com as etapas reais (pedida, aceita, entregue, lida, ou o motivo de não ter saído); reprocessar aviso
  automático; agendar envio manual (8h–20h, texto cifrado até sair).
- **Privacidade da Evolution local (O9):** só a instância é gravada; mensagens, contatos, conversas e histórico não; telemetria desligada.

## 4. Cobranças e Pix (O5)

- **Manual:** a mensagem leva a chave Pix da empresa; em Cobranças, "Marcar como paga" registra o pagamento e renova o serviço.
- **Automático:** a mensagem leva o link `/p/:token` (aleatório, guardado só em hash + cifrado). Página pública com o mínimo para pagar;
  "Gerar Pix" pede o Pix ao banco na hora, reaproveita o válido e nunca gera dois; webhook do banco dá baixa uma única vez; valor
  diferente vai para revisão manual.
- **Hoje, sem o adaptador do banco:** a página diz que o pagamento automático não está configurado, o webhook responde 503 e
  Configurações sugere o modo Manual. Nada é simulado.

## 5. Defeitos encontrados e corrigidos nesta fase

| Defeito | Onde | Correção |
|---|---|---|
| "WhatsApp conectado" das contas nunca era publicado (o Super Admin via sempre "Não") | Plataforma | O worker publica a cada minuto (O7) |
| "Pagamento configurado" ignorava o modo manual (chave Pix) | Plataforma | Passa a contar o modo manual (O7) |
| URL do webhook de pagamento mostrada em Configurações não existia | Configurações | Rota criada (O5) |
| Página de pagamento dizia "pronto" no automático só com a credencial, sem integração do banco | Configurações | Exige a integração (O5) |
| Cartão do QR dizia "aguardando verificação" quando o serviço estava fora do ar | WhatsApp | Mostra o estado real (O2) |
| `docs/privacidade.md` ainda tratava WhatsApp e banco como futuros | Documentação | Atualizado (O8) |
| Plural "1 impedem" | Estado do sistema | Corrigido (O7) |
| Senha do Super Admin de demonstração duplicada no arquivo local | `server/dados/login-demo.txt` | Corrigido (O1) |

**Varredura das telas (checkpoint):** 18 telas (12 da empresa e 6 da plataforma) abertas numa aba limpa — **nenhum erro no console**, todas as
chamadas à api com **200**, nenhum "undefined/NaN/Infinity" no conteúdo, sem rolagem lateral. A tela "Assinatura" acessada por endereço
direto pelo Super Admin mostra "sem acesso" de propósito (o item já não aparece no menu dele).

## 6. Segurança — o que foi verificado de verdade

- **Testes:** 726 do servidor e 81 do front passando; lint e build limpos; `npm audit` sem vulnerabilidades (site e servidor).
- **Mutação manual** nos controles novos (selo da chave, versão, token da instância, webhook, bloqueio, baixa única, reaproveitamento do Pix,
  autenticação do banco, régua após reprocessar, janela): os testes pegaram as mutações. Sobreviventes conhecidas e equivalentes no
  cenário de um processo só: reserva de envio agendado (coberta pela trava de duplicidade) e marca "aplicado" do bloqueio (só importa com
  dois workers).
- **Sondagem na api rodando:**
  - rotas novas sem sessão → **401** (estado, mensagens, cobranças, WhatsApp, cofre, área restrita);
  - webhooks e página pública com token/segredo errado → **404 neutro**;
  - origem estranha → sem CORS e **403** em POST;
  - cabeçalhos: CSP `default-src 'none'`, `nosniff`, `no-referrer`, `no-store`, `noindex` na página pública;
  - limite de tentativas: **429** depois de muitas falhas.
- **Segredos:** nenhum no log (só nomes de rota); contatos de clientes 100% cifrados ou vazios; chave global só selada; cofre só cifrado;
  links de pagamento cifrados; texto de mensagem não é guardado (só hash).
- **Isolamento:** testes de lista fechada atualizados a cada etapa (tabelas, rotas e módulos da área restrita). Única exceção aberta,
  fechada e documentada: as 4 rotas de controle de emergência do WhatsApp do Super Admin (só metadados).

## 7. Documentos (O8) — rascunhos para revisão jurídica

`public/termos.html`, `public/privacidade.html`, `public/aviso-whatsapp.html` e `docs/legal/lacunas-lgpd.md` (dados institucionais que
faltam, decisões jurídicas e lacunas técnicas). Nada institucional foi inventado: tudo o que falta está marcado **[ENTRE COLCHETES]**.

## 8. Principais arquivos novos

- Servidor: `lib/selo.js`, `lib/evolution-global.js`, `lib/whatsapp/evolution-sistema.js`, `lib/whatsapp-bloqueio.js`,
  `lib/pagamento-empresa.js`, `lib/estado-sistema.js`, `lib/estado-plataforma.js`; rotas `routes/pagina-pagamento.js`,
  `routes/historico-mensagens.js`, `routes/estado.js`, `routes/whatsapp-sistema-webhook.js`, `adm/rotas-integracoes.js`,
  `adm/rotas-whatsapp-controle.js`, `adm/rotas-estado.js`; migrações privado 033–035 e plataforma 010–012.
- Front: `gestao/Integracoes.jsx`, `gestao/ControleWhatsapp.jsx`, `gestao/EstadoPlataforma.jsx`, `painel/Mensagens.jsx`,
  `painel/Estado.jsx`, `publico/PaginaPagamento.jsx`.
- Operação: `scripts/iniciar.mjs`, `scripts/evolution.mjs`, `docker/evolution/`, `docs/INICIAR.md`.
- Plano detalhado: `tasks/plano-operacional.md`.

## 9. O que NÃO foi verificado (e por quê)

| Item | Motivo |
|---|---|
| Ler o QR no celular e conectar um número real | Evolution não instalada (precisa do Docker Desktop) |
| Eventos da Evolution no Docker chegando à api (`host.docker.internal`) | Idem; o guia explica o que fazer se não chegarem |
| Envio real de mensagem para um cliente | Idem |
| Gerar Pix real e receber o aviso do banco | Falta a documentação da API do banco |
| API oficial da Meta de ponta a ponta | Falta a conta Meta configurada |
| Aviso de bundle grande do Vite (≈536 KB o pacote principal) | Só aviso de desempenho; não bloqueia |

## 10. O que depende de você

1. **Instalar o Docker Desktop** e rodar `npm run evolution:preparar` e `npm run evolution:subir`; depois informar o endereço e a API Key em
   Plataforma › Integrações. Com isso eu testo o QR e os envios de verdade.
2. **Documentação da API do seu banco** (autenticação, criação de Pix, copia e cola/QR, webhook com assinatura, ambiente de testes) para
   escrever o adaptador do Pix automático.
3. **Conta Meta** (se quiser a API oficial).
4. **Dados da empresa** nos documentos e **revisão jurídica** antes de publicar.
5. Decisões da revisão: base legal dos avisos por WhatsApp, prazo de guarda das cobranças, contrato de tratamento de dados.
