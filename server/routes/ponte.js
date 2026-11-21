import express from 'express';

// Entrada do Super ADM no PRÓPRIO ambiente (api-app). Único endpoint: troca um bilhete válido por uma sessão
// normal de comprador na conta de uso próprio. O destino vem do privado.db (ponte_config), nunca do bilhete.
const MSG = 'Bilhete inválido ou expirado.';
const GUARDA_USADOS_MS = 10 * 60 * 1000;

export function rotasPonte(db, sessoes, { ponte, limitadores, relogio = () => new Date(), logger }) {
  const router = express.Router();
  const gastar = db.prepare('INSERT INTO ponte_usados (jti, usado_em) VALUES (?, ?)');

  router.post('/entrar', limitadores.redefinir, (req, res) => {
    const b = ponte.verificar(req.body?.bilhete);
    if (!b) return res.status(401).json({ erro: MSG });

    const agora = relogio();
    // uso único: o mesmo bilhete reapresentado bate na chave primária
    try { gastar.run(b.jti, agora.toISOString()); } catch (e) {
      if (/UNIQUE|constraint/i.test(String(e?.message))) return res.status(401).json({ erro: MSG });
      throw e;
    }
    db.prepare('DELETE FROM ponte_usados WHERE usado_em < ?').run(new Date(agora.getTime() - GUARDA_USADOS_MS).toISOString());

    const cfg = db.prepare('SELECT conta_id FROM ponte_config WHERE id = 1').get();
    const u = cfg ? db.prepare("SELECT id, nome, email, papel FROM usuarios WHERE id = ? AND papel = 'admin'").get(cfg.conta_id) : undefined;
    if (!u) return res.status(409).json({ erro: 'Conta de uso próprio não definida neste servidor.' });

    sessoes.iniciar(res, u.id, false, { origem: 'ponte' }); // 2 h no máximo e 20 min sem uso (acompanha a do Super Admin)
    logger?.info('ponte_entrada', { conta: u.id });
    return res.json({ id: u.id, nome: u.nome, email: u.email, papel: u.papel });
  });

  return router;
}
