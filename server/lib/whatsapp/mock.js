import crypto from 'node:crypto';
import { validarProvedor } from './provider.js';

// Provedor de TESTE: nenhuma mensagem real sai. O que seria enviado vai para a "caixa de simulação" da empresa.
const QR_VALIDADE_MS = 60_000;
const SIMULACAO_MAX = 200;

export function criarMockProvider({ db, relogio = () => new Date(), riscoBanimento = false } = {}) {
  const pendentes = new Map(); // dono → { qr, expira }   (só memória: o QR nunca é gravado nem logado)
  const inserir = db.prepare('INSERT INTO whatsapp_simulacao (owner_id, tipo, para, texto, com_imagem, criada_em, cliente_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const podar = db.prepare('DELETE FROM whatsapp_simulacao WHERE owner_id = ? AND id NOT IN (SELECT id FROM whatsapp_simulacao WHERE owner_id = ? ORDER BY id DESC LIMIT ?)');

  return validarProvedor({
    id: 'MOCK',
    rotulo: 'Simulação (nenhuma mensagem real é enviada)',
    riscoBanimento,
    simulavel: true,

    iniciarPareamento(dono) {
      const qr = `SIMULACAO-${crypto.randomBytes(12).toString('hex')}`;
      const expiraEm = new Date(relogio().getTime() + QR_VALIDADE_MS);
      pendentes.set(dono, { qr, expira: expiraEm.getTime() });
      return { qr, expiraEm: expiraEm.toISOString() };
    },

    // Devolve true se o QR é o vigente DAQUELA empresa e ainda não expirou. Uso único: depois de lido, some.
    confirmarPareamento(dono, qr) {
      const p = pendentes.get(dono);
      if (!p || p.expira < relogio().getTime()) { pendentes.delete(dono); return { expirado: true }; }
      if (typeof qr !== 'string') return null;
      const a = Buffer.from(p.qr);
      const b = Buffer.from(qr);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      pendentes.delete(dono);
      return { ok: true };
    },

    enviarTexto({ dono, tipo, para, texto, comImagem = false, clienteId = null }) {
      const info = inserir.run(dono, tipo, para, texto, comImagem ? 1 : 0, relogio().toISOString(), clienteId);
      podar.run(dono, dono, SIMULACAO_MAX);
      return { ok: true, id: Number(info.lastInsertRowid) };
    },
  });
}
