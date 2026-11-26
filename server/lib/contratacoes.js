import { hoje, somarDias } from './datas.js';

// Contratações (S2). Enquanto a tela de Clientes ainda grava "cliente + plano" direto no cadastro, cada cliente com plano
// tem UMA contratação-espelho (origem CLIENTE_LEGADO) que acompanha o cadastro: criar, trocar de plano, renovar, importar.
// Assim o modelo novo já nasce completo e consistente; a S6 inverte a fonte da verdade. Tudo é idempotente.
const AGORA_ISO = (agora) => agora.toISOString();

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      cliente: db.prepare('SELECT id, owner_id, produto_id, vencimento, excluido_em FROM clientes WHERE id = ?'),
      plano: db.prepare('SELECT id, nome, valor_centavos, dias_validade FROM produtos WHERE id = ? AND owner_id = ?'),
      espelho: db.prepare("SELECT * FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'"),
      inserir: db.prepare(
        `INSERT INTO contratacoes (owner_id, cliente_id, produto_id, origem, nome_servico, valor_centavos, inicio, validade_inicio,
                                   primeiro_vencimento, proximo_vencimento, modalidade, intervalo, validade_dias, politica_atraso, status)
         VALUES (?, ?, ?, 'CLIENTE_LEGADO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      atualizar: db.prepare(
        `UPDATE contratacoes SET produto_id = ?, nome_servico = ?, valor_centavos = ?, validade_dias = ?, modalidade = ?, intervalo = ?,
                proximo_vencimento = ?, politica_atraso = ?, versao = versao + 1, atualizada_em = CURRENT_TIMESTAMP
          WHERE id = ?`
      ),
      historico: db.prepare(
        `INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, motivo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      comPlano: db.prepare('SELECT id FROM clientes WHERE produto_id IS NOT NULL ORDER BY id'),
    });
  }
  return preparados.get(db);
}

const texto = (v) => (v === null || v === undefined ? null : String(v));
const ORIGEM_ESPELHO = 'Espelho do cadastro do cliente';

// O que o cadastro do cliente + plano "diz" que a contratação deve ser.
function alvoDoCadastro(c, p) {
  const semValidade = c.vencimento === null || p.dias_validade === null;
  return {
    produto_id: p.id,
    nome_servico: p.nome.trim().slice(0, 80),
    valor_centavos: p.valor_centavos,
    validade_dias: p.dias_validade,
    modalidade: semValidade ? 'UNICA' : 'INTERVALO_DIAS',
    intervalo: semValidade ? null : p.dias_validade,
    proximo_vencimento: c.vencimento,
    politica_atraso: semValidade ? 'MANTER_CALENDARIO' : 'RECOMECAR_NO_PAGAMENTO',
  };
}
const CAMPOS = ['produto_id', 'nome_servico', 'valor_centavos', 'validade_dias', 'modalidade', 'intervalo', 'proximo_vencimento', 'politica_atraso'];

// Garante que a contratação-espelho do cliente reflita o cadastro. Devolve 'criado' | 'corrigido' | 'igual' | 'sem_plano'.
export function espelharCliente(db, clienteId, agora = new Date(), usuarioId = null) {
  const q = sql(db);
  const c = q.cliente.get(clienteId);
  if (!c || c.produto_id === null) return 'sem_plano';
  const p = q.plano.get(c.produto_id, c.owner_id);
  if (!p) return 'sem_plano';
  const alvo = alvoDoCadastro(c, p);
  const em = AGORA_ISO(agora);
  const atual = q.espelho.get(clienteId);

  if (!atual) {
    const dia = hoje(agora);
    const inicio = c.vencimento !== null && c.vencimento < dia ? c.vencimento : dia;
    const info = q.inserir.run(
      c.owner_id, c.id, alvo.produto_id, alvo.nome_servico, alvo.valor_centavos, inicio, inicio, c.vencimento ?? inicio, alvo.proximo_vencimento,
      alvo.modalidade, alvo.intervalo, alvo.validade_dias, alvo.politica_atraso, c.excluido_em ? 'CANCELADA' : 'ATIVA',
    );
    q.historico.run(c.owner_id, Number(info.lastInsertRowid), usuarioId, em, 'CRIADA', null, null, null, ORIGEM_ESPELHO);
    return 'criado';
  }

  const mudou = CAMPOS.filter((k) => texto(atual[k]) !== texto(alvo[k]));
  if (mudou.length === 0) return 'igual';
  q.atualizar.run(alvo.produto_id, alvo.nome_servico, alvo.valor_centavos, alvo.validade_dias, alvo.modalidade, alvo.intervalo, alvo.proximo_vencimento, alvo.politica_atraso, atual.id);
  for (const campo of mudou) q.historico.run(c.owner_id, atual.id, usuarioId, em, 'ALTERADA', campo, texto(atual[campo]), texto(alvo[campo]), ORIGEM_ESPELHO);
  return 'corrigido';
}

// Id da contratação-espelho (para ligar a cobrança da renovação a ela).
export const contratacaoDoCliente = (db, clienteId) => sql(db).espelho.get(clienteId)?.id ?? null;

// Passa por todos os clientes com plano. Para rodar na inicialização (rede de segurança contra queda entre a gravação do
// cliente e a do espelho). Idempotente.
export function reconciliarEspelhos(db, agora = new Date()) {
  const q = sql(db);
  const total = { criados: 0, corrigidos: 0 };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { id } of q.comPlano.all()) {
      const r = espelharCliente(db, id, agora);
      if (r === 'criado') total.criados += 1;
      else if (r === 'corrigido') total.corrigidos += 1;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return total;
}

// Quando a cobrança de um vencimento deve NASCER: na data do primeiro aviso (o mais distante) ou no próprio vencimento se não há
// aviso antecipado, e nunca antes do início do serviço. A criação do serviço não gera cobrança; quem gera é a régua (T35b).
export function dataDeGeracao({ inicio, vencimento, antes }) {
  const maior = antes.length ? Math.max(...antes) : 0;
  const alvo = somarDias(vencimento, -maior);
  return alvo < inicio ? inicio : alvo;
}

// Serviços com início no futuro viram ATIVA quando o dia chega (dia de São Paulo; padrão até a empresa ter fuso próprio).
export function ativarAgendadas(db, agora = new Date(), dono = null) {
  const dia = hoje(agora);
  const lista = db.prepare("SELECT id, owner_id FROM contratacoes WHERE status = 'AGENDADA' AND inicio <= ? AND (? IS NULL OR owner_id = ?)").all(dia, dono, dono);
  if (lista.length === 0) return 0;
  const atualizar = db.prepare("UPDATE contratacoes SET status = 'ATIVA', versao = versao + 1, atualizada_em = CURRENT_TIMESTAMP WHERE id = ? AND status = 'AGENDADA'");
  const hist = db.prepare("INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, motivo) VALUES (?, ?, NULL, ?, 'ALTERADA', 'status', 'AGENDADA', 'ATIVA', 'Início do serviço')");
  let n = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of lista) {
      if (Number(atualizar.run(k.id).changes) === 1) { hist.run(k.owner_id, k.id, agora.toISOString()); n += 1; }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}
