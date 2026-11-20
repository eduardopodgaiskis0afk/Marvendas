import crypto from 'node:crypto';

// Bloqueio progressivo no adm.db (uma conta só + cada IP). 5 falhas seguidas bloqueiam por 1 min; cada falha
// seguinte dobra (2, 4, 8…) até o teto. Sucesso zera. Sem falha por 24 h, recomeça.
// Trade-off assumido: quem erra de propósito pode atrasar o dono por até `maxMin` minutos. É o preço de impedir
// adivinhação; o teto da conta é curto (15 min) e o dono ainda tem a recuperação por e-mail + app.

const MINUTO = 60 * 1000;
const JANELA_RESET_MS = 24 * 60 * MINUTO;
export const FALHAS_ATE_BLOQUEAR = 5;
export const TETO_CONTA_MIN = 15;
export const TETO_IP_MIN = 60;

export const duracaoMin = (falhas, maxMin) => (falhas < FALHAS_ATE_BLOQUEAR ? 0 : Math.min(maxMin, 2 ** (falhas - FALHAS_ATE_BLOQUEAR)));

export const chaveDeIp = (ip) => `ip:${crypto.createHash('sha256').update(String(ip ?? '')).digest('hex').slice(0, 32)}`;
export const CHAVE_CONTA = 'conta';

export function criarBloqueio(adm, relogio = () => new Date()) {
  const ler = adm.prepare('SELECT falhas, bloqueado_ate, atualizado_em FROM adm_tentativas WHERE chave = ?');
  const gravar = adm.prepare(
    `INSERT INTO adm_tentativas (chave, falhas, bloqueado_ate, atualizado_em) VALUES (?, ?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET falhas = excluded.falhas, bloqueado_ate = excluded.bloqueado_ate, atualizado_em = excluded.atualizado_em`
  );
  const apagar = adm.prepare('DELETE FROM adm_tentativas WHERE chave = ?');
  const limparAntigas = adm.prepare('DELETE FROM adm_tentativas WHERE atualizado_em < ?');

  return {
    // { bloqueado:false } | { bloqueado:true, segundos } — o maior bloqueio entre as chaves informadas
    verificar(...chaves) {
      const agora = relogio();
      let segundos = 0;
      for (const chave of chaves) {
        const l = ler.get(chave);
        if (l?.bloqueado_ate && l.bloqueado_ate > agora.toISOString()) segundos = Math.max(segundos, Math.ceil((new Date(l.bloqueado_ate) - agora) / 1000));
      }
      return segundos > 0 ? { bloqueado: true, segundos } : { bloqueado: false };
    },

    // devolve { falhas, bloqueadoPorMin } (bloqueadoPorMin > 0 quando ESTA falha acabou de bloquear)
    registrarFalha(chave, maxMin) {
      const agora = relogio();
      const l = ler.get(chave);
      const vencida = l && agora - new Date(l.atualizado_em) > JANELA_RESET_MS;
      const falhas = (l && !vencida ? l.falhas : 0) + 1;
      const minutos = duracaoMin(falhas, maxMin);
      gravar.run(chave, falhas, minutos ? new Date(agora.getTime() + minutos * MINUTO).toISOString() : null, agora.toISOString());
      limparAntigas.run(new Date(agora.getTime() - JANELA_RESET_MS).toISOString());
      return { falhas, bloqueadoPorMin: minutos };
    },

    registrarSucesso(...chaves) {
      for (const c of chaves) apagar.run(c);
    },
  };
}

export const mensagemBloqueio = (segundos) => {
  const minutos = Math.max(1, Math.ceil(segundos / 60));
  return `Muitas tentativas. Tente novamente em ${minutos} minuto${minutos > 1 ? 's' : ''}.`;
};
