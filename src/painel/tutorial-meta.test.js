import test from 'node:test';
import assert from 'node:assert/strict';
import { ETAPAS_META, CAMPOS_META, LINKS_META, RESULTADO_VALIDACAO, etapasConcluidas } from './tutorial-meta.js';

const estado = (extra = {}) => ({
  provedor: { id: 'MOCK' }, estado: 'DESCONECTADO', ligado: false,
  meta: { phoneNumberId: null, wabaId: null, validadaEm: null, webhookConfigurado: false, ultimoEventoEm: null, credencialToken: false, credencialSegredoApp: false, disponivel: true },
  ...extra,
});

test('são 10 etapas, na ordem pedida, cada uma com texto', () => {
  assert.deepEqual(ETAPAS_META.map((e) => e.titulo), [
    'Entenda o que você precisa', 'Acessar a plataforma oficial', 'Criar ou configurar o aplicativo', 'Configurar a conta WhatsApp Business',
    'Obter os dados da integração', 'Inserir as informações no sistema', 'Configurar webhooks', 'Testar a conexão', 'Testar envio de mensagem', 'Ativar a integração',
  ]);
  ETAPAS_META.forEach((e, i) => { assert.equal(e.numero, i + 1); assert.ok(e.paragrafos.length >= 1 && e.paragrafos.every((p) => p.length > 20), e.titulo); });
});

test('só links OFICIAIS da Meta (developers.facebook.com): nada inventado', () => {
  const todos = [...Object.values(LINKS_META), ...ETAPAS_META.flatMap((e) => e.links ?? [])].map((l) => (typeof l === 'string' ? l : l.url));
  assert.ok(todos.length >= 2);
  for (const url of todos) assert.match(url, /^https:\/\/developers\.facebook\.com\//, url);
  assert.equal(LINKS_META.plataforma.url, 'https://developers.facebook.com/');
  // nenhum outro endereço escondido nos textos
  const texto = JSON.stringify(ETAPAS_META) + JSON.stringify(CAMPOS_META);
  for (const m of texto.match(/https?:\/\/[^\s"\\)]+/g) ?? []) assert.match(m, /^https:\/\/developers\.facebook\.com\//, m);
});

test('cada dado da integração explica o que é e ONDE obter; segredos são marcados como tal', () => {
  assert.deepEqual(CAMPOS_META.map((c) => c.id), ['token', 'phoneNumberId', 'wabaId', 'segredoApp', 'webhook']);
  for (const c of CAMPOS_META) { assert.ok(c.nome && c.descricao.length > 20 && c.ondeObter.length > 20, c.id); }
  assert.deepEqual(CAMPOS_META.filter((c) => c.segredo).map((c) => c.id), ['token', 'segredoApp']);
});

test('o tutorial não promete o que não pode: avisa da janela de 24 h, de modelos aprovados e de custos', () => {
  const t = JSON.stringify(ETAPAS_META).toLowerCase();
  assert.match(t, /24 horas/);
  assert.match(t, /modelo/);
  assert.match(t, /cobran[çc]a/);
  assert.match(t, /consentimento/);
  assert.match(t, /https/); // webhook precisa de endereço público
  for (const proibido of ['100% seguro', 'nunca será bloqueado', 'garantido']) assert.ok(!t.includes(proibido));
});

test('resultados da validação: todos os códigos têm título e tom; só VALIDADA é sucesso', () => {
  for (const codigo of ['VALIDADA', 'CREDENCIAL', 'CONFIGURACAO', 'COMUNICACAO', 'NAO_CONFIGURADO', 'SEM_TOKEN', 'OUTRO']) {
    const r = RESULTADO_VALIDACAO[codigo];
    assert.ok(r?.titulo && r?.tom, codigo);
    assert.equal(r.tom === 'sucesso', codigo === 'VALIDADA', codigo);
  }
});

test('progresso: marca como concluídas só as etapas que o estado REAL comprova', () => {
  assert.deepEqual(etapasConcluidas(estado()), []);
  const meio = estado({ meta: { phoneNumberId: '109876543210987', wabaId: null, validadaEm: null, webhookConfigurado: true, ultimoEventoEm: null, credencialToken: true, credencialSegredoApp: true, disponivel: true } });
  assert.deepEqual(etapasConcluidas(meio), [6, 7]);
  const validada = estado({ meta: { ...meio.meta, validadaEm: '2026-12-07T15:00:00Z' } });
  assert.deepEqual(etapasConcluidas(validada), [6, 7, 8]);
  const ativa = estado({ ...validada, provedor: { id: 'META_CLOUD' } });
  assert.deepEqual(etapasConcluidas(ativa), [6, 7, 8, 10]);
  // token sem número (ou o contrário) não conclui a etapa 6
  assert.deepEqual(etapasConcluidas(estado({ meta: { ...meio.meta, phoneNumberId: null, webhookConfigurado: false } })), []);
});
