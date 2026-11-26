import { irPara } from '../ui/roteador.js';
import { formatarData } from '../lib/datas.js';
import { Aviso, Botao } from '../ui/blocos.jsx';

export default function AvisoVencimento({ aviso, ehAdmin }) {
  const { dias, venceEm } = aviso;
  const texto = dias < 0 ? `Sua assinatura venceu em ${formatarData(venceEm)}.` : dias === 0 ? 'Sua assinatura vence hoje.' : `Sua assinatura vence em ${dias} ${dias === 1 ? 'dia' : 'dias'} (${formatarData(venceEm)}).`;
  return (
    <div className="mb-4">
      <Aviso tom={dias < 0 ? 'erro' : 'alerta'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{texto}{!ehAdmin && ' Avise o administrador da conta.'}</span>
          {ehAdmin && <Botao onClick={() => irPara('/assinatura')}>Renovar</Botao>}
        </div>
      </Aviso>
    </div>
  );
}
