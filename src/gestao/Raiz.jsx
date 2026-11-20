import { useCallback, useEffect, useState } from 'react';
import { chamar } from './api.js';
import { useAcao } from './acao.js';
import Entrar from './Entrar.jsx';
import Recuperar from './Recuperar.jsx';
import Seguranca from './Seguranca.jsx';
import { Botao, Erro, Moldura, Ok } from './ui.jsx';

// "Não fui eu": o token vem no FRAGMENTO da URL (nunca chega ao servidor em log nem em Referer). É apagado da barra
// de endereço antes de qualquer chamada, e o botão faz um POST (um GET automático de leitor de e-mail não aciona nada).
function NaoFuiEu({ token, aoConcluir }) {
  const acao = useAcao();
  return (
    <Moldura titulo="Não fui eu" subtitulo="Isto encerra todas as sessões e suspende o acesso por senha até você recuperar a conta.">
      <div className="space-y-4">
        <Erro texto={acao.erro} />
        <Ok texto={acao.ok} />
        {!acao.ok ? (
          <Botao tipo="button" variante="perigo" className="w-full" carregando={acao.carregando} onClick={() => acao.executar(async () => {
            const r = await chamar('POST', '/nao-fui-eu', { token });
            return r.ok ? { ok: r.dados.mensagem } : { erro: r.dados.erro || 'Link inválido ou expirado.' };
          })}>Confirmar: não fui eu</Botao>
        ) : (
          <Botao tipo="button" className="w-full" onClick={aoConcluir}>Recuperar acesso</Botao>
        )}
      </div>
    </Moldura>
  );
}

export default function Raiz() {
  const [tela, setTela] = useState('carregando'); // carregando | entrar | recuperar | painel | naofui
  const [usuario, setUsuario] = useState('');
  const [token] = useState(() => {
    const m = /^#nao-fui-eu\/([A-Za-z0-9_-]{20,100})$/.exec(window.location.hash);
    if (m) window.history.replaceState(null, '', window.location.pathname + window.location.search); // some da barra e do histórico
    return m ? m[1] : null;
  });

  const verificar = async () => {
    const r = await chamar('GET', '/sessao');
    if (r.ok && r.dados.autenticado) { setUsuario(r.dados.usuario.username); setTela('painel'); } else setTela('entrar');
  };
  // não indexar: a página existe, mas buscadores não devem listá-la (o proxy também envia X-Robots-Tag, veja a doc)
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (token) setTela('naofui'); else verificar(); }, [token]);

  // estável entre renders: o painel o usa como dependência de um efeito (sem isso, recarregaria em loop)
  const sair = useCallback(async (avisarServidor = true) => {
    if (avisarServidor) await chamar('POST', '/logout', {});
    setUsuario('');
    setTela('entrar');
  }, []);

  if (tela === 'carregando') return null;
  if (tela === 'naofui') return <NaoFuiEu token={token} aoConcluir={() => setTela('recuperar')} />;
  if (tela === 'recuperar') return <Recuperar aoVoltar={() => setTela('entrar')} />;
  if (tela === 'painel') return <Seguranca usuario={usuario} aoSair={sair} />;
  return <Entrar aoEntrar={verificar} aoRecuperar={() => setTela('recuperar')} />;
}
