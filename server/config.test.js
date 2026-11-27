import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { subir } from './test-utils.js';

// T28: configurações da empresa. Nada secreto é devolvido (credenciais ficam no cofre, só "configurada sim/não");
// imagens passam pelo mesmo upload seguro do plano; tudo é da empresa da sessão; só o admin mexe.
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (tipo, dados = Buffer.alloc(0)) => { const t = Buffer.from(tipo, 'latin1'); return Buffer.concat([u32(dados.length), t, dados, u32(zlib.crc32(Buffer.concat([t, dados])))]); };
const png = (w = 64, h = 64) => Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])),
  chunk('tEXt', Buffer.from('Author\0Segredo')), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, 0x7f))), chunk('IEND'),
]);
const SENHA = '12345678';

async function cenario() {
  const s = await subir();
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  return { s, admin, outro };
}
const get = async (u) => (await u('GET', '/api/config')).corpo;

test('primeiro acesso: padrões seguros (data DD/MM/AAAA, São Paulo, pagamento manual, nada configurado) e token de webhook gerado', async () => {
  const { s, admin } = await cenario();
  try {
    const c = await get(admin);
    assert.deepEqual(c.empresa, { nome: null, whatsapp: null, fuso: 'America/Sao_Paulo' });
    assert.equal(c.formatoData, 'DD/MM/AAAA');
    assert.deepEqual([c.pagamento.metodo, c.pagamento.chavePix, c.pagamento.pronto], ['MANUAL', null, false]);
    assert.match(c.pagamento.webhookUrl, /^http:\/\/localhost:5173\/api\/webhooks\/pagamento\/[0-9a-f]{32}$/);
    assert.deepEqual(c.logos, { claro: false, escuro: false, favicon: false });
    assert.deepEqual(c.integracoes, { pagamento: { credencial: false, segredoWebhook: false }, evolution: { chave: false } });
    assert.ok(c.opcoes.formatosData.includes('AAAA-MM-DD'));
    assert.ok(c.opcoes.fusos.includes('America/Sao_Paulo'));
    // idempotente: o token não muda a cada leitura
    assert.equal((await get(admin)).pagamento.webhookUrl, c.pagamento.webhookUrl);
  } finally { s.fechar(); }
});

test('salvar: parcial (o que não vem não muda), validações claras e normalização do WhatsApp', async () => {
  const { s, admin } = await cenario();
  try {
    const r = await admin('PUT', '/api/config', { nomeEmpresa: '  Academia Alfa ', whatsapp: '(11) 91234-5678', formatoData: 'DD-MM-AAAA', fuso: 'America/Manaus', metodoPagamento: 'MANUAL', chavePix: 'alfa@pix.com' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.empresa, { nome: 'Academia Alfa', whatsapp: '+5511912345678', fuso: 'America/Manaus' });
    assert.equal(r.corpo.formatoData, 'DD-MM-AAAA');
    assert.deepEqual([r.corpo.pagamento.chavePix, r.corpo.pagamento.pronto], ['alfa@pix.com', true]);
    // parcial
    const p = (await admin('PUT', '/api/config', { formatoData: 'AAAA-MM-DD' })).corpo;
    assert.deepEqual([p.empresa.nome, p.empresa.whatsapp, p.formatoData], ['Academia Alfa', '+5511912345678', 'AAAA-MM-DD']);
    // null limpa
    const l = (await admin('PUT', '/api/config', { nomeEmpresa: null, whatsapp: null, chavePix: null })).corpo;
    assert.deepEqual([l.empresa.nome, l.empresa.whatsapp, l.pagamento.chavePix, l.pagamento.pronto], [null, null, null, false]);
    for (const [corpo, esperado] of [
      [{ nomeEmpresa: '' }, /nome/i], [{ nomeEmpresa: 'a'.repeat(81) }, /nome/i], [{ nomeEmpresa: 5 }, /nome/i],
      [{ whatsapp: 'abc' }, /whatsapp|telefone/i], [{ whatsapp: 'a@b.com' }, /whatsapp|telefone/i],
      [{ formatoData: 'MM/DD/YYYY' }, /data/i], [{ fuso: 'Marte/Olympus' }, /fuso/i], [{ fuso: 5 }, /fuso/i],
      [{ metodoPagamento: 'CARTAO' }, /m[ée]todo/i], [{ chavePix: 'a b' }, /pix/i], [{ chavePix: '<x>' }, /pix/i], [{ chavePix: 'ab' }, /pix/i], [{ chavePix: 'a'.repeat(78) }, /pix/i],
    ]) {
      const e = await admin('PUT', '/api/config', corpo);
      assert.equal(e.status, 400, JSON.stringify(corpo));
      assert.match(e.corpo.erro, esperado, JSON.stringify(corpo));
    }
    assert.equal((await admin('PUT', '/api/config', [])).status, 400);
    assert.equal((await admin('PUT', '/api/config', {})).status, 400, 'nada para alterar');
    // campo desconhecido (ex.: tentar trocar o token ou o dono) é ignorado, nunca gravado
    const antes = (await get(admin)).pagamento.webhookUrl;
    await admin('PUT', '/api/config', { formatoData: 'DD/MM/AAAA', webhookToken: 'x'.repeat(32), ownerId: 9 });
    assert.equal((await get(admin)).pagamento.webhookUrl, antes);
  } finally { s.fechar(); }
});

test('pagamento: automático só fica "pronto" com a credencial no cofre E a integração do banco; o segredo nunca volta em nenhuma resposta', async () => {
  const { s, admin } = await cenario();
  try {
    await admin('PUT', '/api/config', { metodoPagamento: 'AUTOMATICO' });
    assert.equal((await get(admin)).pagamento.pronto, false);
    const SEGREDO = 'token-super-secreto-do-banco-0123456789';
    const put = await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    assert.equal(put.status, 200, JSON.stringify(put.corpo));
    await admin('PUT', '/api/cofre/pagamento_segredo_webhook', { segredo: 'segredo-do-webhook-9876543210', senhaAtual: SENHA });
    const c = await get(admin);
    assert.deepEqual(c.integracoes.pagamento, { credencial: true, segredoWebhook: true });
    // O5: sem a integração com o banco (adaptador) o automático NÃO está pronto, mesmo com a credencial guardada
    assert.deepEqual([c.pagamento.automaticoDisponivel, c.pagamento.pronto], [false, false]);
    const todas = JSON.stringify([c, (await admin('PUT', '/api/config', { chavePix: 'k-pix-123' })).corpo]);
    assert.ok(!todas.includes(SEGREDO) && !todas.includes('segredo-do-webhook'), 'segredo vazou na resposta');
    assert.ok(!s.db.prepare('SELECT * FROM config_conta').all().map((l) => JSON.stringify(l)).join('').includes(SEGREDO), 'segredo foi parar na tabela de configuração');
  } finally { s.fechar(); }
});

test('webhook: regenerar troca o token (o antigo deixa de valer) e pede a senha', async () => {
  const { s, admin, outro } = await cenario();
  try {
    const antes = (await get(admin)).pagamento.webhookUrl;
    const semSenha = await admin('POST', '/api/config/webhook/regenerar', {});
    assert.equal(semSenha.status, 400, 'senha não informada');
    assert.equal((await admin('POST', '/api/config/webhook/regenerar', { senhaAtual: 'errada-errada' })).status, 403);
    assert.equal((await get(admin)).pagamento.webhookUrl, antes);
    const ok = await admin('POST', '/api/config/webhook/regenerar', { senhaAtual: SENHA });
    assert.equal(ok.status, 200);
    assert.notEqual(ok.corpo.pagamento.webhookUrl, antes);
    assert.notEqual((await get(outro)).pagamento.webhookUrl, ok.corpo.pagamento.webhookUrl, 'cada empresa tem o seu');
    assert.equal(new Set(s.db.prepare('SELECT webhook_token FROM config_conta').all().map((l) => l.webhook_token)).size, 2);
  } finally { s.fechar(); }
});

test('imagens: logo claro/escuro e favicon pelo upload seguro (reescrito, sem metadados), servidas só à própria empresa', async () => {
  const { s, admin, outro } = await cenario();
  try {
    for (const tipo of ['logo-claro', 'logo-escuro', 'favicon']) {
      const r = await admin('PUT', `/api/config/imagem/${tipo}`, png(), 'application/octet-stream');
      assert.equal(r.status, 204, tipo);
    }
    assert.deepEqual((await get(admin)).logos, { claro: true, escuro: true, favicon: true });
    const img = await admin('GET', '/api/config/imagem/logo-claro');
    assert.equal(img.status, 200);
    assert.equal(img.tipo, 'image/png');
    assert.equal(img.cabecalhos['x-content-type-options'], 'nosniff');
    assert.ok(!img.bytes.includes(Buffer.from('Segredo')), 'metadados (tEXt) foram removidos');
    // outra empresa: nada
    assert.equal((await outro('GET', '/api/config/imagem/logo-claro')).status, 404);
    assert.deepEqual((await get(outro)).logos, { claro: false, escuro: false, favicon: false });
    // lixo, tipo desconhecido, grande demais
    assert.equal((await admin('PUT', '/api/config/imagem/logo-claro', Buffer.from('<svg onload=alert(1)>'), 'image/svg+xml')).status, 400);
    assert.equal((await admin('PUT', '/api/config/imagem/banner', png(), 'application/octet-stream')).status, 404);
    assert.equal((await admin('GET', '/api/config/imagem/banner')).status, 404);
    // trocar apaga o arquivo antigo (sem acumular lixo)
    const antes = s.db.prepare('SELECT COUNT(*) n FROM arquivos').get().n;
    await admin('PUT', '/api/config/imagem/logo-claro', png(80, 80), 'application/octet-stream');
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM arquivos').get().n, antes);
    // remover
    assert.equal((await admin('DELETE', '/api/config/imagem/logo-escuro')).status, 204);
    assert.equal((await admin('GET', '/api/config/imagem/logo-escuro')).status, 404);
    assert.equal((await get(admin)).logos.escuro, false);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM arquivos').get().n, antes - 1);
  } finally { s.fechar(); }
});

test('permissão: operador não vê nem altera nada; sem login 401', async () => {
  const { s, admin } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    for (const [m, c, corpo, tipo] of [['GET', '/api/config'], ['PUT', '/api/config', { formatoData: 'AAAA-MM-DD' }], ['POST', '/api/config/webhook/regenerar', { senhaAtual: 'x' }], ['GET', '/api/config/imagem/favicon'], ['PUT', '/api/config/imagem/favicon', png(), 'application/octet-stream'], ['DELETE', '/api/config/imagem/favicon']]) {
      assert.equal((await op(m, c, corpo, tipo)).status, 403, `${m} ${c}`);
    }
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/config')).status, 401);
  } finally { s.fechar(); }
});

test('os templates passam a usar o nome da empresa e o formato de data configurados na prévia', async () => {
  const { s, admin } = await cenario();
  try {
    const antes = (await admin('POST', '/api/templates/previa', { conteudo: '{empresa} {data}' })).corpo.texto;
    assert.equal(antes, 'Sua Empresa 10/12/2026');
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', formatoData: 'AAAA-MM-DD' });
    assert.equal((await admin('POST', '/api/templates/previa', { conteudo: '{empresa} {data}' })).corpo.texto, 'Academia Alfa 2026-12-10');
    // um formato pedido na própria requisição ainda vence
    assert.equal((await admin('POST', '/api/templates/previa', { conteudo: '{empresa} {data}', formatoData: 'DD/MM/AAAA' })).corpo.texto, 'Academia Alfa 10/12/2026');
  } finally { s.fechar(); }
});

test('banco: gatilho recusa imagem de outra empresa na configuração', async () => {
  const { s, admin, outro } = await cenario();
  try {
    await outro('PUT', '/api/config/imagem/logo-claro', png(), 'application/octet-stream');
    await get(admin);
    const arquivoDoOutro = s.db.prepare('SELECT logo_claro_id AS id FROM config_conta WHERE logo_claro_id IS NOT NULL').get().id;
    const donoA = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    assert.throws(() => s.db.prepare('UPDATE config_conta SET favicon_id = ? WHERE owner_id = ?').run(arquivoDoOutro, donoA), /fora da empresa/);
  } finally { s.fechar(); }
});
