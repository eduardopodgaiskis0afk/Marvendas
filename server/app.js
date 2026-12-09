import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcryptjs';
import { criarSessoes } from './sessao.js';
import { rotasProdutos } from './routes/produtos.js';
import { rotasClientes } from './routes/clientes.js';
import { rotasEquipe } from './routes/equipe.js';
import { rotasSenha } from './routes/senha.js';
import { rotasPonte } from './routes/ponte.js';
import { rotasDashboard } from './routes/dashboard.js';
import { rotasFinanceiro } from './routes/financeiro.js';
import { rotasDespesas } from './routes/despesas.js';
import { rotasCofre } from './routes/cofre.js';
import { rotasContratacoes } from './routes/contratacoes.js';
import { rotasTemplates } from './routes/templates.js';
import { rotasConfig } from './routes/config.js';
import { rotasNotificacoes } from './routes/notificacoes.js';
import { rotasCobrancas } from './routes/cobrancas.js';
import { rotasWhatsapp } from './routes/whatsapp.js';
import { rotasMensagens } from './routes/mensagens.js';
import { rotasCobrancaAgrupada } from './routes/cobranca-agrupada.js';
import { rotasAutomacao } from './routes/automacao.js';
import { rotasConvite } from './routes/convite.js';
import { rotasCheckout } from './routes/checkout.js';
import { rotasAssinatura } from './routes/assinatura.js';
import { rotasTrocaEmail } from './routes/troca-email.js';
import { criarEvolutionProvider } from './lib/whatsapp/evolution.js';
import { criarEvolutionSistemaProvider } from './lib/whatsapp/evolution-sistema.js';
import { estadoEvolutionGlobal } from './lib/evolution-global.js';
import { rotasWhatsappSistemaWebhook } from './routes/whatsapp-sistema-webhook.js';
import { criarPagamentoEmpresa } from './lib/pagamento-empresa.js';
import { rotasPaginaPagamento, rotasWebhookPagamento } from './routes/pagina-pagamento.js';
import { rotasHistoricoMensagens } from './routes/historico-mensagens.js';
import { rotasEstado } from './routes/estado.js';
import { auditarEmergenciaDaEmpresa, bloqueioDaConta, protegerProvedores } from './lib/whatsapp-bloqueio.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';
import { rotasWhatsappWebhook } from './routes/whatsapp-webhook.js';
import { rotasMetaWebhook } from './routes/meta-webhook.js';
import { rotasVitrine } from './routes/vitrine.js';
import { assinaturaAtiva, clientesEmUso, lerAssinatura, sincronizarAssinatura, statusEfetivo } from './lib/assinatura.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarEmailNulo } from './lib/email.js';
import { validarNovaConta, EMAIL_MAX, SENHA_MAX_BYTES } from './lib/conta.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarLogger } from './lib/logger.js';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { garantirConta, publicarUso, publicarServico } from './lib/plataforma.js';
import { semearTemplates } from './lib/semear-templates.js';
import {
  criarBloqueioConta, criarLimitadores, conviteConfere, mensagemBloqueio, modoCadastro, tratadoresDeErro,
} from './seguranca.js';

const CUSTO_BCRYPT_PRODUCAO = 12;
// Monta o app Express. Recebe o banco e a config para poder ser testado sem subir porta.
// `relogio` é injetável para testar virada de dia/bloqueio sem esperar.
export function criarApp({
  db,                     // privado.db (usuários, clientes, produtos, cobranças...)
  plataforma = abrirBanco(':memory:', MIGRACOES.plataforma), // plataforma.db (contas e métricas agregadas)
  origens,
  producao = false,
  relogio = () => new Date(),
  cadastro = {},          // { aberto, codigoConvite } — veja modoCadastro()
  limites,                // sobrescreve os limites por IP (testes)
  custoBcrypt,            // só para testes; em produção é sempre >= 12
  trustProxy,             // nº de proxies à frente (para o IP real nos limites)
  cripto = criarCripto(chavesDoAmbiente()), // chave mestra vem do ambiente (CHAVE_MESTRA)
  logger = criarLogger(), // loga SEMPRE mascarado (LOG_NIVEL=silencioso desliga)
  registrarErro = (e) => logger.erro('erro_interno', { erro: e }),
  email = criarEmailNulo(logger),          // provedor de e-mail (SMTP em produção; veja lib/email.js)
  appUrl = 'http://localhost:5173',        // endereço PÚBLICO do app: base dos links enviados por e-mail
  cofre,                  // cofre de credenciais (lib/cofre.js); sem ele a rota nem existe
  testadores = {},        // { tipo: async (segredo) => ({ ok }) }: testes de conexão por tipo de credencial
  ponte,                  // ponte de identidade do Super ADM (lib/ponte.js); sem ela a rota nem existe
  banco = null,           // banco de pagamento (lib/bank); sem ele a venda online responde 503
  bancoSimulado = false,  // só teste/desenvolvimento: libera a rota que simula o aviso de pagamento
  permitirEvolutionLocal = false, // SÓ testes: libera o Evolution em http/localhost (anti-SSRF desligado)
  provedoresWhatsapp,     // { EVOLUTION, META_CLOUD... } (lib/whatsapp); padrão: os provedores reais
  bancoEmpresa = null,    // O5: adaptador do banco DAS EMPRESAS para o Pix automático (lib/pagamento-empresa.js). Sem ele: página diz "não configurado"
  evolutionGlobal = null, // O2: Evolution GLOBAL (lib/evolution-global.js); com ela (e o cofre) existe o QR Code pelo servidor do sistema
  webhookWhatsappBase,    // O2: endereço que a Evolution usa para chamar ESTA api (padrão: appUrl)
  simulacaoWhatsapp = false, // SÓ testes automatizados: inclui o provedor de simulação (MOCK). O produto nunca o oferece.
  // Trabalho que não pode atrasar a resposta (envio de e-mail): roda depois de responder. Injetável nos testes.
  agendar = (tarefa) => { setImmediate(() => { Promise.resolve().then(tarefa).catch((e) => registrarErro(e)); }); },
}) {
  const custo = custoBcrypt ?? (producao ? CUSTO_BCRYPT_PRODUCAO : Number(process.env.BCRYPT_COST) || CUSTO_BCRYPT_PRODUCAO);
  if (producao && custo < CUSTO_BCRYPT_PRODUCAO) {
    throw new Error(`Em produção o custo do bcrypt precisa ser >= ${CUSTO_BCRYPT_PRODUCAO}.`);
  }
  const { modo, codigoConvite } = modoCadastro({ producao, ...cadastro });

  const app = express();
  const sessoes = criarSessoes(db, { producao, origens, relogio });
  const bloqueio = criarBloqueioConta(db, relogio);
  const limitadores = criarLimitadores(limites);
  const tratadores = tratadoresDeErro(registrarErro);

  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);

  // API só devolve JSON: a CSP mais restritiva possível (nada pode ser carregado/embutido a partir dela)
  // Log de acesso: só método, rota GENÉRICA (/api/clientes/:id), status, tempo e id do usuário.
  // Nunca corpo, query string, cabeçalhos, cookies nem IP.
  app.use((req, res, next) => {
    const inicio = process.hrtime.bigint();
    res.on('finish', () => {
      logger.info('requisicao', {
        metodo: req.method,
        rota: req.route ? `${req.baseUrl}${req.route.path}` : '(sem rota)',
        status: res.statusCode,
        ms: Number((process.hrtime.bigint() - inicio) / 1_000_000n),
        usuario: req.usuario?.id ?? null,
      });
    });
    next();
  });

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false, // sem isso o helmet mescla as diretivas dele (script-src, style-src 'unsafe-inline'...)
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));
  app.use(cors({ origin: origens, credentials: true }));
  // Dados de clientes e de sessão nunca devem ficar em cache de navegador/proxy
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Só a importação de CSV (até 500 linhas) aceita corpo maior; o resto da API fica em 10 KB
  const jsonWebhook = express.json({ limit: '64kb' }); // eventos do Evolution (mensagens recebidas) são maiores que o resto da API
  const jsonPadrao = express.json({ limit: '10kb', verify: (req, _res, buf) => { if (req.path === '/api/checkout/webhook' || req.path.startsWith('/api/webhooks/pagamento/')) req.rawBody = buf; } }); // o webhook assinado precisa do corpo BRUTO
  const jsonMeta = express.json({ limit: '256kb', verify: (req, _res, buf) => { req.rawBody = buf; } }); // eventos da Meta: a assinatura é sobre o corpo BRUTO
  const jsonImportacao = express.json({ limit: '400kb' });
  app.use((req, res, next) => (req.method === 'POST' && req.path === '/api/clientes/importar' ? jsonImportacao : req.method === 'POST' && req.path.startsWith('/api/webhook/whatsapp/') ? jsonWebhook : req.method === 'POST' && req.path.startsWith('/api/webhook/meta/') ? jsonMeta : jsonPadrao)(req, res, next));
  app.use(sessoes.verificarOrigem);
  app.use(sessoes.carregarSessao);

  // Assinatura da conta (T18). Sem acesso (pendente de pagamento ou desativada): o login continua valendo, mas só para renovar —
  // nada é apagado e nenhuma outra rota responde. A conta de uso próprio do Super ADM (sessão da ponte) nunca é bloqueada.
  const LIBERADAS_SEM_ASSINATURA = new Set(['/me', '/logout', '/login', '/cadastro', '/conta']);
  app.use('/api', (req, res, next) => {
    if (!req.usuario || req.usuario.origem === 'ponte') return next();
    let a;
    try { a = sincronizarAssinatura(db, plataforma, req.usuario.contaId, relogio()); } catch (e) { registrarErro(e); a = lerAssinatura(db, req.usuario.contaId); }
    if (assinaturaAtiva(a, relogio()) || LIBERADAS_SEM_ASSINATURA.has(req.path) || req.path.startsWith('/senha') || req.path.startsWith('/assinatura')) return next();
    return res.status(402).json({ erro: 'A assinatura desta conta não está ativa. Renove para voltar a usar.', codigo: 'ASSINATURA_INATIVA', status: statusEfetivo(a, relogio()) });
  });

  const buscarUsuarioCompleto = db.prepare('SELECT id, nome, email, senha_hash, papel FROM usuarios WHERE email = ?');
  const inserirUsuario = db.prepare('INSERT INTO usuarios (nome, email, senha_hash) VALUES (?, ?, ?)');
  const atualizarHash = db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?');

  // Hash falso: usado quando o e-mail não existe, para o tempo de resposta
  // ser parecido e ninguém descobrir quais e-mails estão cadastrados
  const HASH_FALSO = bcrypt.hashSync('senha-falsa', custo);
  const hashSenha = (senha) => bcrypt.hash(senha, custo);

  // Ponte para a plataforma: só números (uso x limite) e a existência da conta. Falhar aqui NUNCA derruba a
  // requisição do comprador (o job de reconciliação conserta qualquer divergência).
  const seguro = (acao, fn) => { try { fn(); } catch (erro) { logger.erro(acao, { erro }); } };
  const aoMudarClientes = (contaId) => seguro('publicar_uso_falhou', () => publicarUso(plataforma, db, contaId, relogio()));

  // O front pergunta para saber se mostra o campo de convite ou o aviso de cadastro fechado
  app.get('/api/cadastro/modo', (_req, res) => res.json({ modo }));

  app.post('/api/cadastro', limitadores.cadastro, async (req, res) => {
    // 1) Permissão ANTES de qualquer outra coisa: sem convite/abertura, ninguém consegue sondar a base
    if (modo === 'fechado') {
      return res.status(403).json({ erro: 'O cadastro de novas contas está desativado.' });
    }
    const { convite } = req.body ?? {};
    if (modo === 'convite' && !conviteConfere(convite, codigoConvite)) {
      return res.status(403).json({ erro: 'Código de convite inválido.' });
    }

    // 2) O servidor valida de novo: nunca confie só na validação do navegador.
    //    Só nome, e-mail e senha são lidos: papel/conta enviados no corpo são ignorados (quem se
    //    cadastra vira admin da PRÓPRIA conta, por trigger no banco).
    const { dados, erro: erroValidacao } = validarNovaConta(req.body);
    if (erroValidacao) return res.status(400).json({ erro: erroValidacao });

    // 3) Sempre faz o hash (mesmo se o e-mail já existir) e responde igual nos dois casos:
    //    nem a resposta nem o tempo revelam se o e-mail já está cadastrado.
    const senhaHash = await hashSenha(dados.senha);
    try {
      const novo = inserirUsuario.run(dados.nome, dados.email, senhaHash);
      seguro('criar_conta_plataforma_falhou', () => { garantirConta(plataforma, { id: Number(novo.lastInsertRowid), nome: dados.nome }, relogio()); semearTemplates(db, plataforma, Number(novo.lastInsertRowid)); });
    } catch (erro) {
      if (erro.errcode !== 2067 /* SQLITE_CONSTRAINT_UNIQUE */) throw erro;
      // e-mail já existe: segue como se tivesse criado. A conta existente fica intacta.
    }
    return res.status(201).json({ nome: dados.nome, email: dados.email });
  });

  app.post('/api/login', limitadores.login, async (req, res) => {
    const { email, senha, lembrar } = req.body ?? {};

    if (typeof email !== 'string' || typeof senha !== 'string' || !email || !senha) {
      return res.status(400).json({ erro: 'Preencha e-mail e senha para continuar.' });
    }
    const emailNormalizado = email.trim().toLowerCase();
    const credencialImpossivel = emailNormalizado.length > EMAIL_MAX || Buffer.byteLength(senha, 'utf8') > SENHA_MAX_BYTES;

    // Conta em bloqueio progressivo: recusa sem nem comparar a senha (vale para qualquer e-mail)
    const estado = bloqueio.verificar(emailNormalizado);
    if (estado.bloqueado) {
      return res.status(429).set('Retry-After', String(estado.segundos)).json({ erro: mensagemBloqueio(estado.segundos) });
    }

    const usuario = credencialImpossivel ? undefined : buscarUsuarioCompleto.get(emailNormalizado);

    // Sempre compara, mesmo se o usuário não existir (veja HASH_FALSO)
    const senhaConfere = credencialImpossivel
      ? false
      : await bcrypt.compare(senha, usuario ? usuario.senha_hash : HASH_FALSO);

    if (!usuario || !senhaConfere) {
      const falha = bloqueio.registrarFalha(emailNormalizado);
      if (falha.bloqueadoPorMin) logger.warn('conta_bloqueada', { email: emailNormalizado, minutos: falha.bloqueadoPorMin });
      // Mensagem igual nos dois casos, de propósito
      return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
    }

    bloqueio.registrarSucesso(emailNormalizado);
    // Hash antigo com custo menor (ex.: criado em dev) é refeito com o custo atual, sem o usuário notar
    if (bcrypt.getRounds(usuario.senha_hash) < custo) {
      atualizarHash.run(await bcrypt.hash(senha, custo), usuario.id);
    }

    sessoes.iniciar(res, usuario.id, lembrar === true);
    return res.json({ id: usuario.id, nome: usuario.nome, email: usuario.email, papel: usuario.papel });
  });

  // Quem está logado? O front chama ao abrir/recarregar a página.
  // (contaId é interno: o front só precisa do papel para decidir o que mostrar)
  app.get('/api/me', sessoes.exigirLogin, (req, res) => {
    const { id, nome, email, papel } = req.usuario;
    res.json({ id, nome, email, papel });
  });

  // Situação da assinatura e uso do limite (qualquer papel): o painel decide o que mostrar com isto.
  app.get('/api/conta', sessoes.exigirLogin, (req, res) => {
    const dono = req.usuario.contaId;
    const a = req.usuario.origem === 'ponte' ? null : sincronizarAssinatura(db, plataforma, dono, relogio());
    const c = req.usuario.origem === 'ponte' ? null : plataforma.prepare('SELECT plano_nome, vence_em FROM contas WHERE id = ?').get(dono);
    return res.json({ status: statusEfetivo(a, relogio()), ativa: assinaturaAtiva(a, relogio()), temporarioAte: a?.temporario_ate ?? null, planoNome: c?.plano_nome ?? null, venceEm: c?.vence_em ?? null, uso: { clientes: clientesEmUso(db, dono), limite: a?.limite ?? null } });
  });

  app.post('/api/logout', (req, res) => {
    sessoes.encerrar(req, res);
    res.status(204).end();
  });

  app.use('/api/produtos', rotasProdutos(db, sessoes));
  app.use('/api/clientes', rotasClientes(db, sessoes, { relogio, cripto, logger, aoMudarClientes }));
  app.use('/api', rotasContratacoes(db, sessoes, { relogio }));
  app.use('/api/templates', rotasTemplates(db, sessoes));
  // O3: a guarda da plataforma (bloqueio de conta / pausa geral do Super ADM) fica colada aos provedores: nenhum envio a contorna.
  const provedores = protegerProvedores(provedoresWhatsapp ?? {
    ...(simulacaoWhatsapp ? { MOCK: criarMockProvider({ db, relogio }) } : {}),
    ...(cofre ? { EVOLUTION: criarEvolutionProvider({ db, cofre, relogio, permitirLocal: permitirEvolutionLocal }), META_CLOUD: criarMetaProvider({ db, cofre }) } : {}),
    ...(cofre && evolutionGlobal ? { EVOLUTION_SISTEMA: criarEvolutionSistemaProvider({ db, cofre, evolutionGlobal, relogio, webhookBase: webhookWhatsappBase ?? appUrl }) } : {}),
  }, plataforma);
  app.use('/api/whatsapp', rotasWhatsapp(db, sessoes, { provedores, cofre, cripto, limitadores, relogio, appUrl, destino: { permitirLocal: permitirEvolutionLocal }, servicoSistema: () => estadoEvolutionGlobal(plataforma), bloqueioPlataforma: (dono) => bloqueioDaConta(plataforma, dono), auditarEmergencia: (dono) => auditarEmergenciaDaEmpresa(plataforma, dono, relogio()) }));
  app.use('/api/automacao', rotasAutomacao(db, sessoes, { provedores, cripto, limitadores, relogio, appUrl }));
  app.use('/api/estado', rotasEstado(db, sessoes, { provedores, cofre, bloqueio: (dono) => bloqueioDaConta(plataforma, dono), automaticoDisponivel: bancoEmpresa !== null, relogio }));
  app.use('/api/mensagens', rotasHistoricoMensagens(db, sessoes, { limitadores, relogio }));
  app.use('/api', rotasMensagens(db, sessoes, { provedores, cripto, limitadores, relogio, appUrl }));
  app.use('/api', rotasCobrancaAgrupada(db, sessoes, { limitadores, relogio }));
  app.use('/api/cobrancas', rotasCobrancas(db, sessoes, { cripto, appUrl, relogio }));
  app.use('/api/notificacoes', rotasNotificacoes(db, sessoes, { relogio }));
  app.use('/api/config', rotasConfig(db, sessoes, { cofre, appUrl, limitadores, automaticoDisponivel: bancoEmpresa !== null }));
  app.use('/api/equipe', rotasEquipe(db, sessoes, { hashSenha }));
  app.use('/api/dashboard', rotasDashboard(db, sessoes, { relogio, cripto }));
  app.use('/api/despesas', rotasDespesas(db, sessoes, { relogio }));
  app.use('/api/financeiro', rotasFinanceiro(db, sessoes, { relogio }));
  if (cofre) {
    const aoMudarCofre = (contaId, tipo, configurado) => {
      if (tipo === 'meta_token') seguro('invalidar_validacao_meta_falhou', () => db.prepare('UPDATE whatsapp_conexoes SET meta_validada_em = NULL WHERE owner_id = ?').run(contaId));
      if (tipo === 'pagamento_token') seguro('publicar_servico_falhou', () => publicarServico(plataforma, contaId, 'pagamento_configurado', configurado ? 1 : 0, relogio()));
    };
    app.use('/api/cofre', rotasCofre(db, sessoes, { cofre, testadores, limitadores, aoMudarCofre, logger }));
  }
  app.use('/api/vitrine', rotasVitrine(plataforma));
  app.use('/api/assinatura', rotasAssinatura(plataforma, sessoes, { banco, limitadores, relogio, simulacao: bancoSimulado && !producao }));
  app.use('/api/checkout', rotasCheckout(db, plataforma, sessoes, { banco, limitadores, email, appUrl, relogio, logger, agendar, simulacao: bancoSimulado && !producao }));
  app.use('/api/webhook/whatsapp', rotasWhatsappWebhook(db, cripto, { limitadores, relogio, logger }));
  const pagamentoEmpresa = criarPagamentoEmpresa(db, { adaptador: bancoEmpresa, relogio });
  app.use('/api/p', rotasPaginaPagamento(pagamentoEmpresa, { limitadores }));
  app.use('/api/webhooks/pagamento', rotasWebhookPagamento(db, pagamentoEmpresa, { limitadores, logger }));
  app.use('/api/webhook/whatsapp-sistema', rotasWhatsappSistemaWebhook(db, cripto, { limitadores, relogio, logger }));
  app.use('/api/webhook/meta', rotasMetaWebhook(db, cripto, { cofre, limitadores, relogio, logger }));
  app.use('/api/troca-email', rotasTrocaEmail(plataforma, { limitadores, relogio }));
  app.use('/api/convite', rotasConvite(db, plataforma, { limitadores, hashSenha, relogio, logger }));
  app.use('/api/senha', rotasSenha(db, sessoes, { limitadores, bloqueio, hashSenha, email, appUrl, relogio, logger, agendar }));

  if (ponte) app.use('/api/ponte', rotasPonte(db, sessoes, { ponte, limitadores, relogio, logger }));

  // Sempre por último: rota /api inexistente → JSON; qualquer erro → JSON genérico, sem stack
  app.use('/api', tratadores.naoEncontrado);
  app.use(tratadores.erro);

  return { app, sessoes };
}
