import { useCallback, useState } from 'react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Campo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';

const TEXTOS = {
  suspender: { titulo: 'Suspender serviço', rotulo: 'Suspender', texto: 'Enquanto estiver suspenso, nenhuma cobrança ou aviso é gerado. A cobrança pendente, se houver, é cancelada. Você pode reativar depois.', perigo: false },
  reativar: { titulo: 'Reativar serviço', rotulo: 'Reativar', texto: 'As cobranças e avisos voltam a ser gerados a partir do próximo vencimento abaixo.', perigo: false },
  cancelar: { titulo: 'Cancelar serviço', rotulo: 'Cancelar serviço', texto: 'O cancelamento é definitivo: o serviço não gera mais cobranças nem avisos e não pode ser reativado. O histórico e as cobranças já pagas continuam.', perigo: true },
};

// Suspender, reativar ou cancelar um serviço, com motivo opcional (vai para o histórico).
export default function AcaoServico({ tipo, servico: k, aoFechar, aoConcluir, aoConflito }) {
  const t = TEXTOS[tipo];
  const [motivo, setMotivo] = useState('');
  const [proximo, setProximo] = useState(tipo === 'reativar' ? (k.proximoVencimento ?? '') : '');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fechar = useCallback(() => aoFechar(), [aoFechar]);

  const confirmar = async () => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    const corpo = { versao: k.versao, ...(motivo.trim() && { motivo: motivo.trim() }), ...(tipo === 'reativar' && proximo && { proximoVencimento: proximo }) };
    const { ok, status, dados } = await chamarApi(`/api/contratacoes/${k.id}/${tipo}`, { metodo: 'POST', corpo });
    setEnviando(false);
    if (ok) return aoConcluir(dados.contratacao);
    if (status === 409 && dados?.contratacao) aoConflito(dados.contratacao);
    return setErro(dados?.erro || 'Não foi possível concluir a ação.');
  };

  return (
    <Modal
      titulo={`${t.titulo}: ${k.nomeServico}`} aoFechar={fechar} largura="max-w-md"
      rodape={<><Botao variante="neutro" onClick={fechar} data-foco-inicial>Voltar</Botao><Botao variante={t.perigo ? 'perigo' : 'primario'} carregando={enviando} onClick={confirmar}>{t.rotulo}</Botao></>}
    >
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">{t.texto}</p>
        {tipo === 'reativar' && <Campo id="ac-prox" rotulo="Próximo vencimento" type="date" value={proximo} onChange={(e) => setProximo(e.target.value)} ajuda="Em branco: usa o maior entre o vencimento anterior e hoje." />}
        <Campo id="ac-motivo" rotulo="Motivo (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} ajuda="Fica registrado no histórico." />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
