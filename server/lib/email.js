import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

// Envio de e-mail atrás de uma interface: { nome, enviar({ para, assunto, texto }) }.
// Trocar de provedor (ou de SMTP para uma API) não mexe em nenhuma regra de negócio.
// Só texto simples, sem HTML: nada para injetar e nada para o cliente de e-mail interpretar.

// Cabeçalho de e-mail com quebra de linha permite injetar destinatários ("header injection").
// Destinatário: só um endereço simples (sem nome, vírgula, ponto e vírgula nem <>). Remetente: aceita "Nome <x@y>".
const ENDERECO_SIMPLES = /^[^\s<>,;"']+@[^\s<>,;"']+$/;
const SEM_QUEBRA_DE_LINHA = /^[^\r\n]+$/;
function validar({ para, assunto, texto }) {
  if (typeof para !== 'string' || !ENDERECO_SIMPLES.test(para)) throw new Error('Destinatário inválido.');
  if (typeof assunto !== 'string' || /[\r\n]/.test(assunto)) throw new Error('Assunto inválido.');
  if (typeof texto !== 'string' || !texto) throw new Error('Mensagem vazia.');
}

// SMTP genérico (Gmail/Workspace, Brevo, SES, Resend, Mailgun... todos oferecem SMTP).
// SMTP_URL no formato smtps://usuario:senha@servidor:465 — fica só no ambiente, nunca no código.
export function criarEmailSmtp({ url, remetente, transporte }) {
  if (!transporte && !url) throw new Error('SMTP_URL ausente.');
  if (typeof remetente !== 'string' || !SEM_QUEBRA_DE_LINHA.test(remetente) || !remetente.includes('@')) throw new Error('EMAIL_REMETENTE ausente ou inválido.');
  const t = transporte ?? nodemailer.createTransport(url);
  return {
    nome: 'smtp',
    async enviar(msg) {
      validar(msg);
      await t.sendMail({ from: remetente, to: msg.para, subject: msg.assunto, text: msg.texto });
    },
  };
}

// Só para desenvolvimento: grava cada e-mail em um arquivo (o link de redefinição fica legível ali).
// Recusa rodar em produção, porque o arquivo contém o link/token em claro.
export function criarEmailArquivo({ pasta, producao = false }) {
  if (producao) throw new Error('O envio por arquivo é só para desenvolvimento; configure SMTP_URL em produção.');
  return {
    nome: 'arquivo',
    async enviar(msg) {
      validar(msg);
      fs.mkdirSync(pasta, { recursive: true });
      const arquivo = path.join(pasta, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.txt`);
      fs.writeFileSync(arquivo, `Para: ${msg.para}\nAssunto: ${msg.assunto}\n\n${msg.texto}\n`);
    },
  };
}

// Sem provedor configurado: descarta e registra (sem o conteúdo, que tem o link).
export function criarEmailNulo(logger) {
  return {
    nome: 'nulo',
    async enviar(msg) {
      logger?.warn('email_nao_enviado', { motivo: 'nenhum provedor de e-mail configurado', assunto: msg.assunto });
    },
  };
}

// ---------- textos ----------
const primeiroNome = (nome = '') => nome.trim().split(/\s+/)[0] || '';

export function mensagemRedefinicao({ nome, link, minutos }) {
  return {
    assunto: 'Redefinir sua senha',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

Recebemos um pedido para redefinir a senha da sua conta. Para criar uma nova senha, abra o link abaixo
(vale por ${minutos} minutos e só pode ser usado uma vez):

${link}

Se você não pediu isso, ignore este e-mail: sua senha continua a mesma e ninguém consegue alterá-la sem este link.
Não encaminhe este e-mail a ninguém.`,
  };
}

export function mensagemSenhaAlterada({ nome }) {
  return {
    assunto: 'Sua senha foi alterada',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

A senha da sua conta acabou de ser alterada e todas as sessões abertas foram encerradas.

Se foi você, não precisa fazer nada. Se NÃO foi você, use "Esqueci minha senha" na tela de login para
criar uma nova senha agora e avise o administrador da sua conta.`,
  };
}

// ---------- ativação manual e troca de e-mail (T20) ----------
export function mensagemConvite({ nome, link, dias }) {
  return {
    assunto: 'Sua conta está pronta: defina sua senha',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

Sua conta foi criada. Para começar, abra o link abaixo e escolha a sua própria senha
(vale por ${dias} dias e só pode ser usado uma vez):

${link}

Ninguém além de você conhece ou define a sua senha. Se você não esperava este e-mail, ignore-o.
Não encaminhe este e-mail a ninguém.`,
  };
}

// O endereço novo aparece mascarado no aviso ao e-mail antigo (quem lê pode não ser o dono atual).
export const mascararEmail = (e) => { const [u = '', d = ''] = String(e).split('@'); return `${u.slice(0, 1)}***@${d}`; };

export function mensagemTrocaEmailPedida({ nome, novo, link, horas }) {
  return {
    assunto: 'Pediram para trocar o e-mail de acesso da sua conta',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

A administração da plataforma pediu para trocar o e-mail de acesso da sua conta para ${mascararEmail(novo)}.
A troca só acontece daqui a ${horas} horas. Se você NÃO reconhece este pedido, cancele agora pelo link abaixo (uso único):

${link}

Se você pediu ou concorda, não precisa fazer nada. Não encaminhe este e-mail a ninguém.`,
  };
}

export function mensagemTrocaEmailAntigo({ nome, novo }) {
  return {
    assunto: 'O e-mail de acesso da sua conta foi alterado',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

O e-mail de acesso da sua conta foi alterado para ${mascararEmail(novo)}, a pedido da administração da plataforma.
Se você não reconhece essa alteração, fale com o suporte imediatamente.

Por segurança, as sessões abertas foram encerradas.`,
  };
}

export function mensagemTrocaEmailNovo({ nome }) {
  return {
    assunto: 'Este é agora o e-mail de acesso da sua conta',
    texto:
`Olá${nome ? `, ${primeiroNome(nome)}` : ''}!

Este endereço passou a ser o e-mail de acesso da sua conta, a pedido da administração da plataforma.
Entre com este e-mail e a sua senha de sempre. Se você não esperava esta mensagem, fale com o suporte.`,
  };
}
