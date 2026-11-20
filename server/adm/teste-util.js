import crypto from 'node:crypto';
import { abrirBancos } from '../bancos.js';
import { criarAppAdm } from '../app-adm.js';
import { criarLogger } from '../lib/logger.js';
import { criarCriptoAdm } from './chave-adm.js';
import { criarNucleo } from './nucleo.js';
import { criarPonte } from '../lib/ponte.js';
import { CHAVE_PONTE_TESTE } from '../test-utils.js';
import { codigoDoPasso, gerarSegredo, passoDe } from './totp.js';

export const ORIGEM = 'http://localhost:5173';
export const ADM_URL = 'https://painel.exemplo.com/acesso-restrito';
export const USUARIO = 'felipe.dono';
export const SENHA = 'cavalo bateria grampo correto 42';
export const EMAIL_OFICIAL = 'dono@exemplo.com';

// Sobe o api-adm em memória com relógio controlável, caixa de e-mail falsa e fila de tarefas em segundo plano.
export async function subirAdm({ configurar = true, ...extra } = {}) {
  const bancos = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const { adm } = bancos;
  const plataforma = extra.plataforma ?? bancos.plataforma;
  const cripto = criarCriptoAdm({ chave: crypto.randomBytes(32).toString('base64') });
  const relogio = { agora: new Date('2026-11-20T12:00:10Z') };
  const agora = () => relogio.agora;
  const caixa = [];
  const fila = [];
  const email = { nome: 'falso', async enviar(m) { caixa.push(m); } };
  const segredoTotp = gerarSegredo();
  const codigo = (deslocamentoPassos = 0) => codigoDoPasso(segredoTotp, passoDe(agora()) + deslocamentoPassos);

  let chaves = null;
  if (configurar) {
    const nucleo = criarNucleo({ adm, cripto, custo: 4, relogio: agora });
    ({ chaves } = await nucleo.instalar({ username: USUARIO, senha: SENHA, email: EMAIL_OFICIAL, segredoTotp, codigoTotp: codigo() }));
  }

  const logger = criarLogger({ nivel: 'silencioso' });
  const ponte = extra.ponte ?? criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: agora });
  const modulo = criarAppAdm({
    adm, plataforma, cripto, email, ponte, logger, custo: 4, origens: [ORIGEM], admUrl: ADM_URL, relogio: agora,
    agendar: (t) => { fila.push(t); }, limites: { limit: 1000 }, ...extra,
  });
  const servidor = await new Promise((ok) => { const s = modulo.app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  // cliente HTTP com cookie próprio
  const novoCliente = () => {
    let cookie = '';
    const chamar = async (metodo, caminho, corpo, cab = {}) => {
      const r = await fetch(base + caminho, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', Origin: ORIGEM, ...(cookie && { Cookie: cookie }), ...cab },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const t = await r.text();
      return { status: r.status, corpo: t ? JSON.parse(t) : null, h: r.headers, set };
    };
    chamar.cookie = () => cookie;
    chamar.definirCookie = (c) => { cookie = c; };
    return chamar;
  };

  // login completo (senha + código). Avança 31 s antes para o código ser de um passo novo (anti-replay).
  const entrar = async (cliente = novoCliente(), { avancar = true } = {}) => {
    if (avancar) relogio.agora = new Date(relogio.agora.getTime() + 31_000);
    const a = await cliente('POST', '/api/adm/login', { username: USUARIO, senha: SENHA });
    const b = await cliente('POST', '/api/adm/login/2fa', { desafio: a.corpo.desafio, codigo: codigo() });
    return { cliente, a, b };
  };

  return {
    ...modulo, adm, plataforma, ponte, cripto, caixa, relogio, codigo, segredoTotp, chaves, base, novoCliente, entrar,
    // drena até esvaziar: uma tarefa (pedido de código) pode enfileirar outra (envio do e-mail) enquanto roda
    esperar: async () => { while (fila.length) await Promise.all(fila.splice(0).map((t) => t())); },
    avancar: (ms) => { relogio.agora = new Date(relogio.agora.getTime() + ms); },
    fechar: () => servidor.close(),
  };
}
