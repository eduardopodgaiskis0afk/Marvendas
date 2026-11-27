import express from 'express';
import helmet from 'helmet';
import { criarLogger } from './lib/logger.js';
import { tratadoresDeErro } from './seguranca.js';
import { criarAlertas } from './adm/alertas.js';
import { criarBloqueio } from './adm/bloqueio.js';
import { criarEventos } from './adm/eventos.js';
import { criarNucleo } from './adm/nucleo.js';
import { criarRotasAuth } from './adm/rotas-auth.js';
import { criarRotasConta } from './adm/rotas-conta.js';
import { criarRotasContas } from './adm/rotas-contas.js';
import { criarRotasAtivacao } from './adm/rotas-ativacao.js';
import { criarRotasPlanos } from './adm/rotas-planos.js';
import { criarRotasTemplates } from './adm/rotas-templates.js';
import { criarRotasIntegracoes } from './adm/rotas-integracoes.js';
import { criarRotasWhatsappControle } from './adm/rotas-whatsapp-controle.js';
import { criarRotasEstado } from './adm/rotas-estado.js';
import { criarRotasRecuperacao } from './adm/rotas-recuperacao.js';
import { criarSessoesAdm } from './adm/sessoes.js';
import { CUSTO_PRODUCAO } from './adm/senha.js';
import { criarVerificacao } from './adm/verificacao.js';

// App do Super ADM (processo api-adm). Rotas em LISTA FECHADA, só sob /api/adm. Aqui NÃO existe, e não pode
// existir, rota de cliente, produto, cobrança, WhatsApp, credencial ou template de comprador: este processo nem
// recebe o privado.db nem as chaves que decifram dados de comprador (veja bancos.js e config-processo.js).
// Autenticação (usuário + senha + 2FA), recuperação e painel de segurança da conta: veja server/adm/. Nenhuma rota daqui
// devolve segredo (senha, TOTP, chaves de resgate) depois de criado; as chaves de resgate só saem na hora de gerar.
export function criarAppAdm({
  adm, plataforma, cripto, email, ponte, logger = criarLogger(), registrarErro = (e) => logger.erro('erro_interno', { erro: e }),
  producao = false, custo = CUSTO_PRODUCAO, origens = ['http://localhost:5173'], admUrl, ipsPermitidos = [], trustProxy,
  relogio = () => new Date(), agendar, limites, exigir2fa = true, permitirEvolutionLocal = false,
}) {
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '10kb' }));

  const versoes = (db) => db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n;
  // Saúde: só números (quantas migrações cada banco aplicou). Nenhum dado de conta.
  app.get('/api/adm/saude', (_req, res) => res.json({ ok: true, migracoes: { adm: versoes(adm), plataforma: versoes(plataforma) } }));

  const eventos = criarEventos(adm, relogio);
  const sessoes = criarSessoesAdm(adm, { producao, relogio });
  const bloqueio = criarBloqueio(adm, relogio);
  const verificacao = criarVerificacao({ adm, cripto, custo, relogio, exigir2fa });
  const alertas = criarAlertas({ adm, cripto, email, relogio, agendar, logger, admUrl });
  const nucleo = criarNucleo({ adm, cripto, custo, relogio });
  app.use('/api/adm', criarRotasAuth({ exigir2fa, adm, verificacao, sessoes, bloqueio, eventos, alertas, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasRecuperacao({ adm, cripto, nucleo, verificacao, sessoes, bloqueio, eventos, alertas, origens, ipsPermitidos, relogio, limites, agendar }));
  app.use('/api/adm', criarRotasContas({ plataforma, ponte, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasPlanos({ plataforma, sessoes, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasTemplates({ plataforma, sessoes, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasAtivacao({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasIntegracoes({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio, limites, permitirEvolutionLocal }));
  app.use('/api/adm', criarRotasEstado({ plataforma, sessoes, origens, ipsPermitidos, relogio }));
  app.use('/api/adm', criarRotasWhatsappControle({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio, limites }));
  app.use('/api/adm', criarRotasConta({ nucleo, verificacao, sessoes, bloqueio, eventos, alertas, origens, ipsPermitidos, limites }));

  const tratadores = tratadoresDeErro(registrarErro);
  app.use('/api', tratadores.naoEncontrado);
  app.use(tratadores.erro);
  return { app, nucleo, sessoes, eventos, bloqueio, verificacao, alertas };
}
