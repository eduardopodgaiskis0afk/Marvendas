import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { chamarApi } from '../api.js';
import Modal from '../ui/Modal.jsx';
import { Aviso, Botao, Campo, Selo } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';
import { CampoSegredo } from './Configuracoes.jsx';
import { CAMPOS_META, ETAPAS_META, RESULTADO_VALIDACAO, etapasConcluidas } from './tutorial-meta.js';
import { situacaoDoMetodo } from './whatsapp-metodos.js';

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };

function Link({ url, rotulo }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-medium text-primary-text hover:underline">{rotulo}<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>;
}

// Tutorial guiado da API oficial da Meta (W5), com as etapas do pedido. Cada ação chama o servidor de verdade: nada é simulado e nenhum
// sucesso aparece sem a Meta ter respondido. Segredos são write-only (nunca voltam para a tela).
export default function TutorialMeta({ e, aoMudar, aoFechar }) {
  const avisar = useToast();
  const [i, setI] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState(e.meta?.phoneNumberId ?? '');
  const [wabaId, setWabaId] = useState(e.meta?.wabaId ?? '');
  const [webhook, setWebhook] = useState(null); // { url, tokenVerificacao } — só aparece uma vez
  const [validacao, setValidacao] = useState(null);
  const [envio, setEnvio] = useState(null);
  const [testeFeito, setTesteFeito] = useState(false);

  const etapa = ETAPAS_META[i];
  const feitas = new Set([...etapasConcluidas(e), ...(testeFeito ? [9] : [])]);
  const situacao = situacaoDoMetodo(e, 'META_CLOUD');
  const travado = e.provedor.id === 'META_CLOUD' && (e.estado === 'CONECTADO' || e.ligado);

  const chamar = async (caminho, metodo, corpo) => {
    setOcupado(true); setErro('');
    const r = await chamarApi(caminho, { metodo, corpo });
    setOcupado(false);
    if (!r.ok) setErro(r.dados?.erro || 'Não foi possível concluir.');
    return r;
  };
  const salvarIds = async () => {
    const r = await chamar('/api/whatsapp/meta', 'PUT', { phoneNumberId: phoneNumberId.trim(), wabaId: wabaId.trim() });
    if (r.ok) { avisar('Identificadores salvos.', 'sucesso'); setValidacao(null); await aoMudar(); }
  };
  const gerarWebhook = async () => {
    const r = await chamar('/api/whatsapp/meta/webhook', 'POST', {});
    if (r.ok) { setWebhook(r.dados); await aoMudar(); }
  };
  const copiar = async (texto, nome) => { try { await navigator.clipboard.writeText(texto); avisar(`${nome} copiado.`, 'sucesso'); } catch { /* o texto segue visível */ } };
  const testarConexao = async () => {
    const r = await chamar('/api/whatsapp/meta/validar', 'POST', {});
    if (r.ok) { setValidacao(r.dados); await aoMudar(); }
  };
  const testarEnvio = async () => {
    const r = await chamar('/api/whatsapp/meta/teste', 'POST', {});
    if (r.ok) { setEnvio(r.dados); if (r.dados.ok) setTesteFeito(true); }
  };
  const ativar = async () => {
    const a = await chamar('/api/whatsapp/provedor', 'PUT', { provedor: 'META_CLOUD' });
    if (!a.ok) return;
    const b = await chamar('/api/whatsapp/atualizar', 'POST', {});
    await aoMudar();
    if (b.ok) avisar('API oficial ativa e conectada. Ligue os envios na chave “Envios”.', 'sucesso');
  };

  const conectar = async () => {
    const b = await chamar('/api/whatsapp/atualizar', 'POST', {});
    await aoMudar();
    if (b.ok) avisar('Estado atualizado.', 'sucesso');
  };

  const res = validacao ? (RESULTADO_VALIDACAO[validacao.codigo] ?? RESULTADO_VALIDACAO.OUTRO) : null;

  return (
    <Modal
      titulo="Configurar a API Oficial da Meta" descricao="Passo a passo, dentro do sistema. Você pode voltar a qualquer etapa." aoFechar={aoFechar} largura="max-w-3xl"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoFechar}>Fechar</Botao>
          <Botao variante="neutro" disabled={i === 0} onClick={() => { setI(i - 1); setErro(''); }}>Anterior</Botao>
          <Botao disabled={i === ETAPAS_META.length - 1} onClick={() => { setI(i + 1); setErro(''); }}>Próxima etapa</Botao>
        </>
      )}
    >
      <div className="space-y-4">
        <nav aria-label="Etapas do tutorial">
          <ol className="flex flex-wrap gap-1.5">
            {ETAPAS_META.map((t, n) => (
              <li key={t.numero}>
                <button type="button" onClick={() => { setI(n); setErro(''); }} aria-current={n === i ? 'step' : undefined} title={t.titulo}
                  className={`flex h-8 min-w-8 items-center justify-center rounded-full border px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${n === i ? 'border-primary bg-primary text-white' : feitas.has(t.numero) ? 'border-success text-success' : 'border-line text-fg-muted'}`}>
                  {feitas.has(t.numero) && n !== i ? <Check className="h-3.5 w-3.5" aria-label={`${t.numero} (concluída)`} /> : t.numero}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div>
          <p className="text-xs text-fg-subtle">Etapa {etapa.numero} de {ETAPAS_META.length}</p>
          <h3 className="text-lg font-semibold text-fg">{etapa.titulo}</h3>
        </div>
        <div className="space-y-2 text-sm text-fg-muted">{etapa.paragrafos.map((p) => <p key={p}>{p}</p>)}</div>
        {etapa.links && <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{etapa.links.map((l) => <Link key={l.url} {...l} />)}</p>}

        {etapa.mostrarCampos && (
          <ul className="space-y-3">
            {CAMPOS_META.map((c) => (
              <li key={c.id} className="rounded-xl border border-line p-4 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium text-fg">{c.nome}{c.segredo && <Selo tom="alerta">segredo</Selo>}</p>
                <p className="mt-1 text-fg-muted">{c.descricao}</p>
                <p className="mt-2 text-fg-muted"><strong className="text-fg">Onde obter:</strong> {c.ondeObter}</p>
              </li>
            ))}
          </ul>
        )}

        {etapa.formulario && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo id="meta-fone" rotulo="Identificador do número (Phone Number ID)" inputMode="numeric" autoComplete="off" value={phoneNumberId} onChange={(x) => setPhoneNumberId(x.target.value)} disabled={travado} ajuda="Só dígitos. Veja na etapa 5 onde achar." />
              <Campo id="meta-waba" rotulo="Identificador da conta WhatsApp Business (opcional)" inputMode="numeric" autoComplete="off" value={wabaId} onChange={(x) => setWabaId(x.target.value)} disabled={travado} ajuda="Só dígitos." />
            </div>
            <Botao carregando={ocupado} disabled={travado || !phoneNumberId.trim()} onClick={salvarIds}>Salvar identificadores</Botao>
            {travado && <p className="text-xs text-fg-muted">Desconecte o WhatsApp para mudar estes dados.</p>}
            <CampoSegredo tipo="meta_token" rotulo="Token de acesso da Meta" ajuda="Cole o token. Ele fica cifrado e não pode ser visto depois." configurado={e.meta?.credencialToken === true} aoMudar={aoMudar} />
            <CampoSegredo tipo="meta_segredo_app" rotulo="Segredo do aplicativo (App Secret)" ajuda="Usado para conferir a assinatura dos eventos do webhook." configurado={e.meta?.credencialSegredoApp === true} aoMudar={aoMudar} />
          </div>
        )}

        {etapa.webhook && (
          <div className="space-y-3">
            <p className="text-sm text-fg-muted">
              Situação: {e.meta?.webhookConfigurado ? <strong className="text-success">endereço gerado</strong> : <strong className="text-warn">ainda não gerado</strong>}
              {' · '}{e.meta?.ultimoEventoEm ? <strong className="text-success">último evento válido em {quando(e.meta.ultimoEventoEm)}</strong> : <span>nenhum evento recebido ainda</span>}
              {' · '}Segredo do aplicativo: {e.meta?.credencialSegredoApp ? <strong className="text-success">guardado</strong> : <strong className="text-warn">falta (etapa 6)</strong>}
            </p>
            <Botao variante="neutro" carregando={ocupado} onClick={gerarWebhook}>{e.meta?.webhookConfigurado ? 'Gerar novo endereço de eventos' : 'Gerar endereço de eventos'}</Botao>
            {webhook && (
              <Aviso tom="alerta">
                <div className="space-y-3">
                  <p><strong>Aparece só agora.</strong> Cole na Meta e guarde se precisar. Gerar de novo invalida o anterior.</p>
                  <div>
                    <p className="text-xs font-medium">Callback URL</p>
                    <div className="flex items-center gap-2"><code className="break-all rounded bg-surface-2 px-2 py-1 text-xs">{webhook.url}</code><Botao variante="neutro" onClick={() => copiar(webhook.url, 'Endereço')} title="Copiar endereço"><Copy className="h-4 w-4" aria-hidden="true" /></Botao></div>
                  </div>
                  <div>
                    <p className="text-xs font-medium">Token de verificação (Verify token)</p>
                    <div className="flex items-center gap-2"><code className="break-all rounded bg-surface-2 px-2 py-1 text-xs">{webhook.tokenVerificacao}</code><Botao variante="neutro" onClick={() => copiar(webhook.tokenVerificacao, 'Token')} title="Copiar token"><Copy className="h-4 w-4" aria-hidden="true" /></Botao></div>
                  </div>
                </div>
              </Aviso>
            )}
          </div>
        )}

        {etapa.teste === 'conexao' && (
          <div className="space-y-3">
            <Botao carregando={ocupado} onClick={testarConexao}>Testar conexão</Botao>
            {res && (
              <Aviso tom={res.tom}>
                <p><strong>{res.titulo}.</strong> {validacao.mensagem}</p>
                {validacao.ok && <p className="mt-1">Número: {validacao.numero}{validacao.nomeVerificado ? ` · Nome verificado: ${validacao.nomeVerificado}` : ''}</p>}
              </Aviso>
            )}
            {!validacao && e.meta?.validadaEm && <p className="text-sm text-success">Última validação bem-sucedida em {quando(e.meta.validadaEm)}.</p>}
          </div>
        )}

        {etapa.teste === 'envio' && (
          <div className="space-y-3">
            <Botao carregando={ocupado} disabled={!e.meta?.validadaEm} onClick={testarEnvio}>Enviar mensagem de teste</Botao>
            {!e.meta?.validadaEm && <p className="text-xs text-fg-muted">Valide a conexão (etapa 8) antes de enviar um teste.</p>}
            {envio && (envio.ok
              ? <Aviso tom="sucesso">A Meta aceitou a mensagem de teste. Confira se ela chegou no WhatsApp da empresa.</Aviso>
              : <Aviso tom="erro"><strong>Não enviada.</strong> {envio.mensagem}</Aviso>)}
          </div>
        )}

        {etapa.ativar && (
          <div className="space-y-3">
            {e.provedor.id === 'META_CLOUD'
              ? (
                <>
                  <Aviso tom={e.estado === 'CONECTADO' ? 'sucesso' : 'alerta'}>A API oficial é o método ativo. Situação: <strong>{e.estado === 'CONECTADO' ? `conectada (${e.numero})` : 'desconectada'}</strong>.</Aviso>
                  {e.estado !== 'CONECTADO' && <Botao carregando={ocupado} onClick={conectar}>Conectar agora</Botao>}
                </>
              )
              : <>
                <Botao carregando={ocupado} disabled={!situacao.podeUsar} onClick={ativar}>Ativar a API oficial</Botao>
                {situacao.motivo && <p className="text-xs text-fg-muted" role="note">{situacao.motivo}</p>}
              </>}
          </div>
        )}

        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
