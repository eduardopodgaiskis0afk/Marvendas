import { useState } from 'react';
import { Check, ShieldAlert, ShieldCheck } from 'lucide-react';
import { chamarApi } from '../api.js';
import Confirmar from '../ui/Confirmar.jsx';
import { Aviso, Botao, Cartao, Selo } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';
import TutorialMeta from './TutorialMeta.jsx';
import { AVISO_COMPARACAO, COMPARACAO, METODOS, ehQr, ordemDosMetodos, qrPadrao, situacaoDoMetodo, textoDaTroca } from './whatsapp-metodos.js';

const PASSO = (ok) => (ok ? 'text-success' : 'text-fg-subtle');

// Escolha do método de integração (W4): API oficial da Meta (preferencial) ou QR Code (alternativa não oficial), com as diferenças
// à vista ANTES de escolher. Só um método envia por vez; trocar pede confirmação e NÃO apaga a configuração do outro.
export default function MetodosWhatsapp({ e, aoMudar, aoConectarQr }) {
  const avisar = useToast();
  const [alvo, setAlvo] = useState(null); // método aguardando confirmação
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [tutorial, setTutorial] = useState(false);
  const [recriar, setRecriar] = useState(false);

  const trocar = async () => {
    setOcupado(true); setErro('');
    const r = await chamarApi('/api/whatsapp/provedor', { metodo: 'PUT', corpo: { provedor: alvo } });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados?.erro || 'Não foi possível trocar de método.'); setAlvo(null); return; }
    avisar('Método trocado. Configure e conecte para ligar os envios.', 'sucesso');
    setAlvo(null);
    await aoMudar();
  };
  const voltarParaSimulacao = async () => {
    setOcupado(true); setErro('');
    const r = await chamarApi('/api/whatsapp/provedor', { metodo: 'PUT', corpo: { provedor: 'MOCK' } });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados?.erro || 'Não foi possível trocar.'); return; }
    avisar('Voltou para a simulação.', 'sucesso');
    await aoMudar();
  };

  // O cartão de QR Code oferece o servidor do sistema (padrão) ou o servidor Evolution próprio (avançado): os dois são QR Code.
  const travado = e.estado === 'CONECTADO' || e.ligado;
  const qrId = qrPadrao(e);
  const qrAlternativo = e.sistema?.disponivel === true ? (qrId === 'EVOLUTION_SISTEMA' ? 'EVOLUTION' : 'EVOLUTION_SISTEMA') : null;
  const situacaoAlternativa = qrAlternativo ? situacaoDoMetodo(e, qrAlternativo) : null;
  const situacoes = Object.fromEntries(ordemDosMetodos().map((id) => [id, id === 'EVOLUTION' ? (ehQr(e.provedor.id) ? { ativo: true, podeUsar: false, motivo: null } : situacaoDoMetodo(e, qrId)) : situacaoDoMetodo(e, id)]));
  const doSistema = e.provedor.id === 'EVOLUTION_SISTEMA';
  const podeRecriar = doSistema && e.sistema?.instanciaCriada === true && !travado && ['ERRO', 'RECUSADO', 'DESCONECTADO', 'CRIADA', 'AGUARDANDO_LEITURA', 'CONECTANDO'].includes(e.sistema?.estado);
  const recriarConexao = async () => {
    setOcupado(true); setErro('');
    const r = await chamarApi('/api/whatsapp/sistema/recriar', { metodo: 'POST', corpo: {} });
    setOcupado(false); setRecriar(false);
    if (!r.ok) { setErro(r.dados?.erro || 'Não foi possível recriar a conexão.'); return; }
    avisar('Conexão apagada. Clique em Conectar por QR Code para criar uma nova.', 'sucesso');
    await aoMudar();
  };
  const simulacao = e.provedor.id === 'MOCK';
  const temSimulacao = e.provedoresDisponiveis?.includes('MOCK') === true;

  return (
    <>
      <Cartao titulo="Como conectar o WhatsApp" descricao="Escolha o método. Leia as diferenças, os custos e os riscos de cada um antes de decidir.">
        <div className="space-y-5">
          {e.provedor.naoConfigurado && <Aviso tom="alerta"><strong>WhatsApp não configurado.</strong> Nenhuma mensagem é enviada até você escolher e configurar um dos métodos abaixo.</Aviso>}
          {simulacao && <Aviso tom="alerta">Ambiente de testes: <strong>simulação</strong> (nenhuma mensagem real é enviada).</Aviso>}
          {erro && <Aviso tom="erro">{erro}</Aviso>}

          <div className="grid gap-4 lg:grid-cols-2">
            {ordemDosMetodos().map((id) => {
              const m = METODOS[id];
              const s = situacoes[id];
              const Icone = m.preferencial ? ShieldCheck : ShieldAlert;
              return (
                <section key={id} aria-labelledby={`metodo-${id}`} data-metodo={id} className={`flex flex-col rounded-2xl border p-5 ${s.ativo ? 'border-primary ring-2 ring-primary/30' : 'border-line'} bg-surface`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-3">
                      <Icone className={`mt-0.5 h-6 w-6 shrink-0 ${m.preferencial ? 'text-primary-text' : 'text-warn'}`} aria-hidden="true" />
                      <div>
                        <h3 id={`metodo-${id}`} className="text-base font-semibold text-fg">{m.titulo}</h3>
                        <p className="text-xs text-fg-subtle">{m.subtitulo}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Selo tom={m.preferencial ? 'primario' : 'alerta'}>{m.selo}</Selo>
                      {m.preferencial && <Selo tom="sucesso">Recomendada</Selo>}
                      {s.ativo && <Selo tom="sucesso">Método ativo</Selo>}
                    </div>
                  </div>

                  <p className="mt-3 text-sm text-fg-muted">{m.descricao}</p>

                  <h4 className="mt-4 text-sm font-semibold text-fg">Vantagens</h4>
                  <ul className="mt-1.5 space-y-1.5 text-sm text-fg-muted">
                    {m.vantagens.map((t) => <li key={t} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /><span>{t}</span></li>)}
                  </ul>

                  <h4 className="mt-4 text-sm font-semibold text-fg">{m.preferencial ? 'Informações importantes' : 'Limitações e riscos'}</h4>
                  <ul className="mt-1.5 space-y-1.5 text-sm text-fg-muted">
                    {m.limites.map((t) => <li key={t} className="flex gap-2"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" /><span>{t}</span></li>)}
                  </ul>

                  <div className="mt-5 space-y-3 border-t border-line pt-4">
                    {id === 'META_CLOUD' && (
                      <ul className="space-y-1 text-xs" aria-label="Situação da configuração da API oficial">
                        <li className={PASSO(Boolean(e.meta?.phoneNumberId))}>{e.meta?.phoneNumberId ? '✓' : '○'} Identificador do número</li>
                        <li className={PASSO(e.meta?.credencialToken)}>{e.meta?.credencialToken ? '✓' : '○'} Token de acesso (guardado no cofre)</li>
                        <li className={PASSO(Boolean(e.meta?.validadaEm))}>{e.meta?.validadaEm ? '✓' : '○'} Conexão validada com a Meta</li>
                        <li className={PASSO(e.meta?.webhookConfigurado)}>{e.meta?.webhookConfigurado ? '✓' : '○'} Endereço de eventos (webhook){e.meta?.ultimoEventoEm ? ' — recebendo eventos' : ''}</li>
                      </ul>
                    )}
                    {id === 'EVOLUTION' && qrId === 'EVOLUTION_SISTEMA' && (
                      <ul className="space-y-1 text-xs" aria-label="Situação da conexão por QR Code pelo servidor do sistema">
                        <li className={e.sistema?.servicoEstado === 'INDISPONIVEL' ? 'text-warn' : PASSO(e.sistema?.servicoOk)}>{e.sistema?.servicoEstado === 'OK' ? '✓ Servidor de WhatsApp do sistema respondendo' : e.sistema?.servicoEstado === 'INDISPONIVEL' ? '! Servidor de WhatsApp do sistema fora do ar no momento' : '○ Servidor de WhatsApp do sistema: aguardando a plataforma concluir a configuração'}</li>
                        <li className={PASSO(e.sistema?.instanciaCriada)}>{e.sistema?.instanciaCriada ? '✓' : '○'} Conexão desta empresa: {e.sistema?.rotulo ?? 'é criada quando você conectar'}</li>
                        {e.sistema?.detalhe && <li className="text-warn">{e.sistema.detalhe}</li>}
                        <li className="text-fg-subtle">Você não precisa informar servidor nem chave: o sistema cria e guarda tudo.</li>
                      </ul>
                    )}
                    {id === 'EVOLUTION' && qrId === 'EVOLUTION' && (
                      <ul className="space-y-1 text-xs" aria-label="Situação da configuração do QR Code">
                        <li className={PASSO(Boolean(e.evolution?.url && e.evolution?.instancia))}>{e.evolution?.url && e.evolution?.instancia ? '✓' : '○'} Endereço e instância do Evolution</li>
                        <li className={PASSO(e.credencialEvolution)}>{e.credencialEvolution ? '✓' : '○'} Chave da instância (guardada no cofre)</li>
                      </ul>
                    )}
                    {id === 'META_CLOUD' && <Botao variante={s.ativo ? 'neutro' : 'primario'} onClick={() => setTutorial(true)}>Configurar API Oficial</Botao>}
                    {id === 'EVOLUTION' && s.ativo && e.estado !== 'CONECTADO' && <Botao onClick={aoConectarQr}>{e.quedaEm ? 'Reconectar WhatsApp' : 'Conectar por QR Code'}</Botao>}
                    {s.ativo ? <p className="text-sm font-medium text-success">Este é o método em uso.</p> : (
                      <>
                        <Botao variante={s.podeUsar ? 'primario' : 'neutro'} disabled={!s.podeUsar || ocupado} onClick={() => setAlvo(id === 'EVOLUTION' ? qrId : id)}>Usar este método</Botao>
                        {s.motivo && <p className="text-xs text-fg-muted" role="note">{s.motivo}</p>}
                      </>
                    )}
                    {id === 'EVOLUTION' && podeRecriar && <Botao variante="neutro" disabled={ocupado} onClick={() => setRecriar(true)}>Recriar conexão</Botao>}
                    {id === 'EVOLUTION' && qrAlternativo && (
                      <div className="space-y-1 border-t border-line pt-3">
                        <Botao variante="neutro" disabled={!situacaoAlternativa.podeUsar || ocupado} onClick={() => setAlvo(qrAlternativo)}>
                          {qrAlternativo === 'EVOLUTION' ? 'Avançado: usar meu próprio servidor Evolution' : 'Usar o servidor do sistema (sem configurar nada)'}
                        </Botao>
                        {situacaoAlternativa.motivo && <p className="text-xs text-fg-muted" role="note">{qrAlternativo === 'EVOLUTION' ? 'Para usar o seu próprio servidor, informe o endereço e a instância abaixo e a chave em Configurações.' : situacaoAlternativa.motivo}</p>}
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          {temSimulacao && !simulacao && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Botao variante="neutro" disabled={travado || ocupado} onClick={voltarParaSimulacao}>Voltar para a simulação</Botao>
              {travado && <span className="text-xs text-fg-muted">Desconecte e desligue os envios para trocar.</span>}
            </div>
          )}
        </div>
      </Cartao>

      <Cartao titulo="Comparação entre os métodos" descricao="As diferenças principais lado a lado." semPadding>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">Comparação entre a API oficial da Meta e a conexão por QR Code</caption>
            <thead className="bg-surface-2 text-xs uppercase tracking-wide text-fg-subtle">
              <tr><th scope="col" className="px-5 py-3 font-medium">Característica</th><th scope="col" className="px-5 py-3 font-medium">API Oficial da Meta</th><th scope="col" className="px-5 py-3 font-medium">QR Code alternativo</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {COMPARACAO.map((l) => (
                <tr key={l.caracteristica}>
                  <th scope="row" className="px-5 py-3 font-medium text-fg">{l.caracteristica}</th>
                  <td className="px-5 py-3 text-fg-muted">{l.meta}</td>
                  <td className="px-5 py-3 text-fg-muted">{l.qr}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-xs text-fg-subtle">{AVISO_COMPARACAO}</p>
      </Cartao>

      {tutorial && <TutorialMeta e={e} aoMudar={aoMudar} aoFechar={() => setTutorial(false)} />}

      {recriar && (
        <Confirmar
          titulo="Recriar a conexão por QR Code?" rotuloConfirmar="Recriar conexão" perigo
          texto="A conexão desta empresa no servidor de WhatsApp do sistema é apagada e uma nova é criada quando você clicar em Conectar por QR Code. Será preciso ler um QR Code de novo. Suas mensagens, clientes e configurações não são apagados."
          carregando={ocupado} aoConfirmar={recriarConexao} aoCancelar={() => setRecriar(false)}
        />
      )}

      {alvo && (
        <Confirmar
          titulo={`Trocar para: ${(METODOS[alvo] ?? METODOS.EVOLUTION).titulo}?`} texto={textoDaTroca(alvo)} rotuloConfirmar="Trocar de método"
          carregando={ocupado} aoConfirmar={trocar} aoCancelar={() => setAlvo(null)}
        />
      )}
    </>
  );
}
