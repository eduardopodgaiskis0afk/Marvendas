import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

// HTTP de SAÍDA com proteção anti-SSRF (T37). Serve para falar com o Evolution do comprador: o endereço vem de uma configuração
// digitada por um usuário, então NUNCA pode apontar para a rede interna (localhost, 10.x, 192.168.x, nuvem/metadados 169.254.x...).
// Regras: só https (http apenas em teste, com `permitirLocal`), sem usuário/senha na URL, portas 443/80 ou 1024+, sem seguir redirecionamento,
// o DNS é resolvido AQUI e TODO endereço devolvido é conferido (um host com um IP público e um privado é recusado), a conexão usa esse
// mesmo endereço já conferido (sem rebind entre a conferência e o uso) e o IP do socket é conferido de novo ao conectar.
// Há limite de tempo e de tamanho da resposta. Nada do corpo é logado.
export class ErroDestino extends Error {
  constructor(codigo, mensagem) { super(mensagem); this.codigo = codigo; }
}

const BLOCOS = new net.BlockList();
for (const [rede, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) BLOCOS.addSubnet(rede, bits, 'ipv4');
for (const [rede, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['2001::', 32], ['2002::', 16], ['64:ff9b::', 96], ['100::', 64]]) BLOCOS.addSubnet(rede, bits, 'ipv6');

// "::ffff:7f00:1" ou "::ffff:127.0.0.1" → o IPv4 embutido (ou null)
function ipv4Mapeado(ip6) {
  const baixo = ip6.toLowerCase();
  const pontos = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(baixo);
  if (pontos) return pontos[1];
  const hex = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(baixo) ?? /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(baixo);
  if (!hex) return null;
  const a = parseInt(hex[1], 16);
  const b = parseInt(hex[2], 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

// true = NÃO pode conectar. Qualquer coisa que não seja um IP válido também é proibida.
export function ipProibido(ip) {
  const tipo = net.isIP(ip);
  if (tipo === 0) return true;
  if (tipo === 4) return BLOCOS.check(ip, 'ipv4');
  const v4 = ipv4Mapeado(ip);
  if (v4 !== null) return net.isIP(v4) === 4 ? BLOCOS.check(v4, 'ipv4') : true;
  return BLOCOS.check(ip, 'ipv6');
}

export const LIMITES = Object.freeze({ tempoMs: 10_000, respostaMax: 1_000_000, corpoMax: 1_000_000, urlMax: 300 });

// Confere a URL (sem rede). Devolve a URL já normalizada ou lança ErroDestino.
export function validarUrl(texto, { permitirLocal = false } = {}) {
  if (typeof texto !== 'string' || texto.length < 8 || texto.length > LIMITES.urlMax || [...texto].some((c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)) throw new ErroDestino('URL_INVALIDA', 'Informe uma URL válida (ex.: https://evolution.suaempresa.com.br).');
  let u;
  try { u = new URL(texto); } catch { throw new ErroDestino('URL_INVALIDA', 'Informe uma URL válida (ex.: https://evolution.suaempresa.com.br).'); }
  if (u.protocol !== 'https:' && !(permitirLocal && u.protocol === 'http:')) throw new ErroDestino('SO_HTTPS', 'Use um endereço https://.');
  if (u.username || u.password) throw new ErroDestino('URL_INVALIDA', 'A URL não pode ter usuário ou senha.');
  if (u.search || u.hash) throw new ErroDestino('URL_INVALIDA', 'Informe só o endereço do servidor, sem parâmetros.');
  const porta = u.port === '' ? (u.protocol === 'https:' ? 443 : 80) : Number(u.port);
  if (!permitirLocal && !(porta === 443 || porta === 80 || porta >= 1024)) throw new ErroDestino('PORTA_PROIBIDA', 'Porta não permitida.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === '' || (!permitirLocal && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')))) throw new ErroDestino('DESTINO_PROIBIDO', 'Este endereço não é permitido.');
  if (net.isIP(host) !== 0 && !permitirLocal && ipProibido(host)) throw new ErroDestino('DESTINO_PROIBIDO', 'Este endereço não é permitido.');
  // normaliza: sem barra final, só origem + caminho-base
  return { url: u, host, porta, base: `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}` };
}

// Resolve e confere TODOS os endereços. Devolve a lista permitida (ou lança).
async function resolverSeguro(host, { permitirLocal, resolver }) {
  if (net.isIP(host) !== 0) {
    if (!permitirLocal && ipProibido(host)) throw new ErroDestino('DESTINO_PROIBIDO', 'Este endereço não é permitido.');
    return [{ address: host, family: net.isIP(host) }];
  }
  let lista;
  try { lista = await resolver(host); } catch { throw new ErroDestino('DNS', 'Não foi possível encontrar este endereço.'); }
  if (!Array.isArray(lista) || lista.length === 0) throw new ErroDestino('DNS', 'Não foi possível encontrar este endereço.');
  if (!permitirLocal && lista.some((a) => ipProibido(a.address))) throw new ErroDestino('DESTINO_PROIBIDO', 'Este endereço não é permitido.');
  return lista;
}
const resolverPadrao = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

// Confere a configuração de um destino ANTES de gravar (usa a mesma resolução da requisição).
export async function conferirDestino(texto, { permitirLocal = false, resolver = resolverPadrao } = {}) {
  const v = validarUrl(texto, { permitirLocal });
  await resolverSeguro(v.host, { permitirLocal, resolver });
  return v.base;
}

// Requisição. `base` já conferido por validarUrl; `caminho` começa com "/". Devolve { status, json?, texto? } ou lança ErroDestino/Error.
export async function requisicaoSegura({ base, caminho, metodo = 'GET', cabecalhos = {}, corpo, permitirLocal = false, resolver = resolverPadrao, tempoMs = LIMITES.tempoMs }) {
  const v = validarUrl(base, { permitirLocal });
  if (typeof caminho !== 'string' || !caminho.startsWith('/') || caminho.includes('..') || /[\s\\]/.test(caminho)) throw new ErroDestino('URL_INVALIDA', 'Caminho inválido.');
  const enderecos = await resolverSeguro(v.host, { permitirLocal, resolver });
  const alvo = enderecos[0];
  const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
  if (dados && dados.length > LIMITES.corpoMax) throw new ErroDestino('CORPO_GRANDE', 'Conteúdo grande demais.');
  const modulo = v.url.protocol === 'https:' ? https : http;

  return new Promise((ok, falha) => {
    let acabou = false;
    const fim = (fn, valor) => { if (acabou) return; acabou = true; clearTimeout(relogio); fn(valor); };
    const req = modulo.request({
      host: alvo.address, port: v.porta, method: metodo, path: `${v.url.pathname.replace(/\/+$/, '')}${caminho}`, servername: net.isIP(v.host) === 0 ? v.host : undefined,
      headers: { Host: v.url.host, Accept: 'application/json', ...(dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {}), ...cabecalhos },
      // o endereço JÁ foi conferido e é usado direto (host é um IP): não há segunda resolução para ser enganada (rebind)
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) { res.resume(); return fim(falha, new ErroDestino('REDIRECIONAMENTO', 'O servidor tentou redirecionar a conexão.')); }
      const partes = [];
      let total = 0;
      res.on('data', (d) => {
        total += d.length;
        if (total > LIMITES.respostaMax) { req.destroy(); return fim(falha, new ErroDestino('RESPOSTA_GRANDE', 'Resposta grande demais.')); }
        partes.push(d);
      });
      res.on('end', () => {
        const texto = Buffer.concat(partes).toString('utf8');
        let json;
        try { json = texto ? JSON.parse(texto) : undefined; } catch { json = undefined; }
        fim(ok, { status: res.statusCode, json, texto: json === undefined ? texto.slice(0, 200) : undefined });
      });
      res.on('error', (e) => fim(falha, e));
    });
    const relogio = setTimeout(() => { req.destroy(); fim(falha, new ErroDestino('TEMPO', 'O servidor demorou demais para responder.')); }, tempoMs);
    req.on('socket', (s) => {
      s.on('connect', () => { if (!permitirLocal && ipProibido(s.remoteAddress ?? '')) { req.destroy(); fim(falha, new ErroDestino('DESTINO_PROIBIDO', 'Este endereço não é permitido.')); } });
    });
    req.on('error', (e) => fim(falha, e));
    if (dados) req.write(dados);
    req.end();
  });
}
