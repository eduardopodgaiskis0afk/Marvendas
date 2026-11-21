import express from 'express';
import bcrypt from 'bcryptjs';
import { exigirPermissao } from '../permissoes.js';
import { TIPOS } from '../lib/cofre.js';
import { SENHA_MAX_BYTES } from '../lib/conta.js';

// Cofre de credenciais do comprador. WRITE-ONLY: nenhuma resposta traz o segredo (nem pedaço dele).
// Gravar/revogar exige a senha atual (roubo de sessão não troca a chave de pagamento); a sessão da ponte do
// Super ADM já passou por senha, então não pede de novo. O dono vem da sessão, nunca do corpo.
export function rotasCofre(db, sessoes, { cofre, testadores = {}, limitadores, aoMudarCofre = () => {}, logger }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('cofre:gerenciar'));
  const hashDe = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?');

  router.param('tipo', (req, res, next, tipo) => {
    if (!TIPOS.includes(tipo)) return res.status(404).json({ erro: 'Credencial não encontrada.' });
    return next();
  });

  async function confirmarSenha(req, res, next) {
    if (req.usuario.origem === 'ponte') return next();
    const senha = req.body?.senhaAtual;
    const hash = hashDe.get(req.usuario.id)?.senha_hash;
    const ok = typeof senha === 'string' && senha.length > 0 && Buffer.byteLength(senha, 'utf8') <= SENHA_MAX_BYTES && hash && await bcrypt.compare(senha, hash);
    if (!ok) return res.status(403).json({ erro: 'Confirme com a sua senha atual.' });
    return next();
  }

  router.get('/', (req, res) => res.json(cofre.status(req.usuario.contaId)));

  router.put('/:tipo', limitadores.alterar, confirmarSenha, (req, res) => {
    try {
      cofre.definir(req.usuario.contaId, req.params.tipo, req.body?.segredo, req.usuario.id);
    } catch (e) {
      return res.status(400).json({ erro: /Credencial|Tipo/.test(e.message) ? e.message : 'Não foi possível guardar a credencial.' });
    }
    aoMudarCofre(req.usuario.contaId, req.params.tipo, true);
    return res.json({ ok: true });
  });

  router.delete('/:tipo', limitadores.alterar, confirmarSenha, (req, res) => {
    cofre.revogar(req.usuario.contaId, req.params.tipo, req.usuario.id);
    aoMudarCofre(req.usuario.contaId, req.params.tipo, false);
    return res.json({ ok: true });
  });

  router.post('/:tipo/testar', limitadores.alterar, async (req, res) => {
    const { contaId, id } = req.usuario;
    const { tipo } = req.params;
    const testador = testadores[tipo];
    const st = cofre.status(contaId).find((x) => x.tipo === tipo);
    if (!st.configurado) return res.status(409).json({ erro: 'Configure a credencial antes de testar.' });
    if (!testador) return res.status(409).json({ erro: 'Ainda não há teste disponível para esta credencial.' });
    let ok = false;
    try {
      const r = await cofre.usar(contaId, tipo, (segredo) => testador(segredo));
      ok = r?.ok === true;
    } catch (e) {
      logger?.warn('cofre_teste_falhou', { tipo, erro: e.message });
    }
    cofre.registrarTeste(contaId, tipo, ok, id);
    return res.json({ ok });
  });

  return router;
}
