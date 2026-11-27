import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { lerConexao } from '../lib/whatsapp/conexao.js';
import { JANELA, criarRegua, lerBatimento } from '../services/regua.js';

// Automação (régua) da empresa. Só o admin. "Simular" mostra o que seria enviado SEM enviar nem mudar nada; "Executar" roda a
// régua agora SÓ para esta empresa, com as mesmas guardas do worker. O status vem do batimento do worker (uma linha global).
const ATIVA_ATE_MS = 3 * 60 * 1000; // sem batimento há mais que isso = parada

export function rotasAutomacao(db, sessoes, { provedores, cripto, limitadores, relogio = () => new Date(), appUrl }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('automacao:gerenciar'));
  const regua = criarRegua(db, { provedores, cripto, relogio, appUrl });
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];
  const enviadasHoje = db.prepare("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND tipo IN ('AVISO', 'CONFIRMACAO') AND estado = 'ENVIADA' AND enviada_em >= ?");
  const falhasHoje = db.prepare("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND tipo IN ('AVISO', 'CONFIRMACAO') AND estado = 'FALHOU' AND criada_em >= ?");

  router.get('/', (req, res) => {
    const dono = req.usuario.contaId;
    const agora = relogio();
    const b = lerBatimento(db);
    const idade = b ? agora.getTime() - new Date(b.em).getTime() : null;
    const desde = new Date(agora.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const c = lerConexao(db, dono);
    return res.json({
      ativa: idade !== null && idade <= ATIVA_ATE_MS,
      ultimaVerificacao: b?.em ?? null,
      segundosDesdeVerificacao: idade === null ? null : Math.max(0, Math.round(idade / 1000)),
      ciclos: b?.ciclos ?? 0,
      ultimoErro: b?.ultimo_erro ?? null,
      janela: JANELA,
      whatsapp: { ligado: c.ligado === 1, conectado: c.estado === 'CONECTADO' },
      ultimas24h: { enviadas: enviadasHoje.get(dono, desde).n, falhas: falhasHoje.get(dono, desde).n },
    });
  });

  const paraApi = (r, dono) => ({
    cobrancasACriar: r.cobrancasACriar ?? undefined,
    ativadas: r.ativadas, geradas: r.geradas, sincronizadas: r.sincronizadas,
    ...r.porDono[dono] ?? { planejadas: [], enviadas: [], falhas: 0, bloqueadas: {}, bloqueioGeral: null },
  });

  router.post('/simular', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    return res.json(paraApi(await regua.executar({ dono, enviar: false }), dono));
  });

  router.post('/executar', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    return res.json(paraApi(await regua.executar({ dono, enviar: true }), dono));
  });

  return router;
}
