import { useCallback, useEffect, useState } from 'react';
import { Copy, ImagePlus, KeyRound, RefreshCw } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Campo, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const IMAGENS = [
  { tipo: 'logo-claro', rotulo: 'Logo (tema claro)', fundo: 'bg-white' },
  { tipo: 'logo-escuro', rotulo: 'Logo (tema escuro)', fundo: 'bg-neutral-900' },
  { tipo: 'favicon', rotulo: 'Favicon', fundo: 'bg-surface-2' },
];
const CHAVE_LOGO = { 'logo-claro': 'claro', 'logo-escuro': 'escuro', favicon: 'favicon' };

// Segredo do cofre: WRITE-ONLY. A tela nunca recebe o valor; mostra só "configurada" e deixa trocar ou remover (com a senha).
export function CampoSegredo({ tipo, rotulo, ajuda, configurado, aoMudar }) {
  const avisar = useToast();
  const [segredo, setSegredo] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (remover) => {
    if (ocupado) return;
    if (!remover && segredo.trim() === '') return setErro('Cole a credencial para guardar. Em branco mantém a atual.');
    if (senha === '') return setErro('Confirme com a sua senha atual.');
    setOcupado(true);
    setErro('');
    const { ok, dados } = await chamarApi(`/api/cofre/${tipo}`, { metodo: remover ? 'DELETE' : 'PUT', corpo: remover ? { senhaAtual: senha } : { segredo: segredo.trim(), senhaAtual: senha } });
    setOcupado(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível concluir.');
    setSegredo(''); setSenha('');
    avisar(remover ? 'Credencial removida.' : 'Credencial guardada com segurança.', 'sucesso');
    return aoMudar();
  };

  return (
    <div className="space-y-3 rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-fg"><KeyRound className="h-4 w-4" aria-hidden="true" />{rotulo}</span>
        <Selo tom={configurado ? 'sucesso' : 'alerta'}>{configurado ? 'Configurada' : 'Pendente'}</Selo>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo id={`seg-${tipo}`} rotulo={configurado ? 'Nova credencial (em branco mantém)' : 'Credencial'} type="password" autoComplete="off" value={segredo} onChange={(e) => setSegredo(e.target.value)} ajuda={ajuda} />
        <Campo id={`senha-${tipo}`} rotulo="Sua senha atual" type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <div className="flex flex-wrap gap-2">
        <Botao carregando={ocupado} onClick={() => enviar(false)}>{configurado ? 'Trocar credencial' : 'Guardar credencial'}</Botao>
        {configurado && <Botao variante="neutro" disabled={ocupado} onClick={() => enviar(true)}>Remover</Botao>}
      </div>
      <p className="text-xs text-fg-subtle">Depois de guardada, a credencial não pode ser vista de novo, nem por você: só trocada ou removida.</p>
    </div>
  );
}

function ImagemConfig({ item, existe, versao, aoMudar }) {
  const avisar = useToast();
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e) => {
    const arq = e.target.files?.[0];
    e.target.value = '';
    if (!arq) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(arq.type)) return avisar('Use uma imagem PNG, JPEG ou WebP.', 'erro');
    if (arq.size > 500_000) return avisar('Imagem grande demais (máximo 500 KB).', 'erro');
    setOcupado(true);
    let ok = false; let erro = '';
    try {
      const r = await fetch(`/api/config/imagem/${item.tipo}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: arq });
      ok = r.ok;
      if (!ok) erro = (await r.json().catch(() => null))?.erro;
    } catch { erro = 'Não foi possível enviar a imagem.'; }
    setOcupado(false);
    if (ok) { avisar('Imagem atualizada.', 'sucesso'); aoMudar(); } else avisar(erro || 'Imagem recusada.', 'erro');
  };
  const remover = async () => {
    setOcupado(true);
    const { ok } = await chamarApi(`/api/config/imagem/${item.tipo}`, { metodo: 'DELETE' });
    setOcupado(false);
    if (ok) { avisar('Imagem removida.', 'sucesso'); aoMudar(); }
  };
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line p-3">
      <span className={`flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line ${item.fundo}`}>
        {existe ? <img src={`/api/config/imagem/${item.tipo}?v=${versao}`} alt={item.rotulo} className="max-h-full max-w-full object-contain" /> : <ImagePlus className="h-5 w-5 text-fg-subtle" aria-hidden="true" />}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium text-fg">{item.rotulo}</p>
        <label className="inline-flex cursor-pointer items-center rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:bg-surface-2 focus-within:ring-2 focus-within:ring-primary">
          {ocupado ? 'Enviando…' : existe ? 'Trocar' : 'Enviar'}
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={enviar} disabled={ocupado} className="sr-only" aria-label={`Enviar ${item.rotulo}`} />
        </label>
        {existe && <button type="button" onClick={remover} disabled={ocupado} className="ml-2 text-xs font-medium text-danger hover:underline">Remover</button>}
      </div>
    </div>
  );
}

export default function Configuracoes() {
  const avisar = useToast();
  const [cfg, setCfg] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [f, setF] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [versao, setVersao] = useState(0);
  const [novaUrl, setNovaUrl] = useState(false);
  const [senhaUrl, setSenhaUrl] = useState('');
  const [erroUrl, setErroUrl] = useState('');

  const aplicar = useCallback((c) => {
    setCfg(c);
    setF({ nome: c.empresa.nome ?? '', whatsapp: c.empresa.whatsapp ?? '', fuso: c.empresa.fuso, formatoData: c.formatoData, metodo: c.pagamento.metodo, chavePix: c.pagamento.chavePix ?? '' });
  }, []);
  const carregar = useCallback(async () => {
    const { ok, dados } = await chamarApi('/api/config');
    if (ok) { aplicar(dados); setErroCarga(''); } else setErroCarga(dados?.erro || 'Não foi possível carregar as configurações.');
  }, [aplicar]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  if (erroCarga) return <Pagina titulo="Configurações"><Aviso tom="erro">{erroCarga}</Aviso></Pagina>;
  if (!cfg || !f) return <Pagina titulo="Configurações"><p className="text-sm text-fg-muted" role="status">Carregando…</p></Pagina>;

  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.value }));
  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi('/api/config', {
      metodo: 'PUT',
      corpo: { nomeEmpresa: f.nome.trim() === '' ? null : f.nome.trim(), whatsapp: f.whatsapp.trim() === '' ? null : f.whatsapp.trim(), fuso: f.fuso, formatoData: f.formatoData, metodoPagamento: f.metodo, chavePix: f.chavePix.trim() === '' ? null : f.chavePix.trim() },
    });
    setSalvando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível salvar.');
    aplicar(dados);
    return avisar('Configurações salvas.', 'sucesso');
  };

  const copiar = async () => {
    try { await navigator.clipboard.writeText(cfg.pagamento.webhookUrl); avisar('URL copiada.', 'sucesso'); } catch { avisar('Não foi possível copiar. Selecione e copie manualmente.', 'erro'); }
  };
  const regenerar = async () => {
    if (senhaUrl === '') return setErroUrl('Confirme com a sua senha atual.');
    const { ok, dados } = await chamarApi('/api/config/webhook/regenerar', { metodo: 'POST', corpo: { senhaAtual: senhaUrl } });
    if (!ok) return setErroUrl(dados?.erro || 'Não foi possível gerar a nova URL.');
    setNovaUrl(false); setSenhaUrl(''); setErroUrl('');
    setCfg(dados);
    return avisar('Nova URL gerada. Atualize-a no seu banco.', 'sucesso');
  };
  const depoisDeImagem = () => { setVersao((v) => v + 1); carregar(); };
  const i = cfg.integracoes;

  return (
    <Pagina titulo="Configurações" descricao="Dados da empresa, marca, pagamento e integrações. Credenciais ficam em um cofre: depois de guardadas, ninguém as vê de novo.">
      <form onSubmit={salvar} className="space-y-6">
        <Cartao titulo="Empresa" descricao="O nome aparece em toda mensagem enviada aos seus clientes.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="cf-nome" rotulo="Nome da empresa" value={f.nome} onChange={mudar('nome')} maxLength={80} placeholder="Ex.: Academia Alfa" />
            <Campo id="cf-zap" rotulo="WhatsApp da empresa" value={f.whatsapp} onChange={mudar('whatsapp')} placeholder="(11) 91234-5678" ajuda="Com DDD." />
            <div>
              <label htmlFor="cf-fuso" className="mb-1.5 block text-sm font-medium text-fg">Fuso horário</label>
              <select id="cf-fuso" value={f.fuso} onChange={mudar('fuso')} className={CLASSE}>{cfg.opcoes.fusos.map((z) => <option key={z} value={z}>{z.replace('America/', '').replace('_', ' ')}</option>)}</select>
              <p className="mt-1 text-xs text-fg-subtle">Define o dia de vencimento e a hora dos avisos.</p>
            </div>
            <div>
              <label htmlFor="cf-data" className="mb-1.5 block text-sm font-medium text-fg">Formato da data nas mensagens</label>
              <select id="cf-data" value={f.formatoData} onChange={mudar('formatoData')} className={CLASSE}>{cfg.opcoes.formatosData.map((d) => <option key={d} value={d}>{d}</option>)}</select>
            </div>
          </div>
        </Cartao>

        <Cartao titulo="Pagamento" descricao="Como o seu cliente paga: Pix automático pelo banco, ou manual com a sua chave Pix.">
          <div className="space-y-4">
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">Método de pagamento</legend>
              {[['MANUAL', 'Manual', 'O cliente paga na sua chave Pix e você registra o pagamento.'], ['AUTOMATICO', 'Automático', 'A mensagem leva um link; o cliente gera o Pix na hora, no seu banco, e a baixa é automática.']].map(([v, t, d]) => (
                <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${f.metodo === v ? 'border-primary bg-primary-soft' : 'border-line'}`}>
                  <input type="radio" name="metodo" value={v} checked={f.metodo === v} onChange={() => setF((a) => ({ ...a, metodo: v }))} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
                  <span><strong className="text-fg">{t}</strong><br /><span className="text-fg-muted">{d}</span></span>
                </label>
              ))}
            </fieldset>
            <Campo id="cf-pix" rotulo="Chave Pix (manual)" value={f.chavePix} onChange={mudar('chavePix')} maxLength={77} ajuda="CPF/CNPJ, e-mail, telefone (+55…) ou chave aleatória." />
            {cfg.pagamento.pronto ? <Aviso tom="sucesso">Pagamento pronto para uso.</Aviso> : <Aviso tom="alerta">{cfg.pagamento.metodo === 'AUTOMATICO' ? (cfg.pagamento.automaticoDisponivel ? 'Falta guardar a credencial do banco (abaixo).' : 'A integração com o banco ainda não está disponível neste sistema. Até lá, a página de pagamento avisa o cliente que o Pix automático não está configurado. Para receber agora, use o modo Manual com a sua chave Pix.') : 'Falta informar a chave Pix.'}</Aviso>}
          </div>
        </Cartao>

        {erro && <Aviso tom="erro">{erro}</Aviso>}
        <div className="flex justify-end"><Botao type="submit" carregando={salvando}>Salvar configurações</Botao></div>
      </form>

      <Cartao titulo="Marca" descricao="PNG, JPEG ou WebP, até 500 KB. Metadados (como localização) são removidos.">
        <div className="grid gap-3 lg:grid-cols-3">
          {IMAGENS.map((it) => <ImagemConfig key={it.tipo} item={it} existe={cfg.logos[CHAVE_LOGO[it.tipo]]} versao={versao} aoMudar={depoisDeImagem} />)}
        </div>
      </Cartao>

      <Cartao titulo="Credenciais" descricao="Banco e WhatsApp. Só quem tem a sua senha pode guardar ou trocar.">
        <div className="space-y-4">
          <CampoSegredo tipo="pagamento_token" rotulo="Credencial da API do banco" ajuda="Token fornecido pelo seu banco." configurado={i.pagamento.credencial} aoMudar={carregar} />
          <CampoSegredo tipo="pagamento_segredo_webhook" rotulo="Segredo do webhook de pagamento" ajuda="Usado para conferir que o aviso de pagamento veio do banco." configurado={i.pagamento.segredoWebhook} aoMudar={carregar} />
          <CampoSegredo tipo="evolution_chave" rotulo="Chave do WhatsApp (Evolution)" ajuda="Chave de acesso da sua instância." configurado={i.evolution.chave} aoMudar={carregar} />
        </div>
      </Cartao>

      <Cartao titulo="Webhook de pagamento" descricao="Endereço que o seu banco vai chamar quando um Pix for pago. Ainda NÃO recebe avisos: passa a funcionar quando a integração com a API do seu banco for configurada.">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input readOnly aria-label="URL do webhook" value={cfg.pagamento.webhookUrl} onFocus={(e) => e.target.select()} className={`${CLASSE} flex-1 font-mono text-xs`} />
            <Botao variante="neutro" onClick={copiar}><Copy className="h-4 w-4" aria-hidden="true" />Copiar</Botao>
            <Botao variante="neutro" onClick={() => setNovaUrl((v) => !v)}><RefreshCw className="h-4 w-4" aria-hidden="true" />Gerar nova</Botao>
          </div>
          {novaUrl && (
            <div className="space-y-2 rounded-xl border border-line p-3">
              <p className="text-sm text-fg-muted">A URL atual deixa de funcionar e você precisará atualizá-la no banco. Confirme com a sua senha.</p>
              <Campo id="cf-senha-url" rotulo="Sua senha atual" type="password" autoComplete="current-password" value={senhaUrl} onChange={(e) => setSenhaUrl(e.target.value)} />
              {erroUrl && <Aviso tom="erro">{erroUrl}</Aviso>}
              <Botao variante="perigo" onClick={regenerar}>Gerar nova URL</Botao>
            </div>
          )}
        </div>
      </Cartao>

      <Cartao titulo="Status das integrações">
        <ul className="divide-y divide-line text-sm">
          {[['API do banco', i.pagamento.credencial], ['Segredo do webhook', i.pagamento.segredoWebhook], ['Chave do WhatsApp (Evolution)', i.evolution.chave], ['Chave Pix manual', cfg.pagamento.chavePix !== null]].map(([nome, ok]) => (
            <li key={nome} className="flex items-center justify-between gap-3 py-2.5"><span className="text-fg">{nome}</span><Selo tom={ok ? 'sucesso' : 'alerta'}>{ok ? 'Configurada' : 'Pendente'}</Selo></li>
          ))}
        </ul>
      </Cartao>
    </Pagina>
  );
}
