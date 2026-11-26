import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { avaliarEnvio, cancelarFilaPendente, lerConexao } from '../lib/whatsapp/conexao.js';
import { RISCO_HASH, RISCO_TEXTO, RISCO_VERSAO, cienciaVigente } from '../lib/whatsapp/risco.js';
import { lerConfig } from '../lib/config-conta.js';
import { reiniciarRampa, retomar, saudeDaEmpresa } from '../lib/whatsapp/saude.js';
import { registrarRespostaRecebida } from '../lib/whatsapp/opt-out.js';

// Conexão de WhatsApp da empresa (só o admin). Tudo da empresa da sessão: o QR é gerado e conferido só para ela, nunca gravado.
// Interruptor: desligado ou desconectado = zero envios. Provedor com risco de banimento exige ciência registrada (versão + hash).
const MOTIVOS = {
  ASSINATURA_INATIVA: 'A assinatura desta conta não está ativa: nenhum envio é feito.',
  PAUSADO: 'O envio foi pausado automaticamente por muitas falhas. Veja a saúde e retome quando resolver.',
  DESLIGADO: 'O envio está desligado. Ligue o interruptor para enviar.',
  DESCONECTADO: 'O WhatsApp não está conectado. Conecte o número primeiro.',
  SEM_CIENCIA: 'Registre a ciência do aviso de risco antes de ligar o envio.',
  PROVEDOR_INDISPONIVEL: 'O provedor de WhatsApp desta conta não está disponível.',
};
const LISTA_MAX = 100;

export function rotasWhatsapp(db, sessoes, { provedores, cofre, cripto, limitadores, relogio = () => new Date() }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('whatsapp:gerenciar'));
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];

  const atualizar = db.prepare('UPDATE whatsapp_conexoes SET estado = ?, numero = ?, ligado = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const ligar = db.prepare('UPDATE whatsapp_conexoes SET ligado = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const registrarCiencia = db.prepare('UPDATE whatsapp_conexoes SET ciencia_versao = ?, ciencia_hash = ?, ciencia_usuario_id = ?, ciencia_em = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const simulacao = db.prepare('SELECT id, tipo, para, texto, com_imagem, criada_em FROM whatsapp_simulacao WHERE owner_id = ? ORDER BY id DESC LIMIT ?');
  const limparSimulacao = db.prepare('DELETE FROM whatsapp_simulacao WHERE owner_id = ?');

  const provedorDe = (c) => provedores[c.provedor];
  const paraApi = (dono) => {
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    const risco = p?.riscoBanimento === true;
    return {
      provedor: p ? { id: p.id, rotulo: p.rotulo, riscoBanimento: risco, simulavel: p.simulavel === true } : { id: c.provedor, rotulo: c.provedor, riscoBanimento: false, simulavel: false, indisponivel: true },
      estado: c.estado,
      numero: c.numero,
      ligado: c.ligado === 1,
      risco: risco ? { versao: RISCO_VERSAO, texto: RISCO_TEXTO, hash: RISCO_HASH, cienciaVigente: cienciaVigente(c), cienciaEm: c.ciencia_em } : null,
      credencialEvolution: cofre ? cofre.status(dono).find((x) => x.tipo === 'evolution_chave')?.configurado === true : false,
    };
  };

  router.get('/', (req, res) => res.json(paraApi(req.usuario.contaId)));

  // Gera o QR (só na memória, só para esta empresa). Já conectado: desconecte antes de parear de novo.
  router.post('/parear', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    if (!p) return res.status(409).json({ erro: MOTIVOS.PROVEDOR_INDISPONIVEL });
    if (c.estado === 'CONECTADO') return res.status(409).json({ erro: 'O WhatsApp já está conectado. Desconecte para parear de novo.' });
    res.set('Cache-Control', 'no-store');
    return res.json(p.iniciarPareamento(dono));
  });

  // Só no provedor de teste: faz de conta que o celular leu o QR.
  router.post('/parear/simular-leitura', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    if (!p?.simulavel) return res.status(404).json({ erro: 'Não disponível neste provedor.' });
    const r = p.confirmarPareamento(dono, req.body?.qr);
    if (r === null) return res.status(400).json({ erro: 'QR inválido.' });
    if (r.expirado) return res.status(409).json({ erro: 'O QR expirou. Gere outro.' });
    const numero = lerConfig(db, dono).whatsapp_empresa ?? '+5500000000000';
    atualizar.run('CONECTADO', numero, 0, dono); // conecta DESLIGADO: ligar é uma decisão separada
    return res.json(paraApi(dono));
  });

  router.post('/desconectar', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    lerConexao(db, dono);
    atualizar.run('DESCONECTADO', null, 0, dono);
    cancelarFilaPendente(db, dono);
    reiniciarRampa(db, dono); // outro número = rampa de novo desde o começo
    return res.json(paraApi(dono));
  });

  router.put('/interruptor', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const alvo = req.body?.ligado;
    if (typeof alvo !== 'boolean') return res.status(400).json({ erro: 'Informe se o envio fica ligado (sim ou não).' });
    const c = lerConexao(db, dono);
    if (alvo) {
      const p = provedorDe(c);
      if (!p) return res.status(409).json({ erro: MOTIVOS.PROVEDOR_INDISPONIVEL });
      if (c.estado !== 'CONECTADO') return res.status(409).json({ erro: MOTIVOS.DESCONECTADO });
      if (p.riscoBanimento && !cienciaVigente(c)) return res.status(409).json({ erro: MOTIVOS.SEM_CIENCIA, codigo: 'SEM_CIENCIA' });
    }
    ligar.run(alvo ? 1 : 0, dono);
    if (!alvo) cancelarFilaPendente(db, dono);
    return res.json(paraApi(dono));
  });

  // Aceite do aviso de risco: vale para ESTA versão e ESTE texto (hash). Texto desatualizado é recusado.
  router.post('/ciencia', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    if (!provedorDe(c)?.riscoBanimento) return res.status(409).json({ erro: 'Este provedor não exige ciência de risco.' });
    if (req.body?.versao !== RISCO_VERSAO || req.body?.hash !== RISCO_HASH) return res.status(400).json({ erro: 'O aviso mudou. Leia a versão atual antes de aceitar.' });
    registrarCiencia.run(RISCO_VERSAO, RISCO_HASH, req.usuario.id, relogio().toISOString(), dono);
    return res.json(paraApi(dono));
  });

  // Mensagem de teste: sempre para o WhatsApp DA EMPRESA (nunca um número informado na requisição).
  router.post('/teste', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const g = avaliarEnvio(db, provedores, dono);
    if (!g.ok) return res.status(409).json({ erro: MOTIVOS[g.motivo], codigo: g.motivo });
    const cfg = lerConfig(db, dono);
    if (!cfg.whatsapp_empresa) return res.status(409).json({ erro: 'Informe o WhatsApp da empresa em Configurações para receber o teste.' });
    const texto = `Teste de conexão enviado por ${cfg.nome_empresa ?? 'sua empresa'}. Se você recebeu esta mensagem, está tudo certo.`;
    const r = await g.provedor.enviarTexto({ dono, tipo: 'TESTE', para: cfg.whatsapp_empresa, texto });
    return res.json({ ok: r?.ok === true });
  });

  // Painel de saúde: enviadas, falhas, bloqueios, opt-outs, rampa e se a fila está pausada (disjuntor). Só números.
  router.get('/saude', (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedorDe(lerConexao(db, dono));
    return res.json(saudeDaEmpresa(db, dono, relogio(), p?.riscoBanimento === true));
  });

  // Retomar a fila depois de uma pausa automática: decisão do admin (nunca volta sozinha). A contagem do disjuntor recomeça daqui.
  router.post('/saude/retomar', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    if (!retomar(db, dono, relogio())) return res.status(409).json({ erro: 'A fila não está pausada.' });
    return res.json({ ok: true });
  });

  // Só no provedor de teste: faz de conta que um cliente respondeu (ex.: PARAR). No provedor real isto vem do webhook (T37).
  router.post('/simular-resposta', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedorDe(lerConexao(db, dono));
    if (p?.simulavel !== true) return res.status(409).json({ erro: 'Só disponível no modo de simulação.' });
    const r = registrarRespostaRecebida(db, cripto, { dono, de: req.body?.de, texto: req.body?.texto, agora: relogio() });
    return res.json(r);
  });

  router.get('/simulacao', (req, res) => {
    const q = req.query.limite;
    if (q !== undefined && !(typeof q === 'string' && /^\d{1,3}$/.test(q) && Number(q) >= 1 && Number(q) <= LISTA_MAX)) return res.status(400).json({ erro: `O limite deve ser de 1 a ${LISTA_MAX}.` });
    const linhas = simulacao.all(req.usuario.contaId, q === undefined ? 50 : Number(q));
    return res.json({ itens: linhas.map((l) => ({ id: l.id, tipo: l.tipo, para: l.para, texto: l.texto, comImagem: l.com_imagem === 1, criadaEm: l.criada_em })) });
  });

  router.delete('/simulacao', ...limite, (req, res) => res.json({ removidas: Number(limparSimulacao.run(req.usuario.contaId).changes) }));

  return router;
}
