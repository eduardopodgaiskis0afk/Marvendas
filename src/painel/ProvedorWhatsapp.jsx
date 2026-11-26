import { useState } from 'react';
import { Copy } from 'lucide-react';
import { chamarApi } from '../api.js';
import { irPara } from '../ui/roteador.js';
import { Aviso, Botao, Cartao, Campo, Selo } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';

// Provedor de WhatsApp (T37): Simulação ou o SEU Evolution (endereço + instância; a chave vai em Configurações, no cofre).
// O endereço passa por proteção anti-SSRF no servidor. Só dá para trocar com o número desconectado.
export default function ProvedorWhatsapp({ e, aoMudar }) {
  const avisar = useToast();
  const [url, setUrl] = useState(e.evolution.url ?? '');
  const [instancia, setInstancia] = useState(e.evolution.instancia ?? '');
  const [erro, setErro] = useState('');
  const [webhook, setWebhook] = useState(null); // { url, avisado } — a URL só aparece uma vez
  const [ocupado, setOcupado] = useState(false);
  const travado = e.estado === 'CONECTADO';
  const evolution = e.provedor.id === 'EVOLUTION';

  const chamar = async (caminho, metodo, corpo, ok) => {
    setOcupado(true); setErro('');
    const r = await chamarApi(caminho, { metodo, corpo });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados?.erro || 'Não foi possível concluir.'); return null; }
    if (ok) avisar(ok, 'sucesso');
    await aoMudar();
    return r.dados;
  };
  const copiar = async () => { try { await navigator.clipboard.writeText(webhook.url); avisar('Endereço copiado.', 'sucesso'); } catch { /* o endereço segue visível */ } };

  if (!e.evolution.disponivel) return null;
  return (
    <Cartao titulo="Provedor" descricao="Como as mensagens saem. Para trocar, desconecte o número antes.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Selo tom={evolution ? 'alerta' : 'neutro'}>{evolution ? 'Evolution (WhatsApp não oficial)' : 'Simulação'}</Selo>
          {evolution
            ? <Botao variante="neutro" disabled={travado || ocupado} onClick={() => chamar('/api/whatsapp/provedor', 'PUT', { provedor: 'MOCK' }, 'Voltou para a simulação.')}>Usar simulação</Botao>
            : <Botao variante="neutro" disabled={travado || ocupado} onClick={() => chamar('/api/whatsapp/provedor', 'PUT', { provedor: 'EVOLUTION' }, 'Evolution selecionado.')}>Usar o meu Evolution</Botao>}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Campo id="ev-url" rotulo="Endereço do Evolution" value={url} onChange={(x) => setUrl(x.target.value)} placeholder="https://evolution.suaempresa.com.br" disabled={travado} ajuda="Só https. Endereços internos são recusados." />
          <Campo id="ev-inst" rotulo="Nome da instância" value={instancia} onChange={(x) => setInstancia(x.target.value)} placeholder="minha_instancia" disabled={travado} />
        </div>
        <p className="text-sm text-fg-muted">
          Chave da instância: {e.credencialEvolution ? <strong className="text-success">configurada</strong> : <strong className="text-warn">falta configurar</strong>}{' '}
          <button type="button" onClick={() => irPara('/configuracoes')} className="font-medium text-primary-text hover:underline">em Configurações</button>.
        </p>
        <div className="flex flex-wrap gap-2">
          <Botao carregando={ocupado} disabled={travado || !url.trim() || !instancia.trim()} onClick={() => chamar('/api/whatsapp/evolution', 'PUT', { url: url.trim(), instancia: instancia.trim() }, 'Evolution salvo.')}>Salvar</Botao>
          <Botao variante="neutro" disabled={ocupado || !e.evolution.url} onClick={async () => { const r = await chamar('/api/whatsapp/evolution/webhook', 'POST', {}); if (r) setWebhook(r); }}>
            {e.evolution.webhookConfigurado ? 'Gerar novo endereço de eventos' : 'Gerar endereço de eventos'}
          </Botao>
        </div>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {webhook && (
          <Aviso tom={webhook.avisado ? 'sucesso' : 'alerta'}>
            <div className="space-y-2">
              <p>{webhook.avisado ? 'O Evolution já foi avisado deste endereço.' : 'Não consegui avisar o Evolution automaticamente: cadastre este endereço no webhook da instância (eventos MESSAGES_UPSERT, MESSAGES_UPDATE e CONNECTION_UPDATE).'} Ele serve para receber respostas (PARAR), entrega/leitura e quedas de conexão. <strong>Aparece só agora</strong>; guarde se precisar.</p>
              <div className="flex items-center gap-2"><code className="break-all rounded bg-surface-2 px-2 py-1 text-xs">{webhook.url}</code><Botao variante="neutro" onClick={copiar} title="Copiar"><Copy className="h-4 w-4" aria-hidden="true" /></Botao></div>
            </div>
          </Aviso>
        )}
      </div>
    </Cartao>
  );
}
