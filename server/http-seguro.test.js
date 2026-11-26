import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ErroDestino, LIMITES, conferirDestino, ipProibido, requisicaoSegura, validarUrl } from './lib/whatsapp/http-seguro.js';

// T37: anti-SSRF. O endereço do Evolution é digitado pelo comprador; nunca pode alcançar a rede interna.
const codigo = async (fn) => { try { await fn(); } catch (e) { return e instanceof ErroDestino ? e.codigo : `OUTRO:${e.message}`; } return null; };

test('ipProibido: loopback, redes privadas, link-local/metadados, CGNAT, multicast, IPv6 interno e IPv4 mapeado em IPv6', () => {
  for (const ip of [
    '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255', '169.254.169.254', '169.254.0.1', '100.64.0.1', '100.127.255.255',
    '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.5', '203.0.113.9',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.5', '::ffff:a00:5', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::',
    'abc', '', '999.1.1.1', '1.2.3', null, undefined, 42, '127.0.0.1 ', 'localhost',
  ]) assert.equal(ipProibido(ip), true, String(ip));
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '11.0.0.1', '100.63.255.255', '100.128.0.1', '169.253.0.1', '203.0.114.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808', '2a00:1450:4001::200e']) assert.equal(ipProibido(ip), false, ip);
});

test('validarUrl: só https, sem usuário/senha/parâmetros, portas 443/80/1024+, sem hosts internos; http só em teste', () => {
  const ruim = {
    'http://evolution.exemplo.com': 'SO_HTTPS', 'ftp://evolution.exemplo.com': 'SO_HTTPS', 'file:///etc/passwd': 'SO_HTTPS', 'gopher://x.com': 'SO_HTTPS', 'javascript:alert(1)': 'SO_HTTPS',
    'https://user:senha@evolution.exemplo.com': 'URL_INVALIDA', 'https://user@evolution.exemplo.com': 'URL_INVALIDA', 'https://evolution.exemplo.com/?x=1': 'URL_INVALIDA', 'https://evolution.exemplo.com/#a': 'URL_INVALIDA',
    'https://evolution.exemplo.com:22': 'PORTA_PROIBIDA', 'https://evolution.exemplo.com:25': 'PORTA_PROIBIDA', 'https://evolution.exemplo.com:3306': null,
    'https://localhost': 'DESTINO_PROIBIDO', 'https://LOCALHOST:8443': 'DESTINO_PROIBIDO', 'https://app.localhost': 'DESTINO_PROIBIDO', 'https://servidor.local': 'DESTINO_PROIBIDO', 'https://db.internal': 'DESTINO_PROIBIDO',
    'https://127.0.0.1': 'DESTINO_PROIBIDO', 'https://10.0.0.5:8443': 'DESTINO_PROIBIDO', 'https://169.254.169.254': 'DESTINO_PROIBIDO', 'https://[::1]': 'DESTINO_PROIBIDO', 'https://[::ffff:127.0.0.1]': 'DESTINO_PROIBIDO',
    'https://0x7f.0.0.1': 'DESTINO_PROIBIDO', 'https://2130706433': 'DESTINO_PROIBIDO', 'https://0177.0.0.1': 'DESTINO_PROIBIDO', 'https://127.1': 'DESTINO_PROIBIDO', 'https://192.168.1.1': 'DESTINO_PROIBIDO',
    '': 'URL_INVALIDA', 'x': 'URL_INVALIDA', 'https://': 'URL_INVALIDA', 'https://a b.com': 'URL_INVALIDA', 'https://evolution.exemplo.com\n': 'URL_INVALIDA',
  };
  for (const [url, esperado] of Object.entries(ruim)) {
    const r = (() => { try { return validarUrl(url); } catch (e) { return e.codigo; } })();
    if (esperado === null) assert.ok(typeof r === 'object', `${url} deveria passar (porta alta)`);
    else assert.equal(r, esperado, url);
  }
  for (const nao of [null, undefined, 5, {}, [], 'a'.repeat(400)]) assert.throws(() => validarUrl(nao), ErroDestino);
  const ok = validarUrl('https://evolution.exemplo.com.br/');
  assert.equal(ok.base, 'https://evolution.exemplo.com.br');
  assert.equal(validarUrl('https://evo.exemplo.com:8443/api/').base, 'https://evo.exemplo.com:8443/api');
  // em teste, http e localhost passam
  assert.equal(validarUrl('http://127.0.0.1:9999', { permitirLocal: true }).base, 'http://127.0.0.1:9999');
});

test('conferirDestino: o DNS é resolvido e TODOS os endereços conferidos (qualquer privado derruba; rebind e host misto também)', async () => {
  const publico = [{ address: '93.184.216.34', family: 4 }];
  assert.equal(await conferirDestino('https://evolution.exemplo.com', { resolver: async () => publico }), 'https://evolution.exemplo.com');
  for (const lista of [
    [{ address: '127.0.0.1', family: 4 }], [{ address: '10.1.2.3', family: 4 }], [{ address: '169.254.169.254', family: 4 }], [{ address: '::1', family: 6 }],
    [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.10', family: 4 }], // host "misto": um público e um privado
    [{ address: '::ffff:127.0.0.1', family: 6 }],
  ]) assert.equal(await codigo(() => conferirDestino('https://evolution.exemplo.com', { resolver: async () => lista })), 'DESTINO_PROIBIDO', JSON.stringify(lista));
  assert.equal(await codigo(() => conferirDestino('https://nao-existe.exemplo.com', { resolver: async () => { throw new Error('ENOTFOUND'); } })), 'DNS');
  assert.equal(await codigo(() => conferirDestino('https://nada.exemplo.com', { resolver: async () => [] })), 'DNS');
  assert.equal(await codigo(() => conferirDestino('https://127.0.0.1', { resolver: async () => publico })), 'DESTINO_PROIBIDO', 'IP literal não passa pelo DNS: conferido direto');
  assert.equal(await codigo(() => conferirDestino('http://evolution.exemplo.com', { resolver: async () => publico })), 'SO_HTTPS');
});

// servidor local de teste (só alcançável com permitirLocal)
async function servidor(tratar) {
  const s = http.createServer(tratar);
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { s, base: `http://127.0.0.1:${s.address().port}`, fechar: () => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }) };
}

test('requisicaoSegura: SEM permitirLocal nunca toca o servidor local; com ele, envia headers/corpo e lê JSON', async () => {
  const recebido = [];
  const srv = await servidor((req, res) => { let t = ''; req.on('data', (d) => { t += d; }); req.on('end', () => { recebido.push({ m: req.method, u: req.url, h: req.headers, c: t }); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, eco: t ? JSON.parse(t) : null })); }); });
  try {
    // bloqueado por padrão (http e loopback)
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: '/x' })), 'SO_HTTPS');
    assert.equal(recebido.length, 0, 'o servidor interno não recebeu nada');
    // https para IP loopback (mesmo sendo https) também é recusado sem a permissão
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base.replace('http:', 'https:'), caminho: '/x' })), 'DESTINO_PROIBIDO');
    assert.equal(recebido.length, 0);
    const r = await requisicaoSegura({ base: srv.base, caminho: '/a/b', metodo: 'POST', corpo: { oi: 1 }, cabecalhos: { apikey: 'abc12345' }, permitirLocal: true });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, eco: { oi: 1 } });
    assert.equal(recebido[0].m, 'POST');
    assert.equal(recebido[0].u, '/a/b');
    assert.equal(recebido[0].h.apikey, 'abc12345');
    assert.equal(recebido[0].h['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(recebido[0].c), { oi: 1 });
    // caminho malicioso
    for (const c of ['x', '/../etc', '/a b', '/a\\b', '', null]) assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: c, permitirLocal: true })), 'URL_INVALIDA', String(c));
  } finally { await srv.fechar(); }
});

test('requisicaoSegura: não segue redirecionamento (nem para a rede interna), limita tamanho e tempo', async () => {
  const visitado = [];
  const interno = await servidor((req, res) => { visitado.push(req.url); res.end('segredo-interno'); });
  const srv = await servidor((req, res) => {
    if (req.url === '/redir') { res.statusCode = 302; res.setHeader('Location', `${interno.base}/admin`); return res.end(); }
    if (req.url === '/grande') { res.setHeader('Content-Type', 'application/json'); return res.end('"' + 'a'.repeat(LIMITES.respostaMax + 10) + '"'); }
    if (req.url === '/lento') { return undefined; } // nunca responde
    if (req.url === '/texto') { return res.end('nao-e-json'); }
    return res.end('{}');
  });
  try {
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: '/redir', permitirLocal: true })), 'REDIRECIONAMENTO');
    assert.deepEqual(visitado, [], 'o destino do redirecionamento nunca é visitado');
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: '/grande', permitirLocal: true })), 'RESPOSTA_GRANDE');
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: '/lento', permitirLocal: true, tempoMs: 200 })), 'TEMPO');
    const t = await requisicaoSegura({ base: srv.base, caminho: '/texto', permitirLocal: true });
    assert.deepEqual([t.status, t.json, t.texto], [200, undefined, 'nao-e-json']);
    assert.equal(await codigo(() => requisicaoSegura({ base: srv.base, caminho: '/x', metodo: 'POST', corpo: { a: 'x'.repeat(LIMITES.corpoMax) }, permitirLocal: true })), 'CORPO_GRANDE');
  } finally { await srv.fechar(); await interno.fechar(); }
});

test('requisicaoSegura: rebind de DNS — o endereço conferido é o MESMO usado na conexão (nenhuma segunda resolução)', async () => {
  const chamadas = [];
  // 1ª resolução devolve um IP público; se alguém resolvesse DE NOVO, receberia 127.0.0.1. A requisição não pode resolver duas vezes.
  const resolver = async (host) => { chamadas.push(host); return chamadas.length === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]; };
  const r = await codigo(() => requisicaoSegura({ base: 'https://evolution.exemplo.com', caminho: '/x', resolver, tempoMs: 300 }));
  assert.equal(chamadas.length, 1, 'uma única resolução');
  assert.notEqual(r, 'DESTINO_PROIBIDO', 'o endereço público passou na conferência (a conexão ao IP de exemplo é que falha/demora)');
  // e quando a primeira resolução já é interna, nem tenta conectar
  const interno = async () => [{ address: '127.0.0.1', family: 4 }];
  assert.equal(await codigo(() => requisicaoSegura({ base: 'https://evolution.exemplo.com', caminho: '/x', resolver: interno })), 'DESTINO_PROIBIDO');
});
