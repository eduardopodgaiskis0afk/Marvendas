import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { sanitizarImagem } from './lib/imagem.js';

// T26: imagem do plano. Aceita PNG/JPEG/WebP SÓ pelo conteúdo, confere dimensões e tamanho, e REESCREVE o arquivo
// guardando apenas o essencial para exibir (sem EXIF, texto, perfil, comentário nem bytes depois do fim). Nunca é servida
// por URL pública: só pela rota autenticada da própria conta, com tipo fixo.
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunkPng = (tipo, dados = Buffer.alloc(0)) => {
  const t = Buffer.from(tipo, 'latin1');
  return Buffer.concat([u32(dados.length), t, dados, u32(zlib.crc32(Buffer.concat([t, dados])))]);
};
function png({ w = 64, h = 64, extras = [], depois = Buffer.alloc(0) } = {}) {
  const ihdr = Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])]);
  const linhas = Buffer.alloc((w * 3 + 1) * h, 0x7f);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunkPng('IHDR', ihdr),
    ...extras, chunkPng('IDAT', zlib.deflateSync(linhas)), chunkPng('IEND'), depois,
  ]);
}
const seg = (marcador, dados) => Buffer.concat([Buffer.from([0xff, marcador]), Buffer.from([(dados.length + 2) >> 8, (dados.length + 2) & 255]), dados]);
function jpeg({ w = 64, h = 64, extras = [], depois = Buffer.alloc(0), componentes = 3 } = {}) {
  const sof = Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, componentes, ...Array.from({ length: componentes }, (_, i) => [i + 1, 0x11, 0]).flat()]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), ...extras, seg(0xdb, Buffer.alloc(65, 1)), seg(0xc0, sof), seg(0xc4, Buffer.alloc(20, 2)),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]), Buffer.from([0xff, 0xd9]), depois,
  ]);
}
const riff = (corpo) => { const t = Buffer.concat([Buffer.from('WEBP'), ...corpo]); const c = Buffer.alloc(8); c.write('RIFF'); c.writeUInt32LE(t.length, 4); return Buffer.concat([c, t]); };
const chunkWebp = (tipo, d) => { const c = Buffer.alloc(8); c.write(tipo); c.writeUInt32LE(d.length, 4); return Buffer.concat([c, d, d.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
function webpLossless(w = 64, h = 64) {
  const bits = ((w - 1) | ((h - 1) << 14)) >>> 0;
  const d = Buffer.alloc(9); d[0] = 0x2f; d.writeUInt32LE(bits, 1);
  return riff([chunkWebp('VP8L', d)]);
}
function webpEstendido({ w = 64, h = 64, flags = 0x2c, anim = false } = {}) {
  const x = Buffer.alloc(10); x[0] = flags | (anim ? 2 : 0); x.writeUIntLE(w - 1, 4, 3); x.writeUIntLE(h - 1, 7, 3);
  const bits = ((w - 1) | ((h - 1) << 14)) >>> 0;
  const l = Buffer.alloc(9); l[0] = 0x2f; l.writeUInt32LE(bits, 1);
  return riff([chunkWebp('VP8X', x), chunkWebp('ICCP', Buffer.from('perfil-secreto')), chunkWebp('VP8L', l), chunkWebp('EXIF', Buffer.from('gps=-23.5,-46.6')), chunkWebp('XMP ', Buffer.from('<x:xmp>autor</x:xmp>'))]);
}

test('PNG: mantém só o necessário, remove texto/EXIF/perfil e tudo depois do IEND', () => {
  const lixo = Buffer.from('<script>alert(1)</script>');
  const entrada = png({ extras: [chunkPng('tEXt', Buffer.from('Author\0Fulano')), chunkPng('eXIf', Buffer.from('gps')), chunkPng('iCCP', Buffer.from('x'))], depois: lixo });
  const r = sanitizarImagem(entrada);
  assert.deepEqual([r.mime, r.largura, r.altura], ['image/png', 64, 64]);
  for (const proibido of ['tEXt', 'eXIf', 'iCCP', 'Fulano', '<script>']) assert.ok(!r.bytes.includes(proibido), proibido);
  assert.ok(r.bytes.includes('IDAT') && r.bytes.includes('IEND'));
  assert.deepEqual(sanitizarImagem(r.bytes).bytes, r.bytes, 'idempotente');
});

test('PNG: CRC errado, sem IHDR primeiro, sem IDAT/IEND ou truncado é recusado', () => {
  const boa = png();
  const ruim = Buffer.from(boa); ruim[boa.length - 20] ^= 0xff; // corrompe dados do IDAT
  assert.throws(() => sanitizarImagem(ruim), /inválid/i);
  assert.throws(() => sanitizarImagem(boa.subarray(0, boa.length - 12)), /inválid/i); // sem IEND
  assert.throws(() => sanitizarImagem(boa.subarray(0, 40)), /inválid/i);
});

test('JPEG: remove APPn (EXIF/GPS), comentário e bytes após o EOI; mantém dimensões', () => {
  const entrada = jpeg({ extras: [seg(0xe1, Buffer.from('Exif\0\0gps=-23')), seg(0xfe, Buffer.from('comentario <script>')), seg(0xe0, Buffer.from('JFIF\0'))], depois: Buffer.from('MZ-executavel-escondido') });
  const r = sanitizarImagem(entrada);
  assert.deepEqual([r.mime, r.largura, r.altura], ['image/jpeg', 64, 64]);
  for (const proibido of ['Exif', 'gps', 'script', 'MZ-exec']) assert.ok(!r.bytes.includes(proibido), proibido);
  assert.equal(r.bytes.at(-2), 0xff); assert.equal(r.bytes.at(-1), 0xd9);
  assert.ok(r.bytes.includes(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56])), 'dados da imagem preservados');
  assert.throws(() => sanitizarImagem(jpeg({ componentes: 4 })), /não suportad/i); // CMYK precisa do perfil removido
});

test('WebP: remove EXIF/XMP/ICC e limpa as flags; recusa animação', () => {
  const r = sanitizarImagem(webpEstendido());
  assert.deepEqual([r.mime, r.largura, r.altura], ['image/webp', 64, 64]);
  for (const proibido of ['perfil-secreto', 'gps=', 'autor', 'EXIF', 'ICCP', 'XMP ']) assert.ok(!r.bytes.includes(proibido), proibido);
  assert.equal(r.bytes.readUInt32LE(4), r.bytes.length - 8, 'tamanho RIFF recalculado');
  assert.equal(r.bytes[20], 0, 'flags de ICC/EXIF/XMP do VP8X precisam ser limpas');
  assert.equal(sanitizarImagem(webpLossless(100, 80)).largura, 100);
  assert.throws(() => sanitizarImagem(webpEstendido({ anim: true })), /animad/i);
});

test('limites: tamanho, dimensões, formato desconhecido, SVG/HTML/GIF e vazio', () => {
  assert.throws(() => sanitizarImagem(Buffer.concat([png(), Buffer.alloc(600_000)])), /grande/i);
  assert.throws(() => sanitizarImagem(png({ w: 16, h: 64 })), /dimens|pequena/i);
  assert.throws(() => sanitizarImagem(png({ w: 3000, h: 64 })), /dimens|grande/i);
  assert.throws(() => sanitizarImagem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), /formato/i);
  assert.throws(() => sanitizarImagem(Buffer.from('GIF89a......')), /formato/i);
  assert.throws(() => sanitizarImagem(Buffer.from('<html>')), /formato/i);
  assert.throws(() => sanitizarImagem(Buffer.alloc(0)), /formato|vazi/i);
  assert.throws(() => sanitizarImagem('texto'), /formato|inválid/i);
});

// ---- rotas ----
async function cenario() {
  const s = await subir();
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal' });
  return { s, admin, plano };
}
const enviar = (u, id, corpo, tipo = 'image/png') => u('PUT', `/api/produtos/${id}/imagem`, corpo, tipo);

test('rotas: envia, lê com tipo fixo e nosniff, troca (apaga a antiga) e remove', async () => {
  const { s, admin, plano } = await cenario();
  try {
    assert.equal((await enviar(admin, plano.id, png())).status, 204);
    const lista = (await admin('GET', '/api/produtos')).corpo;
    assert.equal(lista[0].temImagem, true);
    const lida = await admin('GET', `/api/produtos/${plano.id}/imagem`);
    assert.equal(lida.status, 200);
    assert.equal(lida.tipo, 'image/png');
    assert.equal(lida.cabecalhos['x-content-type-options'], 'nosniff');
    assert.ok(lida.bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));

    assert.equal((await enviar(admin, plano.id, jpeg(), 'application/octet-stream')).status, 204); // tipo do cliente é ignorado
    assert.equal((await admin('GET', `/api/produtos/${plano.id}/imagem`)).tipo, 'image/jpeg');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM arquivos').get().n, 1, 'imagem antiga deveria ser apagada');

    assert.equal((await admin('DELETE', `/api/produtos/${plano.id}/imagem`)).status, 204);
    assert.equal((await admin('GET', `/api/produtos/${plano.id}/imagem`)).status, 404);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM arquivos').get().n, 0);
    assert.equal((await admin('GET', '/api/produtos')).corpo[0].temImagem, false);
  } finally { s.fechar(); }
});

test('rotas: conteúdo inválido = 400 e nada é gravado; sem login 401; operador só lê; outra conta 404', async () => {
  const { s, admin, plano } = await cenario();
  try {
    for (const ruim of [Buffer.from('<svg/>'), Buffer.from('GIF89a'), Buffer.alloc(0), Buffer.concat([png(), Buffer.alloc(700_000)])]) {
      const r = await enviar(admin, plano.id, ruim, 'image/png');
      assert.ok([400, 413].includes(r.status), String(r.status));
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM arquivos').get().n, 0);
    assert.equal((await fetch(`${s.base}/api/produtos/${plano.id}/imagem`)).status, 401);

    await enviar(admin, plano.id, png());
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', `/api/produtos/${plano.id}/imagem`)).status, 200);
    assert.equal((await enviar(op, plano.id, png())).status, 403);
    assert.equal((await op('DELETE', `/api/produtos/${plano.id}/imagem`)).status, 403);

    const outra = await s.novoUsuario('bia@b.com');
    assert.equal((await outra('GET', `/api/produtos/${plano.id}/imagem`)).status, 404);
    assert.equal((await enviar(outra, plano.id, png())).status, 404);
    assert.equal((await outra('DELETE', `/api/produtos/${plano.id}/imagem`)).status, 404);
  } finally { s.fechar(); }
});

test('arquivo de outra conta nunca é entregue, mesmo que o vínculo no banco aponte para ele', async () => {
  const { s, admin, plano } = await cenario();
  try {
    await enviar(admin, plano.id, png());
    const idArquivo = s.db.prepare('SELECT id FROM arquivos').get().id;
    const outra = await s.novoUsuario('bia@b.com');
    const pOutra = await novoProduto(outra, { nome: 'Dela' });
    s.db.prepare('UPDATE produtos SET imagem_arquivo_id = ? WHERE id = ?').run(idArquivo, pOutra.id);
    assert.equal((await outra('GET', `/api/produtos/${pOutra.id}/imagem`)).status, 404);
  } finally { s.fechar(); }
});

test('arquivos: nome aleatório, sem caminho, e a imagem não aparece em nenhuma outra resposta', async () => {
  const { s, admin, plano } = await cenario();
  try {
    await enviar(admin, plano.id, png());
    const a = s.db.prepare('SELECT * FROM arquivos').get();
    assert.match(a.id, /^[0-9a-f]{32}$/);
    const lista = JSON.stringify((await admin('GET', '/api/produtos')).corpo);
    assert.ok(!lista.includes(a.id), 'id interno do arquivo vazou na lista');
    assert.ok(!JSON.stringify(s.plataforma.prepare("SELECT name FROM sqlite_master").all()).includes('arquivos'));
  } finally { s.fechar(); }
});

test('plano: clientes e receita por plano (só o admin vê dinheiro); edição de plano; imagem some ao arquivar', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const outro = await novoProduto(admin, { nome: 'Anual', valorCentavos: 30000 });
    const c1 = await criarCliente(admin, plano, { nome: 'A' });
    await criarCliente(admin, plano, { nome: 'B' });
    await criarCliente(admin, outro, { nome: 'C' });
    await admin('POST', `/api/clientes/${c1.id}/renovar`, { vencimentoAtual: c1.vencimento });
    const lista = (await admin('GET', '/api/produtos')).corpo;
    const m = lista.find((p) => p.id === plano.id);
    assert.deepEqual([m.clientes, m.receitaCentavos], [2, 2990]);
    assert.deepEqual([lista.find((p) => p.id === outro.id).clientes, lista.find((p) => p.id === outro.id).receitaCentavos], [1, 0]);

    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    const visto = (await op('GET', '/api/produtos')).corpo.find((p) => p.id === plano.id);
    assert.equal(visto.clientes, 2);
    assert.ok(!('receitaCentavos' in visto), 'operador não vê dinheiro');

    await enviar(admin, plano.id, png());
    await admin('DELETE', `/api/produtos/${plano.id}`);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM arquivos').get().n, 0, 'imagem de plano arquivado deveria ser apagada');
  } finally { s.fechar(); }
});
