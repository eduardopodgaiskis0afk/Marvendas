import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// U3: o Dashboard tem os 4 indicadores no topo (clicáveis), os próximos vencimentos logo depois e o Resumo financeiro por último.
// Trava estática da ordem e dos cartões clicáveis (a conferência real está no checklist da tarefa).
const fonte = fs.readFileSync(new URL('./Dashboard.jsx', import.meta.url), 'utf8');
const pos = (t) => { const i = fonte.indexOf(t); assert.ok(i >= 0, `não achei: ${t}`); return i; };

test('Dashboard: indicadores no topo, vencimentos próximos em seguida e Resumo financeiro no fim', () => {
  const ordem = ['<CartaoNumero rotulo="Total de clientes"', 'Próximos vencimentos', 'Estatísticas detalhadas', 'Relatórios de ganhos', 'titulo="Resumo financeiro"'].map(pos);
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, 'ordem dos blocos');
});

test('Dashboard: os 4 cartões abrem a lista correspondente', () => {
  for (const [rotulo, tipo] of [['Total de clientes', 'total'], ['Inadimplentes', 'inadimplentes'], ['Ativos', 'ativos'], ['Expiram hoje', 'expiram-hoje']]) {
    const linha = fonte.split('\n').find((l) => l.includes(`<CartaoNumero rotulo="${rotulo}"`));
    assert.ok(linha, rotulo);
    assert.ok(linha.includes(`setLista('${tipo}')`), `${rotulo} → ${tipo}`);
  }
  assert.match(fonte, /<ListaDashboard tipo=\{lista\}/);
});
