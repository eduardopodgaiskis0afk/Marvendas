import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { abrirBancos } from './bancos.js';
import { enumerarRotas } from './rotas-util.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { subirAdm, SENHA } from './adm/teste-util.js';

// ---------------------------------------------------------------------------
// ISOLAMENTO GERADO (T14). Nada aqui é uma lista escrita à mão do que "deveria" existir: tabelas e rotas vêm dos
// bancos e dos apps REAIS. Tabela ou rota nova entra no teste sozinha e precisa respeitar as mesmas barreiras.
// Cenário: 2 compradores (A e B, cada um com produto e cliente) + o Super ADM autenticado.
// ---------------------------------------------------------------------------
const SEGREDOS_A = { cliente: 'Bia Souza Alfa', telefone: '+5511911110001', produto: 'Plano Segredo Alfa', servico: 'Servico Segredo Alfa', email: 'alfa@loja-a.com' };
const SEGREDOS_B = { cliente: 'Caio Dias Beta', telefone: '+5511922220002', produto: 'Plano Segredo Beta', servico: 'Servico Segredo Beta', email: 'beta@loja-b.com' };
const comId = (rota, id) => rota.replace(':id', String(id));
const ORIGEM = 'http://localhost:5173';

async function cenario() {
  const app = await subir();
  const adm = await subirAdm({ plataforma: app.plataforma, ponte: app.ponte });
  const montar = async (seg) => {
    const u = await app.novoUsuario(seg.email);
    const produto = await novoProduto(u, { nome: seg.produto });
    const cliente = await criarCliente(u, produto, { nome: seg.cliente, whatsapp: seg.telefone });
    const despesa = (await u('POST', '/api/despesas', { descricao: 'Despesa', valorCentavos: 100, data: '2026-11-10', categoria: 'outros' })).corpo;
    // um serviço (contratação) por comprador: as rotas /api/contratacoes/:id passam a ser alvo do ataque cruzado com recurso REAL
    const servico = (await u('POST', `/api/clientes/${cliente.id}/contratacoes`, { nomeServico: seg.servico, valorCentavos: 1000, inicio: '2026-11-01', primeiroVencimento: '2026-11-10', modalidade: 'DATA_FIXA_MENSAL' })).corpo;
    const modelo = (await u('POST', '/api/templates', { finalidade: 'cobranca_manual', conteudo: `Olá {nome}, ${seg.servico} cobrado por {empresa}`, comImagem: false })).corpo;
    return { u, produto, cliente, despesaId: despesa.id, contratacaoId: servico.id, contratacaoVersao: servico.versao, templateId: modelo.id };
  };
  const A = await montar(SEGREDOS_A);
  const B = await montar(SEGREDOS_B);
  await B.u('POST', '/api/equipe', { nome: 'Operador Beta', email: 'op@loja-b.com', senha: 'senha-operador-1' });
  B.operadorId = app.db.prepare("SELECT id FROM usuarios WHERE email = 'op@loja-b.com'").get().id;
  A.operadorId = null;
  const { cliente } = await adm.entrar();
  // reaproveita o cliente HTTP do Super ADM logado
  const superAdm = cliente;
  return { app, adm, A, B, superAdm };
}

const dumpDe = (db) => {
  const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  const h = crypto.createHash('sha256');
  for (const t of tabelas) h.update(t).update(JSON.stringify(db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()));
  return h.digest('hex');
};
const textoDe = (db) => {
  const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  return tabelas.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
};

test('TABELAS: nenhuma tabela do banco privado existe na conexão do Super ADM (gerado a partir do esquema real)', async () => {
  const { app, adm } = await cenario();
  try {
    const tabelasDe = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
    const privadas = tabelasDe(app.db);
    assert.ok(privadas.length >= 8, `o esquema privado devia ter várias tabelas, achei ${privadas.length}`);
    const doAdm = abrirBancos({ dir: ':memory:', processo: 'adm' });
    const visiveis = new Set([...tabelasDe(doAdm.adm), ...tabelasDe(doAdm.plataforma), ...tabelasDe(adm.adm), ...tabelasDe(adm.plataforma)]);
    for (const t of privadas) {
      if (visiveis.has(t)) continue; // tabela de controle de migração, que existe em todo banco
      for (const conexao of [doAdm.adm, doAdm.plataforma, adm.adm]) {
        assert.throws(() => conexao.prepare(`SELECT * FROM "${t}"`).all(), /no such table/, `a tabela privada "${t}" é alcançável no processo do Super ADM`);
      }
    }
    // e o inverso: o app dos compradores não tem as tabelas de segurança do Super ADM
    for (const t of tabelasDe(adm.adm).filter((n) => n.startsWith('adm_'))) assert.throws(() => app.db.prepare(`SELECT * FROM "${t}"`).all(), /no such table/, t);
    // a plataforma só tem tabelas conhecidas de metadados/métricas/auditoria
    for (const t of tabelasDe(app.plataforma)) assert.ok(['contas', 'uso_conta', 'status_servicos', 'audit_log', 'convites_ativacao', 'pagamentos_manuais', 'trocas_email', 'planos_sistema', 'pedidos_checkout', 'eventos_pagamento', 'templates_sistema', 'pedidos_renovacao', 'chave_integracoes', 'evolution_global', 'whatsapp_bloqueios', 'whatsapp_pausa_global', 'sistema_batimento', 'envios_conta', 'schema_migrations'].includes(t), `tabela inesperada na plataforma: ${t}`);
  } finally { app.fechar(); adm.fechar(); }
});

test('ROTAS: toda rota do app dos compradores NÃO EXISTE no processo do Super ADM (404), com ou sem sessão', async () => {
  const { app, adm, A, superAdm } = await cenario();
  try {
    const rotas = enumerarRotas(app.app);
    assert.ok(rotas.length >= 20, `o introspector achou só ${rotas.length} rotas`);
    for (const rota of rotas) {
      const [metodo, caminho] = rota.split(' ');
      const corpo = ['POST', 'PUT', 'PATCH'].includes(metodo) ? {} : undefined;
      const url = comId(caminho, A.cliente.id);
      for (const chamar of [adm.novoCliente(), superAdm]) {
        const r = await chamar(metodo, url, corpo);
        assert.equal(r.status, 404, `${rota} existe no api-adm (${r.status})`);
      }
    }
  } finally { app.fechar(); adm.fechar(); }
});

test('ROTAS: o Super ADM tem lista FECHADA; nenhuma rota dele existe no app dos compradores, e a política é completa', async () => {
  const { app, adm, A } = await cenario();
  try {
    const rotas = enumerarRotas(adm.app);
    // política declarada: rota nova do Super ADM sem política aqui faz a suíte falhar (negar por padrão)
    const POLITICA_ADM = {
      'GET /api/adm/saude': 'publica',
      'POST /api/adm/login': 'publica', 'POST /api/adm/login/2fa': 'publica', 'GET /api/adm/sessao': 'publica', 'POST /api/adm/logout': 'publica',
      'POST /api/adm/nao-fui-eu': 'publica',
      'POST /api/adm/step-up': 'sessao',
      'POST /api/adm/recuperar/pedir': 'publica', 'POST /api/adm/recuperar/concluir': 'publica',
      'POST /api/adm/recuperar/app-perdido/iniciar': 'publica', 'POST /api/adm/recuperar/app-perdido/concluir': 'publica', 'POST /api/adm/recuperar/email-perdido': 'publica',
      'GET /api/adm/conta': 'sessao', 'GET /api/adm/sessoes': 'sessao', 'GET /api/adm/eventos': 'sessao',
      'DELETE /api/adm/sessoes/:id': 'sessao', 'POST /api/adm/sessoes/encerrar-todas': 'sessao',
      'POST /api/adm/conta/usuario': 'sessao', 'POST /api/adm/conta/senha': 'sessao', 'POST /api/adm/conta/email': 'sessao', 'POST /api/adm/conta/email/cancelar': 'sessao',
      'POST /api/adm/conta/2fa/iniciar': 'sessao', 'POST /api/adm/conta/2fa/confirmar': 'sessao', 'POST /api/adm/conta/chaves/regenerar': 'sessao',
      'GET /api/adm/contas': 'sessao', 'POST /api/adm/contas/:id/status': 'sessao', 'POST /api/adm/contas/:id/assinatura': 'sessao', 'GET /api/adm/contas/:id/historico': 'sessao',
      'GET /api/adm/textos-padrao': 'sessao', 'POST /api/adm/textos-padrao/previa': 'sessao', 'PUT /api/adm/textos-padrao/:finalidade': 'sessao', 'DELETE /api/adm/textos-padrao/:finalidade': 'sessao',
      'GET /api/adm/planos': 'sessao', 'POST /api/adm/planos': 'sessao', 'PUT /api/adm/planos/:id': 'sessao', 'DELETE /api/adm/planos/:id': 'sessao',
      'GET /api/adm/ativacoes': 'sessao', 'POST /api/adm/ativacoes': 'sessao', 'POST /api/adm/ativacoes/:id/reenviar': 'sessao', 'POST /api/adm/ativacoes/:id/cancelar': 'sessao',
      'GET /api/adm/contas/:id/pagamentos': 'sessao', 'POST /api/adm/contas/:id/pagamentos': 'sessao', 'GET /api/adm/contas/:id/trocas-email': 'sessao', 'POST /api/adm/contas/:id/trocar-email': 'sessao', 'POST /api/adm/meu-ambiente': 'sessao',
      'GET /api/adm/integracoes/evolution': 'sessao', 'PUT /api/adm/integracoes/evolution': 'sessao', 'POST /api/adm/integracoes/evolution/verificar': 'sessao', 'DELETE /api/adm/integracoes/evolution': 'sessao',
      'GET /api/adm/whatsapp-controle': 'sessao', 'POST /api/adm/whatsapp-controle/contas/:id/bloquear': 'sessao', 'POST /api/adm/whatsapp-controle/contas/:id/desbloquear': 'sessao', 'POST /api/adm/whatsapp-controle/pausa-global': 'sessao',
      'GET /api/adm/estado': 'sessao',
    };
    assert.deepEqual([...rotas].sort(), Object.keys(POLITICA_ADM).sort(), 'rota do Super ADM sem política declarada (ou política de rota inexistente)');
    // NENHUMA rota do Super ADM trata de comprador, cliente, produto, WhatsApp, credencial ou template
    // Única exceção, FECHADA: o controle de emergência do WhatsApp (O3) — bloquear/pausar envios, só metadados (conta, motivo, datas);
    // nenhuma dessas rotas lê ou devolve conteúdo, número ou credencial (whatsapp-bloqueio.test.js confere as respostas).
    const CONTROLE_WHATSAPP = new Set(['GET /api/adm/whatsapp-controle', 'POST /api/adm/whatsapp-controle/contas/:id/bloquear', 'POST /api/adm/whatsapp-controle/contas/:id/desbloquear', 'POST /api/adm/whatsapp-controle/pausa-global']);
    for (const r of rotas) if (!CONTROLE_WHATSAPP.has(r)) assert.ok(!/clientes|produtos|equipe|whatsapp|cofre|credencia|template|cobranca|senha\/(esqueci|redefinir)/i.test(r.replace('/conta/senha', '')), `rota suspeita no Super ADM: ${r}`);

    for (const [rota, politica] of Object.entries(POLITICA_ADM)) {
      const [metodo, caminho] = rota.split(' ');
      const url = comId(caminho, 1);
      // não existe no app dos compradores
      const noApp = await fetch(app.base + url, { method: metodo, headers: { 'Content-Type': 'application/json', Origin: ORIGEM }, body: ['POST', 'PUT'].includes(metodo) ? '{}' : undefined });
      assert.equal(noApp.status, 404, `${rota} existe no app dos compradores`);
      // com sessão de comprador no api-adm: nunca passa
      if (politica === 'sessao') {
        const r = await adm.novoCliente()(metodo, url, ['POST', 'PUT'].includes(metodo) ? {} : undefined, { Cookie: A.u ? 'sid=qualquer' : '' });
        assert.equal(r.status, 401, `${rota} deveria exigir a sessão do Super ADM`);
      }
    }
  } finally { app.fechar(); adm.fechar(); }
});

test('SESSÕES: a sessão do Super ADM não vale no app dos compradores e a do comprador não vale no Super ADM (todas as rotas)', async () => {
  const { app, adm, A, superAdm } = await cenario();
  try {
    // respostas do app SEM cookie × COM o cookie do Super ADM: têm de ser idênticas (o cookie não é reconhecido)
    const anonimo = async (metodo, url, extra = {}) => fetch(app.base + url, { method: metodo, headers: { 'Content-Type': 'application/json', Origin: ORIGEM, ...extra }, body: ['POST', 'PUT'].includes(metodo) ? '{}' : undefined });
    for (const rota of enumerarRotas(app.app)) {
      const [metodo, caminho] = rota.split(' ');
      const url = comId(caminho, A.cliente.id);
      const sem = await anonimo(metodo, url);
      const com = await anonimo(metodo, url, { Cookie: superAdm.cookie() });
      assert.equal(com.status, sem.status, `${rota}: o cookie do Super ADM mudou a resposta do app (${sem.status} → ${com.status})`);
    }
    // sessão de comprador no Super ADM
    const cookieA = (await (async () => { const r = await fetch(`${app.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: SEGREDOS_A.email, senha: '12345678' }) }); return (r.headers.get('set-cookie') ?? '').split(';')[0]; })());
    assert.match(cookieA, /^sid=/);
    const c = adm.novoCliente(); c.definirCookie(cookieA);
    for (const [m, p] of [['GET', '/api/adm/contas'], ['GET', '/api/adm/conta'], ['GET', '/api/adm/sessoes'], ['GET', '/api/adm/eventos'], ['POST', '/api/adm/meu-ambiente']]) {
      assert.equal((await c(m, p, m === 'POST' ? {} : undefined)).status, 401, `${m} ${p}`);
    }
  } finally { app.fechar(); adm.fechar(); }
});

test('DADOS: nenhuma resposta nem byte do Super ADM contém cliente, telefone, plano ou e-mail de comprador', async () => {
  const { app, adm, superAdm } = await cenario();
  try {
    const respostas = [];
    for (const caminho of ['/api/adm/contas', '/api/adm/conta', '/api/adm/sessoes', '/api/adm/eventos?limite=500', '/api/adm/saude', '/api/adm/sessao']) {
      const r = await superAdm('GET', caminho);
      assert.equal(r.status, 200, caminho);
      respostas.push(JSON.stringify(r.corpo));
    }
    const todas = respostas.join('\n');
    const proibidos = [...Object.values(SEGREDOS_A), ...Object.values(SEGREDOS_B), '5511911110001', '5511922220002', '12345678'];
    for (const p of proibidos) assert.ok(!todas.includes(p), `resposta do Super ADM contém "${p}"`);
    // a conta aparece só com o NOME do comprador (assinatura) e números
    const contas = JSON.parse(respostas[0]).contas;
    assert.equal(contas.length, 2);
    assert.deepEqual(contas.map((c) => c.clientesEmUso), [1, 1]);

    // e o conteúdo inteiro dos bancos que o Super ADM abre (plataforma.db + adm.db)
    const bancos = `${textoDe(app.plataforma)}\n${textoDe(adm.adm)}`;
    for (const p of proibidos) assert.ok(!bancos.includes(p), `os bancos do Super ADM contêm "${p}"`);
  } finally { app.fechar(); adm.fechar(); }
});

test('DUAS CONTAS: A nunca alcança dados de B por nenhuma rota com :id (404) e o banco fica INALTERADO', async () => {
  const { app, adm, A, B } = await cenario();
  try {
    const recursoDe = (caminho, dono) => (caminho.startsWith('/api/templates') ? dono.templateId : caminho.startsWith('/api/contratacoes') ? dono.contratacaoId : caminho.startsWith('/api/clientes') ? dono.cliente.id : caminho.startsWith('/api/produtos') ? dono.produto.id : caminho.startsWith('/api/despesas') ? dono.despesaId : dono.operadorId);
    const corpos = {
      PUT: (caminho, meu) => (caminho.startsWith('/api/clientes') ? { nome: 'Invasor', produtoId: meu.produto.id } : { nome: 'Invasor', valorCentavos: 100, diasValidade: 5 }),
      POST: (caminho, meu) => (caminho.startsWith('/api/contratacoes') ? { versao: meu.contratacaoVersao } : caminho.endsWith('/contratacoes') ? { nomeServico: 'Invasor', valorCentavos: 100, inicio: '2026-11-01', modalidade: 'UNICA' } : { vencimentoAtual: '2026-01-01' }), // formato válido: o dono é checado depois da forma, então 404 prova que o recurso é alheio
      PATCH: (_caminho, meu) => ({ versao: meu.contratacaoVersao, escopo: 'FUTURAS', valorCentavos: 1 }),
    };
    const rotas = enumerarRotas(app.app).filter((r) => r.includes(':id'));
    assert.ok(rotas.length >= 7, `achei só ${rotas.length} rotas com :id`);

    for (const [atacante, vitima] of [[A, B], [B, A]]) {
      const antes = dumpDe(app.db);
      for (const rota of rotas) {
        const [metodo, caminho] = rota.split(' ');
        const alvo = recursoDe(caminho, vitima);
        if (alvo === null) continue; // a vítima não tem esse tipo de recurso (A não tem operador)
        const r = await atacante.u(metodo, comId(caminho, alvo), (corpos[metodo] ?? (() => undefined))(caminho, atacante));
        assert.equal(r.status, 404, `${rota} com recurso alheio devolveu ${r.status}`);
      }
      assert.equal(dumpDe(app.db), antes, 'uma requisição com recurso alheio alterou o banco privado');
    }
    // sanidade: os recursos de B continuam lá
    assert.equal(app.db.prepare("SELECT count(*) AS n FROM clientes WHERE excluido_em IS NULL").get().n, 2);
    assert.ok(B.cliente.id && A.cliente.id);
  } finally { app.fechar(); adm.fechar(); }
});

test('SUPER ADM não altera o banco privado nem as contas de compradores por nenhuma rota dele (exceto a situação da conta, auditada)', async () => {
  const { app, adm, superAdm } = await cenario();
  try {
    const antesPrivado = dumpDe(app.db);
    for (const rota of enumerarRotas(adm.app)) {
      const [metodo, caminho] = rota.split(' ');
      if (metodo === 'GET') { await superAdm(metodo, comId(caminho, 1)); continue; }
      if (/logout|nao-fui-eu|recuperar|encerrar-todas|chaves\/regenerar|2fa|\/conta\/(senha|usuario|email)/.test(caminho)) continue; // mexem só no adm.db e derrubariam a sessão do teste
      await superAdm(metodo, comId(caminho, 1), { para: 'DESATIVADO', motivo: 'sem confirmação' });
    }
    assert.equal(dumpDe(app.db), antesPrivado, 'o privado.db mudou por ação do Super ADM');
    assert.equal(app.plataforma.prepare("SELECT count(*) AS n FROM contas WHERE status <> 'ATIVO'").get().n, 0, 'sem senha+2FA nenhuma conta muda');
    assert.equal(SENHA.length > 0, true);
  } finally { app.fechar(); adm.fechar(); }
});
