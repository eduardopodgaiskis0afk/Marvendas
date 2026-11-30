import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { normalizarContato } from '../lib/contato.js';
import { calcularVencimento, dataValida, diferencaDias, hoje, novoVencimento } from '../lib/datas.js';
import { situacaoDoCliente } from '../services/metricas.js';
import { montarRotasLote } from './clientes-lote.js';
import { contratacaoDoCliente, espelharCliente } from '../lib/contratacoes.js';
import { notificarRenovacao } from '../lib/notificacoes.js';
import { traduzirErroAssinatura } from '../lib/assinatura.js';
import { apagarSimulacaoDeAnonimizados, lerContato, protegerContato, SQL_ANONIMIZAR } from '../lib/protecao-dados.js';

// Valida o corpo de criação/edição. Devolve { dados } ou { erro }.
export function validarCliente(corpo) {
  const { nome, contato, produtoId } = corpo ?? {};

  if (typeof nome !== 'string' || nome.trim().length === 0 || nome.trim().length > 100) {
    return { erro: 'Informe o nome do cliente (até 100 caracteres).' };
  }
  const c = normalizarContato(contato);
  if (c.erro) return { erro: c.erro };
  if (!Number.isSafeInteger(produtoId) || produtoId < 1) {
    return { erro: 'Selecione um produto.' };
  }
  // Opcionais: undefined = não mexer (na edição); null = limpar
  const { notificacoes, telas, notas, vencimento } = corpo;
  if (notificacoes !== undefined && typeof notificacoes !== 'boolean') return { erro: 'Notificações deve ser sim ou não.' };
  if (telas !== undefined && telas !== null && (!Number.isInteger(telas) || telas < 1 || telas > 99)) return { erro: 'O número de telas deve estar entre 1 e 99.' };
  if (notas !== undefined && notas !== null && (typeof notas !== 'string' || notas.length > 500)) return { erro: 'As notas podem ter até 500 caracteres.' };
  if (vencimento !== undefined && vencimento !== null && vencimento !== '' && !dataValida(vencimento)) return { erro: 'Informe um vencimento válido.' };
  return {
    dados: {
      nome: nome.trim(), contato: c.valor, produtoId, notificacoes, telas,
      notas: typeof notas === 'string' ? (notas.trim() || null) : notas,
      vencimento: vencimento || undefined,
    },
  };
}

// SQLite grava 'YYYY-MM-DD HH:MM:SS' em UTC; a API devolve ISO 8601 de verdade.
const paraIso = (s) => (s ? `${s.replace(' ', 'T')}Z` : null);

// Toda query filtra por owner_id (= a CONTA do usuário logado). O contato é guardado CIFRADO e só
// é decifrado aqui, na saída. "Remover" é exclusão lógica (excluido_em); a anonimização apaga os dados
// pessoais de verdade (a pedido do titular ou automaticamente pela política de retenção).
// Limite de telas do plano (null = sem limite). Devolve o corpo do erro 400 ou null.
const telasAcimaDoLimite = (plano, telas) => (telas !== null && telas !== undefined && plano?.limite_telas !== null && plano?.limite_telas !== undefined && telas > plano.limite_telas
  ? { erro: `O plano ${plano.nome} permite até ${plano.limite_telas} ${plano.limite_telas === 1 ? 'tela' : 'telas'}.`, codigo: 'LIMITE_TELAS', limite: plano.limite_telas }
  : null);

export function rotasClientes(db, sessoes, { relogio = () => new Date(), cripto, logger, aoMudarClientes = () => {} }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  // `hojeSP` vem do relógio do servidor: os números mostrados na tela são sempre os do servidor.
  const paraApi = (l, hojeSP) => {
    const { contato, indisponivel } = lerContato(cripto, l);
    if (indisponivel) logger.erro('contato_indisponivel', { clienteId: l.id }); // corrompido/adulterado: não derruba a lista
    const resumo = resumoServicos.get(l.id);
    return {
      id: l.id,
      nome: l.nome,
      contato,
      ...(indisponivel && { contatoIndisponivel: true }),
      produtoId: l.produto_id,
      notificacoes: l.notificacoes === 1,
      telas: l.telas,
      notas: l.notas,
      vencimento: l.vencimento,       // 'YYYY-MM-DD' ou null (produto sem validade); é o do cadastro (renovação manual)
      // Resumo dos SERVIÇOS vivos: o cliente vale o pior deles (o que vence primeiro)
      servicosAtivos: resumo.n,
      vencimentoServicos: resumo.vencimento,
      diasRestantesServicos: resumo.vencimento ? diferencaDias(hojeSP, resumo.vencimento) : null,
      // Dias até vencer (negativo = vencido), contados no calendário de São Paulo. null = não vence.
      diasRestantes: l.vencimento ? diferencaDias(hojeSP, l.vencimento) : null,
      renovadoEm: paraIso(l.renovado_em),
      criadoEm: paraIso(l.criado_em),
    };
  };

  const listar = db.prepare(
    'SELECT * FROM clientes WHERE owner_id = ? AND excluido_em IS NULL ORDER BY id DESC'
  );
  const buscar = db.prepare('SELECT * FROM clientes WHERE id = ? AND owner_id = ? AND excluido_em IS NULL');
  const resumoDaFicha = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status IN ('ATIVA', 'AGENDADA') THEN 1 ELSE 0 END), 0) AS vivos,
            MIN(CASE WHEN status IN ('ATIVA', 'AGENDADA') THEN proximo_vencimento END) AS vencimento
       FROM contratacoes WHERE cliente_id = ?`
  );
  const resumoServicos = db.prepare("SELECT COUNT(*) AS n, MIN(proximo_vencimento) AS vencimento FROM contratacoes WHERE cliente_id = ? AND status IN ('ATIVA', 'AGENDADA')");
  // Mesmo contato na MESMA empresa: só avisa (a pessoa pode ter dois serviços ou ser outra com o mesmo número). Nunca mescla.
  const mesmoContato = db.prepare('SELECT id, nome FROM clientes WHERE owner_id = ? AND contato_hash = ? AND excluido_em IS NULL AND anonimizado_em IS NULL ORDER BY id LIMIT 5');
  const produtoAtivo = db.prepare(
    'SELECT id, nome, dias_validade, limite_telas FROM produtos WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL'
  );
  const produtoDoDono = db.prepare('SELECT id, nome, dias_validade, valor_centavos, limite_telas FROM produtos WHERE id = ? AND owner_id = ?');
  const inserir = db.prepare(
    'INSERT INTO clientes (owner_id, nome, contato, contato_hash, produto_id, vencimento, notificacoes, telas, notas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const atualizar = db.prepare(
    `UPDATE clientes SET nome = ?, contato = ?, contato_hash = ?, produto_id = ?, vencimento = ?, notificacoes = ?, telas = ?, notas = ?
     WHERE id = ? AND owner_id = ? AND excluido_em IS NULL`
  );
  // Compare-and-swap: só renova se o cliente AINDA estiver no vencimento que o usuário viu.
  // É atômico (um único UPDATE), então duplo clique, duas abas ou dois pedidos simultâneos = 1 renovação.
  const renovar = db.prepare(
    `UPDATE clientes SET vencimento = ?, renovado_em = CURRENT_TIMESTAMP
     WHERE id = ? AND owner_id = ? AND excluido_em IS NULL AND vencimento = ?`
  );
  const excluir = db.prepare(
    'UPDATE clientes SET excluido_em = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND excluido_em IS NULL'
  );
  // LGPD: exportação inclui cliente já "removido" (os dados ainda existem), mas não o anonimizado
  const paraExportar = db.prepare(
    `SELECT c.*, p.nome AS produto_nome FROM clientes c LEFT JOIN produtos p ON p.id = c.produto_id
     WHERE c.id = ? AND c.owner_id = ? AND c.anonimizado_em IS NULL`
  );
  const cobrancasDoCliente = db.prepare(
    `SELECT id, valor_centavos, vencimento_ref, estado, pago_em, criado_em
       FROM cobrancas WHERE cliente_id = ? AND owner_id = ? ORDER BY id`
  );
  const anonimizar = db.prepare(`${SQL_ANONIMIZAR} WHERE id = ? AND owner_id = ?`);

  router.param('id', (req, res, next, id) => {
    if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    req.clienteId = Number(id);
    return next();
  });

  router.get('/', exigirPermissao('clientes:ler'), (req, res) => {
    res.json(listar.all(req.usuario.contaId).map((l) => paraApi(l, hoje(relogio()))));
  });

  montarRotasLote(router, { db, cripto, relogio, validarCliente, listar, inserir, excluir, aoMudarClientes });

  // Antes de cadastrar: este contato já é de um cliente desta empresa? (só pelo telefone/e-mail normalizado, nunca pelo nome). A tela
  // pergunta se o novo serviço deve ser vinculado ao cadastro existente. O contato vai no corpo (nunca na URL) e nada é gravado.
  const servicosVivosDe = db.prepare("SELECT COUNT(*) AS n FROM contratacoes WHERE cliente_id = ? AND status IN ('ATIVA', 'AGENDADA')");
  router.post('/verificar-contato', exigirPermissao('clientes:escrever'), (req, res) => {
    const c = normalizarContato(req.body?.contato);
    if (c.erro) return res.status(400).json({ erro: c.erro });
    if (c.valor === null) return res.json({ existentes: [] });
    const { contatoHash } = protegerContato(cripto, c.valor, req.usuario.contaId);
    const achados = contatoHash ? mesmoContato.all(req.usuario.contaId, contatoHash) : [];
    return res.json({ existentes: achados.map((d) => ({ id: d.id, nome: d.nome, servicos: servicosVivosDe.get(d.id).n })) });
  });

  router.post('/', exigirPermissao('clientes:escrever'), (req, res) => {
    const { dados, erro } = validarCliente(req.body);
    if (erro) return res.status(400).json({ erro });

    // O produto precisa ser do próprio usuário e estar ativo
    const produto = produtoAtivo.get(dados.produtoId, req.usuario.contaId);
    if (!produto) return res.status(400).json({ erro: 'Produto inválido.' });
    const acima = telasAcimaDoLimite(produto, dados.telas);
    if (acima) return res.status(400).json(acima);

    // O servidor calcula o vencimento; o cliente HTTP nunca envia a data
    // (o admin pode informar um vencimento; sem ele, o servidor calcula pelo plano)
    const vencimento = dados.vencimento ?? calcularVencimento(produto.dias_validade, relogio());
    const { contato, contatoHash } = protegerContato(cripto, dados.contato, req.usuario.contaId);
    const possiveisDuplicados = contatoHash ? mesmoContato.all(req.usuario.contaId, contatoHash).map((d) => ({ id: d.id, nome: d.nome })) : [];
    let info;
    try {
      info = inserir.run(req.usuario.contaId, dados.nome, contato, contatoHash, dados.produtoId, vencimento, dados.notificacoes === false ? 0 : 1, dados.telas ?? null, dados.notas ?? null);
    } catch (e) {
      const t = traduzirErroAssinatura(e, db, req.usuario.contaId); // limite de clientes / assinatura inativa (gatilhos do banco)
      if (t) return res.status(t.status).json(t.corpo);
      throw e;
    }
    espelharCliente(db, Number(info.lastInsertRowid), relogio(), req.usuario.id);
    aoMudarClientes(req.usuario.contaId);
    return res.status(201).json({ ...paraApi(buscar.get(Number(info.lastInsertRowid), req.usuario.contaId), hoje(relogio())), possiveisDuplicados });
  });

  router.put('/:id', exigirPermissao('clientes:escrever'), (req, res) => {
    const { dados, erro } = validarCliente(req.body);
    if (erro) return res.status(400).json({ erro });

    const atual = buscar.get(req.clienteId, req.usuario.contaId);
    if (!atual) return res.status(404).json({ erro: 'Cliente não encontrado.' });

    let vencimento = atual.vencimento;
    let planoDoCliente;
    if (dados.produtoId !== atual.produto_id) {
      // Trocou de produto: precisa ser do usuário e estar ativo; o vencimento recomeça de hoje
      const produto = produtoAtivo.get(dados.produtoId, req.usuario.contaId);
      if (!produto) return res.status(400).json({ erro: 'Produto inválido.' });
      planoDoCliente = produto;
      vencimento = calcularVencimento(produto.dias_validade, relogio());
    } else {
      planoDoCliente = produtoDoDono.get(dados.produtoId, req.usuario.contaId);
      if (!planoDoCliente) return res.status(400).json({ erro: 'Produto inválido.' });
    }
    // limite de telas do plano: só confere quando o valor de telas ou o plano MUDAM (cliente antigo acima do limite segue editável)
    const telasFinais = dados.telas === undefined ? atual.telas : dados.telas;
    if (telasFinais !== atual.telas || dados.produtoId !== atual.produto_id) {
      const acima = telasAcimaDoLimite(planoDoCliente, telasFinais);
      if (acima) return res.status(400).json(acima);
    }
    // (mesmo produto, mesmo arquivado: mantém o vencimento e deixa editar nome/contato)
    if (dados.vencimento) vencimento = dados.vencimento;

    const { contato, contatoHash } = protegerContato(cripto, dados.contato, req.usuario.contaId);
    try {
      atualizar.run(
        dados.nome, contato, contatoHash, dados.produtoId, vencimento,
        dados.notificacoes === undefined ? atual.notificacoes : (dados.notificacoes ? 1 : 0),
        dados.telas === undefined ? atual.telas : dados.telas,
        dados.notas === undefined ? atual.notas : dados.notas,
        req.clienteId, req.usuario.contaId,
      );
    } catch (e) {
      const t = traduzirErroAssinatura(e, db, req.usuario.contaId); // gatilho de telas do plano (corrida)
      if (t) return res.status(t.status).json(t.corpo);
      throw e;
    }
    espelharCliente(db, req.clienteId, relogio(), req.usuario.id);
    return res.json(paraApi(buscar.get(req.clienteId, req.usuario.contaId), hoje(relogio())));
  });

  router.post('/:id/renovar', exigirPermissao('clientes:renovar'), (req, res) => {
    const { vencimentoAtual } = req.body ?? {};
    if (typeof vencimentoAtual !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(vencimentoAtual)) {
      return res.status(400).json({ erro: 'Informe o vencimento atual do cliente.' });
    }

    const agora = relogio();
    const cliente = buscar.get(req.clienteId, req.usuario.contaId);
    if (!cliente) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    if (cliente.vencimento === null) {
      return res.status(400).json({ erro: 'Este cliente não tem vencimento (produto sem validade).' });
    }

    // Vencimento mudou desde que o usuário abriu a tela (ex.: já foi renovado): não renova de novo
    const jaMudou = () => res.status(409).json({
      erro: 'Este cliente já foi renovado. Os dados foram atualizados.',
      cliente: paraApi(buscar.get(req.clienteId, req.usuario.contaId), hoje(agora)),
    });
    if (cliente.vencimento !== vencimentoAtual) return jaMudou();

    const produto = produtoDoDono.get(cliente.produto_id, req.usuario.contaId);
    if (!produto || produto.dias_validade === null) {
      return res.status(400).json({ erro: 'O produto deste cliente não tem validade para renovar.' });
    }

    const novo = novoVencimento(cliente.vencimento, produto.dias_validade, agora);
    // Renovar = receber: a nova data e a cobrança PAGA (valor do plano naquele momento) nascem na MESMA transação.
    // Sem isso o Dashboard não teria o que somar em "Recebido".
    db.exec('BEGIN IMMEDIATE');
    try {
      const info = renovar.run(novo, req.clienteId, req.usuario.contaId, vencimentoAtual);
      if (info.changes === 0) { db.exec('ROLLBACK'); return jaMudou(); } // perdeu a corrida para outro pedido idêntico
      espelharCliente(db, cliente.id, agora, req.usuario.id); // a contratação-espelho acompanha a nova data
      const idServico = contratacaoDoCliente(db, cliente.id);
      const aberta = idServico === null ? undefined : db.prepare("SELECT id, estado FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado IN ('PENDENTE', 'REVISAO_MANUAL')").get(idServico, vencimentoAtual);
      if (aberta?.estado === 'REVISAO_MANUAL') { db.exec('ROLLBACK'); return res.status(409).json({ erro: 'Há uma cobrança em revisão manual para este vencimento. Resolva a revisão antes de renovar.' }); }
      let cobranca;
      if (aberta) {
        db.prepare("UPDATE cobrancas SET estado = 'PAGA', pago_em = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'").run(agora.toISOString(), aberta.id);
        cobranca = { lastInsertRowid: aberta.id };
      } else {
        cobranca = db.prepare(
          "INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, ?, ?, ?, 'PAGA', ?)"
        ).run(req.usuario.contaId, cliente.id, produto.id, idServico, produto.valor_centavos, vencimentoAtual, agora.toISOString());
      }
      // aviso no painel, na MESMA transação: se o pagamento desfaz, ele some junto
      notificarRenovacao(db, { dono: req.usuario.contaId, clienteId: cliente.id, cobrancaId: Number(cobranca.lastInsertRowid), servico: produto.nome, valorCentavos: produto.valor_centavos, pagoEm: agora, vencimentoRef: vencimentoAtual, vencimentoNovo: novo, origem: 'MANUAL' });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    return res.json(paraApi(buscar.get(req.clienteId, req.usuario.contaId), hoje(agora)));
  });

  router.delete('/:id', exigirPermissao('clientes:excluir'), (req, res) => {
    const info = excluir.run(req.clienteId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    logger?.info('cliente_removido', { usuario: req.usuario.id, conta: req.usuario.contaId, clienteId: req.clienteId }); // só ids: sem nome nem contato
    aoMudarClientes(req.usuario.contaId);
    return res.status(204).end();
  });

  // Resumo da ficha do cliente (U5): quem é, quantos serviços tem e em que situação está (a MESMA regra dos cartões do Dashboard).
  // Os serviços em si e o histórico de cada um vêm de /contratacoes (nunca misturados). Sem dinheiro aqui.
  router.get('/:id/ficha', exigirPermissao('clientes:ler'), (req, res) => {
    const dono = req.usuario.contaId;
    const c = buscar.get(req.clienteId, dono);
    if (!c || c.anonimizado_em) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const r = resumoDaFicha.get(req.clienteId);
    const { contato } = lerContato(cripto, c);
    return res.json({
      id: c.id, nome: c.nome, contato, telas: c.telas, notificacoes: c.notificacoes === 1,
      status: situacaoDoCliente({ vivos: r.vivos, vencimento: r.vencimento }, hoje(relogio())),
      servicos: { ativos: r.vivos, total: r.total }, proximoVencimento: r.vencimento,
    });
  });

  // LGPD — direito de acesso/portabilidade: todos os dados que o sistema tem deste titular, em JSON.
  router.get('/:id/exportar', exigirPermissao('clientes:exportar'), (req, res) => {
    const c = paraExportar.get(req.clienteId, req.usuario.contaId);
    if (!c) return res.status(404).json({ erro: 'Cliente não encontrado.' });

    const { contato, indisponivel } = lerContato(cripto, c);
    logger.info('lgpd_exportacao', { usuario: req.usuario.id, conta: req.usuario.contaId, clienteId: c.id });
    res.set('Content-Disposition', `attachment; filename="cliente-${c.id}.json"`);
    return res.json({
      geradoEm: relogio().toISOString(),
      titular: {
        id: c.id,
        nome: c.nome,
        contato,
        ...(indisponivel && { contatoIndisponivel: true }),
        cadastradoEm: paraIso(c.criado_em),
        removidoEm: paraIso(c.excluido_em),
        consentimentoWhatsappEm: paraIso(c.consentimento_whatsapp_em),
        optOutWhatsapp: c.opt_out_whatsapp === 1,
      },
      plano: { produto: c.produto_nome, vencimento: c.vencimento, ultimaRenovacaoEm: paraIso(c.renovado_em) },
      cobrancas: cobrancasDoCliente.all(c.id, req.usuario.contaId).map((b) => ({
        id: b.id,
        valorCentavos: b.valor_centavos,
        vencimento: b.vencimento_ref,
        estado: b.estado,
        pagoEm: paraIso(b.pago_em),
        criadaEm: paraIso(b.criado_em),
      })),
    });
  });

  // LGPD — direito de eliminação: apaga nome, contato e consentimento. As cobranças ficam (obrigação
  // legal/fiscal) e não carregam dado pessoal. Idempotente. Também tira o cliente da lista.
  router.post('/:id/anonimizar', exigirPermissao('clientes:anonimizar'), (req, res) => {
    const info = anonimizar.run(req.clienteId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    apagarSimulacaoDeAnonimizados(db);
    logger.info('lgpd_anonimizacao', { usuario: req.usuario.id, conta: req.usuario.contaId, clienteId: req.clienteId });
    aoMudarClientes(req.usuario.contaId);
    return res.status(204).end();
  });

  return router;
}
