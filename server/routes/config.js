import express from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { exigirPermissao } from '../permissoes.js';
import { sanitizarImagem } from '../lib/imagem.js';
import { normalizarContato } from '../lib/contato.js';
import { SENHA_MAX_BYTES } from '../lib/conta.js';
import { FORMATOS_DATA, FUSOS, lerConfig, novoTokenWebhook } from '../lib/config-conta.js';

// Configurações da empresa (só o admin). Nada secreto sai daqui: credenciais ficam no cofre e só aparece "configurada sim/não".
// Atualização parcial: o que não vem não muda; null limpa. Campos desconhecidos são ignorados (nunca gravados).
const COLUNA_IMAGEM = { 'logo-claro': 'logo_claro_id', 'logo-escuro': 'logo_escuro_id', favicon: 'favicon_id' };
const PIX = /^[\w.@+-]{3,77}$/;
const ehObjeto = (c) => c !== null && typeof c === 'object' && !Array.isArray(c);

export function rotasConfig(db, sessoes, { cofre, appUrl = 'http://localhost:5173', limitadores, automaticoDisponivel = false } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('config:gerenciar'));

  const hashDe = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?');
  const lerArquivo = db.prepare('SELECT mime, bytes FROM arquivos WHERE id = ? AND owner_id = ?');
  const inserirArquivo = db.prepare('INSERT INTO arquivos (id, owner_id, mime, bytes, largura, altura) VALUES (?, ?, ?, ?, ?, ?)');
  const apagarArquivo = db.prepare('DELETE FROM arquivos WHERE id = ? AND owner_id = ?');
  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const paraApi = (c, dono) => {
    const cofreStatus = cofre ? cofre.status(dono) : [];
    const ligado = (tipo) => cofreStatus.find((x) => x.tipo === tipo)?.configurado === true;
    const credencial = ligado('pagamento_token');
    return {
      empresa: { nome: c.nome_empresa, whatsapp: c.whatsapp_empresa, fuso: c.fuso },
      formatoData: c.formato_data,
      pagamento: {
        metodo: c.metodo_pagamento,
        chavePix: c.chave_pix,
        // automático precisa da credencial do banco; manual precisa da chave Pix para o cliente pagar
        // O5: o modo automático só fica pronto quando existe a integração com o banco (adaptador) E a credencial guardada
        automaticoDisponivel,
        pronto: c.metodo_pagamento === 'AUTOMATICO' ? credencial && automaticoDisponivel : c.chave_pix !== null,
        webhookUrl: `${appUrl.replace(/\/$/, '')}/api/webhooks/pagamento/${c.webhook_token}`,
      },
      logos: { claro: c.logo_claro_id !== null, escuro: c.logo_escuro_id !== null, favicon: c.favicon_id !== null },
      integracoes: { pagamento: { credencial, segredoWebhook: ligado('pagamento_segredo_webhook') }, evolution: { chave: ligado('evolution_chave') } },
      opcoes: { formatosData: FORMATOS_DATA, fusos: FUSOS },
    };
  };

  async function confirmarSenha(req, res, next) {
    if (req.usuario.origem === 'ponte') return next(); // a sessão da ponte já passou por senha + 2FA
    const senha = req.body?.senhaAtual;
    if (senha === undefined) return res.status(400).json({ erro: 'Informe a sua senha atual para confirmar.' });
    const hash = hashDe.get(req.usuario.id)?.senha_hash;
    const ok = typeof senha === 'string' && senha.length > 0 && Buffer.byteLength(senha, 'utf8') <= SENHA_MAX_BYTES && hash && await bcrypt.compare(senha, hash);
    if (!ok) return res.status(403).json({ erro: 'Confirme com a sua senha atual.' });
    return next();
  }

  router.get('/', (req, res) => res.json(paraApi(lerConfig(db, req.usuario.contaId), req.usuario.contaId)));

  router.put('/', (req, res) => {
    if (!ehObjeto(req.body)) return res.status(400).json({ erro: 'Envie os dados da configuração.' });
    const dono = req.usuario.contaId;
    const b = req.body;
    const colunas = {};

    if (b.nomeEmpresa !== undefined) {
      if (b.nomeEmpresa === null) colunas.nome_empresa = null;
      else if (typeof b.nomeEmpresa === 'string' && b.nomeEmpresa.trim().length >= 1 && b.nomeEmpresa.trim().length <= 80) colunas.nome_empresa = b.nomeEmpresa.trim();
      else return res.status(400).json({ erro: 'O nome da empresa deve ter de 1 a 80 caracteres.' });
    }
    if (b.whatsapp !== undefined) {
      const r = normalizarContato(b.whatsapp);
      if (r.erro || (r.valor !== null && !r.valor.startsWith('+'))) return res.status(400).json({ erro: 'Informe um WhatsApp (telefone) válido, com DDD.' });
      colunas.whatsapp_empresa = r.valor;
    }
    if (b.formatoData !== undefined) {
      if (!FORMATOS_DATA.includes(b.formatoData)) return res.status(400).json({ erro: 'Formato de data inválido.' });
      colunas.formato_data = b.formatoData;
    }
    if (b.fuso !== undefined) {
      if (!FUSOS.includes(b.fuso)) return res.status(400).json({ erro: 'Fuso horário inválido.' });
      colunas.fuso = b.fuso;
    }
    if (b.metodoPagamento !== undefined) {
      if (b.metodoPagamento !== 'AUTOMATICO' && b.metodoPagamento !== 'MANUAL') return res.status(400).json({ erro: 'Método de pagamento inválido.' });
      colunas.metodo_pagamento = b.metodoPagamento;
    }
    if (b.chavePix !== undefined) {
      if (b.chavePix === null || b.chavePix === '') colunas.chave_pix = null;
      else if (typeof b.chavePix === 'string' && PIX.test(b.chavePix.trim())) colunas.chave_pix = b.chavePix.trim();
      else return res.status(400).json({ erro: 'Chave Pix inválida (3 a 77 caracteres: letras, números e . @ + - _).' });
    }
    const nomes = Object.keys(colunas);
    if (nomes.length === 0) return res.status(400).json({ erro: 'Informe o que alterar.' });

    lerConfig(db, dono);
    db.prepare(`UPDATE config_conta SET ${nomes.map((n) => `${n} = ?`).join(', ')}, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?`).run(...Object.values(colunas), dono);
    return res.json(paraApi(lerConfig(db, dono), dono));
  });

  // Trocar o token invalida a URL antiga (o banco precisa ser reconfigurado): pede a senha.
  router.post('/webhook/regenerar', ...(limitadores?.alterar ? [limitadores.alterar] : []), confirmarSenha, (req, res) => {
    const dono = req.usuario.contaId;
    lerConfig(db, dono);
    db.prepare('UPDATE config_conta SET webhook_token = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(novoTokenWebhook(), dono);
    return res.json(paraApi(lerConfig(db, dono), dono));
  });

  // ---------- imagens (logo claro/escuro, favicon): mesmo upload seguro do plano, nunca por URL pública ----------
  router.param('tipo', (req, res, next, tipo) => {
    if (!Object.hasOwn(COLUNA_IMAGEM, tipo)) return res.status(404).json({ erro: 'Imagem não encontrada.' });
    req.coluna = COLUNA_IMAGEM[tipo];
    return next();
  });
  const corpoCru = express.raw({ type: () => true, limit: '600kb' });

  router.put('/imagem/:tipo', corpoCru, (req, res) => {
    const dono = req.usuario.contaId;
    let img;
    try { img = sanitizarImagem(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)); } catch (e) {
      return res.status(400).json({ erro: e.publico ? e.message : 'Imagem inválida ou corrompida.' });
    }
    lerConfig(db, dono);
    transacao(() => {
      const antiga = db.prepare(`SELECT ${req.coluna} AS id FROM config_conta WHERE owner_id = ?`).get(dono)?.id;
      const id = crypto.randomBytes(16).toString('hex');
      inserirArquivo.run(id, dono, img.mime, img.bytes, img.largura, img.altura);
      db.prepare(`UPDATE config_conta SET ${req.coluna} = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?`).run(id, dono);
      if (antiga) apagarArquivo.run(antiga, dono);
    });
    return res.status(204).end();
  });

  router.get('/imagem/:tipo', (req, res) => {
    const dono = req.usuario.contaId;
    const id = db.prepare(`SELECT ${req.coluna} AS id FROM config_conta WHERE owner_id = ?`).get(dono)?.id;
    const arq = id ? lerArquivo.get(id, dono) : null;
    if (!arq) return res.status(404).json({ erro: 'Imagem não configurada.' });
    res.set({ 'Content-Type': arq.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline; filename="imagem"' });
    return res.send(Buffer.from(arq.bytes));
  });

  router.delete('/imagem/:tipo', (req, res) => {
    const dono = req.usuario.contaId;
    const id = db.prepare(`SELECT ${req.coluna} AS id FROM config_conta WHERE owner_id = ?`).get(dono)?.id;
    if (id) transacao(() => {
      db.prepare(`UPDATE config_conta SET ${req.coluna} = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?`).run(dono);
      apagarArquivo.run(id, dono);
    });
    return res.status(204).end();
  });

  return router;
}
