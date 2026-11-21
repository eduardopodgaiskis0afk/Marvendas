import Icone from '../ui/Icone.jsx';
import { Cartao, Pagina, Vazio } from '../ui/blocos.jsx';

// Telas ainda não construídas: dizem o que virá, em vez de uma página vazia.
const DESCRICOES = {
  cobrancas: 'Lista das cobranças geradas (pendentes, pagas, expiradas e em revisão), com filtros e reenvio do link.',
  despesas: 'Lançamento das suas despesas, que alimenta o Lucro Real do Dashboard.',
  whatsapp: 'Conexão do número, chave para ligar/desligar os envios, aviso de risco e caixa de simulação.',
  notificacoes: 'Avisos do painel, como "o cliente renovou", com dia da semana, data e hora.',
  templates: 'Mensagens da régua de cobrança com variáveis como nome, plano, vencimento e link de pagamento.',
  configuracoes: 'Dados da empresa, logos, forma de pagamento (Pix) e integrações.',
};

export default function EmBreve({ item }) {
  return (
    <Pagina titulo={item.rotulo}>
      <Cartao semPadding>
        <Vazio
          Icone={() => <Icone nome={item.icone} className="h-5 w-5" />}
          titulo={`${item.rotulo} chega em breve`}
          texto={DESCRICOES[item.id] ?? 'Esta tela ainda está sendo construída.'}
        />
      </Cartao>
    </Pagina>
  );
}
