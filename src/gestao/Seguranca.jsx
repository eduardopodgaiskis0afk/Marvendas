import { useCallback, useEffect, useState } from 'react';
import { chamar, entrarNoApp } from './api.js';
import { useAcao } from './acao.js';
import Contas from './Contas.jsx';
import { Botao, Campo, Cartao, Codigo, Erro, Moldura, Ok } from './ui.jsx';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const ROTULO_EVENTO = {
  login_ok: 'Login', login_falha: 'Tentativa de login falhou', totp_falha: 'Código incorreto', bloqueio: 'Acesso bloqueado temporariamente',
  logout: 'Saída', step_up_ok: 'Identidade confirmada', nao_fui_eu: '“Não fui eu” acionado', recuperacao_ok: 'Acesso recuperado',
  recuperacao_falha: 'Tentativa de recuperação falhou', recuperacao_pedida: 'Código de recuperação pedido', senha_alterada: 'Senha alterada',
  usuario_alterado: 'Usuário alterado', email_troca_pedida: 'Troca de e-mail pedida', email_troca_cancelada: 'Troca de e-mail cancelada',
  totp_reconfigurado: '2FA reconfigurado', chaves_regeneradas: 'Chaves de resgate regeneradas', sessao_revogada: 'Sessão revogada',
  sessoes_encerradas: 'Todas as sessões encerradas', confirmacao_falha: 'Confirmação incorreta', resgate_servidor: 'Resgate no servidor',
};

// Painel “Segurança da conta”. Toda alteração de credencial exige a senha atual + um código 2FA NOVO, enviados junto.
export default function Seguranca({ usuario, aoSair }) {
  const [conta, setConta] = useState(null);
  const [sessoes, setSessoes] = useState([]);
  const [eventos, setEventos] = useState([]);
  const [conf, setConf] = useState({ senha: '', codigo: '' });
  const [campos, setCampos] = useState({ novoUsuario: '', novaSenha: '', novoEmail: '' });
  const [qr, setQr] = useState(null);
  const [codigoNovo, setCodigoNovo] = useState('');
  const [chaves, setChaves] = useState(null);
  const acao = useAcao();
  const campo = (k) => (v) => setCampos((c) => ({ ...c, [k]: v }));

  const carregar = useCallback(async () => {
    const [a, b, c] = await Promise.all([chamar('GET', '/conta'), chamar('GET', '/sessoes'), chamar('GET', '/eventos?limite=30')]);
    if (a.status === 401) return aoSair(false);
    if (a.ok) setConta(a.dados);
    if (b.ok) setSessoes(b.dados.sessoes);
    if (c.ok) setEventos(c.dados.eventos);
    return undefined;
  }, [aoSair]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  // Envia a ação com a confirmação; o código é de uso único, então sempre é limpo depois.
  const confirmar = (caminho, corpo, sucesso, depois) => acao.executar(async () => {
    const r = await chamar('POST', caminho, { ...corpo, senha: conf.senha, codigo: conf.codigo });
    setConf({ senha: '', codigo: '' });
    if (r.status === 401 && !r.dados.erro) { aoSair(false); return {}; }
    if (!r.ok) return { erro: r.dados.erro || 'Não foi possível concluir.' };
    if (depois) depois(r.dados);
    await carregar();
    return { ok: sucesso };
  });

  const pronto = conf.senha && conf.codigo.length === 6;

  // "Meu ambiente": pede o bilhete (exige identidade confirmada há pouco) e o troca por uma sessão no app.
  const abrirMeuAmbiente = () => acao.executar(async () => {
    let r = await chamar('POST', '/meu-ambiente', {});
    if (r.status === 403 && r.dados.exigeStepUp) {
      if (!pronto) return { erro: 'Preencha a senha e o código acima e clique de novo (é a confirmação de identidade).' };
      const s = await chamar('POST', '/step-up', { senha: conf.senha, codigo: conf.codigo });
      setConf({ senha: '', codigo: '' });
      if (!s.ok) return { erro: s.dados.erro || 'Confirmação incorreta.' };
      r = await chamar('POST', '/meu-ambiente', {});
    }
    if (!r.ok) return { erro: r.dados.erro || 'Não foi possível abrir.' };
    const e = await entrarNoApp(r.dados.bilhete);
    if (!e.ok) return { erro: e.dados.erro || 'O servidor recusou o bilhete.' };
    window.location.assign('/');
    return {};
  });

  if (!conta) return <Moldura titulo="Segurança da conta"><p className="text-center text-slate-400 text-sm">Carregando…</p></Moldura>;

  return (
    <Moldura titulo="Segurança da conta" subtitulo={`Conectado como ${usuario}`} largo>
      <div className="space-y-5">
        <div className="flex justify-end"><Botao tipo="button" variante="neutro" onClick={() => aoSair(true)}>Sair</Botao></div>

        {(conta.chaves.refazer || conta.suspenso) && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
            {conta.chaves.refazer && <p>Suas chaves de resgate precisam ser refeitas (uma foi usada ou restam poucas). Gere um novo conjunto abaixo.</p>}
          </div>
        )}

        <Cartao titulo="Resumo">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div><dt className="text-slate-500">Usuário</dt><dd className="text-white">{conta.usuario}</dd></div>
            <div><dt className="text-slate-500">E-mail oficial</dt><dd className="text-white">{conta.email}</dd></div>
            <div><dt className="text-slate-500">Chaves de resgate restantes</dt><dd className="text-white">{conta.chaves.restantes} de 10 (geradas em {fmt(conta.chaves.geradasEm)})</dd></div>
            <div><dt className="text-slate-500">E-mail novo</dt><dd className="text-white">{conta.emailPendente ? `${conta.emailPendente.email} (vale a partir de ${fmt(conta.emailPendente.ativaEm)})` : 'nenhuma troca pendente'}</dd></div>
          </dl>
        </Cartao>

        <Cartao titulo="Confirme sua identidade para alterar">
          <p className="text-xs text-slate-400 mb-3">Cada alteração pede a senha atual e um código do aplicativo <strong>novo</strong> (aguarde o código mudar entre uma ação e outra).</p>
          <div className="grid sm:grid-cols-2 gap-4">
            <Campo rotulo="Senha atual" tipo="password" valor={conf.senha} aoMudar={(v) => setConf((c) => ({ ...c, senha: v }))} autoComplete="current-password" />
            <Codigo valor={conf.codigo} aoMudar={(v) => setConf((c) => ({ ...c, codigo: v }))} />
          </div>
          <div className="mt-3"><Erro texto={acao.erro} /><Ok texto={acao.ok} /></div>
        </Cartao>

        <Cartao titulo="Meu ambiente">
          <p className="text-xs text-slate-400 mb-3">Abre o seu próprio negócio (a conta de uso próprio) no app dos compradores. Exige a confirmação de identidade acima e vale só para essa conta.</p>
          <Botao tipo="button" carregando={acao.carregando} onClick={abrirMeuAmbiente}>Abrir meu ambiente</Botao>
        </Cartao>

        <Contas confirmar={confirmar} pronto={pronto} carregando={acao.carregando} />

        <div className="grid md:grid-cols-2 gap-5">
          <Cartao titulo="Usuário">
            <div className="space-y-3">
              <Campo rotulo="Novo usuário" valor={campos.novoUsuario} aoMudar={campo('novoUsuario')} autoComplete="off" />
              <Botao tipo="button" carregando={acao.carregando} disabled={!pronto || !campos.novoUsuario} onClick={() => confirmar('/conta/usuario', { novoUsuario: campos.novoUsuario }, 'Usuário alterado.', () => campo('novoUsuario')(''))}>Alterar usuário</Botao>
            </div>
          </Cartao>
          <Cartao titulo="Senha">
            <div className="space-y-3">
              <Campo rotulo="Nova senha" tipo="password" valor={campos.novaSenha} aoMudar={campo('novaSenha')} autoComplete="new-password" ajuda="Mínimo 14 caracteres. As outras sessões serão encerradas." />
              <Botao tipo="button" carregando={acao.carregando} disabled={!pronto || !campos.novaSenha} onClick={() => confirmar('/conta/senha', { novaSenha: campos.novaSenha }, 'Senha alterada. Outras sessões encerradas.', () => campo('novaSenha')(''))}>Alterar senha</Botao>
            </div>
          </Cartao>
          <Cartao titulo="E-mail de recuperação">
            <div className="space-y-3">
              <Campo rotulo="Novo e-mail oficial" tipo="email" valor={campos.novoEmail} aoMudar={campo('novoEmail')} autoComplete="off" ajuda="O novo endereço só vale para recuperação após 24 horas; o atual é avisado." />
              <div className="flex gap-2">
                <Botao tipo="button" carregando={acao.carregando} disabled={!pronto || !campos.novoEmail} onClick={() => confirmar('/conta/email', { novoEmail: campos.novoEmail }, 'Troca agendada (vale em 24 horas).', () => campo('novoEmail')(''))}>Trocar e-mail</Botao>
                {conta.emailPendente && <Botao tipo="button" variante="neutro" disabled={!pronto} onClick={() => confirmar('/conta/email/cancelar', {}, 'Troca cancelada.')}>Cancelar troca</Botao>}
              </div>
            </div>
          </Cartao>
          <Cartao titulo="Aplicativo autenticador (2FA)">
            {!qr ? (
              <Botao tipo="button" carregando={acao.carregando} disabled={!pronto} onClick={() => confirmar('/conta/2fa/iniciar', {}, 'Escaneie o QR no aplicativo novo.', (d) => setQr(d))}>Reconfigurar 2FA</Botao>
            ) : (
              <div className="space-y-3">
                <img src={qr.qr} alt="QR code do novo aplicativo autenticador" className="mx-auto h-40 w-40 rounded-lg bg-white p-2" />
                <p className="text-xs text-slate-500 break-all text-center">Manual: {qr.segredo}</p>
                <Codigo rotulo="Primeiro código do aplicativo novo" valor={codigoNovo} aoMudar={setCodigoNovo} />
                <Botao tipo="button" disabled={codigoNovo.length !== 6} onClick={() => acao.executar(async () => {
                  const r = await chamar('POST', '/conta/2fa/confirmar', { codigo: codigoNovo });
                  if (!r.ok) return { erro: r.dados.erro || 'Código incorreto.' };
                  setQr(null); setCodigoNovo(''); await carregar();
                  return { ok: '2FA reconfigurado. O aplicativo antigo não vale mais.' };
                })}>Confirmar novo aplicativo</Botao>
              </div>
            )}
          </Cartao>
        </div>

        <Cartao titulo="Chaves de resgate">
          <p className="text-xs text-slate-400 mb-3">Gerar um novo conjunto invalida todas as chaves anteriores. Elas aparecem só uma vez: guarde fora deste computador.</p>
          <Botao tipo="button" carregando={acao.carregando} disabled={!pronto} onClick={() => confirmar('/conta/chaves/regenerar', {}, 'Novas chaves geradas.', (d) => setChaves(d.chaves))}>Gerar novas chaves</Botao>
          {chaves && (
            <div className="mt-4 rounded-lg border border-violet-500/40 bg-slate-950 p-4">
              <p className="text-sm text-amber-200 mb-2">Anote agora. Não serão mostradas de novo.</p>
              <ol className="grid sm:grid-cols-2 gap-1 font-mono text-sm text-white">
                {chaves.map((k) => <li key={k.numero}>{String(k.numero).padStart(2, '0')}. {k.chave}</li>)}
              </ol>
              <Botao tipo="button" variante="neutro" className="mt-3" onClick={() => setChaves(null)}>Já guardei</Botao>
            </div>
          )}
        </Cartao>

        <Cartao titulo="Sessões ativas">
          <ul className="divide-y divide-slate-800 text-sm">
            {sessoes.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-slate-300">{s.navegador || 'Navegador'} · rede {s.rede || '?'} · último uso {fmt(s.ultimoUsoEm)}{s.atual && <strong className="ml-2 text-emerald-400">esta sessão</strong>}</span>
                {!s.atual && <Botao tipo="button" variante="neutro" onClick={async () => { await chamar('DELETE', `/sessoes/${s.id}`); await carregar(); }}>Encerrar</Botao>}
              </li>
            ))}
          </ul>
          <div className="mt-4"><Botao tipo="button" variante="perigo" disabled={!pronto} onClick={() => confirmar('/sessoes/encerrar-todas', {}, '', () => aoSair(false))}>Encerrar todas as sessões</Botao></div>
        </Cartao>

        <Cartao titulo="Histórico de segurança">
          <ul className="divide-y divide-slate-800 text-sm">
            {eventos.map((e) => (
              <li key={e.id} className="py-2 text-slate-300">
                <span className="text-slate-500">{fmt(e.em)}</span> · {ROTULO_EVENTO[e.tipo] || e.tipo}{e.rede ? ` · ${e.rede}` : ''}{e.navegador ? ` · ${e.navegador}` : ''}
              </li>
            ))}
          </ul>
        </Cartao>
      </div>
    </Moldura>
  );
}
