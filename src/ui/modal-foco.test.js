import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Regressão do bug "o que digito vai para o campo Nome": o efeito de foco do Modal NÃO pode depender de `aoFechar`
// (as telas passam uma função nova a cada render; cada tecla refocaria o campo inicial). A conferência real, digitando em cada
// formulário, está no checklist da tarefa U1; aqui fica a trava para o defeito não voltar.
const fonte = fs.readFileSync(new URL('./Modal.jsx', import.meta.url), 'utf8');

test('Modal: nenhum useEffect lista aoFechar nas dependências', () => {
  const deps = [...fonte.matchAll(/\},\s*\[([^\]]*)\]\s*\)/g)].map((m) => m[1]);
  assert.ok(deps.length >= 1, 'o Modal tem pelo menos um efeito com lista de dependências');
  for (const d of deps) assert.ok(!/aoFechar/.test(d), `dependências do efeito: [${d}]`);
});

test('Modal: o efeito do foco roda só ao abrir/fechar (dependências vazias) e usa a versão mais recente de aoFechar por ref', () => {
  assert.match(fonte, /document\.body\.style\.overflow = 'hidden'[\s\S]*?\}, \[\]\);/, 'efeito de foco com [] ');
  assert.match(fonte, /fecharRef\.current\(\)/, 'Esc chama a versão atual por ref');
  assert.match(fonte, /fecharRef\.current = aoFechar/, 'a ref acompanha o aoFechar mais recente');
});
