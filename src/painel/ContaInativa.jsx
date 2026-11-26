import { LogOut, ShieldAlert } from 'lucide-react';
import { Botao, Cartao, Pagina } from '../ui/blocos.jsx';
import { Renovacao } from './Assinatura.jsx';
import { useAssinatura } from './useAssinatura.js';

// Assinatura pendente (aguardando pagamento) ou desativada: o login continua valendo, mas só para renovar. Nada foi apagado.
const TEXTOS = {
  PENDENTE: { titulo: 'Assinatura aguardando pagamento', texto: 'Assim que o pagamento for confirmado, o acesso é liberado automaticamente.' },
  DESATIVADO: { titulo: 'Assinatura desativada', texto: 'O acesso está suspenso, mas nada foi apagado: clientes, planos e mensagens continuam guardados e voltam assim que a assinatura for renovada. Enquanto isso, nenhuma mensagem é enviada.' },
};

export default function ContaInativa({ status, aoSair, ehAdmin = false, aoRenovado }) {
  const t = TEXTOS[status] ?? TEXTOS.DESATIVADO;
  const { dados } = useAssinatura(ehAdmin);
  return (
    <Pagina titulo={t.titulo}>
      <Cartao>
        <div className="flex flex-col items-start gap-4">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-warn-soft text-warn"><ShieldAlert className="h-6 w-6" aria-hidden="true" /></span>
          <p className="max-w-xl text-sm text-fg-muted">{t.texto}</p>
          {ehAdmin && dados?.online ? <Renovacao planos={dados.planos} aoRenovar={aoRenovado} planoAtual={dados.conta?.planoNome ?? null} /> : <p className="max-w-xl text-sm text-fg-muted">{ehAdmin ? 'Para renovar, fale com o suporte.' : 'Peça ao administrador da conta para renovar a assinatura.'}</p>}
          <Botao variante="neutro" onClick={aoSair}><LogOut className="h-4 w-4" aria-hidden="true" />Sair</Botao>
        </div>
      </Cartao>
    </Pagina>
  );
}
