import test from 'node:test';
import assert from 'node:assert/strict';
import { SENHA, subirAdm } from './teste-util.js';
import { garantirConta } from '../lib/plataforma.js';
import { alterarAssinatura, alterarStatus, ErroConta } from '../lib/contas.js';

// T19: o Super ADM mantém a assinatura comercial de cada revendedor (plano, valor, duração, vencimento, limite, contato) e filtra
// por situação. Toda edição exige senha + código 2FA + motivo e fica na auditoria; contato pessoal nunca é copiado para o histórico.
// A resposta é uma lista FECHADA de campos: nada de cliente final, plano de serviço, mensagem, QR ou credencial.
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');
async function logado(s) {
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { c: cliente, confirma };
}
const semear = (s) => { for (const [id, nome] of [[1, 'Ana Silva'], [2, 'Bruno Lima'], [3, 'Carla Dias']]) garantirConta(s.plataforma, { id, nome }, s.relogio.agora); };
const CAMPOS_LISTA = ['clientesEmUso', 'contatoEmail', 'contatoWhatsapp', 'criadaEm', 'duracaoDias', 'id', 'limite', 'nome', 'origem', 'pagamentoConfigurado', 'planoNome', 'status', 'temporarioAte', 'usoProprio', 'valorCentavos', 'venceEm', 'whatsappConectado'];

test('lista: campos fechados (com plano, valor, vencimento e contato) e filtro por situação', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    alterarAssinatura(s.plataforma, { contaId: 1, campos: { planoNome: 'Profissional', valorCentavos: 9900, duracaoDias: 30, vencimento: '2027-01-10', limite: 10, contatoWhatsapp: '(11) 91234-5678', contatoEmail: 'Ana@Loja.com' }, motivo: 'venda direta', agora: s.relogio.agora });
    alterarStatus(s.plataforma, { contaId: 2, para: 'DESATIVADO', motivo: 'inadimplente', agora: s.relogio.agora });
    const { c } = await logado(s);
    const r = (await c('GET', '/api/adm/contas')).corpo.contas;
    for (const conta of r) assert.deepEqual(Object.keys(conta).sort(), CAMPOS_LISTA);
    const ana = r.find((x) => x.id === 1);
    assert.deepEqual([ana.planoNome, ana.valorCentavos, ana.duracaoDias, ana.venceEm, ana.limite, ana.contatoWhatsapp, ana.contatoEmail], ['Profissional', 9900, 30, '2027-01-10', 10, '11912345678', 'ana@loja.com']);
    assert.deepEqual([r.find((x) => x.id === 3).planoNome, r.find((x) => x.id === 3).venceEm], [null, null]);
    const ids = async (q) => (await c('GET', `/api/adm/contas${q}`)).corpo.contas.map((x) => x.id);
    assert.deepEqual(await ids('?status=ATIVO'), [1, 3]);
    assert.deepEqual(await ids('?status=DESATIVADO'), [2]);
    assert.deepEqual(await ids('?status=DESATIVADO,ATIVO'), [1, 2, 3]);
    assert.equal((await c('GET', '/api/adm/contas?status=XPTO')).status, 400);
    assert.equal((await c('GET', '/api/adm/contas?status=')).status, 400);
    assert.equal((await c('GET', '/api/adm/contas?status=ATIVO&status=PENDENTE')).status, 400, 'repetido não é aceito (evita ambiguidade)');
  } finally { s.fechar(); }
});

test('editar assinatura: exige sessão, senha e código; erro de confirmação não muda nada', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const sem = s.novoCliente();
    assert.equal((await sem('POST', '/api/adm/contas/1/assinatura', { limite: 5, motivo: 'x' })).status, 401);
    assert.equal((await sem('GET', '/api/adm/contas/1/historico')).status, 401);
    const { c, confirma } = await logado(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { limite: 5, motivo: 'ajuste de teste' })).status, 401, 'sem senha e código');
    livre(s);
    s.avancar(31_000);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { limite: 5, motivo: 'ajuste de teste', senha: 'errada', codigo: s.codigo() })).status, 401);
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { limite: 5, motivo: 'ajuste de teste', senha: SENHA, codigo: '000000' })).status, 401);
    assert.equal(s.plataforma.prepare('SELECT limite FROM uso_conta WHERE conta_id = 1').get().limite, null);
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM audit_log').get().n, 0);
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { limite: 5, motivo: 'ajuste de teste', ...confirma() }, { Origin: 'https://evil.com' })).status, 403, 'origem estranha');
  } finally { s.fechar(); }
});

test('editar assinatura: altera só o que veio, audita com motivo (sem copiar contato pessoal) e registra o evento', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c, confirma } = await logado(s);
    livre(s);
    const r = await c('POST', '/api/adm/contas/1/assinatura', { limite: 20, valorCentavos: 12900, vencimento: '2027-02-05', planoNome: 'Pro', contatoWhatsapp: '+55 11 98888-7777', contatoEmail: 'contato@loja.com', motivo: 'pagou 3 meses no Pix', ...confirma() });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.alterados.sort(), ['contatoEmail', 'contatoWhatsapp', 'limite', 'planoNome', 'valorCentavos', 'vencimento']);
    const conta = (await c('GET', '/api/adm/contas')).corpo.contas.find((x) => x.id === 1);
    assert.deepEqual([conta.limite, conta.valorCentavos, conta.venceEm, conta.planoNome, conta.contatoWhatsapp, conta.contatoEmail, conta.duracaoDias], [20, 12900, '2027-02-05', 'Pro', '+5511988887777', 'contato@loja.com', null]);
    const a = s.plataforma.prepare('SELECT ator, acao, conta_id, detalhe FROM audit_log ORDER BY id DESC LIMIT 1').get();
    assert.deepEqual([a.ator, a.acao, a.conta_id], ['super_adm', 'assinatura_alterada', 1]);
    assert.match(a.detalhe, /pagou 3 meses no Pix/);
    assert.match(a.detalhe, /limite —→20/);
    assert.ok(!/98888|contato@loja/.test(a.detalhe), 'contato pessoal fica fora do histórico');
    assert.ok(s.eventos.listar().some((e) => e.tipo === 'conta_assinatura_alterada' && /conta 1/.test(e.detalhe)));
    // parcial: só a duração; o resto fica como está
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { duracaoDias: 90, motivo: 'plano trimestral', ...confirma() })).status, 200);
    const depois = (await c('GET', '/api/adm/contas')).corpo.contas.find((x) => x.id === 1);
    assert.deepEqual([depois.duracaoDias, depois.valorCentavos, depois.limite], [90, 12900, 20]);
    // null limpa (limite vazio = sem limite)
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { limite: null, contatoEmail: null, motivo: 'sem limite agora', ...confirma() })).status, 200);
    const limpo = (await c('GET', '/api/adm/contas')).corpo.contas.find((x) => x.id === 1);
    assert.deepEqual([limpo.limite, limpo.contatoEmail], [null, null]);
    // histórico da conta: mais recente primeiro, só campos de auditoria
    const h = (await c('GET', '/api/adm/contas/1/historico')).corpo.itens;
    assert.equal(h.length, 3);
    assert.deepEqual(Object.keys(h[0]).sort(), ['acao', 'ator', 'detalhe', 'em']);
    assert.match(h[0].detalhe, /sem limite agora/);
    assert.equal((await c('GET', '/api/adm/contas/99/historico')).status, 404);
    assert.equal((await c('GET', '/api/adm/contas/abc/historico')).status, 404);
    assert.deepEqual((await c('GET', '/api/adm/contas/2/historico')).corpo.itens, [], 'cada conta só vê o próprio histórico');
  } finally { s.fechar(); }
});

test('editar assinatura: valida cada campo, recusa o que não é editável e não grava nada em caso de erro', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c, confirma } = await logado(s);
    const tenta = async (id, corpo) => { livre(s); return c('POST', `/api/adm/contas/${id}/assinatura`, { motivo: 'teste de validação', ...corpo, ...confirma() }); };
    for (const [corpo, msg] of [
      [{ limite: -1 }, /limite/i], [{ limite: 1.5 }, /limite/i], [{ limite: '10' }, /limite/i], [{ limite: 2_000_000 }, /limite/i],
      [{ vencimento: '2027-02-30' }, /vencimento/i], [{ vencimento: '10/02/2027' }, /vencimento/i], [{ vencimento: '2019-01-01' }, /vencimento/i],
      [{ valorCentavos: -5 }, /valor/i], [{ valorCentavos: 1.5 }, /valor/i], [{ valorCentavos: 100_000_000 }, /valor/i],
      [{ duracaoDias: 0 }, /dura/i], [{ duracaoDias: 4000 }, /dura/i], [{ planoNome: '' }, /plano/i], [{ planoNome: 'x'.repeat(61) }, /plano/i], [{ planoNome: 'a\u0007b' }, /plano/i], [{ planoNome: 5 }, /plano/i],
      [{ contatoWhatsapp: 'abc' }, /whatsapp/i], [{ contatoWhatsapp: '123' }, /whatsapp/i], [{ contatoEmail: 'sem-arroba' }, /e-mail/i], [{ contatoEmail: `${'a'.repeat(250)}@b.com` }, /e-mail/i],
      [{ status: 'DESATIVADO' }, /não editável/i], [{ nome: 'Outro nome' }, /não editável/i], [{ usoProprio: true }, /não editável/i], [{ id: 5 }, /não editável/i],
      [{}, /o que alterar/i],
    ]) {
      const r = await tenta(1, corpo);
      assert.equal(r.status, 400, JSON.stringify(corpo));
      assert.match(r.corpo.erro, msg, JSON.stringify(corpo));
    }
    assert.equal((await tenta(1, { limite: 5, motivo: '' })).status, 400, 'sem motivo');
    assert.equal((await tenta(1, { limite: 5, motivo: 'x'.repeat(200) })).status, 400);
    assert.equal((await tenta(99, { limite: 5 })).status, 404);
    assert.equal((await tenta('abc', { limite: 5 })).status, 400);
    // um campo bom + um ruim: nada é gravado
    assert.equal((await tenta(1, { limite: 5, valorCentavos: -1 })).status, 400);
    assert.equal((await tenta(1, { limite: 5, planoNome: 'Pro' })).status, 200);
    assert.equal((await tenta(1, { limite: 5, planoNome: 'Pro' })).status, 400, 'nada mudou');
    const linha = s.plataforma.prepare('SELECT c.plano_nome, c.valor_centavos, u.limite FROM contas c JOIN uso_conta u ON u.conta_id = c.id WHERE c.id = 1').get();
    assert.deepEqual({ ...linha }, { plano_nome: 'Pro', valor_centavos: null, limite: 5 });
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM audit_log').get().n, 1, 'só a edição válida foi auditada');
  } finally { s.fechar(); }
});

test('biblioteca: o banco também impede valores fora das regras, mesmo por SQL direto', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const tenta = (sql, v) => assert.throws(() => s.plataforma.prepare(sql).run(v, 1), /CHECK|constraint/i);
    tenta('UPDATE contas SET valor_centavos = ? WHERE id = ?', -1);
    tenta('UPDATE contas SET duracao_dias = ? WHERE id = ?', 0);
    tenta('UPDATE contas SET vence_em = ? WHERE id = ?', 'amanhã');
    tenta('UPDATE contas SET plano_nome = ? WHERE id = ?', '   ');
    tenta('UPDATE contas SET contato_whatsapp = ? WHERE id = ?', '1');
    alterarAssinatura(s.plataforma, { contaId: 1, campos: { limite: 1 }, motivo: 'primeira vez', agora: s.relogio.agora });
    assert.throws(() => alterarAssinatura(s.plataforma, { contaId: 1, campos: { limite: 1 }, motivo: 'repetida', agora: s.relogio.agora }), ErroConta, 'mesmo valor = nada mudou');
  } finally { s.fechar(); }
});

test('a conta de uso próprio também aceita edição comercial, mas a situação continua sempre ATIVA', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 1').run();
    const { c, confirma } = await logado(s);
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/assinatura', { planoNome: 'Uso próprio', motivo: 'identificar o meu negócio', ...confirma() })).status, 200);
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/1/status', { para: 'DESATIVADO', motivo: 'tentativa', ...confirma() })).status, 409);
  } finally { s.fechar(); }
});
