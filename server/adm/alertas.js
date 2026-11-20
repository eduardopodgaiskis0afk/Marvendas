import crypto from 'node:crypto';
import { AAD } from './chave-adm.js';

// Alertas de segurança por e-mail para o e-mail OFICIAL do Super ADM, com link "Não fui eu".
// Texto simples. Nunca inclui senha, código, IP completo nem o segredo do 2FA. O e-mail sai em segundo plano
// (a resposta HTTP não espera nem varia com o envio) e uma falha de envio nunca derruba o login.
const HORA = 60 * 60 * 1000;
export const VALIDADE_NAO_FUI_EU_MS = 24 * HORA;
const hashDoToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

const fmt = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'full', timeStyle: 'short' }).format(d);

export function criarAlertas({ adm, cripto, email, relogio = () => new Date(), agendar, logger, admUrl }) {
  const enviarEmTarefa = agendar ?? ((tarefa) => { setImmediate(() => tarefa().catch(() => {})); });
  const ultimoDeTipo = new Map(); // limita alertas repetidos (bloqueios) a 1 por hora

  const emailOficial = () => {
    const s = adm.prepare('SELECT email_cifrado FROM adm_seguranca WHERE id = 1').get();
    return s ? cripto.decifrar(s.email_cifrado, AAD.email) : null;
  };

  // Cria o token de "Não fui eu" (só o hash fica no banco) e devolve o link. O token vai no FRAGMENTO (#), que o
  // navegador não envia ao servidor nem a sites externos (não aparece em logs, nem em Referer).
  function linkNaoFuiEu() {
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = relogio().getTime();
    adm.prepare('INSERT INTO adm_nao_fui_eu (token_hash, criado_em, expira_em) VALUES (?, ?, ?)')
      .run(hashDoToken(token), new Date(agora).toISOString(), new Date(agora + VALIDADE_NAO_FUI_EU_MS).toISOString());
    return `${admUrl}#nao-fui-eu/${token}`;
  }

  function alertar({ tipo, assunto, corpo, rede, navegador, comLink = true, limitarPorHora = false, para: destino }) {
    const agora = relogio();
    if (limitarPorHora) {
      const ult = ultimoDeTipo.get(tipo);
      if (ult && agora - ult < HORA) return;
      ultimoDeTipo.set(tipo, agora);
    }
    // o token e o endereço são preparados AGORA (síncrono); só o envio é em segundo plano
    let para; let link;
    try { para = destino ?? emailOficial(); link = comLink && admUrl ? linkNaoFuiEu() : null; } catch (e) { logger?.erro('alerta_adm_preparo_falhou', { erro: e }); return; }
    if (!para) return;
    const texto =
`Alerta de segurança do Super ADM

${corpo}

Quando: ${fmt(agora)} (horário de Brasília)
Rede: ${rede || 'desconhecida'}
Navegador: ${navegador || 'desconhecido'}
${link ? `
NÃO FOI VOCÊ? Abra o link abaixo agora. Ele encerra todas as sessões e suspende o acesso por senha até você
recuperar a conta (e-mail + código + aplicativo). O link vale 24 horas e só pode ser usado uma vez:

${link}
` : ''}
Se foi você, nenhuma ação é necessária. Não encaminhe este e-mail.`;
    enviarEmTarefa(async () => {
      try { await email.enviar({ para, assunto, texto }); } catch (e) { logger?.erro('alerta_adm_envio_falhou', { erro: e, tipo }); }
    });
  }

  return {
    alertar,
    novoAcesso: (ctx) => alertar({ tipo: 'login_ok', assunto: 'Novo acesso ao Super ADM', corpo: 'Houve um login bem-sucedido na sua conta de Super ADM.', ...ctx }),
    bloqueio: (ctx) => alertar({ tipo: 'bloqueio', assunto: 'Tentativas suspeitas de acesso ao Super ADM', corpo: 'Várias tentativas de login falharam e o acesso foi bloqueado temporariamente.', limitarPorHora: true, ...ctx }),
    suspenso: (ctx) => alertar({ tipo: 'suspenso', assunto: 'Acesso ao Super ADM suspenso', corpo: 'Você marcou "Não fui eu". Todas as sessões foram encerradas e o acesso por senha está suspenso. Use "Recuperar acesso" (e-mail + código + aplicativo).', comLink: false, ...ctx }),
    aviso: (ctx) => alertar({ tipo: 'aviso', comLink: true, ...ctx }),
  };
}

export const hashDeToken = hashDoToken;
