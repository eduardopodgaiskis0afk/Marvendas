import { ESTADOS as ESTADOS_EVOLUTION } from './evolution-global.js';

// O7: estado da PLATAFORMA para o Super ADM (api-adm). Lê só o plataforma.db: batimento do worker, Evolution global, pausa geral e,
// por conta, metadados e números (situação, WhatsApp conectado sim/não, pagamento configurado sim/não, bloqueio, contadores de envio).
// Nunca: clientes, mensagens, números de telefone, credenciais ou textos.
export const WORKER_ATIVO_ATE_MS = 3 * 60 * 1000;
export const PUBLICACAO_VELHA_MS = 15 * 60 * 1000;

export function estadoDaPlataforma(plataforma, agora = new Date()) {
  const b = plataforma.prepare("SELECT em FROM sistema_batimento WHERE processo = 'worker'").get();
  const idade = b ? agora.getTime() - Date.parse(b.em) : null;
  const evo = plataforma.prepare('SELECT estado, verificada_em FROM evolution_global WHERE id = 1').get();
  const pausa = plataforma.prepare('SELECT motivo, pausada_em FROM whatsapp_pausa_global WHERE id = 1').get();
  const contas = plataforma.prepare(`
    SELECT c.id, c.nome, c.status, COALESCE(s.whatsapp_conectado, 0) AS wa, COALESCE(s.pagamento_configurado, 0) AS pg,
           (b.conta_id IS NOT NULL) AS bloqueada, e.enviadas_24h, e.falhas_24h, e.bloqueadas_24h, e.agendadas, e.atualizado_em
      FROM contas c
      LEFT JOIN status_servicos s ON s.conta_id = c.id
      LEFT JOIN whatsapp_bloqueios b ON b.conta_id = c.id
      LEFT JOIN envios_conta e ON e.conta_id = c.id
     ORDER BY c.nome COLLATE NOCASE, c.id`).all();
  const linhas = contas.map((c) => ({
    id: c.id, nome: c.nome, status: c.status,
    whatsappConectado: c.wa === 1, pagamentoConfigurado: c.pg === 1, whatsappBloqueado: c.bloqueada === 1,
    envios: c.atualizado_em ? { enviadas24h: c.enviadas_24h, falhas24h: c.falhas_24h, bloqueadas24h: c.bloqueadas_24h, agendadas: c.agendadas, atualizadoEm: c.atualizado_em } : null,
  }));
  const ativas = linhas.filter((c) => c.status === 'ATIVO' || c.status === 'TEMPORARIO');
  return {
    worker: { ativo: idade !== null && idade <= WORKER_ATIVO_ATE_MS, ultimoSinal: b?.em ?? null, segundosDesdeSinal: idade === null ? null : Math.max(0, Math.round(idade / 1000)) },
    evolution: evo ? { estado: evo.estado, rotulo: ESTADOS_EVOLUTION[evo.estado], verificadaEm: evo.verificada_em } : { estado: 'NAO_CONFIGURADO', rotulo: ESTADOS_EVOLUTION.NAO_CONFIGURADO, verificadaEm: null },
    pausaGlobal: pausa ? { motivo: pausa.motivo, em: pausa.pausada_em } : null,
    resumo: {
      contas: linhas.length,
      ativas: ativas.length,
      comWhatsapp: ativas.filter((c) => c.whatsappConectado).length,
      comPagamento: ativas.filter((c) => c.pagamentoConfigurado).length,
      bloqueadas: linhas.filter((c) => c.whatsappBloqueado).length,
      falhas24h: linhas.reduce((t, c) => t + (c.envios?.falhas24h ?? 0), 0),
      enviadas24h: linhas.reduce((t, c) => t + (c.envios?.enviadas24h ?? 0), 0),
    },
    contas: linhas,
  };
}
