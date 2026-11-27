import test from 'node:test';
import assert from 'node:assert/strict';
import { METODOS, COMPARACAO, AVISO_COMPARACAO, situacaoDoMetodo, textoDaTroca, ordemDosMetodos, qrPadrao, ehQr } from './whatsapp-metodos.js';

const base = (extra = {}) => ({
  provedor: { id: 'MOCK' }, estado: 'DESCONECTADO', ligado: false, credencialEvolution: false,
  evolution: { url: null, instancia: null, disponivel: true },
  meta: { phoneNumberId: null, validadaEm: null, credencialToken: false, disponivel: true },
  ...extra,
});

test('a API oficial vem primeiro e é a preferencial; o QR é apresentado como alternativa NÃO oficial', () => {
  assert.deepEqual(ordemDosMetodos(), ['META_CLOUD', 'EVOLUTION']);
  assert.equal(METODOS.META_CLOUD.preferencial, true);
  assert.equal(METODOS.EVOLUTION.preferencial, false);
  assert.match(METODOS.META_CLOUD.selo, /oficial/i);
  assert.match(METODOS.EVOLUTION.selo, /n[ãa]o oficial/i);
});

test('cada método traz vantagens, o que exige/limites e botão; nada de promessa de segurança total', () => {
  for (const m of Object.values(METODOS)) {
    assert.ok(m.vantagens.length >= 5 && m.limites.length >= 5, m.id);
    const tudo = JSON.stringify(m).toLowerCase();
    for (const proibido of ['100% seguro', 'totalmente seguro', 'nunca será bloqueado', 'sem risco', 'garantido', 'livre de bloqueio']) assert.ok(!tudo.includes(proibido), `${m.id}: "${proibido}"`);
  }
  assert.ok(METODOS.EVOLUTION.limites.some((t) => /n[ãa]o existe garantia/i.test(t)));
  assert.ok(METODOS.META_CLOUD.limites.some((t) => /cobran[çc]a por mensagens/i.test(t)));
});

test('tabela comparativa: as 9 características pedidas, com os dois métodos preenchidos, e aviso de que não é garantia', () => {
  assert.deepEqual(COMPARACAO.map((l) => l.caracteristica), ['Tipo', 'Conexão', 'Facilidade inicial', 'Custos', 'Estabilidade', 'Desconexão', 'Risco de restrições', 'Automação', 'Recomendação']);
  for (const l of COMPARACAO) assert.ok(l.meta.length > 3 && l.qr.length > 3, l.caracteristica);
  assert.match(AVISO_COMPARACAO, /n[ãa]o [ée] garantia/i);
});

test('situação do método: ativo, disponível ou bloqueado COM o motivo real', () => {
  // API oficial: sem número/token → bloqueada; com tudo mas sem validação → bloqueada; validada → disponível
  assert.deepEqual(situacaoDoMetodo(base(), 'META_CLOUD'), { ativo: false, podeUsar: false, motivo: 'Falta configurar a API oficial (número e token) e validar a conexão.' });
  const semValidar = base({ meta: { phoneNumberId: '109876543210987', validadaEm: null, credencialToken: true, disponivel: true } });
  assert.match(situacaoDoMetodo(semValidar, 'META_CLOUD').motivo, /validar a conex[ãa]o/i);
  const validada = base({ meta: { phoneNumberId: '109876543210987', validadaEm: '2026-12-07T15:00:00Z', credencialToken: true, disponivel: true } });
  assert.deepEqual(situacaoDoMetodo(validada, 'META_CLOUD'), { ativo: false, podeUsar: true, motivo: null });
  // QR/Evolution: precisa de endereço, instância e chave
  assert.match(situacaoDoMetodo(base(), 'EVOLUTION').motivo, /Evolution/);
  const evo = base({ credencialEvolution: true, evolution: { url: 'https://evo.exemplo.com', instancia: 'x', disponivel: true } });
  assert.equal(situacaoDoMetodo(evo, 'EVOLUTION').podeUsar, true);
  // ativo não oferece "usar"
  assert.deepEqual(situacaoDoMetodo(base({ ...evo, provedor: { id: 'EVOLUTION' } }), 'EVOLUTION'), { ativo: true, podeUsar: false, motivo: null });
});

test('trocar de método exige desconectar e desligar antes (nunca dois ao mesmo tempo)', () => {
  const evo = { credencialEvolution: true, evolution: { url: 'https://evo.exemplo.com', instancia: 'x', disponivel: true } };
  const conectado = base({ ...evo, estado: 'CONECTADO', provedor: { id: 'MOCK' } });
  assert.match(situacaoDoMetodo(conectado, 'EVOLUTION').motivo, /desconecte/i);
  assert.equal(situacaoDoMetodo(conectado, 'EVOLUTION').podeUsar, false);
  const ligado = base({ ...evo, ligado: true });
  assert.equal(situacaoDoMetodo(ligado, 'EVOLUTION').podeUsar, false);
  // método indisponível no servidor
  assert.equal(situacaoDoMetodo(base({ evolution: { url: null, instancia: null, disponivel: false } }), 'EVOLUTION').podeUsar, false);
});

test('texto da confirmação: diz o que muda, que a configuração anterior é mantida e que pode precisar validar de novo', () => {
  const t = textoDaTroca('EVOLUTION');
  assert.match(t, /QR Code/);
  assert.match(t, /n[ãa]o apaga|mantida|preservada/i);
  assert.match(t, /validar|configurar/i);
  assert.match(t, /s[óo] um m[ée]todo/i);
  assert.match(textoDaTroca('META_CLOUD'), /API oficial/);
});

test('O2: QR Code pelo servidor do sistema é o padrão quando a plataforma liberou; o Evolution próprio fica como opção avançada', () => {
  const sem = base();
  assert.equal(qrPadrao(sem), 'EVOLUTION', 'sem servidor do sistema: o QR é o Evolution próprio');
  assert.match(situacaoDoMetodo(sem, 'EVOLUTION_SISTEMA').motivo, /plataforma/);
  const com = base({ sistema: { disponivel: true } });
  assert.equal(qrPadrao(com), 'EVOLUTION_SISTEMA');
  assert.deepEqual(situacaoDoMetodo(com, 'EVOLUTION_SISTEMA'), { ativo: false, podeUsar: true, motivo: null }, 'não exige configurar nada');
  assert.equal(situacaoDoMetodo({ ...com, estado: 'CONECTADO' }, 'EVOLUTION_SISTEMA').podeUsar, false, 'trocar exige desconectar');
  assert.equal(qrPadrao(base({ sistema: { disponivel: true }, provedor: { id: 'EVOLUTION' } })), 'EVOLUTION', 'o que está em uso continua');
  assert.ok(ehQr('EVOLUTION') && ehQr('EVOLUTION_SISTEMA') && !ehQr('META_CLOUD'));
  assert.match(textoDaTroca('EVOLUTION_SISTEMA'), /servidor do sistema/);
});
