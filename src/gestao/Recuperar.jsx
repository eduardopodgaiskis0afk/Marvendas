import { useState } from 'react';
import { chamar } from './api.js';
import { useAcao } from './acao.js';
import { Botao, Campo, Codigo, Erro, Moldura, Ok } from './ui.jsx';

// Recuperação em três caminhos. A tela de pedido responde SEMPRE a mesma mensagem (o servidor não diz se o e-mail existe).
// Código por e-mail NUNCA basta sozinho: exige também o aplicativo (ou, no fator perdido, a chave de resgate).
const MODOS = {
  padrao: 'Tenho o e-mail e o aplicativo',
  app: 'Perdi o aplicativo (uso uma chave de resgate)',
  email: 'Perdi o acesso ao e-mail (uso uma chave de resgate)',
};

export default function Recuperar({ aoVoltar, doisFatores = true }) {
  const [modo, setModo] = useState(null);
  const [campos, setCampos] = useState({ email: '', codigoEmail: '', codigoApp: '', chave: '', novaSenha: '', novoEmail: '' });
  const [ticket, setTicket] = useState(null); // etapa 2 do "perdi o aplicativo"
  const [feito, setFeito] = useState(false);
  const pedir = useAcao();
  const enviar = useAcao();
  const campo = (k) => (v) => setCampos((c) => ({ ...c, [k]: v }));
  const num = (v) => v.replace(/\D/g, '');

  const pedirCodigo = () => pedir.executar(async () => {
    const r = await chamar('POST', '/recuperar/pedir', { email: campos.email.trim() });
    return r.ok ? { ok: r.dados.mensagem } : { erro: r.dados.erro || 'Não foi possível enviar.' };
  });

  const concluir = (e) => {
    e.preventDefault();
    return enviar.executar(async () => {
      let r;
      if (modo === 'padrao') {
        r = await chamar('POST', '/recuperar/concluir', { email: campos.email.trim(), codigoEmail: campos.codigoEmail, codigoApp: campos.codigoApp, novaSenha: campos.novaSenha });
      } else if (modo === 'email') {
        r = await chamar('POST', '/recuperar/email-perdido', { chave: campos.chave, codigoApp: campos.codigoApp, novoEmail: campos.novoEmail.trim(), novaSenha: campos.novaSenha });
      } else if (!ticket) {
        r = await chamar('POST', '/recuperar/app-perdido/iniciar', { email: campos.email.trim(), chave: campos.chave, codigoEmail: campos.codigoEmail });
        if (r.ok) { setTicket(r.dados); return {}; }
      } else {
        r = await chamar('POST', '/recuperar/app-perdido/concluir', { ticket: ticket.ticket, codigoApp: campos.codigoApp, novaSenha: campos.novaSenha });
      }
      if (!r.ok) return { erro: r.dados.erro || 'Não foi possível concluir.' };
      setFeito(true);
      return {};
    });
  };

  if (feito) {
    return (
      <Moldura titulo="Acesso recuperado" subtitulo="Sua senha foi redefinida e todas as sessões foram encerradas.">
        <div className="space-y-4">
          <Ok texto="Entre agora com a nova senha. Depois, gere novas chaves de resgate em “Segurança da conta”." />
          <Botao tipo="button" className="w-full" onClick={aoVoltar}>Ir para o login</Botao>
        </div>
      </Moldura>
    );
  }

  if (!modo && !doisFatores) setModo('padrao'); // sem aplicativo só existe o caminho do e-mail oficial
  if (!modo) {
    return (
      <Moldura titulo="Recuperar acesso" subtitulo="Escolha a sua situação.">
        <div className="space-y-3">
          {Object.entries(MODOS).map(([k, texto]) => (
            <Botao key={k} tipo="button" variante="neutro" className="w-full text-left" onClick={() => setModo(k)}>{texto}</Botao>
          ))}
          <button type="button" onClick={aoVoltar} className="block mx-auto text-xs text-primary-text hover:text-primary-text">Voltar</button>
        </div>
      </Moldura>
    );
  }

  const precisaEmail = modo !== 'email';
  const etapaNovoApp = modo === 'app' && ticket;
  return (
    <Moldura titulo="Recuperar acesso" subtitulo={MODOS[modo]}>
      <form onSubmit={concluir} className="space-y-5">
        {precisaEmail && !etapaNovoApp && (
          <>
            <Campo rotulo="E-mail oficial" tipo="email" valor={campos.email} aoMudar={campo('email')} autoComplete="email" />
            <Botao tipo="button" variante="neutro" carregando={pedir.carregando} onClick={pedirCodigo} disabled={!campos.email}>Enviar código por e-mail</Botao>
            <Ok texto={pedir.ok} />
            <Erro texto={pedir.erro} />
            <Campo rotulo="Código recebido por e-mail (8 dígitos)" valor={campos.codigoEmail} aoMudar={(v) => campo('codigoEmail')(num(v).slice(0, 8))} inputMode="numeric" maxLength={8} />
          </>
        )}
        {(modo === 'app' || modo === 'email') && !etapaNovoApp && (
          <Campo rotulo="Chave de resgate" valor={campos.chave} aoMudar={campo('chave')} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" autoComplete="off" />
        )}
        {modo === 'email' && <Campo rotulo="Novo e-mail oficial" tipo="email" valor={campos.novoEmail} aoMudar={campo('novoEmail')} autoComplete="email" />}

        {etapaNovoApp && (
          <div className="space-y-3">
            <p className="text-sm text-fg">Escaneie no aplicativo novo e digite o primeiro código:</p>
            <img src={ticket.qr} alt="QR code do novo aplicativo autenticador" className="mx-auto h-44 w-44 rounded-lg bg-white p-2" />
            <p className="text-xs text-fg-subtle break-all text-center">Código manual: {ticket.segredo}</p>
          </div>
        )}
        {doisFatores && (modo === 'padrao' || modo === 'email' || etapaNovoApp) && (
          <Codigo rotulo={etapaNovoApp ? 'Código do aplicativo NOVO' : 'Código do aplicativo (6 dígitos)'} valor={campos.codigoApp} aoMudar={campo('codigoApp')} />
        )}
        {(modo !== 'app' || etapaNovoApp) && (
          <Campo rotulo="Nova senha" tipo="password" valor={campos.novaSenha} aoMudar={campo('novaSenha')} autoComplete="new-password" ajuda="Mínimo 14 caracteres. Uma frase longa é ótima." />
        )}
        <Erro texto={enviar.erro} />
        <Botao carregando={enviar.carregando} className="w-full">{modo === 'app' && !ticket ? 'Continuar' : 'Recuperar acesso'}</Botao>
        <button type="button" onClick={() => { setModo(null); setTicket(null); }} className="block mx-auto text-xs text-primary-text hover:text-primary-text">Voltar</button>
      </form>
    </Moldura>
  );
}
