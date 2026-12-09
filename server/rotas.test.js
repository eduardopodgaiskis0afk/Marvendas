import test from 'node:test';
import { criarBancoFake } from './lib/bank/fake.js';
import assert from 'node:assert/strict';
import { PERMISSOES, pode } from './permissoes.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { enumerarRotas } from './rotas-util.js';

// ---------------------------------------------------------------------------
// Matriz de autorização de TODAS as rotas, gerada a partir do app real.
// Negar por padrão: toda rota precisa ter uma política declarada aqui. Rota nova sem entrada nesta
// tabela (ou com a proteção esquecida) faz a suíte falhar, em vez de ir para produção aberta.
//   'publica'  = sem login      'logado' = qualquer usuário logado      'x:y' = exige essa permissão      'bilhete' = autenticada por bilhete assinado
// ---------------------------------------------------------------------------
const POLITICA = {
  'GET /api/cadastro/modo': 'publica',
  'POST /api/cadastro': 'publica',
  'POST /api/login': 'publica',
  'POST /api/logout': 'publica',
  'GET /api/vitrine': 'publica',
  'POST /api/checkout': 'assinatura:gerenciar', // comprar exige sessão de quem gerencia a assinatura
  'GET /api/checkout/pedido/:token': 'publica',
  'POST /api/checkout/webhook': 'bilhete' /* assinatura do banco, não sessão */,
  'POST /api/convite/verificar': 'publica',
  'POST /api/convite/aceitar': 'publica',
  'POST /api/troca-email/cancelar': 'publica',
  'GET /api/me': 'logado',
  'GET /api/conta': 'logado',
  'POST /api/senha/esqueci': 'publica',
  'POST /api/senha/redefinir': 'publica',
  'POST /api/senha/alterar': 'logado',

  'GET /api/produtos': 'produtos:ler',
  'POST /api/produtos': 'produtos:escrever',
  'PUT /api/produtos/:id': 'produtos:escrever',
  'DELETE /api/produtos/:id': 'produtos:escrever',
  'PUT /api/produtos/:id/imagem': 'produtos:escrever',
  'GET /api/produtos/:id/imagem': 'produtos:ler',
  'DELETE /api/produtos/:id/imagem': 'produtos:escrever',

  'GET /api/clientes': 'clientes:ler',
  'GET /api/clientes/:id/ficha': 'clientes:ler',
  'POST /api/clientes': 'clientes:escrever',
  'PUT /api/clientes/:id': 'clientes:escrever',
  'POST /api/clientes/:id/renovar': 'clientes:renovar',
  'DELETE /api/clientes/:id': 'clientes:excluir',
  'GET /api/clientes/:id/exportar': 'clientes:exportar',
  'POST /api/clientes/:id/anonimizar': 'clientes:anonimizar',
  'GET /api/clientes/:id/contratacoes': 'contratacoes:ler',
  'POST /api/clientes/:id/contratacoes': 'contratacoes:escrever',
  'POST /api/contratacoes/previa': 'contratacoes:escrever',
  'GET /api/contratacoes': 'contratacoes:ler',
  'GET /api/contratacoes/:id': 'contratacoes:ler',
  'PATCH /api/contratacoes/:id': 'contratacoes:escrever',
  'POST /api/contratacoes/:id/suspender': 'contratacoes:escrever',
  'POST /api/contratacoes/:id/pagamento': 'clientes:renovar',
  'GET /api/config': 'config:gerenciar',
  'PUT /api/config': 'config:gerenciar',
  'POST /api/config/webhook/regenerar': 'config:gerenciar',
  'GET /api/config/imagem/:tipo': 'config:gerenciar',
  'PUT /api/config/imagem/:tipo': 'config:gerenciar',
  'DELETE /api/config/imagem/:tipo': 'config:gerenciar',
  'GET /api/cobrancas': 'financeiro:ler',
  'POST /api/clientes/:id/mensagens/previa': 'mensagens:enviar',
  'POST /api/clientes/:id/mensagens': 'mensagens:enviar',
  'GET /api/automacao': 'automacao:gerenciar',
  'POST /api/automacao/simular': 'automacao:gerenciar',
  'GET /api/assinatura': 'assinatura:gerenciar',
  'POST /api/assinatura/renovar': 'assinatura:gerenciar',
  'GET /api/assinatura/pedidos/:id': 'assinatura:gerenciar',
  'POST /api/automacao/executar': 'automacao:gerenciar',
  'GET /api/whatsapp': 'whatsapp:gerenciar',
  'POST /api/whatsapp/parear': 'whatsapp:gerenciar',
  'POST /api/whatsapp/parear/simular-leitura': 'whatsapp:gerenciar',
  'GET /api/whatsapp/saude': 'whatsapp:gerenciar',
  'POST /api/whatsapp/saude/retomar': 'whatsapp:gerenciar',
  'POST /api/whatsapp/simular-resposta': 'whatsapp:gerenciar',
  'PUT /api/whatsapp/evolution': 'whatsapp:gerenciar',
  'POST /api/whatsapp/evolution/webhook': 'whatsapp:gerenciar',
  'POST /api/whatsapp/meta/webhook': 'whatsapp:gerenciar',
  'PUT /api/whatsapp/meta': 'whatsapp:gerenciar',
  'POST /api/whatsapp/meta/validar': 'whatsapp:gerenciar',
  'POST /api/whatsapp/meta/teste': 'whatsapp:gerenciar',
  'PUT /api/whatsapp/provedor': 'whatsapp:gerenciar',
  'POST /api/whatsapp/atualizar': 'whatsapp:gerenciar',
  'POST /api/webhook/whatsapp/:token': 'publica',
  'POST /api/webhook/whatsapp-sistema/:instancia': 'publica',
  'POST /api/whatsapp/sistema/recriar': 'whatsapp:gerenciar',
  'POST /api/whatsapp/emergencia': 'whatsapp:gerenciar',
  'GET /api/p/:token': 'publica',
  'POST /api/p/:token/pix': 'publica',
  'POST /api/webhooks/pagamento/:token': 'publica',
  'POST /api/cobrancas/:id/link': 'financeiro:ler',
  'POST /api/cobrancas/:id/pagar': 'clientes:renovar',
  'POST /api/clientes/:id/mensagens/agendar': 'mensagens:enviar',
  'GET /api/clientes/:id/cobranca-agrupada/servicos': 'mensagens:enviar',
  'POST /api/clientes/:id/cobranca-agrupada/previa': 'mensagens:enviar',
  'POST /api/clientes/:id/cobranca-agrupada': 'mensagens:enviar',
  'GET /api/clientes/:id/cobrancas-agrupadas': 'mensagens:enviar',
  'GET /api/mensagens': 'mensagens:enviar',
  'GET /api/estado': 'config:gerenciar',
  'POST /api/mensagens/:id/reprocessar': 'mensagens:enviar',
  'GET /api/mensagens/agendadas': 'mensagens:enviar',
  'POST /api/mensagens/agendadas/:id/cancelar': 'mensagens:enviar',
  'POST /api/mensagens/agendadas/:id/tentar-de-novo': 'mensagens:enviar',
  'GET /api/webhook/meta/:token': 'publica',
  'POST /api/webhook/meta/:token': 'publica',
  'POST /api/whatsapp/desconectar': 'whatsapp:gerenciar',
  'PUT /api/whatsapp/interruptor': 'whatsapp:gerenciar',
  'POST /api/whatsapp/ciencia': 'whatsapp:gerenciar',
  'POST /api/whatsapp/teste': 'whatsapp:gerenciar',
  'GET /api/whatsapp/simulacao': 'whatsapp:gerenciar',
  'DELETE /api/whatsapp/simulacao': 'whatsapp:gerenciar',
  'GET /api/notificacoes': 'notificacoes:ler',
  'GET /api/notificacoes/contagem': 'notificacoes:ler',
  'POST /api/notificacoes/lidas': 'notificacoes:marcar',
  'POST /api/notificacoes/:id/lida': 'notificacoes:marcar',
  'GET /api/templates': 'templates:gerenciar',
  'POST /api/templates': 'templates:gerenciar',
  'POST /api/templates/previa': 'templates:gerenciar',
  'GET /api/templates/resolver': 'templates:gerenciar',
  'PUT /api/templates/:id': 'templates:gerenciar',
  'DELETE /api/templates/:id': 'templates:gerenciar',
  'POST /api/contratacoes/:id/reativar': 'contratacoes:escrever',
  'POST /api/contratacoes/:id/cancelar': 'contratacoes:escrever',
  'GET /api/contratacoes/:id/historico': 'contratacoes:ler',
  'GET /api/contratacoes/:id/cobrancas': 'financeiro:ler',
  'GET /api/clientes/csv': 'clientes:exportar',
  'POST /api/clientes/importar': 'clientes:escrever',
  'POST /api/clientes/verificar-contato': 'clientes:escrever',
  'POST /api/clientes/excluir-lote': 'clientes:excluir',

  'POST /api/ponte/entrar': 'bilhete', // autenticada pelo bilhete assinado (lib/ponte.js), não por sessão

  'GET /api/dashboard': 'dashboard:ler',
  'GET /api/dashboard/lista': 'dashboard:ler',
  'GET /api/financeiro/relatorio': 'financeiro:ler',
  'GET /api/despesas': 'despesas:ler',
  'POST /api/despesas': 'despesas:escrever',
  'DELETE /api/despesas/:id': 'despesas:escrever',
  'GET /api/cofre': 'cofre:gerenciar',
  'PUT /api/cofre/:tipo': 'cofre:gerenciar',
  'DELETE /api/cofre/:tipo': 'cofre:gerenciar',
  'POST /api/cofre/:tipo/testar': 'cofre:gerenciar',

  'GET /api/equipe': 'equipe:gerenciar',
  'POST /api/equipe': 'equipe:gerenciar',
  'DELETE /api/equipe/:id': 'equipe:gerenciar',
};

const comId = (rota, id) => rota.replace(':id', String(id));

async function montar() {
  const s = await subir(undefined, { banco: criarBancoFake({ segredo: 'segredo-de-teste-do-webhook-0123456789' }) });
  const admin = await s.novoUsuario('ana@b.com');
  await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
  const operador = await s.entrar('caio@b.com', 'senha-operador-1');
  const produto = await novoProduto(admin);
  const cliente = await criarCliente(admin, produto);
  return { s, admin, operador, cliente };
}

test('cobertura: o conjunto de rotas do app é EXATAMENTE o da tabela de política (rota nova sem política falha aqui)', async () => {
  const s = await subir();
  try {
    const reais = enumerarRotas(s.app).sort();
    assert.ok(reais.length >= 19, `a enumeração achou só ${reais.length} rotas: o introspector quebrou?`);
    assert.deepEqual(reais, Object.keys(POLITICA).sort(), 'rotas sem política declarada, ou política de rota que não existe mais');
  } finally { s.fechar(); }
});

test('a tabela só usa permissões que existem, e nenhuma permissão do admin fica sem rota (sem erro de digitação nem permissão morta)', () => {
  const usadas = new Set(Object.values(POLITICA).filter((p) => p.includes(':')));
  for (const p of usadas) assert.ok(PERMISSOES.admin.has(p), `permissão inexistente na tabela: ${p}`);
  // permissões checadas DENTRO de um handler (decidem o conteúdo da resposta, não o acesso à rota)
  const internas = new Set(['financeiro:ler']);
  for (const p of PERMISSOES.admin) assert.ok(usadas.has(p) || internas.has(p), `permissão sem nenhuma rota: ${p}`);
});

test('toda rota protegida responde 401 SEM login (nunca 200, 403 nem 500)', async () => {
  const { s } = await montar();
  try {
    for (const [rota, politica] of Object.entries(POLITICA)) {
      if (['publica', 'bilhete'].includes(politica)) continue;
      const [metodo, caminho] = rota.split(' ');
      const r = await fetch(s.base + comId(caminho, 1), {
        method: metodo, headers: { 'Content-Type': 'application/json' }, body: ['POST', 'PUT'].includes(metodo) ? '{}' : undefined,
      });
      assert.equal(r.status, 401, `${rota} sem login → ${r.status}`);
    }
  } finally { s.fechar(); }
});

test('rotas públicas respondem sem login (e não pedem sessão)', async () => {
  const { s } = await montar();
  try {
    for (const [rota, politica] of Object.entries(POLITICA)) {
      if (politica !== 'publica') continue;
      const [metodo, caminho] = rota.split(' ');
      const r = await fetch(s.base + caminho, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: metodo === 'POST' ? '{}' : undefined });
      assert.notEqual(r.status, 401, `${rota} (pública) exigiu login`);
      assert.ok(r.status < 500, `${rota} → ${r.status}`);
    }
  } finally { s.fechar(); }
});

test('OPERADOR: 403 exatamente nas rotas cuja permissão ele não tem; nas permitidas, nunca 401/403', async () => {
  const { s, operador, cliente } = await montar();
  try {
    for (const [rota, politica] of Object.entries(POLITICA)) {
      if (['publica', 'bilhete'].includes(politica)) continue;
      const [metodo, caminho] = rota.split(' ');
      const r = await operador(metodo, comId(caminho, cliente.id), ['POST', 'PUT'].includes(metodo) ? {} : undefined);
      const permitido = politica === 'logado' || pode('operador', politica);
      if (permitido) assert.ok(![401, 403].includes(r.status), `${rota}: operador deveria poder (${r.status})`);
      else assert.equal(r.status, 403, `${rota}: operador deveria ser negado (${r.status})`);
    }
  } finally { s.fechar(); }
});

test('ADMIN: nunca recebe 401/403 em nenhuma rota da própria conta', async () => {
  const { s, admin, cliente } = await montar();
  try {
    for (const [rota, politica] of Object.entries(POLITICA)) {
      if (['publica', 'bilhete'].includes(politica)) continue;
      const [metodo, caminho] = rota.split(' ');
      // id inexistente nas rotas de equipe: não remove o operador que as outras checagens usam
      const id = caminho.startsWith('/api/equipe') ? 999999 : cliente.id;
      const r = await admin(metodo, comId(caminho, id), ['POST', 'PUT'].includes(metodo) ? {} : undefined);
      assert.ok(![401, 403].includes(r.status), `${rota}: admin barrado (${r.status})`);
      assert.ok(r.status < 500, `${rota}: erro interno (${r.status})`);
    }
  } finally { s.fechar(); }
});

test('usuário com papel desconhecido (ex.: corrompido no banco) é negado em tudo que exige permissão', async () => {
  const { s } = await montar();
  try {
    // o CHECK/trigger impede criar papel inválido; simulamos "papel inválido na sessão" removendo as proteções só neste banco
    s.db.exec('DROP TRIGGER usuarios_papel_imutavel; PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON');
    s.db.exec("UPDATE usuarios SET papel = 'root' WHERE email = 'caio@b.com'");
    const estranho = await s.entrar('caio@b.com', 'senha-operador-1');
    for (const [rota, politica] of Object.entries(POLITICA)) {
      if (['publica', 'bilhete', 'logado'].includes(politica)) continue;
      const [metodo, caminho] = rota.split(' ');
      const r = await estranho(metodo, comId(caminho, 1), ['POST', 'PUT'].includes(metodo) ? {} : undefined);
      assert.equal(r.status, 403, `${rota}: papel "root" deveria ser negado (${r.status})`);
    }
  } finally { s.fechar(); }
});
