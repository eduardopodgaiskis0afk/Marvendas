import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { RISCO_HASH, RISCO_VERSAO } from './lib/whatsapp/risco.js';
import { LIMITE_MANUAL_POR_MINUTO, finalidadeSugerida } from './services/mensagens.js';

// T35a: envio manual. Mensagem já escolhida e preenchida (plano+finalidade → conta → padrão), destino SEMPRE do cadastro,
// mesmas guardas do automático no instante do envio, texto final editável mas obrigado a citar a empresa, cada tentativa
// na fila com o HASH do texto (nunca o texto), caixa de simulação mostra o que "saiu".
const clock = { agora: new Date('2026-12-08T15:00:00Z') }; // 08/12/2026 12:00 em São Paulo
const relogio = () => clock.agora;
const YOGA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (tipo, dados = Buffer.alloc(0)) => { const t = Buffer.from(tipo, 'latin1'); return Buffer.concat([u32(dados.length), t, dados, u32(zlib.crc32(Buffer.concat([t, dados])))]); };
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.concat([u32(64), u32(64), Buffer.from([8, 2, 0, 0, 0])])), chunk('IDAT', zlib.deflateSync(Buffer.alloc((64 * 3 + 1) * 64, 0x7f))), chunk('IEND')]);

async function cenario({ risco = false, ligar = true } = {}) {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const db = abrirBanco(':memory:');
  const provedores = { MOCK: criarMockProvider({ db, relogio, riscoBanimento: risco }) };
  const s = await subir(relogio, { db, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
  await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
  if (risco) await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: RISCO_HASH });
  if (ligar) await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const claudia = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  const yoga = (await admin('POST', `/api/clientes/${claudia.id}/contratacoes`, YOGA)).corpo;
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  return { s, db, provedores, admin, outro, plano, claudia, yoga, dono };
}
const previa = async (u, id, corpo = {}) => (await u('POST', `/api/clientes/${id}/mensagens/previa`, corpo));
const enviar = (u, id, corpo) => u('POST', `/api/clientes/${id}/mensagens`, corpo);
const caixa = async (u) => (await u('GET', '/api/whatsapp/simulacao')).corpo.itens;

test('finalidade sugerida pela situação do vencimento', () => {
  assert.equal(finalidadeSugerida(null), 'cobranca_manual');
  assert.equal(finalidadeSugerida(0), 'vencimento_hoje');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 30].map(finalidadeSugerida), ['dias_futuro_1', 'dias_futuro_2', 'dias_futuro_3', 'dias_futuro_5', 'dias_futuro_5', 'dias_futuro_7', 'dias_futuro_7', 'dias_futuro_7']);
  assert.deepEqual([-1, -2, -3, -4, -5, -6, -7, -40].map(finalidadeSugerida), ['dias_atraso_1', 'dias_atraso_2', 'dias_atraso_3', 'dias_atraso_3', 'dias_atraso_5', 'dias_atraso_5', 'dias_atraso_7', 'dias_atraso_7']);
});

test('prévia: a mensagem já vem escolhida e preenchida com os dados do cliente e do serviço', async () => {
  const { s, admin, plano, claudia, yoga } = await cenario();
  try {
    const r = await previa(admin, claudia.id, { contratacaoId: yoga.id });
    assert.equal(r.status, 200);
    const p = r.corpo;
    assert.deepEqual([p.finalidade, p.rotuloFinalidade, p.origem, p.servico, p.contratacaoId, p.pronto, p.notificacoes], ['dias_futuro_2', '2 dias antes do vencimento', 'PADRAO', 'Yoga', yoga.id, true, true]);
    assert.equal(p.texto, 'Olá, Cláudia! A Academia Alfa lembra que Yoga vence em 2 dias (10/12/2026). Valor: R$ 100,00. Pague por aqui: Chave Pix: alfa@pix.com');
    assert.equal(p.destino, '+55••••••5678', 'o destino aparece mascarado');
    assert.ok(!JSON.stringify(p).includes('91234'), 'o telefone completo não volta na prévia');
    assert.deepEqual(p.bloqueios, []);
    // sem informar o serviço: usa o que vence primeiro
    assert.equal((await previa(admin, claudia.id)).corpo.contratacaoId, yoga.id);
    // outra finalidade escolhida pelo usuário
    assert.equal((await previa(admin, claudia.id, { finalidade: 'cobranca_manual' })).corpo.rotuloFinalidade, 'Cobrança manual');
    // modelo do PLANO tem prioridade; modelo da conta vem depois do plano e antes do padrão
    await admin('POST', '/api/templates', { finalidade: 'dias_futuro_2', conteudo: '{empresa}: geral para {nome}' });
    assert.equal((await previa(admin, claudia.id, { contratacaoId: yoga.id })).corpo.origem, 'CONTA');
    await admin('POST', '/api/templates', { finalidade: 'dias_futuro_2', produtoId: plano.id, conteudo: '{empresa}: plano para {nome}' });
    const doPlano = (await previa(admin, claudia.id)).corpo;
    assert.equal(doPlano.origem, 'PLANO', 'serviço avulso herda o plano do cadastro do cliente');
  } finally { s.fechar(); }
});

test('prévia: erros, outra empresa e avisos (sem link, sem vencimento)', async () => {
  const { s, admin, outro, claudia } = await cenario();
  try {
    assert.equal((await previa(admin, claudia.id, { finalidade: 'nada' })).status, 400);
    assert.equal((await previa(admin, claudia.id, { contratacaoId: 'x' })).status, 400);
    assert.equal((await previa(admin, claudia.id, { contratacaoId: 999999 })).status, 404);
    assert.equal((await previa(admin, 999999)).status, 404);
    assert.equal((await previa(admin, 'abc')).status, 404);
    assert.equal((await previa(outro, claudia.id)).status, 404, 'cliente de outra empresa');
    // sem chave Pix: o link fica vazio e a tela é avisada
    await admin('PUT', '/api/config', { chavePix: null });
    const p = (await previa(admin, claudia.id)).corpo;
    assert.ok(p.avisos.some((a) => a.codigo === 'SEM_LINK'));
    assert.ok(!p.texto.includes('Chave Pix'));
  } finally { s.fechar(); }
});

test('enviar: sai pela mesma porta, vai para o telefone do CADASTRO (número da requisição é ignorado) e registra só o hash', async () => {
  const { s, db, admin, claudia, yoga } = await cenario();
  try {
    const texto = (await previa(admin, claudia.id, { contratacaoId: yoga.id })).corpo.texto;
    const r = await enviar(admin, claudia.id, { finalidade: 'dias_futuro_2', contratacaoId: yoga.id, texto, para: '+5511999999999', telefone: '+5511999999999' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.ok, r.corpo.estado, r.corpo.imagemEnviada], [true, 'ENVIADA', false]);
    const c = await caixa(admin);
    assert.equal(c.length, 1);
    assert.deepEqual([c[0].tipo, c[0].para, c[0].texto, c[0].comImagem], ['MANUAL', '+5511912345678', texto, false]);
    const linha = db.prepare('SELECT * FROM mensagens_outbox').get();
    assert.deepEqual([linha.tipo, linha.estado, linha.finalidade, linha.cliente_id, linha.contratacao_id, linha.hash_texto, linha.motivo], ['MANUAL', 'ENVIADA', 'dias_futuro_2', claudia.id, yoga.id, crypto.createHash('sha256').update(texto).digest('hex'), null]);
    assert.ok(linha.enviada_em);
    // o banco não guarda o texto nem o telefone da fila
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM mensagens_outbox').all()).includes('Cláudia'));
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM mensagens_outbox').all()).includes('91234'));
  } finally { s.fechar(); }
});

test('texto final: precisa citar a empresa, sem variável sobrando, sem lixo e dentro do limite', async () => {
  const { s, db, admin, claudia } = await cenario();
  try {
    const ok = (await previa(admin, claudia.id)).corpo.texto;
    const tenta = async (texto, esperado) => { const r = await enviar(admin, claudia.id, { finalidade: 'cobranca_manual', texto }); assert.equal(r.status, 400, texto.slice(0, 40)); assert.match(r.corpo.erro, esperado); };
    await tenta('Olá Cláudia, sua mensalidade vence logo.', /empresa/i);
    await tenta(`${ok} {nome}`, /variável/i);
    await tenta(`${ok}\u0007`, /controle/i);
    await tenta('x'.repeat(4097), /4096/);
    for (const corpo of [{ finalidade: 'nada', texto: ok }, { finalidade: 'cobranca_manual' }, { finalidade: 'cobranca_manual', texto: '   ' }, { finalidade: 'cobranca_manual', texto: ok, comImagem: 'sim' }, { finalidade: 'cobranca_manual', texto: ok, contratacaoId: 'x' }]) {
      assert.equal((await enviar(admin, claudia.id, corpo)).status, 400, JSON.stringify(corpo).slice(0, 60));
    }
    assert.equal((await enviar(admin, claudia.id, [])).status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM mensagens_outbox').get().n, 0, 'texto inválido nem entra na fila');
    assert.equal((await caixa(admin)).length, 0);
    // texto editado com o nome da empresa passa
    assert.equal((await enviar(admin, claudia.id, { finalidade: 'cobranca_manual', texto: 'Oi Cláudia! Aqui é a Academia Alfa, tudo bem?' })).status, 200);
  } finally { s.fechar(); }
});

test('imagem do plano: legenda até 1024; sem imagem no plano cai para texto e avisa; com imagem registra', async () => {
  const { s, db, admin, plano, claudia } = await cenario();
  try {
    // o serviço avulso (Yoga) não tem plano; este cliente usa o plano Mensal pelo cadastro
    assert.equal((await admin('PUT', `/api/produtos/${plano.id}/imagem`, png(), 'application/octet-stream')).status, 204);
    const beto = await criarCliente(admin, plano, { nome: 'Beto', contato: '(21) 98888-7777' });
    const k = db.prepare("SELECT id FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").get(beto.id).id;
    const p = (await previa(admin, beto.id, { contratacaoId: k })).corpo;
    assert.equal(p.imagemDisponivel, true);
    const longo = `Academia Alfa: ${'a'.repeat(1030)}`;
    const grande = await enviar(admin, beto.id, { finalidade: 'cobranca_manual', texto: longo, comImagem: true, contratacaoId: k });
    assert.equal(grande.status, 400);
    assert.match(grande.corpo.erro, /1024/);
    assert.equal((await enviar(admin, beto.id, { finalidade: 'cobranca_manual', texto: longo, comImagem: false, contratacaoId: k })).status, 200, 'sem imagem o limite é 4096');
    const ok = await enviar(admin, beto.id, { finalidade: 'cobranca_manual', texto: 'Academia Alfa: sua mensalidade.', comImagem: true, contratacaoId: k });
    assert.deepEqual([ok.status, ok.corpo.imagemEnviada], [200, true]);
    const [ultima] = await caixa(admin);
    assert.equal(ultima.comImagem, true);
    assert.equal(db.prepare('SELECT com_imagem, imagem_enviada FROM mensagens_outbox ORDER BY id DESC LIMIT 1').get().imagem_enviada, 1);
    // cliente cujo plano NÃO tem imagem: pediu imagem, saiu texto e a resposta avisa
    const semFoto = await novoProduto(admin, { nome: 'Sem Foto', valorCentavos: 1000, diasValidade: 30 });
    const dani = await criarCliente(admin, semFoto, { nome: 'Dani', contato: '(31) 98888-7777' });
    const kd = db.prepare("SELECT id FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").get(dani.id).id;
    const semImg = await enviar(admin, dani.id, { finalidade: 'cobranca_manual', texto: 'Academia Alfa: oi!', comImagem: true, contratacaoId: kd });
    assert.deepEqual([semImg.status, semImg.corpo.imagemEnviada, semImg.corpo.imagemIndisponivel], [200, false, true]);
    assert.equal(db.prepare('SELECT com_imagem, imagem_enviada FROM mensagens_outbox ORDER BY id DESC LIMIT 1').get().imagem_enviada, 0);
    void claudia;
  } finally { s.fechar(); }
});

test('guardas no instante do envio: desligado, desconectado, sem ciência, opt-out, sem WhatsApp, sem nome da empresa — nada sai e fica registrado', async () => {
  const { s, db, admin, plano, claudia } = await cenario();
  try {
    const texto = 'Academia Alfa: oi Cláudia!';
    const corpo = { finalidade: 'cobranca_manual', texto };
    const bloqueada = async (codigo) => {
      const r = await enviar(admin, claudia.id, corpo);
      assert.equal(r.status, 409, codigo);
      assert.equal(r.corpo.codigo, codigo);
      return r;
    };
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    await bloqueada('DESLIGADO');
    await admin('POST', '/api/whatsapp/desconectar', {});
    await bloqueada('DESLIGADO');
    const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
    await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    // opt-out do cliente
    db.prepare('UPDATE clientes SET opt_out_whatsapp = 1 WHERE id = ?').run(claudia.id);
    await bloqueada('OPT_OUT');
    db.prepare('UPDATE clientes SET opt_out_whatsapp = 0 WHERE id = ?').run(claudia.id);
    // sem telefone / com e-mail
    const semTel = await criarCliente(admin, plano, { nome: 'Sem Tel' });
    assert.equal((await enviar(admin, semTel.id, corpo)).corpo.codigo, 'SEM_WHATSAPP');
    const email = await criarCliente(admin, plano, { nome: 'Por Email', contato: 'x@y.com' });
    assert.equal((await enviar(admin, email.id, corpo)).corpo.codigo, 'SEM_WHATSAPP');
    // sem nome da empresa
    await admin('PUT', '/api/config', { nomeEmpresa: null });
    await bloqueada('SEM_EMPRESA');
    assert.equal((await previa(admin, claudia.id)).corpo.pronto, false);
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa' });
    assert.equal((await caixa(admin)).length, 0, 'nada saiu');
    const motivos = db.prepare("SELECT motivo FROM mensagens_outbox WHERE estado = 'BLOQUEADA' ORDER BY id").all().map((l) => l.motivo);
    assert.deepEqual(motivos, ['DESLIGADO', 'DESLIGADO', 'OPT_OUT', 'SEM_WHATSAPP', 'SEM_WHATSAPP', 'SEM_EMPRESA']);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM mensagens_outbox WHERE estado = 'ENVIADA'").get().n, 0);
    assert.equal((await enviar(admin, claudia.id, corpo)).status, 200, 'resolvido tudo, sai');
  } finally { s.fechar(); }
});

test('provedor com risco: sem ciência vigente nada sai; notificações = Não exige confirmação explícita', async () => {
  const { s, db, admin, claudia } = await cenario({ risco: true });
  try {
    const corpo = { finalidade: 'cobranca_manual', texto: 'Academia Alfa: oi!' };
    db.prepare('UPDATE whatsapp_conexoes SET ciencia_versao = 0').run();
    assert.equal((await enviar(admin, claudia.id, corpo)).corpo.codigo, 'SEM_CIENCIA');
    await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: RISCO_HASH });
    // notificações desligadas: a prévia avisa e o envio pede confirmação
    db.prepare('UPDATE clientes SET notificacoes = 0 WHERE id = ?').run(claudia.id);
    const p = (await previa(admin, claudia.id)).corpo;
    assert.equal(p.notificacoes, false);
    assert.ok(p.avisos.some((a) => a.codigo === 'SEM_NOTIFICACOES'));
    assert.equal(p.pronto, true, 'é aviso, não bloqueio');
    const sem = await enviar(admin, claudia.id, corpo);
    assert.deepEqual([sem.status, sem.corpo.codigo], [409, 'CONFIRMAR_SEM_NOTIFICACAO']);
    assert.equal((await caixa(admin)).length, 0);
    assert.equal((await enviar(admin, claudia.id, { ...corpo, confirmarSemNotificacao: true })).status, 200);
    assert.equal((await caixa(admin)).length, 1);
  } finally { s.fechar(); }
});

test('falha do provedor: 502, registrada como FALHOU e nada na caixa; limite de envios manuais por minuto', async () => {
  const { s, db, provedores, admin, claudia } = await cenario();
  try {
    const original = provedores.MOCK.enviarTexto;
    provedores.MOCK.enviarTexto = () => { throw new Error('provedor caiu'); };
    const corpo = { finalidade: 'cobranca_manual', texto: 'Academia Alfa: oi!' };
    const r = await enviar(admin, claudia.id, corpo);
    assert.deepEqual([r.status, r.corpo.codigo], [502, 'FALHOU']);
    assert.equal(db.prepare("SELECT estado, motivo FROM mensagens_outbox").get().estado, 'FALHOU');
    assert.equal((await caixa(admin)).length, 0);
    provedores.MOCK.enviarTexto = original;
    // textos DIFERENTES: o mesmo texto em seguida seria barrado como duplicado (veja mensagens-duplicidade.test.js)
    const variar = (n) => ({ ...corpo, texto: `${corpo.texto} (${n})` });
    for (let i = 0; i < LIMITE_MANUAL_POR_MINUTO; i += 1) assert.equal((await enviar(admin, claudia.id, variar(i))).status, 200, `envio ${i + 1}`);
    const estourou = await enviar(admin, claudia.id, variar('estouro'));
    assert.deepEqual([estourou.status, estourou.corpo.codigo], [429, 'LIMITE']);
    clock.agora = new Date(clock.agora.getTime() + 61_000);
    assert.equal((await enviar(admin, claudia.id, variar('depois'))).status, 200, 'passado um minuto, libera');
  } finally { s.fechar(); }
});

test('isolamento, permissão e LGPD: outra empresa/operador não enviam; anonimizar apaga as mensagens simuladas do cliente', async () => {
  const { s, db, admin, outro, plano, claudia } = await cenario();
  try {
    const corpo = { finalidade: 'cobranca_manual', texto: 'Academia Alfa: oi!' };
    assert.equal((await enviar(outro, claudia.id, corpo)).status, 404);
    assert.equal((await enviar(admin, 'abc', corpo)).status, 404);
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await enviar(op, claudia.id, corpo)).status, 403);
    assert.equal((await previa(op, claudia.id)).status, 403);
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await enviar(sem, claudia.id, corpo)).status, 401);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM mensagens_outbox').get().n, 0);

    const beto = await criarCliente(admin, plano, { nome: 'Beto', contato: '(21) 98888-7777' });
    await enviar(admin, claudia.id, corpo);
    await enviar(admin, beto.id, { finalidade: 'cobranca_manual', texto: 'Academia Alfa: oi Beto!' });
    assert.equal((await caixa(admin)).length, 2);
    assert.equal((await admin('POST', `/api/clientes/${claudia.id}/anonimizar`, {})).status, 204);
    const restantes = await caixa(admin);
    assert.equal(restantes.length, 1, 'só as mensagens do cliente anonimizado somem');
    assert.match(restantes[0].texto, /Beto/);
    assert.equal((await previa(admin, claudia.id)).status, 404, 'cliente anonimizado não recebe mensagem');
    // a fila (só hash) permanece como registro de auditoria
    assert.equal(db.prepare('SELECT COUNT(*) n FROM mensagens_outbox').get().n, 2);
  } finally { s.fechar(); }
});

test('banco: gatilhos da fila — cliente, serviço e cobrança sempre da mesma empresa; uma automática por cobrança, manual repete', async () => {
  const { s, db, admin, outro, plano, claudia, yoga, dono } = await cenario();
  try {
    const clienteB = await criarCliente(outro, await novoProduto(outro, { nome: 'Outro' }), { nome: 'Do Outro' });
    const donoB = db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    const ins = (campos) => {
      const c = { owner_id: dono, cliente_id: claudia.id, tipo: 'MANUAL', finalidade: 'cobranca_manual', estado: 'BLOQUEADA', criada_em: '2026-12-08T15:00:00Z', ...campos };
      const nomes = Object.keys(c);
      return db.prepare(`INSERT INTO mensagens_outbox (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`).run(...Object.values(c));
    };
    assert.throws(() => ins({ cliente_id: clienteB.id }), /fora da empresa/);
    assert.throws(() => ins({ owner_id: donoB }), /fora da empresa/);
    const beto = await criarCliente(admin, plano, { nome: 'Beto' });
    assert.throws(() => ins({ cliente_id: beto.id, contratacao_id: yoga.id }), /fora da empresa/, 'serviço de outro cliente');
    assert.throws(() => ins({ hash_texto: 'curto' }), /CHECK|constraint/i);
    assert.throws(() => ins({ estado: 'ENVIADA' }), /CHECK|constraint/i, 'enviada exige o instante do envio');
    // manual repete; automática é única por (cobrança, tipo)
    ins({}); ins({});
    const cob = Number(db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES (?, ?, ?, 100, '2027-01-10', 'PENDENTE')").run(dono, claudia.id, yoga.id).lastInsertRowid);
    const aviso = { tipo: 'AVISO', cobranca_id: cob, finalidade: 'dias_futuro_3', vencimento_ref: '2027-01-10', estado: 'ENVIADA', enviada_em: '2026-12-08T15:00:00Z' };
    ins(aviso);
    assert.throws(() => ins(aviso), /UNIQUE/, 'o mesmo aviso (cobrança, etapa, vencimento) não sai duas vezes');
    ins({ ...aviso, finalidade: 'dias_futuro_1' }); // outra etapa
    ins({ ...aviso, vencimento_ref: '2027-01-15' }); // vencimento reprogramado
    ins({ ...aviso, estado: 'FALHOU', enviada_em: null }); // tentativa que falhou não ocupa a chave
    ins({ ...aviso, tipo: 'CONFIRMACAO', finalidade: 'pagamento_confirmado' });
  } finally { s.fechar(); }
});
