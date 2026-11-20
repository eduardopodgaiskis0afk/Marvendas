import { CHAVE_CONTA, TETO_CONTA_MIN, TETO_IP_MIN, chaveDeIp, mensagemBloqueio } from './bloqueio.js';
import { redeAproximada, resumoDoNavegador } from './eventos.js';

// Confirmação de identidade para ações sensíveis: senha atual + código 2FA NOVO, no corpo da própria requisição.
// Compartilhada pelo painel de segurança e pelas ações sobre contas. Erros contam no MESMO bloqueio do login e a
// senha errada não gasta o código do dono.
export const MSG_CONFIRMACAO = 'Senha ou código incorretos. Se o código já foi usado, aguarde o próximo.';

export function criarConfirmacao({ verificacao, bloqueio, eventos, alertas, tratarErro = () => false }) {
  const contexto = (req) => ({ rede: redeAproximada(req.ip), ua: resumoDoNavegador(req.headers['user-agent']) });

  // true = confirmado; senão já respondeu (429/401)
  async function confirmado(req, res) {
    const b = bloqueio.verificar(chaveDeIp(req.ip), CHAVE_CONTA);
    if (b.bloqueado) { res.set('Retry-After', String(b.segundos)); res.status(429).json({ erro: mensagemBloqueio(b.segundos) }); return false; }
    const { senha, codigo } = req.body ?? {};
    const senhaOk = await verificacao.senhaAtual(senha);
    const codigoOk = senhaOk && verificacao.codigo(codigo); // só gasta o código se a senha confere
    if (senhaOk && codigoOk) { bloqueio.registrarSucesso(chaveDeIp(req.ip), CHAVE_CONTA); return true; }
    const c = contexto(req);
    const a1 = bloqueio.registrarFalha(chaveDeIp(req.ip), TETO_IP_MIN);
    const a2 = bloqueio.registrarFalha(CHAVE_CONTA, TETO_CONTA_MIN);
    eventos.registrar({ tipo: 'confirmacao_falha', rede: c.rede, ua: c.ua });
    if (a1.bloqueadoPorMin || a2.bloqueadoPorMin) alertas.bloqueio({ rede: c.rede, navegador: c.ua });
    res.status(401).json({ erro: MSG_CONFIRMACAO });
    return false;
  }

  // Envolve um handler: só roda depois de confirmado. `tratarErro(e, res)` converte erros de domínio em resposta
  // (devolve true se tratou); qualquer outro erro vai para o tratador geral.
  const executar = (fn) => async (req, res, next) => {
    try {
      if (!(await confirmado(req, res))) return undefined;
      return await fn(req, res);
    } catch (e) {
      if (tratarErro(e, res)) return undefined;
      return next(e);
    }
  };

  return { confirmado, executar, contexto };
}
