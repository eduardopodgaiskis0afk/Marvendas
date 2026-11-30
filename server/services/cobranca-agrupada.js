import { diferencaDias, hoje } from '../lib/datas.js';
import { lerConfig } from '../lib/config-conta.js';
import { formatarData } from '../lib/formato-data.js';
import { consumirAjuste, dadosDoCiclo } from './cobranca-ciclo.js';

// Cobrança AGRUPADA: o admin escolhe vários serviços de UM cliente e cobra juntos (uma mensagem, um total).
//  - O servidor decide tudo: quais serviços são elegíveis, o valor de cada um (o da cobrança real do ciclo) e o total. O corpo do
//    pedido só diz QUAIS serviços; nunca valores nem total.
//  - Cada serviço mantém a SUA cobrança (valor, vencimento, estado, histórico). Cobrar junto não muda nenhum vencimento nem ciclo.
//  - Regra do vencimento do grupo: o mais próximo entre os serviços incluídos (explícita; só rotula o grupo).
//  - Idempotente: a mesma `operacao` devolve o mesmo grupo. Serviço que já está em um grupo em aberto não entra em outro.
//  - Não cria link único de pagamento: isso depende de integração bancária com cobrança agrupada, que não existe hoje.
export const MAX_SERVICOS = 20;
const ID = (v) => Number.isSafeInteger(v) && v > 0;
const OPERACAO = /^[A-Za-z0-9_-]{8,64}$/;
const falha = (status, erro, extra = {}) => ({ status, erro, ...extra });
const reais = (c) => `R$ ${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(c % 100).padStart(2, '0')}`;

export const MOTIVOS = Object.freeze({
  NAO_ATIVO: 'O serviço não está ativo (suspenso, cancelado, encerrado ou ainda não começou).',
  SEM_VENCIMENTO: 'O serviço não tem vencimento a cobrar.',
  CICLO_PAGO: 'O ciclo atual deste serviço já está pago.',
  REVISAO_MANUAL: 'Há uma cobrança em revisão manual para este serviço.',
  JA_AGRUPADA: 'Este serviço já está em uma cobrança agrupada em aberto.',
});

export function criarCobrancaAgrupada(db, { relogio = () => new Date() } = {}) {
  const cliente = db.prepare('SELECT id, nome FROM clientes WHERE id = ? AND owner_id = ? AND excluido_em IS NULL AND anonimizado_em IS NULL');
  const servicos = db.prepare("SELECT * FROM contratacoes WHERE cliente_id = ? AND owner_id = ? AND status IN ('AGENDADA', 'ATIVA', 'SUSPENSA') ORDER BY proximo_vencimento IS NULL, proximo_vencimento, id");
  const cobrancaDoCiclo = db.prepare("SELECT id, estado, valor_centavos FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado IN ('PENDENTE', 'PAGA', 'REVISAO_MANUAL')");
  const ultimaPaga = db.prepare("SELECT MAX(pago_em) AS em FROM cobrancas WHERE contratacao_id = ? AND estado = 'PAGA'");
  const emGrupoAberto = db.prepare(
    `SELECT i.grupo_id FROM cobrancas_agrupadas_itens i JOIN cobrancas b ON b.id = i.cobranca_id
      WHERE i.contratacao_id = ? AND i.owner_id = ? AND b.estado IN ('PENDENTE', 'REVISAO_MANUAL') LIMIT 1`
  );
  const inserirCobranca = db.prepare(
    `INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, periodo_inicio, periodo_fim, ciclo)
     VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)`
  );
  const inserirGrupo = db.prepare('INSERT INTO cobrancas_agrupadas (owner_id, cliente_id, operacao, total_centavos, vencimento, usuario_id, criada_em) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const inserirItem = db.prepare('INSERT INTO cobrancas_agrupadas_itens (grupo_id, owner_id, contratacao_id, cobranca_id, nome_servico, valor_centavos, vencimento_ref) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const historico = db.prepare(
    `INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, escopo, motivo)
     VALUES (?, ?, ?, ?, 'COBRANCA_GERADA', 'cobranca_agrupada', NULL, ?, NULL, 'Cobrança agrupada')`
  );
  const grupoPorOperacao = db.prepare('SELECT * FROM cobrancas_agrupadas WHERE owner_id = ? AND operacao = ?');
  const grupoPorId = db.prepare('SELECT * FROM cobrancas_agrupadas WHERE id = ? AND owner_id = ?');
  const gruposDoCliente = db.prepare('SELECT * FROM cobrancas_agrupadas WHERE owner_id = ? AND cliente_id = ? ORDER BY id DESC LIMIT 50');
  const itensDoGrupo = db.prepare(
    `SELECT i.contratacao_id, i.cobranca_id, i.nome_servico, i.valor_centavos, i.vencimento_ref, b.estado, b.pago_em
       FROM cobrancas_agrupadas_itens i JOIN cobrancas b ON b.id = i.cobranca_id WHERE i.grupo_id = ? ORDER BY i.id`
  );

  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); if (r?.erro) db.exec('ROLLBACK'); else db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // Situação do serviço para cobrança: elegível (com o valor do ciclo) ou o motivo de não ser.
  function avaliar(dono, k) {
    const base = { contratacaoId: k.id, nomeServico: k.nome_servico, vencimento: k.proximo_vencimento, status: k.status };
    if (k.status !== 'ATIVA') return { ...base, elegivel: false, motivo: 'NAO_ATIVO' };
    if (!k.proximo_vencimento) return { ...base, elegivel: false, motivo: 'SEM_VENCIMENTO' };
    const c = cobrancaDoCiclo.get(k.id, k.proximo_vencimento);
    if (c?.estado === 'PAGA') return { ...base, elegivel: false, motivo: 'CICLO_PAGO', valorCentavos: c.valor_centavos, situacaoCiclo: 'PAGO' };
    if (c?.estado === 'REVISAO_MANUAL') return { ...base, elegivel: false, motivo: 'REVISAO_MANUAL', valorCentavos: c.valor_centavos, situacaoCiclo: 'REVISAO_MANUAL' };
    const grupo = c ? emGrupoAberto.get(k.id, dono) : null;
    if (grupo) return { ...base, elegivel: false, motivo: 'JA_AGRUPADA', grupoId: grupo.grupo_id, valorCentavos: c.valor_centavos, cobrancaId: c.id, situacaoCiclo: 'PENDENTE' };
    if (c) return { ...base, elegivel: true, valorCentavos: c.valor_centavos, cobrancaId: c.id, situacaoCiclo: 'PENDENTE' };
    // ainda não nasceu: o valor é o que o ciclo teria (proporcional/ajuste incluídos), sem criar nada
    return { ...base, elegivel: true, valorCentavos: dadosDoCiclo(db, k, k.proximo_vencimento).valor, cobrancaId: null, situacaoCiclo: 'SEM_COBRANCA' };
  }

  function lerIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return falha(400, 'Selecione pelo menos um serviço.');
    if (ids.length > MAX_SERVICOS) return falha(400, `Selecione no máximo ${MAX_SERVICOS} serviços por cobrança.`);
    if (!ids.every(ID)) return falha(400, 'Serviço inválido.');
    if (new Set(ids).size !== ids.length) return falha(400, 'Há serviço repetido na seleção.');
    return { ids };
  }

  // Texto da mensagem: gerado dos dados reais (um item por serviço, com o próprio valor e vencimento, e o total).
  function montarTexto({ nome, empresa, formatoData, itens, total, pagamento }) {
    const linhas = itens.map((i) => `• ${i.nomeServico}: ${reais(i.valorCentavos)} (vence em ${formatarData(i.vencimento, formatoData)})`);
    return [
      `Olá, ${nome}! Tudo bem? Aqui é da ${empresa}.`,
      '',
      'Segue o resumo dos serviços contratados:',
      ...linhas,
      '',
      `Total da cobrança: ${reais(total)}.`,
      ...(pagamento ? ['', pagamento] : []),
    ].join('\n');
  }

  function formaDePagamento(cfg) {
    const pagamento = cfg.metodo_pagamento !== 'AUTOMATICO' && cfg.chave_pix ? `Para pagar, use a chave Pix: ${cfg.chave_pix}` : '';
    const avisos = pagamento ? [] : [{ codigo: 'SEM_LINK_AGRUPADO', erro: cfg.metodo_pagamento === 'AUTOMATICO' ? 'O link de pagamento único para vários serviços depende da integração com o banco e ainda não existe: a mensagem sai sem link. Cada serviço mantém o próprio link de pagamento.' : 'Não há chave Pix configurada: a mensagem sai sem a forma de pagamento. Configure em Configurações ou edite o texto.' }];
    return { pagamento, avisos };
  }
  // `itens`: [{ nomeServico, valorCentavos, vencimento }] (da seleção ou do retrato do grupo já criado)
  function textoDe(dono, nome, itens, total) {
    const cfg = lerConfig(db, dono);
    return montarTexto({ nome, empresa: cfg.nome_empresa ?? '', formatoData: cfg.formato_data, itens, total, pagamento: formaDePagamento(cfg).pagamento });
  }
  const textoDoGrupo = (dono, g) => textoDe(dono, cliente.get(g.cliente_id, dono)?.nome ?? '', itensDoGrupo.all(g.id).map((i) => ({ nomeServico: i.nome_servico, valorCentavos: i.valor_centavos, vencimento: i.vencimento_ref })), g.total_centavos);

  function montarSelecao(dono, clienteId, ids) {
    const c = cliente.get(clienteId, dono);
    if (!c) return falha(404, 'Cliente não encontrado.');
    const todos = servicos.all(clienteId, dono);
    const porId = new Map(todos.map((k) => [k.id, k]));
    for (const id of ids) if (!porId.has(id)) return falha(404, 'Serviço não encontrado neste cliente.');
    return { c, todos, itens: ids.map((id) => avaliar(dono, porId.get(id))), porId };
  }

  function paraApi(g) {
    const itens = itensDoGrupo.all(g.id).map((i) => ({
      contratacaoId: i.contratacao_id, cobrancaId: i.cobranca_id, nomeServico: i.nome_servico, valorCentavos: i.valor_centavos, vencimento: i.vencimento_ref, estado: i.estado, pagoEm: i.pago_em,
    }));
    const pagas = itens.filter((i) => i.estado === 'PAGA').length;
    const abertas = itens.filter((i) => i.estado === 'PENDENTE' || i.estado === 'REVISAO_MANUAL').length;
    const estado = pagas === itens.length ? 'PAGA' : abertas === 0 ? 'CANCELADA' : pagas > 0 ? 'PARCIAL' : 'PENDENTE';
    return { id: g.id, clienteId: g.cliente_id, operacao: g.operacao, totalCentavos: g.total_centavos, vencimento: g.vencimento, linkPagamento: g.link_pagamento, estado, criadaEm: g.criada_em, itens };
  }

  return {
    // Todos os serviços do cliente com a situação do ciclo e se podem entrar na cobrança (alimenta a seleção da tela).
    servicos(dono, clienteId) {
      if (!cliente.get(clienteId, dono)) return falha(404, 'Cliente não encontrado.');
      const hojeData = hoje(relogio());
      return {
        ok: true,
        servicos: servicos.all(clienteId, dono).map((k) => ({
          ...avaliar(dono, k), ultimoPagamentoEm: ultimaPaga.get(k.id)?.em ?? null,
          diasRestantes: k.proximo_vencimento ? diferencaDias(hojeData, k.proximo_vencimento) : null,
        })),
      };
    },

    // O que seria cobrado com esta seleção (sem gravar nada): itens, total, vencimento do grupo e o texto da mensagem.
    previa(dono, clienteId, corpo) {
      if (!cliente.get(clienteId, dono)) return falha(404, 'Cliente não encontrado.'); // dono primeiro: cliente alheio é sempre 404, nunca 400
      const lido = lerIds(corpo?.contratacaoIds);
      if (lido.erro) return lido;
      const sel = montarSelecao(dono, clienteId, lido.ids);
      if (sel.erro) return sel;
      const inelegiveis = sel.itens.filter((i) => !i.elegivel).map((i) => ({ contratacaoId: i.contratacaoId, nomeServico: i.nomeServico, motivo: i.motivo, erro: MOTIVOS[i.motivo] }));
      const itens = sel.itens.filter((i) => i.elegivel);
      const total = itens.reduce((s, i) => s + i.valorCentavos, 0);
      const cfg = lerConfig(db, dono);
      // Sem integração bancária de cobrança agrupada não há link único: no modo manual vai a chave Pix da empresa; no automático, nada
      // (cada serviço continua com o próprio link na cobrança dele) e a tela avisa.
      const { avisos } = formaDePagamento(cfg);
      const texto = itens.length ? textoDe(dono, sel.c.nome, itens, total) : '';
      return {
        ok: true, itens: itens.map((i) => ({ contratacaoId: i.contratacaoId, nomeServico: i.nomeServico, valorCentavos: i.valorCentavos, vencimento: i.vencimento })),
        totalCentavos: total, vencimento: itens.map((i) => i.vencimento).sort()[0] ?? null, inelegiveis, avisos, texto, pronto: itens.length > 0 && inelegiveis.length === 0,
      };
    },

    // Cria a cobrança agrupada (e as cobranças dos serviços que ainda não nasceram, exatamente como o gerador as criaria).
    criar(dono, usuarioId, clienteId, corpo) {
      if (!cliente.get(clienteId, dono)) return falha(404, 'Cliente não encontrado.');
      const lido = lerIds(corpo?.contratacaoIds);
      if (lido.erro) return lido;
      if (typeof corpo?.operacao !== 'string' || !OPERACAO.test(corpo.operacao)) return falha(400, 'Informe o identificador da operação (8 a 64 letras, números, - ou _).');
      return transacao(() => {
        const sel = montarSelecao(dono, clienteId, lido.ids);
        if (sel.erro) return sel;
        const repetida = grupoPorOperacao.get(dono, corpo.operacao);
        if (repetida) {
          const igual = repetida.cliente_id === clienteId && itensDoGrupo.all(repetida.id).map((i) => i.contratacao_id).sort((a, b) => a - b).join() === [...lido.ids].sort((a, b) => a - b).join();
          return igual ? { ok: true, repetida: true, grupo: paraApi(repetida), texto: textoDoGrupo(dono, repetida) } : falha(409, 'Este identificador de operação já foi usado com outros serviços.');
        }
        const ruins = sel.itens.filter((i) => !i.elegivel);
        if (ruins.length) return falha(409, `${ruins[0].nomeServico}: ${MOTIVOS[ruins[0].motivo]}`, { codigo: ruins[0].motivo, inelegiveis: ruins.map((i) => ({ contratacaoId: i.contratacaoId, motivo: i.motivo })) });

        const agora = relogio();
        const em = agora.toISOString();
        const linhas = [];
        for (const i of sel.itens) {
          const k = sel.porId.get(i.contratacaoId);
          let cobranca = cobrancaDoCiclo.get(k.id, k.proximo_vencimento);
          if (!cobranca) {
            const d = dadosDoCiclo(db, k, k.proximo_vencimento);
            const id = Number(inserirCobranca.run(k.owner_id, k.cliente_id, k.produto_id, k.id, d.valor, k.proximo_vencimento, d.periodoInicio, d.periodoFim, d.ciclo).lastInsertRowid);
            if (d.ajusteId) consumirAjuste(db, d.ajusteId, agora, id);
            cobranca = { id, valor_centavos: d.valor };
          }
          linhas.push({ k, cobrancaId: cobranca.id, valor: cobranca.valor_centavos });
        }
        const total = linhas.reduce((s, l) => s + l.valor, 0);
        const vencimento = linhas.map((l) => l.k.proximo_vencimento).sort()[0];
        const grupoId = Number(inserirGrupo.run(dono, clienteId, corpo.operacao, total, vencimento, usuarioId, em).lastInsertRowid);
        for (const l of linhas) {
          inserirItem.run(grupoId, dono, l.k.id, l.cobrancaId, l.k.nome_servico, l.valor, l.k.proximo_vencimento);
          historico.run(dono, l.k.id, usuarioId, em, String(grupoId));
        }
        const criado = grupoPorId.get(grupoId, dono);
        return { ok: true, repetida: false, grupo: paraApi(criado), texto: textoDoGrupo(dono, criado) };
      });
    },

    doCliente(dono, clienteId) {
      if (!cliente.get(clienteId, dono)) return falha(404, 'Cliente não encontrado.');
      return { ok: true, grupos: gruposDoCliente.all(dono, clienteId).map(paraApi) };
    },
  };
}
