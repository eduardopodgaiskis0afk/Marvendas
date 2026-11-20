import test from 'node:test';
import assert from 'node:assert/strict';
import { hoje, somarDias, diferencaDias } from './lib/datas.js';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';

// Renovação e "dias restantes" calculados no servidor (T7).

test('diasRestantes vem do servidor (negativo = vencido, null = não vence)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const semValidade = await novoProduto(ana, { nome: 'Vitalício', diasValidade: null });
  const c = await criarCliente(ana, prod);
  const v = await criarCliente(ana, semValidade);
  assert.equal(c.diasRestantes, 30);
  assert.equal(v.diasRestantes, null);

  definirVencimento(s, c.id, somarDias(hoje(), -4));
  const lista = (await ana('GET', '/api/clientes')).corpo;
  assert.equal(lista.find((x) => x.id === c.id).diasRestantes, -4);
  s.fechar();
});

test('diasRestantes usa o dia de São Paulo no relógio do servidor (virada da meia-noite)', async () => {
  let agora = new Date('2026-11-21T01:00:00Z'); // 22:00 de 20/11 em SP
  const s = await subir(() => agora);
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana, { diasValidade: 3 }));
  assert.equal(c.vencimento, '2026-11-23'); // hoje em SP = 20/11
  assert.equal(c.diasRestantes, 3);

  agora = new Date('2026-11-21T03:00:00Z'); // já é 21/11 em SP
  const lista = (await ana('GET', '/api/clientes')).corpo;
  assert.equal(lista[0].diasRestantes, 2);
  s.fechar();
});

test('renovar ANTES de vencer continua do vencimento (não perde dias)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));
  const venc = somarDias(hoje(), 2);
  definirVencimento(s, c.id, venc);

  const r = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: venc });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.vencimento, somarDias(venc, 30));
  assert.equal(r.corpo.diasRestantes, 32);
  assert.ok(r.corpo.renovadoEm);
  s.fechar();
});

test('renovar VENCIDO recomeça de hoje (sem dias retroativos)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));
  const venc = somarDias(hoje(), -10);
  definirVencimento(s, c.id, venc);

  const r = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: venc });
  assert.equal(r.corpo.vencimento, somarDias(hoje(), 30));
  assert.equal(r.corpo.diasRestantes, 30);
  s.fechar();
});

test('idempotência: renovar duas vezes o MESMO vencimento renova uma só (2ª → 409 com o estado atual)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));
  const venc = somarDias(hoje(), 1);
  definirVencimento(s, c.id, venc);

  const primeira = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: venc });
  const segunda = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: venc });
  assert.equal(primeira.status, 200);
  assert.equal(segunda.status, 409);
  assert.equal(segunda.corpo.cliente.vencimento, primeira.corpo.vencimento);
  const lista = (await ana('GET', '/api/clientes')).corpo;
  assert.equal(lista[0].vencimento, somarDias(venc, 30)); // só +30 dias, não +60
  s.fechar();
});

test('concorrência: 10 pedidos simultâneos de renovação → exatamente 1 sucesso', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana, { diasValidade: 3 }));
  const venc = hoje();
  definirVencimento(s, c.id, venc);

  const rs = await Promise.all(
    Array.from({ length: 10 }, () => ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: venc }))
  );
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal(rs.filter((r) => r.status === 409).length, 9);
  assert.equal(s.db.prepare('SELECT vencimento FROM clientes WHERE id = ?').get(c.id).vencimento, somarDias(venc, 3));
  s.fechar();
});

test('uma renovação por ciclo: com o novo vencimento dá para renovar de novo', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));
  const r1 = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: c.vencimento });
  const r2 = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: r1.corpo.vencimento });
  assert.equal(r2.status, 200);
  assert.equal(r2.corpo.vencimento, somarDias(c.vencimento, 60));
  s.fechar();
});

test('renovar: corpo inválido → 400; cliente sem validade → 400; produto passou a não ter validade → 400', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const c = await criarCliente(ana, prod);
  for (const corpo of [{}, { vencimentoAtual: 20261120 }, { vencimentoAtual: '20/11/2026' }, { vencimentoAtual: null }]) {
    assert.equal((await ana('POST', `/api/clientes/${c.id}/renovar`, corpo)).status, 400, JSON.stringify(corpo));
  }
  const vitalicio = await criarCliente(ana, await novoProduto(ana, { nome: 'Vitalício', diasValidade: null }));
  assert.equal((await ana('POST', `/api/clientes/${vitalicio.id}/renovar`, { vencimentoAtual: '2026-12-01' })).status, 400);

  await ana('PUT', `/api/produtos/${prod.id}`, { nome: 'Plano', valorCentavos: 2990, diasValidade: null });
  assert.equal((await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: c.vencimento })).status, 400);
  s.fechar();
});

test('renovar: sem login → 401; de outro usuário → 404 sem alterar nada; excluído → 404', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const bia = await s.novoUsuario('bia@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));

  const anonimo = await fetch(`${s.base}/api/clientes/${c.id}/renovar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vencimentoAtual: c.vencimento }),
  });
  assert.equal(anonimo.status, 401);
  assert.equal((await bia('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: c.vencimento })).status, 404);
  assert.equal(s.db.prepare('SELECT vencimento FROM clientes WHERE id = ?').get(c.id).vencimento, c.vencimento);

  await ana('DELETE', `/api/clientes/${c.id}`);
  assert.equal((await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: c.vencimento })).status, 404);
  s.fechar();
});

test('renovar usa o dia de São Paulo: 01:00Z ainda é "ontem" em SP', async () => {
  const agora = new Date('2026-11-21T01:00:00Z'); // SP: 20/11 22:00
  const s = await subir(() => agora);
  const ana = await s.novoUsuario('ana@b.com');
  const c = await criarCliente(ana, await novoProduto(ana));
  definirVencimento(s, c.id, '2026-11-10'); // vencido
  const r = await ana('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-11-10' });
  assert.equal(r.corpo.vencimento, '2026-12-20'); // base 20/11 (SP), não 21/11 (UTC)
  assert.equal(diferencaDias('2026-11-20', r.corpo.vencimento), 30);
  s.fechar();
});
