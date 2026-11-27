import { useCallback, useEffect, useState } from 'react';
import { KeyRound, RefreshCw, Server, Trash2 } from 'lucide-react';
import { Aviso, Botao, Campo, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';
import ControleWhatsapp from './ControleWhatsapp.jsx';

// Integrações GLOBAIS (O1): a Evolution API que o sistema usa para criar o WhatsApp por QR Code de cada empresa. A API Key é selada no
// servidor: esta tela nunca a recebe de volta (nem pedaço dela) e as empresas nunca a veem. O estado vem de uma verificação REAL feita
// pelo sistema (worker); enquanto ela não acontece, a tela diz "verificando" — nunca um "conectado" presumido.
const TOM = {
  NAO_CONFIGURADO: 'neutro', AGUARDANDO_VERIFICACAO: 'alerta', OK: 'sucesso', CREDENCIAL_RECUSADA: 'perigo', INDISPONIVEL: 'perigo',
  ENDERECO_RECUSADO: 'perigo', CHAVE_TROCADA: 'alerta', RESPOSTA_INESPERADA: 'perigo',
};
const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' }) : '—');

function Confirmar({ titulo, descricao, doisFatores, perigo, rotulo, aoFechar, aoConfirmar }) {
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e) => {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro('');
    const r = await aoConfirmar({ senha, ...(doisFatores && { codigo }) });
    setOcupado(false);
    if (r) setErro(r);
  };
  return (
    <Modal titulo={titulo} descricao={descricao} aoFechar={aoFechar}
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao type="submit" form="form-confirmar-integracao" variante={perigo ? 'perigo' : 'primario'} carregando={ocupado} disabled={!senha || (doisFatores && codigo.length !== 6)}>{rotulo}</Botao></>}>
      <form id="form-confirmar-integracao" onSubmit={enviar} className="space-y-4">
        <Campo id="int-senha" rotulo="Sua senha (confirmação)" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
        {doisFatores && <Campo id="int-codigo" rotulo="Código do aplicativo" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />}
        {erro && <Aviso tom="perigo">{erro}</Aviso>}
      </form>
    </Modal>
  );
}

export default function Integracoes({ usuario }) {
  const avisar = useToast();
  const doisFatores = usuario?.doisFatores === true;
  const [estado, setEstado] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [url, setUrl] = useState('');
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState('');
  const [confirmar, setConfirmar] = useState(null); // null | 'salvar' | 'remover'

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/integracoes/evolution');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setEstado(r.dados); setErroCarga(''); } else setErroCarga(r.dados.erro || 'Não foi possível carregar.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);
  // enquanto o sistema verifica, atualiza sozinho
  useEffect(() => {
    if (!estado?.verificando) return undefined;
    const t = setInterval(carregar, 2500);
    return () => clearInterval(t);
  }, [estado?.verificando, carregar]);

  const pedirSalvar = (e) => {
    e.preventDefault();
    if (!url.trim()) return setErro('Informe o endereço da Evolution.');
    if (!chave.trim()) return setErro('Informe a API Key global.');
    setErro('');
    return setConfirmar('salvar');
  };
  const salvar = async (conf) => {
    const r = await chamar('PUT', '/integracoes/evolution', { url: url.trim(), chave: chave.trim(), ...conf });
    if (!r.ok) {
      if (r.status === 401 && !r.dados.erro) { window.dispatchEvent(new Event('sessao-expirada')); return null; }
      if (r.status !== 401) { setConfirmar(null); setErro(r.dados.erro || 'Não foi possível salvar.'); return null; }
      return r.dados.erro;
    }
    setChave('');
    setConfirmar(null);
    setEstado(r.dados);
    avisar('Configuração guardada. O sistema está verificando a Evolution.', 'sucesso');
    return null;
  };
  const remover = async (conf) => {
    const r = await chamar('DELETE', '/integracoes/evolution', conf);
    if (!r.ok) return r.dados.erro || 'Não foi possível remover.';
    setConfirmar(null);
    setEstado(r.dados);
    avisar('Configuração removida.', 'sucesso');
    return null;
  };
  const verificar = async () => {
    const r = await chamar('POST', '/integracoes/evolution/verificar', {});
    if (r.ok) setEstado(r.dados); else avisar(r.dados.erro || 'Não foi possível pedir a verificação.', 'erro');
  };

  return (
    <Pagina titulo="Integrações" descricao="Serviços que o sistema usa para todas as empresas. As credenciais ficam guardadas só no servidor.">
      {erroCarga && <Aviso tom="perigo">{erroCarga}</Aviso>}
      <Cartao titulo="Evolution API (WhatsApp por QR Code)" descricao="Com ela configurada, o sistema cria a conexão de cada empresa sozinho: a empresa só lê o QR Code.">
        {!estado ? <p className="text-sm text-fg-muted">Carregando…</p> : (
          <div className="space-y-5">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-fg-muted">Situação</dt><dd className="mt-1 flex items-center gap-2"><Selo tom={TOM[estado.estado] ?? 'neutro'}>{estado.verificando ? 'Verificando…' : estado.rotulo}</Selo></dd></div>
              <div><dt className="text-fg-muted">Endereço</dt><dd className="mt-1 break-all text-fg">{estado.url ?? '—'}</dd></div>
              <div><dt className="text-fg-muted">API Key</dt><dd className="mt-1 flex items-center gap-2 text-fg"><KeyRound className="h-4 w-4" aria-hidden="true" />{estado.configurada ? 'Guardada (não é exibida)' : 'Não informada'}</dd></div>
              <div><dt className="text-fg-muted">Última verificação</dt><dd className="mt-1 text-fg">{quando(estado.verificadaEm)}</dd></div>
            </dl>
            {estado.detalhe && !estado.verificando && <Aviso tom="alerta">{estado.detalhe}</Aviso>}
            {!estado.sistemaPronto && <Aviso tom="alerta">O sistema ainda não gerou a chave de proteção das integrações. Inicie o sistema completo (api e worker) uma vez.</Aviso>}
            {estado.verificando && <Aviso>A verificação é feita pelo sistema em segundo plano (alguns segundos). Se demorar, confira se o worker está rodando.</Aviso>}
            {estado.configurada && (
              <div className="flex flex-wrap gap-2">
                <Botao variante="neutro" onClick={verificar} disabled={estado.verificando}><RefreshCw className="h-4 w-4" aria-hidden="true" />Verificar agora</Botao>
                <Botao variante="perigo" onClick={() => setConfirmar('remover')}><Trash2 className="h-4 w-4" aria-hidden="true" />Remover configuração</Botao>
              </div>
            )}
          </div>
        )}
      </Cartao>

      <Cartao titulo={estado?.configurada ? 'Trocar endereço ou API Key' : 'Configurar'} descricao="O endereço e a chave são gravados juntos: para trocar um, informe os dois.">
        <form onSubmit={pedirSalvar} className="space-y-4">
          <Campo id="int-url" rotulo="Endereço da Evolution API" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://evolution.seudominio.com.br" autoComplete="off" inputMode="url" maxLength={300}
            ajuda="Em desenvolvimento local (Docker nesta máquina), use http://localhost:8080." />
          <Campo id="int-chave" rotulo="API Key global (AUTHENTICATION_API_KEY)" type="password" value={chave} onChange={(e) => setChave(e.target.value)} autoComplete="off" maxLength={500}
            ajuda="É a chave definida na instalação da Evolution. Depois de salva, ela não aparece mais aqui." />
          {erro && <Aviso tom="perigo">{erro}</Aviso>}
          <Botao type="submit"><Server className="h-4 w-4" aria-hidden="true" />Salvar e verificar</Botao>
        </form>
      </Cartao>

      <ControleWhatsapp doisFatores={doisFatores} />

      {confirmar === 'salvar' && <Confirmar titulo="Confirmar configuração" descricao="Confirme que é você para guardar a configuração global da Evolution." doisFatores={doisFatores} rotulo="Salvar" aoFechar={() => setConfirmar(null)} aoConfirmar={salvar} />}
      {confirmar === 'remover' && <Confirmar titulo="Remover configuração" descricao="As empresas deixam de poder criar conexões por QR Code pela Evolution global até você configurar de novo." doisFatores={doisFatores} perigo rotulo="Remover" aoFechar={() => setConfirmar(null)} aoConfirmar={remover} />}
    </Pagina>
  );
}
