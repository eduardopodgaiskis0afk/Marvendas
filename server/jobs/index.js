import { limparPedidos } from '../lib/checkout.js';
import { aplicarBloqueiosPendentes } from '../lib/whatsapp-bloqueio.js';
import { desligarWhatsapp } from '../lib/whatsapp/conexao.js';
import { limparRenovacoes } from '../lib/renovacao.js';
import { anonimizarExcluidosAntigos } from '../lib/protecao-dados.js';
import { reconciliar } from '../lib/plataforma.js';
import { registrarBatimento } from '../services/regua.js';
import { expirarTemporarias } from '../lib/contas.js';
import { sincronizarTodas } from '../lib/assinatura.js';
import { aplicarTrocasEmail, avisarTrocasPendentes } from '../lib/troca-email.js';
import { enviarConvitesPendentes } from '../lib/ativacao.js';

// Tarefas periódicas do worker. Cada uma só registra NÚMEROS no log (nunca dado de comprador).
// `regua` (opcional): { executar() } da régua de cobrança; roda a cada minuto e deixa um batimento para a tela mostrar "automação ativa".
export function criarJobs({ privado, plataforma, logger, relogio = () => new Date(), retencaoDias = 30, regua = null, evolutionGlobal = null, provedoresWhatsapp = null, mensagensAgendadas = null, publicarEstado = null, email = null, appUrl = 'http://localhost:5173' }) {
  const reconciliarAgora = () => {
    const r = reconciliar(plataforma, privado, relogio());
    if (r.contasCriadas || r.usosCorrigidos) logger.info('reconciliacao', { contasCriadas: r.contasCriadas, usosCorrigidos: r.usosCorrigidos });
    if (r.contasSemAdmin.length) logger.warn('contas_orfas', { total: r.contasSemAdmin.length });
    return r;
  };

  // Acesso temporário vencido vira DESATIVADO sozinho (nada é apagado) e a cópia local da assinatura acompanha a plataforma.
  const assinaturasAgora = () => {
    const expiradas = expirarTemporarias(plataforma, relogio());
    sincronizarTodas(privado, plataforma, relogio());
    if (expiradas) logger.info('acesso_temporario_expirou', { contas: expiradas });
    return expiradas;
  };

  // Pedidos de compra sem pagamento: expiram e, depois de uns dias, são apagados.
  const pedidosAgora = () => {
    const r = { ...limparPedidos(plataforma, relogio()), renovacoesExpiradas: limparRenovacoes(plataforma, relogio()) };
    if (r.expirados || r.apagados || r.renovacoesExpiradas) logger.info('pedidos_limpos', r);
    return r;
  };

  // Trocas de e-mail de login pedidas pelo Super ADM: o worker aplica (alcança o privado.db) e avisa o e-mail antigo e o novo.
  const trocasEmailAgora = async () => {
    if (!email) return { aplicadas: 0, falhas: 0 };
    await avisarTrocasPendentes({ privado, plataforma, email, appUrl, agora: relogio(), logger }); // 1) avisa o e-mail ANTIGO (com link de cancelamento)
    const r = await aplicarTrocasEmail({ privado, plataforma, email, agora: relogio(), logger });   // 2) aplica só após a carência
    if (r.aplicadas || r.falhas) logger.info('trocas_email', r);
    return r;
  };

  // Convites de ativação pedidos pelo Super ADM: o token real nasce AQUI e vai direto ao e-mail do comprador.
  const convitesAgora = async () => {
    if (!email) return { enviados: 0, falhas: 0 };
    const r = await enviarConvitesPendentes({ plataforma, email, appUrl, agora: relogio(), logger });
    if (r.enviados || r.falhas) logger.info('convites_enviados', r);
    return r;
  };

  // Política de retenção (docs/privacidade.md): cliente excluído é anonimizado após `retencaoDias`
  const retencaoAgora = () => {
    const n = anonimizarExcluidosAntigos(privado, { dias: retencaoDias, agora: relogio() });
    if (n) logger.info('retencao_anonimizacao', { clientes: n, dias: retencaoDias });
    return n;
  };

  // Uma passada da régua. Nunca derruba o worker: erro vira registro (sem dado de cliente) e o batimento segue.
  let rodando = false;
  const reguaAgora = async () => {
    if (!regua || rodando) return null;
    rodando = true;
    const inicio = Date.now();
    let relatorio = null;
    let erro = null;
    try {
      relatorio = await regua.executar();
      const enviadas = Object.values(relatorio.porDono).reduce((t, d) => t + d.enviadas.length, 0);
      const falhas = Object.values(relatorio.porDono).reduce((t, d) => t + d.falhas, 0);
      if (enviadas || falhas || relatorio.geradas || relatorio.ativadas) logger.info('regua', { enviadas, falhas, cobrancasGeradas: relatorio.geradas, servicosAtivados: relatorio.ativadas });
    } catch (e) {
      erro = e.message ?? 'erro';
      logger.erro('regua_falhou', { erro: e });
    } finally {
      try { registrarBatimento(privado, { agora: relogio(), duracaoMs: Date.now() - inicio, erro }); } catch (e) { logger.erro('batimento_falhou', { erro: e }); }
      rodando = false;
    }
    return relatorio;
  };

  // O3: conta bloqueada pelo Super ADM → desliga envios, cancela a fila e desconecta o número (uma vez por bloqueio).
  let aplicando = false;
  const bloqueiosAgora = async () => {
    if (!provedoresWhatsapp || aplicando) return 0;
    aplicando = true;
    try {
      const n = await aplicarBloqueiosPendentes(plataforma, (dono) => desligarWhatsapp(privado, provedoresWhatsapp, dono), relogio());
      if (n) logger.info('whatsapp_bloqueios_aplicados', { contas: n });
      return n;
    } finally { aplicando = false; }
  };

  // O6: envios manuais agendados que chegaram na hora
  const agendadasAgora = async () => {
    if (!mensagensAgendadas) return null;
    const r = await mensagensAgendadas.processarAgendadas();
    if (r.enviadas || r.falhas || r.bloqueadas || r.canceladas) logger.info('mensagens_agendadas', r);
    return r;
  };

  // O7: batimento do worker + metadados por conta para o Super ADM (sim/não e números)
  const estadoAgora = () => (publicarEstado ? publicarEstado(relogio()) : null);

  let timers = [];
  // Verificação REAL da Evolution global, só quando o Super ADM pediu. Loga só o estado resultante (nunca endereço nem chave).
  const evolutionGlobalAgora = async () => {
    if (!evolutionGlobal) return null;
    const r = await evolutionGlobal.verificarPendente();
    if (r) logger.info('evolution_global_verificada', { estado: r.estado });
    return r;
  };

  return {
    reconciliarAgora,
    retencaoAgora,
    assinaturasAgora,
    pedidosAgora,
    trocasEmailAgora,
    convitesAgora,
    reguaAgora,
    evolutionGlobalAgora,
    bloqueiosAgora,
    agendadasAgora,
    estadoAgora,
    // `manterVivo`: o worker precisa continuar rodando; em testes os timers não seguram o processo.
    iniciar({ reconciliacaoMs = 10 * 60 * 1000, retencaoMs = 24 * 60 * 60 * 1000, reguaMs = 60 * 1000, integracoesMs = 3000, manterVivo = false } = {}) {
      reconciliarAgora();
      retencaoAgora();
      assinaturasAgora();
      pedidosAgora();
      timers = [setInterval(reconciliarAgora, reconciliacaoMs), setInterval(retencaoAgora, retencaoMs), setInterval(assinaturasAgora, reguaMs), setInterval(pedidosAgora, reguaMs)];
      if (email) { convitesAgora().catch((e) => logger.erro('convites_falhou', { erro: e })); timers.push(setInterval(() => convitesAgora().catch((e) => logger.erro('convites_falhou', { erro: e })), reguaMs)); }
      if (email) { trocasEmailAgora().catch((e) => logger.erro('trocas_email_falhou', { erro: e })); timers.push(setInterval(() => trocasEmailAgora().catch((e) => logger.erro('trocas_email_falhou', { erro: e })), reguaMs)); }
      if (regua) { reguaAgora(); timers.push(setInterval(reguaAgora, reguaMs)); }
      if (evolutionGlobal) timers.push(setInterval(() => evolutionGlobalAgora().catch((e) => logger.erro('evolution_global_falhou', { erro: e })), integracoesMs));
      if (provedoresWhatsapp) timers.push(setInterval(() => bloqueiosAgora().catch((e) => logger.erro('whatsapp_bloqueios_falhou', { erro: e })), integracoesMs));
      if (publicarEstado) { try { estadoAgora(); } catch (e) { logger.erro('estado_falhou', { erro: e }); } timers.push(setInterval(() => { try { estadoAgora(); } catch (e) { logger.erro('estado_falhou', { erro: e }); } }, reguaMs)); }
      if (mensagensAgendadas) timers.push(setInterval(() => agendadasAgora().catch((e) => logger.erro('mensagens_agendadas_falhou', { erro: e })), reguaMs));
      if (!manterVivo) timers.forEach((t) => t.unref());
    },
    parar() { timers.forEach(clearInterval); timers = []; },
  };
}
