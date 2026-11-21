import crypto from 'node:crypto';
import { AAD } from './chave-adm.js';
import { conferir, gerarHash, hashFalso, precisaRehash, TAMANHO_MAX } from './senha.js';
import { verificarTotp } from './totp.js';

// Verificações dos dois fatores do Super ADM, reutilizadas pelo login, pelo step-up, pela recuperação e pelo painel
// de segurança. Aqui moram as duas garantias que não podem variar entre rotas:
//  - TEMPO NEUTRO: o bcrypt roda SEMPRE (contra um hash falso se o usuário não existe ou a conta nem foi criada)
//  - ANTI-REPLAY: um código TOTP só vale uma vez (compare-and-swap no último passo aceito)
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();

// `exigir2fa = false` (decisão do dono nesta fase): o segundo fator não é pedido em lugar nenhum; `codigo()` passa a
// aceitar sempre. Ligar de novo é só mudar a chave (ADM_2FA=ligado) e refazer o 2FA com `npm run adm:resgate`.
export function criarVerificacao({ adm, cripto, custo, relogio = () => new Date(), exigir2fa = true }) {
  const falso = hashFalso(custo);

  const lerUsuario = () => adm.prepare('SELECT username, senha_hash, exigir_recuperacao FROM adm_usuario WHERE id = 1').get();

  async function rehashSePreciso(senha, hash) {
    if (precisaRehash(hash, custo)) {
      adm.prepare('UPDATE adm_usuario SET senha_hash = ? WHERE id = 1').run(await gerarHash(senha, custo));
    }
  }

  return {
    lerUsuario,

    // Usuário + senha. `ok` só se AMBOS conferem. Sempre faz a conta do bcrypt (tempo igual para qualquer entrada).
    async usuarioESenha(username, senha) {
      const u = lerUsuario();
      const textoOk = typeof username === 'string' && typeof senha === 'string' && username.length <= 64 && senha.length <= TAMANHO_MAX;
      const senhaOk = await conferir(textoOk ? senha : '', u ? u.senha_hash : falso);
      const usuarioOk = Boolean(u) && textoOk && crypto.timingSafeEqual(sha(u.username), sha(username));
      const ok = Boolean(u) && textoOk && usuarioOk && senhaOk;
      if (ok) await rehashSePreciso(senha, u.senha_hash);
      return { ok, suspenso: ok && u.exigir_recuperacao === 1, username: ok ? u.username : null };
    },

    // Só a senha (confirmação de ações sensíveis, com a sessão já aberta)
    async senhaAtual(senha) {
      const u = lerUsuario();
      const textoOk = typeof senha === 'string' && senha.length <= TAMANHO_MAX;
      const senhaOk = await conferir(textoOk ? senha : '', u ? u.senha_hash : falso);
      return Boolean(u) && textoOk && senhaOk;
    },

    // Código do aplicativo. Consome o passo (anti-replay) quando confere.
    codigo(codigo) {
      if (!exigir2fa) return true;
      const s = adm.prepare('SELECT totp_cifrado, totp_ultimo_passo FROM adm_seguranca WHERE id = 1').get();
      if (!s) return false;
      const passo = verificarTotp(cripto.decifrar(s.totp_cifrado, AAD.totp), codigo, { agora: relogio(), ultimoPasso: s.totp_ultimo_passo });
      if (passo === null) return false;
      // CAS: se duas requisições usarem o mesmo código ao mesmo tempo, só uma vence
      return Number(adm.prepare('UPDATE adm_seguranca SET totp_ultimo_passo = ? WHERE id = 1 AND totp_ultimo_passo < ?').run(passo, passo).changes) === 1;
    },
  };
}
