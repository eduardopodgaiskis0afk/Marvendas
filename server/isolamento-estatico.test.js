import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Teste ESTÁTICO do isolamento: monta o grafo de imports a partir da entrada de cada processo e exige que o
// Super ADM só alcance módulos de uma LISTA FECHADA. Negar por padrão: um import novo que leve a código de
// comprador (rotas, cofre, dados pessoais) faz este teste falhar até alguém decidir, conscientemente, o contrário.

const RAIZ = import.meta.dirname;
const IMPORT = /(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function alcancaveis(entrada) {
  const vistos = new Set();
  const pilha = [path.join(RAIZ, entrada)];
  while (pilha.length) {
    const arquivo = pilha.pop();
    const rel = path.relative(RAIZ, arquivo).replace(/\\/g, '/');
    if (vistos.has(rel)) continue;
    vistos.add(rel);
    const fonte = fs.readFileSync(arquivo, 'utf8');
    for (const m of fonte.matchAll(IMPORT)) {
      const alvo = m[1] ?? m[2];
      if (!alvo.startsWith('.')) continue; // pacote (express...) ou node:
      const resolvido = path.resolve(path.dirname(arquivo), alvo);
      pilha.push(resolvido.endsWith('.js') ? resolvido : `${resolvido}.js`);
    }
  }
  return vistos;
}

// O QUE o processo do Super ADM pode carregar. Tudo fora desta lista é proibido.
const PERMITIDO_ADM = new Set([
  'index-adm.js',
  'app-adm.js',
  'bancos.js',
  'db.js',
  'config-processo.js',
  'seguranca.js',     // limitadores/tratadores genéricos (sem dado de comprador)
  'lib/logger.js',    // logger mascarado
  'lib/cripto.js',    // AES-GCM genérico (aqui só com a CHAVE_ADM)
  'lib/email.js',     // envio de e-mail (alertas e recuperação)
  'adm/alertas.js', 'adm/bloqueio.js', 'adm/chave-adm.js', 'adm/chaves-resgate.js', 'adm/eventos.js', 'adm/nucleo.js', 'adm/rotas-recuperacao.js', 'adm/rotas-conta.js', 'adm/rotas-contas.js', 'adm/confirmacao.js',
  'lib/contas.js',    // ciclo de vida das contas: só plataforma.db
  'lib/ponte.js',     // bilhete assinado (a chave não decifra dado de comprador)
  'adm/rotas-auth.js', 'adm/senha.js', 'adm/sessoes.js', 'adm/totp.js', 'adm/verificacao.js',
  'adm/rotas-ativacao.js', 'lib/ativacao.js', // venda direta: só plataforma.db, sem dado de comprador
  'adm/rotas-planos.js', 'lib/planos-sistema.js', // planos do sistema e vitrine: só plataforma.db
  'adm/rotas-templates.js', 'lib/templates-sistema.js', 'lib/templates.js', 'lib/formato-data.js', // textos padrão: só modelos com variáveis
  // Evolution global (O1): o api-adm só SELA com a chave pública (lib/selo.js: selar); abrir exige a CHAVE_COFRE, que este processo não tem.
  // http-seguro entra só pela validação do formato do endereço (validarUrl); o api-adm não chama a Evolution.
  'adm/rotas-integracoes.js', 'adm/rotas-whatsapp-controle.js', 'lib/whatsapp-bloqueio.js', 'adm/rotas-estado.js', 'lib/estado-plataforma.js', 'lib/evolution-global.js', 'lib/selo.js', 'lib/whatsapp/http-seguro.js',
]);

test('o processo do Super ADM só carrega módulos da lista fechada (nada de rotas, cofre ou dados de comprador)', () => {
  const carregados = alcancaveis('index-adm.js');
  const fora = [...carregados].filter((m) => !PERMITIDO_ADM.has(m));
  assert.deepEqual(fora, [], `o Super ADM passou a importar código fora da lista: ${fora.join(', ')}`);
});

test('o Super ADM não alcança nenhum módulo que toque tabela privada', () => {
  const carregados = alcancaveis('index-adm.js');
  const proibidos = ['app.js', 'routes/clientes.js', 'routes/produtos.js', 'routes/equipe.js', 'routes/senha.js',
    'lib/protecao-dados.js', 'lib/chaves.js', 'lib/plataforma.js', 'sessao.js', 'jobs/index.js',
    'lib/cofre.js', 'routes/cofre.js', 'routes/despesas.js', 'routes/dashboard.js', 'routes/financeiro.js', 'services/financeiro.js']; // cofre: a chave dele nunca chega ao api-adm
  for (const m of proibidos) assert.ok(!carregados.has(m), `index-adm.js alcança ${m}`);
});

test('nenhum módulo do Super ADM ESCREVE a designação de uso próprio (só o servidor, por comando, a define)', () => {
  const ESCRITA = /(UPDATE\s+\w+\s+SET[^'"`;]*|INSERT\s+(OR\s+\w+\s+)?INTO\s+\w+\s*\([^)]*)uso_proprio/i;
  for (const m of alcancaveis('index-adm.js')) {
    const fonte = fs.readFileSync(path.join(RAIZ, m), 'utf8');
    assert.ok(!ESCRITA.test(fonte), `${m} escreve uso_proprio`);
    assert.ok(!/ponte_config/.test(fonte), `${m} cita ponte_config (designação autoritativa, só no privado.db)`);
  }
  // e o analisador acha o que deveria: o app dos compradores escreve (via designação/reconciliação)
  assert.ok(ESCRITA.test(fs.readFileSync(path.join(RAIZ, 'lib/uso-proprio.js'), 'utf8')) || /uso_proprio = 1/.test(fs.readFileSync(path.join(RAIZ, 'lib/uso-proprio.js'), 'utf8')));
});

test('os fontes do Super ADM não citam o banco privado nem tabelas de comprador', () => {
  for (const arquivo of ['index-adm.js', 'app-adm.js']) {
    const texto = fs.readFileSync(path.join(RAIZ, arquivo), 'utf8').replace(/\/\/.*$/gm, ''); // ignora comentários
    for (const termo of ['privado', 'clientes', 'produtos', 'cobrancas', 'cofre', 'CHAVE_DADOS', 'CHAVE_COFRE', 'CHAVE_MESTRA']) {
      assert.ok(!texto.includes(termo), `${arquivo} cita "${termo}"`);
    }
  }
});

test('app e worker não alcançam o app/entrada do Super ADM nem o adm.db', () => {
  for (const entrada of ['index.js', 'worker.js']) {
    const carregados = alcancaveis(entrada);
    assert.ok(!carregados.has('app-adm.js') && !carregados.has('index-adm.js'), entrada);
    const texto = [...carregados].map((m) => fs.readFileSync(path.join(RAIZ, m), 'utf8')).join('\n');
    assert.ok(!/processo:\s*'adm'/.test(texto), `${entrada} abre bancos como "adm"`);
  }
});

test('o analisador de imports funciona (acha o que o Super ADM realmente importa)', () => {
  const carregados = alcancaveis('index-adm.js');
  for (const m of PERMITIDO_ADM) assert.ok(carregados.has(m), `esperava ${m} no grafo (o analisador quebrou?)`);
  assert.ok(alcancaveis('index.js').has('routes/clientes.js'));
});
