import crypto from 'node:crypto';
import { textoDoPagamento } from '../lib/pagamento-empresa.js';
import { diferencaDias, hoje } from '../lib/datas.js';
import { lerConfig } from '../lib/config-conta.js';
import { lerContato } from '../lib/protecao-dados.js';
import { LIMITE_COM_IMAGEM, LIMITE_SEM_IMAGEM, finalidadeValida, renderizar, resolverTemplate, rotuloFinalidade } from '../lib/templates.js';
import { avaliarEnvio } from '../lib/whatsapp/conexao.js';

// Envio MANUAL de mensagem a um cliente (T35a). O destino vem SEMPRE do cadastro (nunca de um número da requisição).
// Passa pelas mesmas guardas do automático no instante do envio: interruptor, conexão, ciência de risco, opt-out e
// "notificações = Não" (esta, só com confirmação explícita). Cada tentativa vira uma linha na fila (outbox) com o hash do texto.
export const LIMITE_MANUAL_POR_MINUTO = 10;
// Anti-duplicidade (clique duplo, reenvio do mesmo pedido): a MESMA mensagem ao MESMO cliente não sai de novo dentro desta janela.
// Só envios que de fato saíram contam; falha ou bloqueio não impedem tentar outra vez.
export const JANELA_DUPLICIDADE_MS = 30_000;
const FUTURAS = [1, 2, 3, 5, 7];
const MENSAGENS = {
  BLOQUEADO_PLATAFORMA: 'O WhatsApp desta conta foi bloqueado pela plataforma: nenhum envio é feito.',
  PAUSA_GLOBAL: 'Os envios de WhatsApp estão pausados pela plataforma no momento.',
  ASSINATURA_INATIVA: 'A assinatura desta conta não está ativa: nenhum envio é feito.',
  PAUSADO: 'O envio foi pausado automaticamente por muitas falhas. Veja a saúde do WhatsApp e retome quando resolver.',
  DESLIGADO: 'O envio de WhatsApp está desligado. Ligue em WhatsApp.',
  DESCONECTADO: 'O WhatsApp da empresa não está conectado.',
  SEM_CIENCIA: 'Registre a ciência do aviso de risco em WhatsApp antes de enviar.',
  PROVEDOR_INDISPONIVEL: 'O provedor de WhatsApp desta conta não está disponível.',
  SEM_WHATSAPP: 'Este cliente não tem um WhatsApp (telefone) cadastrado.',
  OPT_OUT: 'O cliente pediu para não receber mensagens.',
  SEM_EMPRESA: 'Informe o nome da empresa em Configurações: ele aparece em toda mensagem.',
  DUPLICADA: 'Esta mesma mensagem acabou de ser enviada para este cliente. Se quiser enviar de novo, aguarde alguns segundos.',
};
const controle = (c) => { const n = c.charCodeAt(0); return (n < 32 && n !== 9 && n !== 10 && n !== 13) || n === 127; };
const falha = (status, erro, extra = {}) => ({ status, erro, ...extra });

// Que finalidade combina com a situação do vencimento (o usuário pode trocar).
export function finalidadeSugerida(dias) {
  if (dias === null) return 'cobranca_manual';
  if (dias === 0) return 'vencimento_hoje';
  if (dias > 0) return `dias_futuro_${FUTURAS.find((n) => n >= dias) ?? 7}`;
  return `dias_atraso_${[...FUTURAS].reverse().find((n) => n <= -dias) ?? 1}`;
}

// Dados que preenchem as variáveis do modelo. {link_pagamento} (O5): modo manual = chave Pix da empresa; modo automático = link
// /p/:token da cobrança (ctx.link, calculado por textoDoPagamento).
export const dadosDaMensagem = (ctx) => ({
  nome: ctx.c.nome, servico: ctx.servico ?? '', plano: ctx.p?.nome ?? ctx.servico ?? '', data: ctx.vencimento ?? undefined,
  valorCentavos: ctx.valorCentavos ?? undefined, diasRestantes: ctx.dias ?? undefined,
  link: ctx.link ?? (ctx.cfg.chave_pix ? `Chave Pix: ${ctx.cfg.chave_pix}` : ''), empresa: ctx.cfg.nome_empresa ?? '',
});

export function criarServicoMensagens(db, { provedores, cripto, relogio = () => new Date(), appUrl = 'http://localhost:5173' }) {
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ? AND owner_id = ? AND excluido_em IS NULL AND anonimizado_em IS NULL');
  const contratacaoDe = db.prepare('SELECT * FROM contratacoes WHERE id = ? AND owner_id = ? AND cliente_id = ?');
  const melhorServico = db.prepare("SELECT * FROM contratacoes WHERE cliente_id = ? AND owner_id = ? AND status IN ('ATIVA', 'AGENDADA') ORDER BY proximo_vencimento IS NULL, proximo_vencimento, id LIMIT 1");
  const plano = db.prepare('SELECT id, nome, imagem_arquivo_id FROM produtos WHERE id = ? AND owner_id = ?');
  const pendente = db.prepare("SELECT id, valor_centavos FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado = 'PENDENTE'");
  const ajuste = db.prepare('SELECT valor_centavos FROM contratacao_ajustes WHERE contratacao_id = ? AND aplicado_em IS NULL AND descartado_em IS NULL');
  const jaSaiu = db.prepare("SELECT 1 FROM mensagens_outbox WHERE owner_id = ? AND cliente_id = ? AND tipo = 'MANUAL' AND estado = 'ENVIADA' AND hash_texto = ? AND enviada_em >= ? LIMIT 1");
  const emVoo = new Set(); // pedidos iguais ainda em andamento neste processo (o clique duplo chega antes de o primeiro terminar)
  const recentes = db.prepare("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND tipo = 'MANUAL' AND estado = 'ENVIADA' AND enviada_em >= ?");
  const registrar = db.prepare(
    `INSERT INTO mensagens_outbox (owner_id, cliente_id, contratacao_id, tipo, finalidade, template_id, template_versao, hash_texto, com_imagem, imagem_enviada, estado, motivo, usuario_id, criada_em, enviada_em, provedor_id)
     VALUES (?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // Junta o que a mensagem precisa saber. Devolve { erro } (cliente/serviço inexistente) ou o contexto.
  function contexto(dono, clienteId, contratacaoId) {
    const c = cliente.get(clienteId, dono);
    if (!c) return falha(404, 'Cliente não encontrado.');
    const pedido = contratacaoId !== undefined && contratacaoId !== null;
    const k = pedido ? contratacaoDe.get(contratacaoId, dono, clienteId) : (melhorServico.get(clienteId, dono) ?? null);
    if (pedido && !k) return falha(404, 'Serviço não encontrado.');
    const p = plano.get(k?.produto_id ?? c.produto_id, dono) ?? null;
    const cfg = lerConfig(db, dono);
    const agora = relogio();
    const hojeData = hoje(agora, cfg.fuso);
    const vencimento = k?.proximo_vencimento ?? null;
    const dias = vencimento ? diferencaDias(hojeData, vencimento) : null;
    let valorCentavos = k?.valor_centavos ?? null;
    const aberta = k && vencimento ? pendente.get(k.id, vencimento) : null;
    if (k && vencimento) valorCentavos = aberta?.valor_centavos ?? ajuste.get(k.id)?.valor_centavos ?? k.valor_centavos;
    const link = textoDoPagamento(db, cripto, { dono, cobrancaId: aberta?.id ?? null, base: appUrl });
    const { contato } = lerContato(cripto, c);
    return { c, k, p, cfg, agora, vencimento, dias, valorCentavos, contato, link, servico: k?.nome_servico ?? p?.nome ?? null };
  }

  // O que impede (bloqueios) e o que só merece atenção (avisos), SEM enviar nada.
  function avaliar(dono, ctx) {
    const bloqueios = [];
    const avisos = [];
    const g = avaliarEnvio(db, provedores, dono);
    if (!g.ok) bloqueios.push({ codigo: g.motivo, erro: MENSAGENS[g.motivo] });
    if (!ctx.contato || !ctx.contato.startsWith('+')) bloqueios.push({ codigo: 'SEM_WHATSAPP', erro: MENSAGENS.SEM_WHATSAPP });
    if (ctx.c.opt_out_whatsapp === 1) bloqueios.push({ codigo: 'OPT_OUT', erro: MENSAGENS.OPT_OUT });
    if (!ctx.cfg.nome_empresa) bloqueios.push({ codigo: 'SEM_EMPRESA', erro: MENSAGENS.SEM_EMPRESA });
    if (ctx.c.notificacoes === 0) avisos.push({ codigo: 'SEM_NOTIFICACOES', erro: 'Este cliente está com notificações desligadas. Envie só se for combinado com ele.' });
    return { bloqueios, avisos, provedor: g.ok ? g.provedor : null };
  }

  return {
    // Mensagem JÁ ESCOLHIDA e preenchida para este cliente (e serviço), mais tudo que a tela precisa para decidir.
    previa(dono, clienteId, { finalidade, contratacaoId } = {}) {
      if (finalidade !== undefined && !finalidadeValida(finalidade)) return falha(400, 'Finalidade inválida.');
      const ctx = contexto(dono, clienteId, contratacaoId);
      if (ctx.erro) return ctx;
      const fin = finalidade ?? finalidadeSugerida(ctx.dias);
      const modelo = resolverTemplate(db, dono, fin, ctx.p?.id ?? null);
      const texto = renderizar(modelo.conteudo, dadosDaMensagem(ctx), { formatoData: ctx.cfg.formato_data });
      const { bloqueios, avisos } = avaliar(dono, ctx);
      if (modelo.conteudo.includes('{link_pagamento}') && !ctx.link) avisos.push({ codigo: 'SEM_LINK', erro: 'Ainda não há link de pagamento nem chave Pix configurada: a mensagem ficou sem essa parte. Edite o texto se precisar.' });
      if (ctx.vencimento === null) avisos.push({ codigo: 'SEM_VENCIMENTO', erro: 'Este cliente não tem um vencimento a cobrar: data e valor podem ficar em branco.' });
      const temImagem = ctx.p?.imagem_arquivo_id != null;
      return {
        ok: true,
        finalidade: fin, rotuloFinalidade: rotuloFinalidade(fin), origem: modelo.origem, templateId: modelo.id, comImagem: modelo.comImagem && temImagem, imagemDisponivel: temImagem, produtoId: temImagem ? ctx.p.id : null,
        texto, limite: modelo.comImagem && temImagem ? LIMITE_COM_IMAGEM : LIMITE_SEM_IMAGEM,
        destino: ctx.contato ? `${ctx.contato.slice(0, 3)}••••••${ctx.contato.slice(-4)}` : null,
        notificacoes: ctx.c.notificacoes === 1, servico: ctx.servico, contratacaoId: ctx.k?.id ?? null,
        bloqueios, avisos, pronto: bloqueios.length === 0,
      };
    },

    async enviar(dono, usuarioId, clienteId, corpo) {
      // dono do cliente ANTES de olhar o corpo: cliente alheio é sempre 404, nunca um 400 que revele que ele existe
      if (!cliente.get(clienteId, dono)) return falha(404, 'Cliente não encontrado.');
      const c0 = corpo !== null && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : null;
      if (!c0) return falha(400, 'Envie os dados da mensagem.');
      const { finalidade, contratacaoId, texto, comImagem = false, confirmarSemNotificacao = false, templateId = null } = c0;
      if (!finalidadeValida(finalidade)) return falha(400, 'Finalidade inválida.');
      if (typeof texto !== 'string' || texto.trim().length === 0) return falha(400, 'Escreva a mensagem.');
      if (typeof comImagem !== 'boolean' || typeof confirmarSemNotificacao !== 'boolean') return falha(400, 'Com imagem e confirmação devem ser sim ou não.');
      if (contratacaoId !== undefined && contratacaoId !== null && !Number.isSafeInteger(contratacaoId)) return falha(400, 'Serviço inválido.');
      const ctx = contexto(dono, clienteId, contratacaoId);
      if (ctx.erro) return ctx;

      const hash = crypto.createHash('sha256').update(texto).digest('hex');
      const agoraIso = ctx.agora.toISOString();
      const anotar = (estado, motivo, extra = {}) => registrar.run(dono, clienteId, ctx.k?.id ?? null, finalidade, Number.isSafeInteger(templateId) ? templateId : null, null, hash, extra.comImagem ? 1 : 0, extra.imagemEnviada ? 1 : 0, estado, motivo, usuarioId, agoraIso, estado === 'ENVIADA' ? agoraIso : null, extra.provedorId ?? null);

      const { bloqueios, provedor } = avaliar(dono, ctx);
      if (bloqueios.length > 0) {
        anotar('BLOQUEADA', bloqueios[0].codigo);
        return falha(409, bloqueios[0].erro, { codigo: bloqueios[0].codigo });
      }
      if (ctx.c.notificacoes === 0 && !confirmarSemNotificacao) return falha(409, 'Este cliente está com notificações desligadas. Confirme para enviar mesmo assim.', { codigo: 'CONFIRMAR_SEM_NOTIFICACAO' });

      // Conteúdo final: o que o usuário editou é o que sai. Tem que citar a empresa e não ter variável sobrando.
      const usaImagem = comImagem && ctx.p?.imagem_arquivo_id != null;
      const limite = usaImagem ? LIMITE_COM_IMAGEM : LIMITE_SEM_IMAGEM;
      if ([...texto].some(controle)) return falha(400, 'A mensagem tem algum caractere de controle inválido.');
      if (texto.length > limite) return falha(400, `A mensagem passa de ${limite} caracteres${usaImagem ? ' (limite da legenda com imagem)' : ''}.`);
      if (/\{[a-z_]+\}/.test(texto)) return falha(400, 'Há uma variável não preenchida na mensagem (como {nome}). Apague ou corrija.');
      if (!texto.includes(ctx.cfg.nome_empresa)) return falha(400, `A mensagem precisa citar o nome da empresa (${ctx.cfg.nome_empresa}).`);

      const chave = `${dono}:${clienteId}:${hash}`;
      if (emVoo.has(chave) || jaSaiu.get(dono, clienteId, hash, new Date(ctx.agora.getTime() - JANELA_DUPLICIDADE_MS).toISOString())) return falha(409, MENSAGENS.DUPLICADA, { codigo: 'DUPLICADA' });

      const desde = new Date(ctx.agora.getTime() - 60_000).toISOString();
      if (recentes.get(dono, desde).n >= LIMITE_MANUAL_POR_MINUTO) return falha(429, `Muitos envios seguidos (máximo ${LIMITE_MANUAL_POR_MINUTO} por minuto). Aguarde um instante.`, { codigo: 'LIMITE' });

      let r;
      emVoo.add(chave); // a checagem acima e esta marcação acontecem sem nenhuma espera no meio: dois pedidos não passam juntos
      try {
        r = await provedor.enviarTexto({ dono, tipo: 'MANUAL', para: ctx.contato, texto, comImagem: usaImagem, imagemArquivoId: usaImagem ? ctx.p.imagem_arquivo_id : null, clienteId });
      } catch { r = { ok: false }; } finally { emVoo.delete(chave); }
      if (r?.ok !== true) {
        anotar('FALHOU', 'PROVEDOR', { comImagem: usaImagem });
        return falha(502, 'O provedor de WhatsApp não conseguiu enviar. Tente de novo em instantes.', { codigo: 'FALHOU' });
      }
      const imagemSaiu = usaImagem && r.imagemEnviada !== false;
      const id = Number(anotar('ENVIADA', null, { comImagem: usaImagem, imagemEnviada: imagemSaiu, provedorId: r.id === undefined || r.id === null ? null : String(r.id).slice(0, 100) }).lastInsertRowid);
      return { ok: true, id, estado: 'ENVIADA', imagemEnviada: imagemSaiu, imagemIndisponivel: comImagem && !usaImagem };
    },
  };
}
