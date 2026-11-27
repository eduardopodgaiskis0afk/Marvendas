import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { chamarApi } from '../api.js';
import Painel from '../painel/Painel.jsx';
import { chamar, CAMINHO, entrarNoApp } from './api.js';
import { useAcao } from './acao.js';
import Entrar from './Entrar.jsx';
import Integracoes from './Integracoes.jsx';
import EstadoPlataforma from './EstadoPlataforma.jsx';
import { MENU_PLATAFORMA } from './menu.js';
import PlanosSistema from './PlanosSistema.jsx';
import Recuperar from './Recuperar.jsx';
import Revendedores from './Revendedores.jsx';
import Seguranca from './Seguranca.jsx';
import TextosPadrao from './TextosPadrao.jsx';
import { Botao, Campo, Codigo, Erro, Moldura, Ok } from './ui.jsx';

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

// A janela de confirmação do login (10 min) passou e a página foi recarregada: pede a senha de novo (e o código, se o
// 2FA estiver ligado) para reabrir o ambiente próprio. Sem isso o painel não consegue abrir a sessão da ponte.
function Reconfirmar({ doisFatores, aoConfirmar, aoSair }) {
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const acao = useAcao();
  const enviar = (e) => {
    e.preventDefault();
    return acao.executar(async () => {
      const r = await chamar('POST', '/step-up', { senha, ...(doisFatores && { codigo }) });
      if (!r.ok) return { erro: r.dados.erro || 'Senha incorreta.' };
      aoConfirmar();
      return {};
    });
  };
  return (
    <Moldura titulo="Confirme a sua senha" subtitulo="Por segurança, confirme que é você para abrir o painel.">
      <form onSubmit={enviar} className="space-y-5">
        <Campo rotulo="Senha" tipo="password" valor={senha} aoMudar={setSenha} autoComplete="current-password" />
        {doisFatores && <Codigo valor={codigo} aoMudar={setCodigo} />}
        <Erro texto={acao.erro} />
        <Botao carregando={acao.carregando} className="w-full" disabled={!senha || (doisFatores && codigo.length !== 6)}>Continuar</Botao>
        <Botao tipo="button" variante="neutro" className="w-full" onClick={aoSair}>Sair</Botao>
      </form>
    </Moldura>
  );
}

const TELAS = { revendedores: Revendedores, 'planos-sistema': PlanosSistema, 'textos-padrao': TextosPadrao, integracoes: Integracoes, 'estado-plataforma': EstadoPlataforma, seguranca: Seguranca };

// Área restrita do Super Admin. UM painel só: depois do login ele abre o painel completo (as telas do seu negócio, via
// ponte para a conta de uso próprio) mais a seção Plataforma. Nada de "modo": quem comanda é o menu.
export default function Raiz() {
  const [fase, setFase] = useState('carregando'); // carregando | entrar | recuperar | naofui | reconfirmar | abrindo | semambiente | painel
  const [doisFatores, setDoisFatores] = useState(false);
  const [usuario, setUsuario] = useState(null);
  const [erroAmbiente, setErroAmbiente] = useState('');
  const [token] = useState(() => {
    const m = /^#nao-fui-eu\/([A-Za-z0-9_-]{20,100})$/.exec(window.location.hash);
    if (m) window.history.replaceState(null, '', window.location.pathname + window.location.search); // some da barra e do histórico
    return m ? m[1] : null;
  });
  const abrindo = useRef(false);

  // não indexar: a página existe, mas buscadores não devem listá-la (o proxy também envia X-Robots-Tag, veja a doc)
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  // Abre o ambiente próprio: bilhete de 60 s → sessão da conta de uso próprio → dados do usuário.
  const abrirAmbiente = useCallback(async (adm) => {
    if (abrindo.current) return;
    abrindo.current = true;
    setFase('abrindo');
    let r = await chamar('POST', '/meu-ambiente', {});
    if (r.status === 403 && r.dados.exigeStepUp) { abrindo.current = false; setFase('reconfirmar'); return; }
    if (r.status === 401) { abrindo.current = false; setFase('entrar'); return; }
    if (!r.ok) { setErroAmbiente(r.dados.erro || 'Não foi possível abrir o seu ambiente.'); abrindo.current = false; setFase('semambiente'); return; }
    const e = await entrarNoApp(r.dados.bilhete);
    if (!e.ok) { setErroAmbiente(e.dados.erro || 'O servidor recusou o bilhete.'); abrindo.current = false; setFase('semambiente'); return; }
    r = await chamarApi('/api/me');
    abrindo.current = false;
    if (!r.ok) { setErroAmbiente('Não foi possível ler a conta do seu ambiente.'); setFase('semambiente'); return; }
    setUsuario({ ...r.dados, doisFatores: adm.doisFatores });
    setFase('painel');
  }, []);

  const verificar = useCallback(async () => {
    const r = await chamar('GET', '/sessao');
    const adm = { doisFatores: r.dados.doisFatores === true };
    setDoisFatores(adm.doisFatores);
    if (r.ok && r.dados.autenticado) await abrirAmbiente(adm); else setFase('entrar');
  }, [abrirAmbiente]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (token) setFase('naofui'); else verificar(); }, [token, verificar]);

  const sair = useCallback(async () => {
    await Promise.all([chamar('POST', '/logout', {}), chamarApi('/api/logout', { metodo: 'POST' })]);
    setUsuario(null);
    window.history.replaceState(null, '', CAMINHO);
    setFase('entrar');
  }, []);

  // A sessão do Super Admin é a que manda: se ela cair (2 h, 20 min parada, outra aba saiu, "não fui eu"), a do
  // ambiente próprio também é encerrada e a tela volta ao login.
  useEffect(() => {
    if (fase !== 'painel') return undefined;
    const derrubar = async () => { await chamarApi('/api/logout', { metodo: 'POST' }); setUsuario(null); window.history.replaceState(null, '', CAMINHO); setFase('entrar'); };
    const conferir = async () => { const r = await chamar('GET', '/sessao'); if (!(r.ok && r.dados.autenticado)) derrubar(); };
    const timer = setInterval(conferir, 60_000);
    window.addEventListener('sessao-expirada', derrubar);
    return () => { clearInterval(timer); window.removeEventListener('sessao-expirada', derrubar); };
  }, [fase]);

  const menuExtra = useMemo(() => MENU_PLATAFORMA, []);

  if (fase === 'carregando' || fase === 'abrindo') return <Moldura titulo="Abrindo o painel…"><p className="text-center text-sm text-fg-muted">Um instante.</p></Moldura>;
  if (fase === 'naofui') return <NaoFuiEu token={token} aoConcluir={() => setFase('recuperar')} />;
  if (fase === 'recuperar') return <Recuperar aoVoltar={() => setFase('entrar')} doisFatores={doisFatores} />;
  if (fase === 'reconfirmar') return <Reconfirmar doisFatores={doisFatores} aoConfirmar={() => abrirAmbiente({ doisFatores })} aoSair={sair} />;
  if (fase === 'semambiente') {
    return (
      <Moldura titulo="Falta definir o seu ambiente" subtitulo="O painel abre a sua conta de uso próprio, e ela ainda não foi definida neste servidor.">
        <div className="space-y-4">
          <Erro texto={erroAmbiente} />
          <p className="text-sm text-fg-muted">No servidor, rode este comando (cria a conta do seu negócio e a liga ao Super Admin) e depois entre de novo:</p>
          <pre className="overflow-x-auto rounded-lg bg-surface-2 p-3 text-xs text-fg">npm run conta:uso-proprio -- --criar</pre>
          <Botao tipo="button" variante="neutro" className="w-full" onClick={sair}>Sair</Botao>
        </div>
      </Moldura>
    );
  }
  if (fase === 'painel') {
    return <Painel usuario={usuario} aoSair={sair} menuExtra={menuExtra} telasExtra={TELAS} prefixo={CAMINHO} papelRotulo="Super Admin" />;
  }
  return <Entrar doisFatores={doisFatores} aoEntrar={verificar} aoRecuperar={() => setFase('recuperar')} />;
}
