import { ErroConta } from './contas.js';
import { FORMATOS_DATA } from './formato-data.js';
import { finalidadeValida, listaPadroes, renderizar, rotuloFinalidade, validarConteudo, VARIAVEIS } from './templates.js';

// Textos padrão do SISTEMA editados pelo Super ADM (T21). Só plataforma.db e só modelos com variáveis. Mesma validação dos
// modelos das empresas (allowlist de variáveis, {empresa} obrigatória, pior caso de tamanho). Edição com versão (CAS); "restaurar"
// apaga a linha e volta ao padrão do código. O que o Super ADM muda vale para contas NOVAS (cópia na criação).
export const EXEMPLO_CARLOS = Object.freeze({
  nome: 'Carlos', servico: 'Musculação', plano: 'Plano Mensal', data: '2026-11-20', valorCentavos: 12000, diasRestantes: 3,
  link: 'https://exemplo.com.br/p/abc123', empresa: 'Academia Forma',
});

const auditar = (plataforma, agora, acao, detalhe) => plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)').run(agora.toISOString(), 'super_adm', acao, String(detalhe).slice(0, 200));

export function listarTemplatesSistema(plataforma) {
  const salvos = new Map(plataforma.prepare('SELECT finalidade, conteudo, versao FROM templates_sistema').all().map((r) => [r.finalidade, r]));
  const linha = (finalidade, conteudoPadrao) => {
    const s = salvos.get(finalidade);
    return { finalidade, rotulo: rotuloFinalidade(finalidade), conteudo: s ? s.conteudo : conteudoPadrao, personalizado: Boolean(s), versao: s ? s.versao : 0 };
  };
  const padroes = listaPadroes();
  const nomes = new Set(padroes.map((p) => p.finalidade));
  const extras = [...salvos.keys()].filter((f) => !nomes.has(f)).sort().map((f) => linha(f, ''));
  return [...padroes.map((p) => linha(p.finalidade, p.conteudo)), ...extras];
}

export function salvarTemplateSistema(plataforma, { finalidade, conteudo, versao }, agora = new Date()) {
  if (!finalidadeValida(finalidade)) throw new ErroConta('Finalidade inválida.', 404);
  if (!Number.isSafeInteger(versao) || versao < 0) throw new ErroConta('Informe a versão que você está vendo.');
  const v = validarConteudo(conteudo, { comImagem: false });
  if (v.erro) throw new ErroConta(v.erro);
  const t = agora.toISOString();
  const atual = plataforma.prepare('SELECT versao FROM templates_sistema WHERE finalidade = ?').get(finalidade);
  if ((atual?.versao ?? 0) !== versao) throw new ErroConta('Este texto foi alterado por outra pessoa. Recarregue a lista.', 409);
  if (atual) {
    const r = plataforma.prepare('UPDATE templates_sistema SET conteudo = ?, versao = versao + 1, atualizado_em = ? WHERE finalidade = ? AND versao = ?').run(conteudo, t, finalidade, versao);
    if (Number(r.changes) !== 1) throw new ErroConta('Este texto foi alterado por outra pessoa. Recarregue a lista.', 409);
  } else {
    try { plataforma.prepare('INSERT INTO templates_sistema (finalidade, conteudo, versao, atualizado_em) VALUES (?, ?, 1, ?)').run(finalidade, conteudo, t); } catch (e) {
      if (e?.errcode === 1555 || e?.errcode === 2067 || /UNIQUE|PRIMARY/i.test(String(e?.message))) throw new ErroConta('Este texto foi alterado por outra pessoa. Recarregue a lista.', 409);
      throw e;
    }
  }
  auditar(plataforma, agora, 'template_sistema_alterado', finalidade);
  return listarTemplatesSistema(plataforma).find((x) => x.finalidade === finalidade);
}

export function restaurarTemplateSistema(plataforma, finalidade, agora = new Date()) {
  if (!finalidadeValida(finalidade)) throw new ErroConta('Finalidade inválida.', 404);
  const r = plataforma.prepare('DELETE FROM templates_sistema WHERE finalidade = ?').run(finalidade);
  if (Number(r.changes) === 1) auditar(plataforma, agora, 'template_sistema_restaurado', finalidade);
  return listarTemplatesSistema(plataforma).find((x) => x.finalidade === finalidade);
}

// Prévia com o exemplo "Carlos / academia" no formato escolhido.
export function previaTemplateSistema(conteudo, formatoData = 'DD/MM/AAAA') {
  if (!FORMATOS_DATA.includes(formatoData)) throw new ErroConta('Formato de data inválido.');
  const v = validarConteudo(conteudo, { comImagem: false });
  if (v.erro) throw new ErroConta(v.erro);
  return { texto: renderizar(conteudo, EXEMPLO_CARLOS, { formatoData }), tamanhoMaximo: v.piorCaso };
}

export const VARIAVEIS_PERMITIDAS = VARIAVEIS;
export { FORMATOS_DATA };
