import test from 'node:test';
import assert from 'node:assert/strict';
import { criarLogger, mascarar, mascararEmail, mascararTelefone, mascararNome, mascararTexto } from './lib/logger.js';

const capturar = (opcoes = {}) => {
  const linhas = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l), relogio: () => new Date('2026-11-20T12:00:00Z'), ...opcoes });
  return { logger, linhas, tudo: () => linhas.join('\n') };
};

test('mascara e-mail, telefone e nome', () => {
  assert.equal(mascararEmail('ana.silva@gmail.com'), 'a***@g***.com');
  assert.equal(mascararEmail('x@empresa.com.br'), 'x***@e***.com.br');
  assert.equal(mascararTelefone('+5511912345678'), '+5511*******78');
  assert.equal(mascararTelefone('(11) 91234-5678'), '1191*****78');
  assert.equal(mascararTelefone('123'), '***');
  assert.equal(mascararNome('Ana Maria Silva'), 'A*** M*** S***');
});

test('texto livre: e-mails, telefones e tokens somem; datas, ids e números curtos ficam', () => {
  const sujo = 'falha para ana@b.com tel +55 11 91234-5678 e (21) 2345-6789 sid=' + 'aB3_-xYz'.repeat(6);
  const limpo = mascararTexto(sujo);
  assert.doesNotMatch(limpo, /ana@b\.com|91234|2345-6789|aB3_-xYz/);
  assert.match(limpo, /\[token\]/);
  const seguro = 'cliente 42 vence 2026-11-20 em 3 dias, status 200, 15ms';
  assert.equal(mascararTexto(seguro), seguro);
});

test('objetos: pela NOME da chave (senha/token/cookie removidos; e-mail/telefone/nome mascarados), em qualquer profundidade', () => {
  const m = mascarar({
    email: 'ana@b.com', senha: 'senha-correta-1', cookie: 'sid=abc', authorization: 'Bearer xyz',
    contato: '+5511912345678', telefone: '11912345678', nome: 'Ana Silva', convite: 'convite-secreto-123',
    aninhado: { token: 't', lista: [{ senha: 'x', email: 'b@c.com' }] },
    clienteId: 7, ok: true, nada: null,
  });
  assert.equal(m.senha, '[removido]');
  assert.equal(m.cookie, '[removido]');
  assert.equal(m.authorization, '[removido]');
  assert.equal(m.convite, '[removido]');
  assert.equal(m.aninhado.token, '[removido]');
  assert.equal(m.aninhado.lista[0].senha, '[removido]');
  assert.equal(m.aninhado.lista[0].email, 'b***@c***.com');
  assert.equal(m.email, 'a***@b***.com');
  assert.equal(m.contato, '+5511*******78');
  assert.equal(m.nome, 'A*** S***');
  assert.deepEqual([m.clienteId, m.ok, m.nada], [7, true, null]);
});

test('Error: mensagem e pilha são mascaradas (mensagens de JSON.parse trazem pedaços do corpo!)', () => {
  const e = new SyntaxError('Unexpected token \'}\', "{"email":"ana@b.com","telefone":"+5511912345678","senha":"abc"}" is not valid JSON');
  const m = mascarar({ erro: e });
  const texto = JSON.stringify(m);
  assert.doesNotMatch(texto, /ana@b\.com|5511912345678/);
  assert.equal(m.erro.nome, 'SyntaxError');
});

test('o logger escreve 1 linha JSON com data, nível e mensagem; nada em claro nos campos nem na mensagem', () => {
  const { logger, linhas } = capturar();
  logger.warn('login falhou para ana@b.com', { email: 'ana@b.com', senha: 'senha-correta-1', ip: '1.2.3.4', usuario: 7 });
  assert.equal(linhas.length, 1);
  const o = JSON.parse(linhas[0]);
  assert.equal(o.t, '2026-11-20T12:00:00.000Z');
  assert.equal(o.nivel, 'warn');
  assert.equal(o.msg, 'login falhou para a***@b***.com');
  assert.equal(o.email, 'a***@b***.com');
  assert.equal(o.senha, '[removido]');
  assert.equal(o.usuario, 7);
  assert.doesNotMatch(linhas[0], /ana@b\.com|senha-correta-1/);
});

test('níveis: silencioso não escreve nada; erro não escreve info; debug escreve tudo', () => {
  const s = capturar({ nivel: 'silencioso' });
  s.logger.erro('x'); s.logger.info('y');
  assert.equal(s.linhas.length, 0);
  const e = capturar({ nivel: 'erro' });
  e.logger.erro('x'); e.logger.warn('w'); e.logger.info('y'); e.logger.debug('z');
  assert.equal(e.linhas.length, 1);
  const d = capturar({ nivel: 'debug' });
  d.logger.erro('x'); d.logger.warn('w'); d.logger.info('y'); d.logger.debug('z');
  assert.equal(d.linhas.length, 4);
});

test('log nunca lança: objeto circular, BigInt, valores estranhos', () => {
  const { logger, linhas } = capturar();
  const circular = { a: 1 }; circular.eu = circular;
  assert.doesNotThrow(() => logger.info('circular', { circular }));
  assert.doesNotThrow(() => logger.info('bigint', { n: 10n, f: () => 1, s: Symbol('x') }));
  assert.ok(linhas.length >= 2);
});

test('chaves com "hash", "sid", "chave" e "secret" também são removidas', () => {
  const m = mascarar({ senha_hash: 'x'.repeat(60), sid: 'abc', chaveMestra: 'k', clientSecret: 's', contato_hash: 'h' });
  for (const v of Object.values(m)) assert.equal(v, '[removido]');
});
