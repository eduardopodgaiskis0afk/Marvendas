import { AAD } from './chave-adm.js';
import { gerarConjunto } from './chaves-resgate.js';
import { CUSTO_PRODUCAO, gerarHash, validarPolitica } from './senha.js';
import { gerarSegredo, uriOtpauth, verificarTotp } from './totp.js';

// Núcleo do Super ADM: único lugar que GRAVA a conta (não existe credencial no código-fonte nem em migração).
// Tudo o que é segredo entra por `instalar`, chamado só pelo comando `npm run adm:setup`.

export class ErroSetup extends Error {}

const USUARIOS_FRACOS = new Set(['admin', 'administrador', 'administrator', 'root', 'superadmin', 'super-admin', 'super_admin', 'superadm', 'adm', 'dono', 'owner', 'user', 'usuario', 'teste', 'test']);
const USUARIO_VALIDO = /^[A-Za-z0-9._-]{3,64}$/;
const EMAIL_VALIDO = /^[^\s@<>,;"']{1,64}@[^\s@<>,;"']{1,255}\.[^\s@<>,;"']{2,}$/;

export const normalizarEmail = (email) => String(email ?? '').trim().toLowerCase();
export const normalizarUsuario = (u) => String(u ?? '').trim();

export function criarNucleo({ adm, cripto, custo = CUSTO_PRODUCAO, relogio = () => new Date() }) {
  const configurado = () => adm.prepare('SELECT 1 FROM adm_usuario WHERE id = 1').get() !== undefined;

  // Instala a conta UMA vez. Valida tudo ANTES de gravar e grava numa transação só: ou fica completo ou não fica nada.
  //  - senha: política forte (e sem conter o usuário/e-mail)
  //  - TOTP: o dono precisa provar que o aplicativo funciona (código atual) antes de a conta existir
  //  - chaves de resgate: devolvidas em claro UMA vez; no banco só hash
  async function instalar({ username, senha, email, segredoTotp, codigoTotp, exigirTotp = true }) {
    if (configurado()) throw new ErroSetup('O Super ADM já está configurado. Para recuperar o acesso use o painel de segurança ou `npm run adm:resgate`.');

    const usuario = normalizarUsuario(username);
    if (!USUARIO_VALIDO.test(usuario)) throw new ErroSetup('Usuário inválido: use 3 a 64 caracteres (letras, números, ponto, hífen e sublinhado).');
    if (USUARIOS_FRACOS.has(usuario.toLowerCase())) throw new ErroSetup('Esse usuário é fácil de adivinhar. Escolha outro.');

    const mail = normalizarEmail(email);
    if (!EMAIL_VALIDO.test(mail) || mail.length > 254) throw new ErroSetup('E-mail oficial inválido.');

    const problema = validarPolitica(senha, { proibidos: [usuario, mail.split('@')[0]] });
    if (problema) throw new ErroSetup(problema);

    const agora = relogio();
    // Com o 2FA desligado o segredo guardado é descartável (ninguém o conhece); religar exige `adm:resgate`.
    const passo = exigirTotp ? verificarTotp(segredoTotp, String(codigoTotp ?? ''), { agora }) : 0;
    if (passo === null) throw new ErroSetup('Código de 6 dígitos incorreto ou expirado. O aplicativo precisa estar funcionando antes de concluir.');

    const senhaHash = await gerarHash(senha, custo);
    const { chaves, linhas } = gerarConjunto();
    const t = agora.toISOString();

    adm.exec('BEGIN IMMEDIATE');
    try {
      if (configurado()) throw new ErroSetup('O Super ADM já está configurado.'); // corrida entre dois setups
      adm.prepare('INSERT INTO adm_usuario (id, username, senha_hash, senha_alterada_em, criado_em) VALUES (1, ?, ?, ?, ?)').run(usuario, senhaHash, t, t);
      adm.prepare(
        `INSERT INTO adm_seguranca (id, email_cifrado, email_hash, totp_cifrado, totp_ultimo_passo, chaves_geradas_em, setup_concluido_em)
         VALUES (1, ?, ?, ?, ?, ?, ?)`
      ).run(cripto.cifrar(mail, AAD.email), cripto.hash(mail), cripto.cifrar(segredoTotp, AAD.totp), passo, t, t);
      const ins = adm.prepare('INSERT INTO adm_chaves_resgate (lote, numero, sal, hash) VALUES (1, ?, ?, ?)');
      for (const l of linhas) ins.run(l.numero, l.sal, l.hash);
      adm.exec('COMMIT');
    } catch (erro) {
      adm.exec('ROLLBACK');
      throw erro;
    }
    return { chaves };
  }

  // ---------- leituras ----------
  const lerSeguranca = () => adm.prepare('SELECT * FROM adm_seguranca WHERE id = 1').get();
  const emailAtivo = () => { const s = lerSeguranca(); return s ? cripto.decifrar(s.email_cifrado, AAD.email) : null; };
  const emailPendente = () => { const s = lerSeguranca(); return s?.email_pendente_cifrado ? cripto.decifrar(s.email_pendente_cifrado, AAD.emailPendente) : null; };
  const hashEmailAtivo = () => lerSeguranca()?.email_hash ?? null;
  const loteAtual = () => adm.prepare('SELECT max(lote) AS l FROM adm_chaves_resgate').get().l ?? 0;
  const chavesAtivas = () => adm.prepare('SELECT numero, sal, hash FROM adm_chaves_resgate WHERE lote = ? AND usada_em IS NULL').all(loteAtual());

  // E-mail novo (troca pelo painel) só passa a valer para recuperação depois da carência de 24 h.
  function aplicarEmailPendenteVencido() {
    const s = lerSeguranca();
    if (!s?.email_pendente_ativa_em || s.email_pendente_ativa_em > relogio().toISOString()) return false;
    // o AAD amarra o texto cifrado ao campo: ao mudar de coluna, decifra com o AAD do pendente e recifra com o do ativo
    const mail = cripto.decifrar(s.email_pendente_cifrado, AAD.emailPendente);
    adm.prepare(
      `UPDATE adm_seguranca SET email_cifrado = ?, email_hash = ?, email_pendente_cifrado = NULL, email_pendente_hash = NULL,
         email_pendente_ativa_em = NULL WHERE id = 1`
    ).run(cripto.cifrar(mail, AAD.email), cripto.hash(mail));
    return true;
  }

  // Novo lote de chaves de resgate: as anteriores deixam de existir para conferência (só o lote mais novo vale).
  function regenerarChaves() {
    const { chaves, linhas } = gerarConjunto();
    const lote = loteAtual() + 1;
    adm.exec('BEGIN IMMEDIATE');
    try {
      const ins = adm.prepare('INSERT INTO adm_chaves_resgate (lote, numero, sal, hash) VALUES (?, ?, ?, ?)');
      for (const l of linhas) ins.run(lote, l.numero, l.sal, l.hash);
      adm.prepare('DELETE FROM adm_chaves_resgate WHERE lote < ?').run(lote);
      adm.prepare('UPDATE adm_seguranca SET chaves_geradas_em = ?, forcar_rotacao_chaves = 0 WHERE id = 1').run(relogio().toISOString());
      adm.exec('COMMIT');
    } catch (e) { adm.exec('ROLLBACK'); throw e; }
    return { chaves };
  }

  // ---------- recuperação ----------
  // Aplica o resultado de uma recuperação numa transação só. Cada "ficha" gasta (código do e-mail, etapa, chave)
  // é consumida por compare-and-swap: se qualquer uma já foi usada, NADA muda.
  async function recuperar({ senha, totpSegredo, totpPasso, emailNovo, chaveNumero, otpId, ticketId }) {
    const u = adm.prepare('SELECT username FROM adm_usuario WHERE id = 1').get();
    if (!u) throw new ErroSetup('Super ADM não configurado.');
    const mail = emailNovo === undefined ? null : normalizarEmail(emailNovo);
    if (mail !== null && (!EMAIL_VALIDO.test(mail) || mail.length > 254)) throw new ErroSetup('E-mail oficial inválido.');
    const problema = validarPolitica(senha, { proibidos: [u.username, (mail ?? emailAtivo() ?? '').split('@')[0]] });
    if (problema) throw new ErroSetup(problema);
    const senhaHash = await gerarHash(senha, custo);
    const t = relogio().toISOString();
    const gastar = (sql, ...args) => {
      if (Number(adm.prepare(sql).run(t, ...args).changes) !== 1) throw new ErroSetup('Etapa de recuperação já usada ou expirada.');
    };

    adm.exec('BEGIN IMMEDIATE');
    try {
      if (otpId !== undefined) gastar('UPDATE adm_recuperacoes SET usado_em = ? WHERE id = ? AND usado_em IS NULL', otpId);
      if (ticketId !== undefined) gastar('UPDATE adm_recuperacao_tickets SET usado_em = ? WHERE id = ? AND usado_em IS NULL', ticketId);
      if (chaveNumero !== undefined) {
        gastar('UPDATE adm_chaves_resgate SET usada_em = ? WHERE lote = ? AND numero = ? AND usada_em IS NULL', loteAtual(), chaveNumero);
        adm.prepare('UPDATE adm_seguranca SET forcar_rotacao_chaves = 1 WHERE id = 1').run();
      }
      adm.prepare('UPDATE adm_usuario SET senha_hash = ?, senha_alterada_em = ?, exigir_recuperacao = 0 WHERE id = 1').run(senhaHash, t);
      if (totpSegredo !== undefined) {
        adm.prepare('UPDATE adm_seguranca SET totp_cifrado = ?, totp_pendente_cifrado = NULL, totp_ultimo_passo = ? WHERE id = 1').run(cripto.cifrar(totpSegredo, AAD.totp), totpPasso);
      }
      if (mail !== null) {
        adm.prepare(
          `UPDATE adm_seguranca SET email_cifrado = ?, email_hash = ?, email_pendente_cifrado = NULL, email_pendente_hash = NULL,
             email_pendente_ativa_em = NULL WHERE id = 1`
        ).run(cripto.cifrar(mail, AAD.email), cripto.hash(mail));
      }
      adm.exec('COMMIT');
    } catch (e) { adm.exec('ROLLBACK'); throw e; }
  }

  // ---------- painel "Segurança da Conta" (quem chama já confirmou senha atual + código 2FA) ----------
  const CARENCIA_EMAIL_MS = 24 * 60 * 60 * 1000;

  function trocarUsuario(novo) {
    const usuario = normalizarUsuario(novo);
    if (!USUARIO_VALIDO.test(usuario)) throw new ErroSetup('Usuário inválido: use 3 a 64 caracteres (letras, números, ponto, hífen e sublinhado).');
    if (USUARIOS_FRACOS.has(usuario.toLowerCase())) throw new ErroSetup('Esse usuário é fácil de adivinhar. Escolha outro.');
    adm.prepare('UPDATE adm_usuario SET username = ? WHERE id = 1').run(usuario);
  }

  async function trocarSenha(nova) {
    const u = adm.prepare('SELECT username FROM adm_usuario WHERE id = 1').get();
    const problema = validarPolitica(nova, { proibidos: [u.username, (emailAtivo() ?? '').split('@')[0]] });
    if (problema) throw new ErroSetup(problema);
    adm.prepare('UPDATE adm_usuario SET senha_hash = ?, senha_alterada_em = ? WHERE id = 1').run(await gerarHash(nova, custo), relogio().toISOString());
  }

  // E-mail novo: o ATUAL continua valendo para recuperação por 24 h (quem roubou a sessão não sequestra a recuperação).
  function pedirTrocaEmail(novoEmail) {
    const mail = normalizarEmail(novoEmail);
    if (!EMAIL_VALIDO.test(mail) || mail.length > 254) throw new ErroSetup('E-mail oficial inválido.');
    if (mail === emailAtivo()) throw new ErroSetup('Esse já é o e-mail oficial atual.');
    const ativaEm = new Date(relogio().getTime() + CARENCIA_EMAIL_MS).toISOString();
    adm.prepare('UPDATE adm_seguranca SET email_pendente_cifrado = ?, email_pendente_hash = ?, email_pendente_ativa_em = ? WHERE id = 1')
      .run(cripto.cifrar(mail, AAD.emailPendente), cripto.hash(mail), ativaEm);
    return { ativaEm, novo: mail };
  }

  function cancelarEmailPendente() {
    adm.prepare('UPDATE adm_seguranca SET email_pendente_cifrado = NULL, email_pendente_hash = NULL, email_pendente_ativa_em = NULL WHERE id = 1').run();
  }

  // Reconfigurar o 2FA: o segredo novo fica PENDENTE até o primeiro código do aplicativo novo confirmar.
  function iniciarNovoTotp() {
    const segredo = gerarSegredo();
    adm.prepare('UPDATE adm_seguranca SET totp_pendente_cifrado = ? WHERE id = 1').run(cripto.cifrar(segredo, AAD.totpPendente));
    return { segredo, uri: uriOtpauth({ segredo, conta: adm.prepare('SELECT username FROM adm_usuario WHERE id = 1').get().username }) };
  }

  function confirmarNovoTotp(codigo) {
    const s = lerSeguranca();
    if (!s?.totp_pendente_cifrado) return false;
    const segredo = cripto.decifrar(s.totp_pendente_cifrado, AAD.totpPendente);
    const passo = verificarTotp(segredo, String(codigo ?? ''), { agora: relogio() });
    if (passo === null) return false;
    adm.prepare('UPDATE adm_seguranca SET totp_cifrado = ?, totp_pendente_cifrado = NULL, totp_ultimo_passo = ? WHERE id = 1').run(cripto.cifrar(segredo, AAD.totp), passo);
    return true;
  }

  // Perda total (sem e-mail, sem app, sem chaves): só com acesso ao servidor (npm run adm:resgate).
  async function resgatarNoServidor({ senha, emailNovo, segredoTotp, codigoTotp, exigirTotp = true }) {
    const passo = exigirTotp ? verificarTotp(segredoTotp, String(codigoTotp ?? ''), { agora: relogio() }) : 0;
    if (passo === null) throw new ErroSetup('Código de 6 dígitos incorreto ou expirado.');
    await recuperar({ senha, emailNovo, totpSegredo: segredoTotp, totpPasso: passo });
    return regenerarChaves();
  }

  return {
    configurado, instalar, lerSeguranca, emailAtivo, emailPendente, hashEmailAtivo, loteAtual, chavesAtivas,
    aplicarEmailPendenteVencido, regenerarChaves, recuperar, resgatarNoServidor,
    trocarUsuario, trocarSenha, pedirTrocaEmail, cancelarEmailPendente, iniciarNovoTotp, confirmarNovoTotp,
  };
}
