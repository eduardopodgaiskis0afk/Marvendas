import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { chamarApi } from '../../api.js';
import { formatarReais } from '../../lib/dinheiro.js';
import { guardarIntencao, lerIntencao, limparIntencao } from '../../lib/intencao-compra.js';
import { Botao } from '../../ui/blocos.jsx';
import Modal from '../../ui/Modal.jsx';
import { SlotPlano } from './Vitrine.jsx';

const irParaCompra = (planoId) => { window.location.hash = `#comprar/${planoId}`; };

// Conteúdo dos slots da vitrine: os planos cadastrados pela Super Admin em "Planos do sistema" (GET /api/vitrine). Nada aqui é fixo:
// nome, descrição curta, preço, identificação da cobrança, texto do botão, descrições e mensagem opcional vêm do cadastro.
// Comprar exige conta: o visitante vê um aviso e, ao entrar, volta aqui no plano que escolheu (a trava de verdade está no servidor).
export default function PlanosVitrine({ logado = false }) {
  const [estado, setEstado] = useState({ carregando: true, planos: [], erro: '' });
  const [pedirLogin, setPedirLogin] = useState(false);
  const [intencao] = useState(() => (logado ? lerIntencao() : null)); // plano que ele escolheu antes de entrar

  useEffect(() => {
    let vivo = true;
    chamarApi('/api/vitrine').then(({ ok, dados }) => {
      if (!vivo) return;
      setEstado(ok ? { carregando: false, planos: dados.planos, erro: '' } : { carregando: false, planos: [], erro: 'Não foi possível carregar os planos agora. Tente novamente em instantes.' });
    });
    return () => { vivo = false; };
  }, []);

  if (estado.carregando) return <p className="col-span-full text-center text-sm text-fg-muted" role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" />Carregando planos…</p>;
  if (estado.erro) return <p className="col-span-full text-center text-sm text-danger" role="alert">{estado.erro}</p>;
  if (estado.planos.length === 0) return <p className="col-span-full text-center text-sm text-fg-muted">Os planos serão divulgados em breve.</p>;

  const comprar = (planoId) => {
    if (!logado) { guardarIntencao(planoId); setPedirLogin(true); return; }
    limparIntencao();
    irParaCompra(planoId);
  };

  return (
    <>
      {estado.planos.map((p) => (
    <SlotPlano key={p.id} className={`flex flex-col ${p.id === intencao ? 'ring-2 ring-cyan-300' : ''}`}>
      <h2 className="text-2xl font-semibold text-fg">{p.nome}</h2>
      {p.descricao && <p className="mt-1 text-sm text-fg-muted">{p.descricao}</p>}
      <p className="mt-5 flex items-baseline gap-1">
        <span className="text-3xl font-semibold tracking-tight text-fg">{p.precoCentavos === 0 ? 'Grátis' : formatarReais(p.precoCentavos)}</span>
        {p.rotuloCobranca && <span className="text-sm text-fg-muted">{p.rotuloCobranca}</span>}
      </p>
      {p.textoBotao && (
        <button type="button" onClick={() => comprar(p.id)}
          className="mt-5 w-full rounded-xl bg-gradient-to-b from-cyan-300 to-sky-500 py-2.5 text-sm font-semibold text-slate-900 shadow-[0_0_16px_rgba(0,190,255,0.35)] transition-opacity hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-cyan-300">
          {p.textoBotao}
        </button>
      )}
      {p.funcionalidades.length > 0 && (
        <ul className="mt-5 space-y-2.5 text-sm text-fg">
          {p.funcionalidades.map((f, i) => <li key={`${i}-${f}`} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />{f}</li>)}
        </ul>
      )}
      {p.mensagemAdicional && <p className="mt-auto pt-6 text-xs text-fg-muted">{p.mensagemAdicional}</p>}
    </SlotPlano>
      ))}
      {pedirLogin && (
        <Modal titulo="Entre para comprar" aoFechar={() => setPedirLogin(false)} largura="max-w-md"
          rodape={<><Botao variante="neutro" onClick={() => setPedirLogin(false)}>Fechar</Botao><Botao onClick={() => { window.location.hash = '#login'; }}>Fazer login</Botao></>}>
          <p className="text-sm text-fg">Você precisa entrar na sua conta ou criar um cadastro para concluir a compra.</p>
        </Modal>
      )}
    </>
  );
}
