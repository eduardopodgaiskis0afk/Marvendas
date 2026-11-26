import { hoje } from '../lib/datas.js';
import { POLITICAS, proximoAposPagamento, validarRegra } from '../lib/recorrencia.js';
import { consumirAjuste, dadosDoCiclo } from './cobranca-ciclo.js';
import { notificarRenovacao } from '../lib/notificacoes.js';
import { VALOR_MAX, dataNoIntervalo, inteiro, lerAvisos } from './contratacoes.js';

// Alterar / suspender / reativar / cancelar uma contratação (S4). Regras que valem em TODAS as operações:
//  - só serviço MANUAL (o espelho do cadastro simples se edita pelo cliente, até a S6);
//  - compare-and-swap pela `versao` (duas abas: uma vence, a outra recebe 409 com o estado atual);
//  - tudo numa transação, com uma linha de histórico por campo (antes → depois, escopo, motivo);
//  - cobrança PAGA nunca é tocada; pendente é atualizada no lugar (sem tentativa de pagamento) ou SUBSTITUÍDA (com tentativa),
//    sem nunca existir duas vivas para o mesmo vencimento;
//  - serviço suspenso/cancelado não gera cobrança nem aviso.
const ESCOPOS = ['PROXIMA', 'FUTURAS'];
const CAMPOS_EDITAVEIS = ['nomeServico', 'valorCentavos', 'validadeDias', 'validadeInicio', 'inicio', 'proximoVencimento', 'modalidade', 'diaFixo', 'intervalo', 'datas', 'politicaAtraso', 'avisos'];
const CAMPOS_PROXIMA = ['valorCentavos', 'proximoVencimento'];
const COLUNA = {
  nomeServico: 'nome_servico', valorCentavos: 'valor_centavos', validadeDias: 'validade_dias', validadeInicio: 'validade_inicio', inicio: 'inicio',
  proximoVencimento: 'proximo_vencimento', politicaAtraso: 'politica_atraso',
};
const TERMINAIS = ['CANCELADA', 'ENCERRADA'];
const ESPELHO = 'Este serviço acompanha o cadastro do cliente: altere pelo cliente (a edição individual chega junto com a migração completa).';

const falha = (status, erro, atual) => ({ status, erro, ...(atual && { atual }) });
const texto = (v) => (v === null || v === undefined ? null : String(v));
const dia = (data) => Number(data.slice(8, 10));
const lista = (t) => { try { return JSON.parse(t); } catch { return []; } };

// O banco guarda o instante do pagamento ora como ISO com Z (pagamento registrado pelo sistema), ora como 'AAAA-MM-DD HH:MM:SS' (UTC do SQLite).
export function instanteUtc(texto) {
  if (!texto) return null;
  const t = String(texto).trim();
  const iso = t.includes('T') ? t : t.replace(' ', 'T');
  const comZ = /(Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(comZ);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function criarEdicaoContratacoes(db) {
  const porId = db.prepare('SELECT * FROM contratacoes WHERE id = ? AND owner_id = ?');
  const hist = db.prepare(
    `INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, escopo, motivo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const cobrancaViva = db.prepare("SELECT * FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado IN ('PENDENTE', 'REVISAO_MANUAL')");
  const colisao = db.prepare("SELECT estado FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado IN ('PENDENTE', 'PAGA', 'REVISAO_MANUAL') AND id <> ?");
  const ajusteAberto = db.prepare('SELECT * FROM contratacao_ajustes WHERE contratacao_id = ? AND aplicado_em IS NULL AND descartado_em IS NULL');
  const descartarAjuste = db.prepare('UPDATE contratacao_ajustes SET descartado_em = ? WHERE id = ?');
  const novoAjuste = db.prepare('INSERT INTO contratacao_ajustes (owner_id, contratacao_id, valor_centavos, usuario_id, criado_em, aplicado_em, cobranca_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const pendentes = db.prepare("SELECT id FROM cobrancas WHERE contratacao_id = ? AND estado = 'PENDENTE'");
  const cancelarCobranca = db.prepare("UPDATE cobrancas SET estado = 'CANCELADA', cancelada_motivo = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'");
  const atualizarCobranca = db.prepare("UPDATE cobrancas SET valor_centavos = ?, vencimento_ref = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'");
  const inserirCobranca = db.prepare(
    `INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, periodo_inicio, periodo_fim, ciclo)
     VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)`
  );
  const marcarSubstituida = db.prepare('UPDATE cobrancas SET substituida_por = ? WHERE id = ?');
  const marcarPaga = db.prepare("UPDATE cobrancas SET estado = 'PAGA', pago_em = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'");
  const inserirPaga = db.prepare(
    `INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, periodo_inicio, periodo_fim, ciclo, pago_em)
     VALUES (?, ?, ?, ?, ?, ?, 'PAGA', ?, ?, ?, ?)`
  );

  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); if (r?.erro) db.exec('ROLLBACK'); else db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // Valida o que é comum às quatro operações. Devolve { k } ou uma falha.
  function carregar(dono, id, versao, { aceitar }) {
    const k = porId.get(id, dono);
    if (!k) return falha(404, 'Serviço não encontrado.');
    if (!Number.isSafeInteger(versao) || versao < 1) return falha(400, 'Informe a versão do serviço que você está vendo.');
    if (k.origem !== 'MANUAL') return falha(409, ESPELHO);
    if (TERMINAIS.includes(k.status)) return falha(409, 'Este serviço já foi encerrado e não pode mais ser alterado.');
    if (!aceitar.includes(k.status)) return falha(409, `Esta ação não vale para um serviço ${k.status.toLowerCase()}.`);
    if (k.versao !== versao) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', k);
    return { k };
  }
  const lerMotivo = (m) => (m === undefined || m === null ? { motivo: null } : typeof m === 'string' && m.trim().length <= 200 ? { motivo: m.trim() || null } : { erro: 'O motivo pode ter até 200 caracteres.' });

  // Atualiza a linha com compare-and-swap; false = perdeu a corrida.
  function gravar(k, colunas) {
    const nomes = Object.keys(colunas);
    const info = db.prepare(`UPDATE contratacoes SET ${nomes.map((c) => `${c} = ?`).join(', ')}, versao = versao + 1, atualizada_em = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND versao = ?`)
      .run(...Object.values(colunas), k.id, k.owner_id, k.versao);
    return Number(info.changes) === 1;
  }

  // Cobrança pendente do vencimento atual acompanha a alteração (no lugar ou substituída). Nunca toca PAGA.
  function acompanharCobranca(k, { refNovo, valorNovo, valorMudou, refMudou }, ctx) {
    const pend = cobrancaViva.get(k.id, k.proximo_vencimento);
    if (!pend) return { acao: 'nenhuma' };
    if (pend.estado === 'REVISAO_MANUAL') return { acao: 'em_revisao', id: pend.id };
    const valor = valorMudou ? valorNovo : pend.valor_centavos;
    const ref = refMudou ? refNovo : pend.vencimento_ref;
    if (valor === pend.valor_centavos && ref === pend.vencimento_ref) return { acao: 'nenhuma', id: pend.id };
    if (pend.provider_txid === null) {
      atualizarCobranca.run(valor, ref, pend.id);
      if (valor !== pend.valor_centavos) hist.run(k.owner_id, k.id, ctx.usuarioId, ctx.em, 'ALTERADA', `cobranca:${pend.id}:valor_centavos`, String(pend.valor_centavos), String(valor), ctx.escopo, ctx.motivo);
      if (ref !== pend.vencimento_ref) hist.run(k.owner_id, k.id, ctx.usuarioId, ctx.em, 'ALTERADA', `cobranca:${pend.id}:vencimento_ref`, pend.vencimento_ref, ref, ctx.escopo, ctx.motivo);
      return { acao: 'atualizada', id: pend.id };
    }
    // já existe tentativa de pagamento no banco: a antiga sai de cena e nasce uma nova, sem duas vivas
    cancelarCobranca.run('SUBSTITUIDA', pend.id);
    const nova = Number(inserirCobranca.run(k.owner_id, pend.cliente_id, pend.produto_id, k.id, valor, ref, pend.periodo_inicio, pend.periodo_fim, pend.ciclo).lastInsertRowid);
    marcarSubstituida.run(nova, pend.id);
    hist.run(k.owner_id, k.id, ctx.usuarioId, ctx.em, 'COBRANCA_SUBSTITUIDA', 'cobranca', String(pend.id), String(nova), ctx.escopo, ctx.motivo);
    return { acao: 'substituida', id: nova, anterior: pend.id };
  }

  return {
    porId: (dono, id) => porId.get(id, dono),

    alterar(dono, id, corpo, usuarioId, agora) {
      const c = corpo !== null && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : null;
      if (!c) return falha(400, 'Envie os dados da alteração.');
      const { k, ...erroCarga } = carregar(dono, id, c.versao, { aceitar: ['AGENDADA', 'ATIVA', 'SUSPENSA'] });
      if (erroCarga.erro) return erroCarga;
      if (!ESCOPOS.includes(c.escopo)) return falha(400, 'Diga se a alteração vale só para a próxima cobrança ou também para as futuras.');
      const { motivo, erro: erroMotivo } = lerMotivo(c.motivo);
      if (erroMotivo) return falha(400, erroMotivo);
      const presentes = CAMPOS_EDITAVEIS.filter((f) => c[f] !== undefined);
      if (presentes.length === 0) return falha(400, 'Informe o que alterar.');
      if (c.escopo === 'PROXIMA' && presentes.some((f) => !CAMPOS_PROXIMA.includes(f))) {
        return falha(400, 'Só o valor e o vencimento podem valer apenas para a próxima cobrança.');
      }

      const hojeData = hoje(agora);
      const colunas = {};                       // coluna → novo valor
      const mudancas = [];                      // { campo, antes, depois }
      const mudar = (campo, antes, depois, coluna = campo) => { if (texto(antes) !== texto(depois)) { colunas[coluna] = depois; mudancas.push({ campo: coluna, antes: texto(antes), depois: texto(depois) }); } };

      if (c.nomeServico !== undefined) {
        if (typeof c.nomeServico !== 'string' || c.nomeServico.trim().length < 1 || c.nomeServico.trim().length > 80) return falha(400, 'O nome do serviço deve ter de 1 a 80 caracteres.');
        mudar('nomeServico', k.nome_servico, c.nomeServico.trim(), COLUNA.nomeServico);
      }
      if (c.valorCentavos !== undefined && !inteiro(c.valorCentavos, 0, VALOR_MAX)) return falha(400, 'Informe o valor em centavos (inteiro, até 999.999,99).');
      if (c.valorCentavos !== undefined && c.escopo === 'FUTURAS') mudar('valorCentavos', k.valor_centavos, c.valorCentavos, COLUNA.valorCentavos);
      if (c.validadeDias !== undefined) {
        if (c.validadeDias !== null && !inteiro(c.validadeDias, 1, 3650)) return falha(400, 'A validade deve ser de 1 a 3650 dias.');
        mudar('validadeDias', k.validade_dias, c.validadeDias, COLUNA.validadeDias);
      }
      if (c.validadeInicio !== undefined) {
        if (!dataNoIntervalo(c.validadeInicio)) return falha(400, 'Informe uma data de início da validade válida.');
        mudar('validadeInicio', k.validade_inicio, c.validadeInicio, COLUNA.validadeInicio);
      }
      let inicio = k.inicio;
      if (c.inicio !== undefined) {
        if (!dataNoIntervalo(c.inicio)) return falha(400, 'Informe uma data de início válida.');
        if (c.inicio > k.primeiro_vencimento) return falha(400, 'O início não pode ser depois do primeiro vencimento.');
        if (k.status === 'ATIVA' && c.inicio > hojeData) return falha(409, 'O serviço já começou: o início não pode voltar para o futuro.');
        inicio = c.inicio;
        mudar('inicio', k.inicio, c.inicio, COLUNA.inicio);
        if (k.status === 'AGENDADA' && c.inicio <= hojeData) mudar('status', k.status, 'ATIVA');
      }
      let proximo = k.proximo_vencimento;
      if (c.proximoVencimento !== undefined) {
        if (!dataNoIntervalo(c.proximoVencimento)) return falha(400, 'Informe um vencimento válido.');
        if (c.proximoVencimento < inicio) return falha(400, 'O vencimento não pode ser antes do início do serviço.');
        proximo = c.proximoVencimento;
        mudar('proximoVencimento', k.proximo_vencimento, proximo, COLUNA.proximoVencimento);
      }

      // regra de renovação (só nas futuras; vem de modalidade/diaFixo/intervalo/datas, completando com o que já existe)
      const mexeuRegra = ['modalidade', 'diaFixo', 'intervalo', 'datas'].some((f) => c[f] !== undefined);
      let regra = { modalidade: k.modalidade, diaFixo: k.dia_fixo ?? undefined, intervalo: k.intervalo ?? undefined, datas: k.datas_personalizadas ? lista(k.datas_personalizadas) : undefined };
      if (mexeuRegra) {
        regra = { modalidade: c.modalidade ?? k.modalidade, diaFixo: c.diaFixo ?? k.dia_fixo ?? (proximo ? dia(proximo) : undefined), intervalo: c.intervalo ?? k.intervalo ?? undefined, datas: c.datas ?? (k.datas_personalizadas ? lista(k.datas_personalizadas) : undefined) };
      } else if (c.proximoVencimento !== undefined && c.escopo === 'FUTURAS' && ['DATA_FIXA_MENSAL', 'INTERVALO_MESES'].includes(k.modalidade)) {
        regra.diaFixo = dia(proximo); // "daqui para frente": o novo dia vira a âncora do calendário
      }
      if (mexeuRegra || regra.diaFixo !== (k.dia_fixo ?? undefined)) {
        const v = validarRegra(regra);
        if (v.erro) return falha(400, v.erro);
        if (v.regra.modalidade === 'PERSONALIZADA' && proximo && !v.regra.datas.every((d) => d > proximo)) return falha(400, 'As datas personalizadas devem ser depois do próximo vencimento.');
        mudar('modalidade', k.modalidade, v.regra.modalidade);
        mudar('diaFixo', k.dia_fixo, v.regra.diaFixo ?? null, 'dia_fixo');
        mudar('intervalo', k.intervalo, v.regra.intervalo ?? null);
        mudar('datas', k.datas_personalizadas, v.regra.datas ? JSON.stringify(v.regra.datas) : null, 'datas_personalizadas');
      }
      if (c.politicaAtraso !== undefined) {
        if (!POLITICAS.includes(c.politicaAtraso)) return falha(400, 'Política de atraso inválida.');
        mudar('politicaAtraso', k.politica_atraso, c.politicaAtraso, COLUNA.politicaAtraso);
      }
      if (c.avisos !== undefined) {
        if (c.avisos === null || typeof c.avisos !== 'object' || Array.isArray(c.avisos)) return falha(400, 'Os avisos devem ser um objeto.');
        const r = lerAvisos({ antes: c.avisos.antes ?? lista(k.aviso_antes), noVencimento: c.avisos.noVencimento ?? k.aviso_no_vencimento === 1, apos: c.avisos.apos ?? lista(k.aviso_apos) });
        if (r.erro) return falha(400, r.erro);
        mudar('avisos', k.aviso_antes, JSON.stringify(r.avisos.antes), 'aviso_antes');
        mudar('avisos', k.aviso_no_vencimento, r.avisos.noVencimento ? 1 : 0, 'aviso_no_vencimento');
        mudar('avisos', k.aviso_apos, JSON.stringify(r.avisos.apos), 'aviso_apos');
      }

      const proximoMudou = proximo !== k.proximo_vencimento;
      const valorProxima = c.valorCentavos !== undefined && c.escopo === 'PROXIMA';
      const valorFuturas = c.valorCentavos !== undefined && c.escopo === 'FUTURAS' && c.valorCentavos !== k.valor_centavos;
      if (mudancas.length === 0 && !valorProxima) return { k, cobranca: { acao: 'nenhuma' }, semMudanca: true };

      return transacao(() => {
        // vencimento novo não pode cair num ciclo que já tem cobrança (paga ou outra viva)
        const pendAtual = cobrancaViva.get(k.id, k.proximo_vencimento);
        if (proximoMudou && proximo && colisao.get(k.id, proximo, pendAtual?.id ?? 0)) return falha(409, 'Já existe cobrança (paga ou em andamento) para essa data. Escolha outro vencimento.');
        if (mudancas.length && !gravar(k, colunas)) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        if (!mudancas.length) { // só ajuste pontual: ainda assim a versão avança (a tela precisa recarregar)
          if (!gravar(k, { aviso_no_vencimento: k.aviso_no_vencimento })) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        }
        const em = agora.toISOString();
        const ctx = { usuarioId, em, escopo: c.escopo, motivo };
        for (const m of mudancas) hist.run(k.owner_id, k.id, usuarioId, em, 'ALTERADA', m.campo, m.antes, m.depois, c.escopo, motivo);

        const aberto = ajusteAberto.get(k.id);
        let valorEfetivo;
        if (valorProxima) {
          if (aberto) descartarAjuste.run(em, aberto.id);
          hist.run(k.owner_id, k.id, usuarioId, em, 'ALTERADA', 'valor_proxima_cobranca', texto(aberto?.valor_centavos), String(c.valorCentavos), 'PROXIMA', motivo);
          valorEfetivo = c.valorCentavos;
        } else if (valorFuturas) {
          if (aberto) descartarAjuste.run(em, aberto.id);
          valorEfetivo = c.valorCentavos;
        }
        const cobranca = k.status === 'ATIVA'
          ? acompanharCobranca(k, { refNovo: proximo, valorNovo: valorEfetivo, valorMudou: valorEfetivo !== undefined, refMudou: proximoMudou }, ctx)
          : { acao: 'nenhuma' };
        if (valorProxima) {
          // já virou cobrança (atualizada/substituída): ajuste consumido. Sem cobrança (ou em revisão): fica aberto até a próxima nascer.
          const consumido = cobranca.id !== undefined && cobranca.acao !== 'em_revisao';
          novoAjuste.run(k.owner_id, k.id, c.valorCentavos, usuarioId, em, consumido ? em : null, consumido ? cobranca.id : null);
        }
        return { k: porId.get(k.id, dono), cobranca };
      });
    },

    suspender(dono, id, corpo, usuarioId, agora) {
      const c = corpo ?? {};
      const { k, ...erroCarga } = carregar(dono, id, c.versao, { aceitar: ['ATIVA'] });
      if (erroCarga.erro) return erroCarga;
      const { motivo, erro } = lerMotivo(c.motivo);
      if (erro) return falha(400, erro);
      return transacao(() => {
        if (!gravar(k, { status: 'SUSPENSA' })) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        const em = agora.toISOString();
        hist.run(k.owner_id, k.id, usuarioId, em, 'SUSPENSA', 'status', 'ATIVA', 'SUSPENSA', null, motivo);
        for (const p of pendentes.all(k.id)) {
          cancelarCobranca.run('SUSPENSAO', p.id);
          hist.run(k.owner_id, k.id, usuarioId, em, 'ALTERADA', `cobranca:${p.id}:estado`, 'PENDENTE', 'CANCELADA', null, 'Serviço suspenso');
        }
        return { k: porId.get(k.id, dono) };
      });
    },

    reativar(dono, id, corpo, usuarioId, agora) {
      const c = corpo ?? {};
      const { k, ...erroCarga } = carregar(dono, id, c.versao, { aceitar: ['SUSPENSA'] });
      if (erroCarga.erro) return erroCarga;
      const { motivo, erro } = lerMotivo(c.motivo);
      if (erro) return falha(400, erro);
      const hojeData = hoje(agora);
      const sugerido = k.proximo_vencimento && k.proximo_vencimento > hojeData ? k.proximo_vencimento : hojeData;
      const proximo = c.proximoVencimento ?? sugerido;
      if (!dataNoIntervalo(proximo)) return falha(400, 'Informe um vencimento válido.');
      if (proximo < k.inicio) return falha(400, 'O vencimento não pode ser antes do início do serviço.');
      const novoStatus = k.inicio > hojeData ? 'AGENDADA' : 'ATIVA';
      return transacao(() => {
        if (colisao.get(k.id, proximo, 0)) return falha(409, 'Já existe cobrança (paga ou em andamento) para essa data. Escolha outro vencimento.');
        if (!gravar(k, { status: novoStatus, proximo_vencimento: proximo })) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        const em = agora.toISOString();
        hist.run(k.owner_id, k.id, usuarioId, em, 'REATIVADA', 'status', 'SUSPENSA', novoStatus, null, motivo);
        if (proximo !== k.proximo_vencimento) hist.run(k.owner_id, k.id, usuarioId, em, 'ALTERADA', 'proximo_vencimento', texto(k.proximo_vencimento), proximo, null, 'Reativação');
        return { k: porId.get(k.id, dono) };
      });
    },

    cancelar(dono, id, corpo, usuarioId, agora) {
      const c = corpo ?? {};
      const { k, ...erroCarga } = carregar(dono, id, c.versao, { aceitar: ['AGENDADA', 'ATIVA', 'SUSPENSA'] });
      if (erroCarga.erro) return erroCarga;
      const { motivo, erro } = lerMotivo(c.motivo);
      if (erro) return falha(400, erro);
      return transacao(() => {
        if (!gravar(k, { status: 'CANCELADA' })) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        const em = agora.toISOString();
        hist.run(k.owner_id, k.id, usuarioId, em, 'CANCELADA', 'status', k.status, 'CANCELADA', null, motivo);
        for (const p of pendentes.all(k.id)) {
          cancelarCobranca.run('CANCELAMENTO_SERVICO', p.id);
          hist.run(k.owner_id, k.id, usuarioId, em, 'ALTERADA', `cobranca:${p.id}:estado`, 'PENDENTE', 'CANCELADA', null, 'Serviço cancelado');
        }
        const aberto = ajusteAberto.get(k.id);
        if (aberto) descartarAjuste.run(em, aberto.id);
        return { k: porId.get(k.id, dono) };
      });
    },

    // Registrar pagamento (baixa manual): UMA baixa por vencimento. A cobrança pendente do vencimento atual vira PAGA (ou nasce
    // já PAGA, com o valor/ajuste do ciclo) e o serviço avança pela regra e pela política de atraso dele. Compare-and-swap pela versão.
    registrarPagamento(dono, id, corpo, usuarioId, agora) {
      const c = corpo ?? {};
      const { k, ...erroCarga } = carregar(dono, id, c.versao, { aceitar: ['ATIVA'] });
      if (erroCarga.erro) return erroCarga;
      if (k.proximo_vencimento === null) return falha(409, 'Este serviço não tem vencimento a pagar.');
      const ref = k.proximo_vencimento;
      const regra = { modalidade: k.modalidade, diaFixo: k.dia_fixo ?? undefined, intervalo: k.intervalo ?? undefined, datas: k.datas_personalizadas ? lista(k.datas_personalizadas) : undefined };
      const proximo = proximoAposPagamento(regra, { vencimento: ref, pagoEm: hoje(agora), politica: k.politica_atraso });
      return transacao(() => {
        if (colisao.get(k.id, ref, 0) && !cobrancaViva.get(k.id, ref)) return falha(409, 'Este vencimento já foi pago.');
        const pend = cobrancaViva.get(k.id, ref);
        if (pend?.estado === 'REVISAO_MANUAL') return falha(409, 'Há uma cobrança em revisão manual para este vencimento. Resolva a revisão antes.');
        if (!gravar(k, { proximo_vencimento: proximo, status: proximo === null ? 'ENCERRADA' : 'ATIVA' })) return falha(409, 'Este serviço foi alterado por outra pessoa. Os dados foram atualizados.', porId.get(k.id, dono));
        const em = agora.toISOString();
        let cobrancaId;
        let valorPago;
        if (pend) {
          marcarPaga.run(em, pend.id);
          cobrancaId = pend.id;
          valorPago = pend.valor_centavos;
        } else {
          const d = dadosDoCiclo(db, k, ref);
          cobrancaId = Number(inserirPaga.run(k.owner_id, k.cliente_id, k.produto_id, k.id, d.valor, ref, d.periodoInicio, d.periodoFim, d.ciclo, em).lastInsertRowid);
          if (d.ajusteId) consumirAjuste(db, d.ajusteId, agora, cobrancaId);
          valorPago = d.valor;
        }
        notificarRenovacao(db, { dono: k.owner_id, clienteId: k.cliente_id, cobrancaId, servico: k.nome_servico, valorCentavos: valorPago, pagoEm: agora, vencimentoRef: ref, vencimentoNovo: proximo, origem: 'MANUAL' });
        hist.run(k.owner_id, k.id, usuarioId, em, 'RENOVADA', 'proximo_vencimento', ref, proximo, null, 'Pagamento registrado');
        if (proximo === null) hist.run(k.owner_id, k.id, usuarioId, em, 'ENCERRADA', 'status', 'ATIVA', 'ENCERRADA', null, 'Último pagamento');
        return { k: porId.get(k.id, dono), cobranca: { acao: 'paga', id: cobrancaId } };
      });
    },

    historico(dono, id) {
      if (!porId.get(id, dono)) return null;
      return db.prepare('SELECT id, em, acao, campo, antes, depois, escopo, motivo FROM contratacao_historico WHERE owner_id = ? AND contratacao_id = ? ORDER BY id').all(dono, id).map((h) => ({ ...h }));
    },

    cobrancas(dono, id) {
      if (!porId.get(id, dono)) return null;
      return db.prepare(
        `SELECT id, vencimento_ref, valor_centavos, estado, ciclo, periodo_inicio, periodo_fim, cancelada_motivo, substituida_por, pago_em
           FROM cobrancas WHERE owner_id = ? AND contratacao_id = ? ORDER BY id`
      ).all(dono, id).map((b) => ({
        id: b.id, vencimento: b.vencimento_ref, valorCentavos: b.valor_centavos, estado: b.estado, ciclo: b.ciclo, periodoInicio: b.periodo_inicio,
        periodoFim: b.periodo_fim, canceladaMotivo: b.cancelada_motivo, substituidaPor: b.substituida_por, pagoEm: instanteUtc(b.pago_em),
      }));
    },
  };
}
