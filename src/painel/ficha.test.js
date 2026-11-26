import test from 'node:test';
import assert from 'node:assert/strict';
import { renovacoesDe, rotuloStatusCliente, separarCobrancas, textoServicos } from './ficha.js';

test('separarCobrancas: pagas da mais recente à mais antiga; pendentes pelo vencimento mais próximo; outros estados ficam de fora', () => {
  const lista = [
    { id: 1, estado: 'PAGA', vencimento: '2026-09-10', pagoEm: '2026-09-09T12:00:00Z' },
    { id: 2, estado: 'PAGA', vencimento: '2026-10-10', pagoEm: '2026-10-11T12:00:00Z' },
    { id: 3, estado: 'PENDENTE', vencimento: '2026-12-10' },
    { id: 4, estado: 'REVISAO_MANUAL', vencimento: '2026-11-10' },
    { id: 5, estado: 'CANCELADA', vencimento: '2026-11-05' },
    { id: 6, estado: 'EXPIRADA', vencimento: '2026-08-05' },
  ];
  const { pagas, pendentes } = separarCobrancas(lista);
  assert.deepEqual(pagas.map((c) => c.id), [2, 1]);
  assert.deepEqual(pendentes.map((c) => c.id), [4, 3]);
  assert.deepEqual(separarCobrancas(undefined), { pagas: [], pendentes: [] });
  assert.deepEqual(separarCobrancas(null), { pagas: [], pendentes: [] });
});

test('renovacoesDe: só a ação RENOVADA, mais recente primeiro', () => {
  const h = [{ id: 1, acao: 'CRIADA', em: '2026-09-01T00:00:00Z' }, { id: 2, acao: 'RENOVADA', em: '2026-10-01T00:00:00Z' }, { id: 3, acao: 'ALTERADA', em: '2026-10-05T00:00:00Z' }, { id: 4, acao: 'RENOVADA', em: '2026-11-01T00:00:00Z' }];
  assert.deepEqual(renovacoesDe(h).map((x) => x.id), [4, 2]);
  assert.deepEqual(renovacoesDe(undefined), []);
});

test('rotuloStatusCliente e textoServicos', () => {
  assert.deepEqual(rotuloStatusCliente('INADIMPLENTE'), { texto: 'Vencido', tom: 'perigo' });
  assert.deepEqual(rotuloStatusCliente('EXPIRA_HOJE'), { texto: 'Vence hoje', tom: 'alerta' });
  assert.deepEqual(rotuloStatusCliente('QUALQUER'), { texto: 'QUALQUER', tom: 'neutro' });
  assert.equal(textoServicos({ ativos: 0, total: 0 }), 'Nenhum serviço');
  assert.equal(textoServicos({ ativos: 1, total: 1 }), '1 serviço');
  assert.equal(textoServicos({ ativos: 3, total: 3 }), '3 serviços');
  assert.equal(textoServicos({ ativos: 2, total: 4 }), '2 ativos de 4 serviços');
  assert.equal(textoServicos({ ativos: 1, total: 3 }), '1 ativo de 3 serviços');
});

test('prazoDoServico: quantos dias faltam (ou passaram) só para serviço vivo com vencimento', async () => {
  const { prazoDoServico } = await import('./ficha.js');
  assert.equal(prazoDoServico({ status: 'ATIVA', diasRestantes: 15 }), 'Faltam 15 dias para o vencimento');
  assert.equal(prazoDoServico({ status: 'AGENDADA', diasRestantes: 2 }), 'Faltam 2 dias para o vencimento');
  assert.equal(prazoDoServico({ status: 'ATIVA', diasRestantes: 1 }), 'Falta 1 dia para o vencimento');
  assert.equal(prazoDoServico({ status: 'ATIVA', diasRestantes: 0 }), 'Vence hoje');
  assert.equal(prazoDoServico({ status: 'ATIVA', diasRestantes: -1 }), 'Venceu há 1 dia');
  assert.equal(prazoDoServico({ status: 'ATIVA', diasRestantes: -8 }), 'Venceu há 8 dias');
  for (const k of [{ status: 'SUSPENSA', diasRestantes: 5 }, { status: 'CANCELADA', diasRestantes: 5 }, { status: 'ATIVA', diasRestantes: null }, { status: 'ATIVA' }, null, undefined]) assert.equal(prazoDoServico(k), null);
});
