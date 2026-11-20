import { anonimizarExcluidosAntigos } from '../lib/protecao-dados.js';
import { reconciliar } from '../lib/plataforma.js';

// Tarefas periódicas do worker. Cada uma só registra NÚMEROS no log (nunca dado de comprador).
export function criarJobs({ privado, plataforma, logger, relogio = () => new Date(), retencaoDias = 30 }) {
  const reconciliarAgora = () => {
    const r = reconciliar(plataforma, privado, relogio());
    if (r.contasCriadas || r.usosCorrigidos) logger.info('reconciliacao', { contasCriadas: r.contasCriadas, usosCorrigidos: r.usosCorrigidos });
    if (r.contasSemAdmin.length) logger.warn('contas_orfas', { total: r.contasSemAdmin.length });
    return r;
  };

  // Política de retenção (docs/privacidade.md): cliente excluído é anonimizado após `retencaoDias`
  const retencaoAgora = () => {
    const n = anonimizarExcluidosAntigos(privado, { dias: retencaoDias, agora: relogio() });
    if (n) logger.info('retencao_anonimizacao', { clientes: n, dias: retencaoDias });
    return n;
  };

  let timers = [];
  return {
    reconciliarAgora,
    retencaoAgora,
    // `manterVivo`: o worker precisa continuar rodando; em testes os timers não seguram o processo.
    iniciar({ reconciliacaoMs = 10 * 60 * 1000, retencaoMs = 24 * 60 * 60 * 1000, manterVivo = false } = {}) {
      reconciliarAgora();
      retencaoAgora();
      timers = [setInterval(reconciliarAgora, reconciliacaoMs), setInterval(retencaoAgora, retencaoMs)];
      if (!manterVivo) timers.forEach((t) => t.unref());
    },
    parar() { timers.forEach(clearInterval); timers = []; },
  };
}
