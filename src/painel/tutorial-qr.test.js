import test from 'node:test';
import assert from 'node:assert/strict';
import { ETAPAS_QR, TITULO_AVISO, TEXTO_CONFIRMACAO, MENSAGEM_QUEDA, estadoDaConexaoQr, tipoDeErro } from './tutorial-qr.js';

test('são 7 etapas, na ordem pedida, cada uma com texto', () => {
  assert.deepEqual(ETAPAS_QR.map((e) => e.titulo), [
    'Entenda o método', 'Preparar o WhatsApp', 'Solicitar o QR Code', 'Escanear o QR Code', 'Verificar conexão', 'Testar envio', 'Reconectar em caso de desconexão',
  ]);
  ETAPAS_QR.forEach((e, i) => { assert.equal(e.numero, i + 1); assert.ok(e.paragrafos.length >= 1 && e.paragrafos.every((p) => p.length > 20), e.titulo); });
});

test('o tutorial diz que a conexão é alternativa e NÃO oficial, que o QR pode expirar e não promete nada que não pode', () => {
  const t = JSON.stringify(ETAPAS_QR).toLowerCase();
  assert.match(t, /alternativ/);
  assert.match(t, /expir/);
  assert.match(t, /qr code real|real/);
  for (const proibido of ['100% seguro', 'nunca será bloqueado', 'totalmente seguro', 'garantido', 'sem risco']) assert.ok(!t.includes(proibido), proibido);
  // não inventa menus: manda procurar pela opção e conferir a ajuda oficial
  assert.match(t, /ajuda oficial|conforme a vers[ãa]o/);
});

test('textos do aviso obrigatório e da queda seguem o pedido', () => {
  assert.equal(TITULO_AVISO, 'ATENÇÃO — CONEXÃO ALTERNATIVA DO WHATSAPP');
  assert.equal(TEXTO_CONFIRMACAO, 'Li, compreendi e estou ciente das características, limitações e riscos da conexão alternativa por QR Code.');
  assert.equal(MENSAGEM_QUEDA.titulo, 'Seu WhatsApp foi desconectado.');
  assert.match(MENSAGEM_QUEDA.texto, /alterações na sessão, problemas de comunicação ou outros fatores/);
  assert.match(MENSAGEM_QUEDA.texto, /será necessário reconectar sua conta/);
});

test('estado da conexão: os 6 estados pedidos, decididos pelo estado REAL (nunca "conectado" se não está)', () => {
  const e = (extra) => estadoDaConexaoQr({ conectado: false, temQr: false, qrExpirou: false, erro: null, ...extra }).titulo;
  assert.equal(e({}), 'Desconectado');
  assert.equal(e({ temQr: true }), 'Aguardando conexão');
  assert.equal(e({ qrExpirou: true }), 'QR Code expirado');
  assert.equal(e({ conectado: true }), 'Conectado');
  assert.equal(e({ erro: 'falha' }), 'Falha na conexão');
  assert.equal(e({ erro: 'provedor' }), 'Erro do provedor');
  // prioridade: conectado de verdade vence QR antigo; erro vence "aguardando"
  assert.equal(e({ conectado: true, temQr: true, qrExpirou: true }), 'Conectado');
  assert.equal(e({ temQr: true, erro: 'provedor' }), 'Erro do provedor');
  // só "Conectado" é sucesso
  for (const extra of [{}, { temQr: true }, { qrExpirou: true }, { erro: 'falha' }, { erro: 'provedor' }]) assert.notEqual(estadoDaConexaoQr({ conectado: false, temQr: false, qrExpirou: false, erro: null, ...extra }).tom, 'sucesso');
  assert.equal(estadoDaConexaoQr({ conectado: true }).tom, 'sucesso');
});

test('tipo do erro do servidor: 502/instabilidade = provedor; credencial/instância/configuração = falha', () => {
  assert.equal(tipoDeErro(502, undefined), 'provedor');
  assert.equal(tipoDeErro(409, 'EVOLUTION'), 'provedor');
  assert.equal(tipoDeErro(409, 'TEMPO'), 'provedor');
  for (const c of ['CHAVE', 'INSTANCIA', 'NAO_CONFIGURADO', 'SEM_CHAVE']) assert.equal(tipoDeErro(409, c), 'falha', c);
});
