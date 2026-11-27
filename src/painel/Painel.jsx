import { useEffect, useMemo, useState } from 'react';
import { SearchX } from 'lucide-react';
import { chamarApi } from '../api.js';
import Shell from '../ui/Shell.jsx';
import ToastProvider from '../ui/Toast.jsx';
import { Botao, Cartao, Pagina, Vazio } from '../ui/blocos.jsx';
import { definirPrefixo, irPara, useCaminho } from '../ui/roteador.js';
import { clienteDaApi, produtoDaApi } from './adaptadores.js';
import AlterarSenha from './AlterarSenha.jsx';
import Clientes from './Clientes.jsx';
import Cobrancas from './Cobrancas.jsx';
import Mensagens from './Mensagens.jsx';
import Estado from './Estado.jsx';
import Configuracoes from './Configuracoes.jsx';
import Dashboard from './Dashboard.jsx';
import Despesas from './Despesas.jsx';
import EmBreve from './EmBreve.jsx';
import { itemDoCaminho, itensVisiveis } from './menu.js';
import Notificacoes from './Notificacoes.jsx';
import Planos from './Planos.jsx';
import Sino from './Sino.jsx';
import Whatsapp from './Whatsapp.jsx';
import ContaInativa from './ContaInativa.jsx';
import Assinatura from './Assinatura.jsx';
import AvisoVencimento from './AvisoVencimento.jsx';
import { diasAte } from '../lib/vencimento.js';
import Templates from './Templates.jsx';

// Painel (layout ÚNICO para revendedor e Super Admin). O Super Admin recebe `menuExtra` (seção Plataforma, vinda do
// módulo restrito) e `aoSairExtra`; para o revendedor ambos ficam vazios. Quem decide acesso é sempre o servidor.
export default function Painel({ usuario, aoSair, menuExtra = [], telasExtra = {}, papelRotulo, prefixo = '' }) {
  definirPrefixo(prefixo); // antes de ler o caminho: as telas só conhecem caminhos relativos ("/clientes")
  const caminho = useCaminho();
  const [alterandoSenha, setAlterandoSenha] = useState(false);
  const [inativa, setInativa] = useState(null); // { status } quando a assinatura está pendente ou desativada
  const [aviso, setAviso] = useState(null); // { dias, venceEm } quando a assinatura vence em até 7 dias (ou já venceu)
  const [produtos, setProdutos] = useState([]);
  const [erroProdutos, setErroProdutos] = useState('');
  const [clientes, setClientes] = useState([]);
  const [erroClientes, setErroClientes] = useState('');

  // Assinatura sem acesso: ao abrir e sempre que qualquer chamada responder 402, o painel mostra só a tela de renovação.
  useEffect(() => {
    let vivo = true;
    const checar = async () => {
      const { ok, dados } = await chamarApi('/api/conta');
      if (!vivo || !ok) return;
      if (dados.ativa === false) { setInativa({ status: dados.status }); setAviso(null); return; }
      setInativa(null);
      const dias = diasAte(dados.venceEm);
      setAviso(dias !== null && dias <= 7 ? { dias, venceEm: dados.venceEm } : null);
    };
    checar();
    const aoInativar = () => checar();
    window.addEventListener('assinatura-inativa', aoInativar);
    return () => { vivo = false; window.removeEventListener('assinatura-inativa', aoInativar); };
  }, []);

  useEffect(() => {
    let cancelado = false;
    chamarApi('/api/clientes').then(({ ok, dados }) => {
      if (cancelado) return;
      if (ok) setClientes(dados.map(clienteDaApi));
      else setErroClientes(dados?.erro || 'Não foi possível carregar os clientes.');
    });
    chamarApi('/api/produtos').then(({ ok, dados }) => {
      if (cancelado) return;
      if (ok) setProdutos(dados.map(produtoDaApi));
      else setErroProdutos(dados?.erro || 'Não foi possível carregar os planos.');
    });
    return () => { cancelado = true; };
  }, []);

  // O Super ADM entra pela conta de uso próprio (prefixo próprio): ela não tem assinatura a renovar.
  const grupos = useMemo(() => itensVisiveis(usuario, menuExtra).map((g) => ({ ...g, itens: g.itens.filter((i) => !(prefixo && i.id === 'assinatura')) })).filter((g) => g.itens.length > 0), [usuario, menuExtra, prefixo]);
  const item = itemDoCaminho(caminho, menuExtra);
  const permitido = item && grupos.some((g) => g.itens.some((i) => i.id === item.id));
  const podeEscrever = usuario?.papel !== 'operador'; // só cosmético: o servidor devolve 403

  useEffect(() => { document.title = `${item?.rotulo ?? 'Página não encontrada'} · Recarga`; }, [item]);

  let tela;
  if (inativa) tela = <ContaInativa status={inativa.status} aoSair={aoSair} ehAdmin={usuario?.papel === 'admin' && !prefixo} aoRenovado={() => window.dispatchEvent(new Event('assinatura-inativa'))} />;
  else if (!item) {
    tela = (
      <Pagina titulo="Página não encontrada">
        <Cartao semPadding><Vazio Icone={SearchX} titulo="Essa página não existe" texto="Use o menu ou a busca (Ctrl+/) para ir a outra tela." acao={<Botao onClick={() => irPara('/')}>Ir para o Dashboard</Botao>} /></Cartao>
      </Pagina>
    );
  } else if (!permitido) {
    tela = (
      <Pagina titulo={item.rotulo}>
        <Cartao semPadding><Vazio Icone={SearchX} titulo="Sem acesso a esta tela" texto="Seu perfil não inclui esta área." acao={<Botao onClick={() => irPara('/')}>Voltar ao Dashboard</Botao>} /></Cartao>
      </Pagina>
    );
  } else if (telasExtra[item.id]) {
    const Extra = telasExtra[item.id];
    tela = <Extra usuario={usuario} />;
  } else if (item.id === 'dashboard') tela = <Dashboard clientes={clientes} produtos={produtos} usuario={usuario} />;
  else if (item.id === 'clientes') tela = <Clientes clientes={clientes} definirClientes={setClientes} produtos={produtos} usuario={usuario} erroCarga={erroClientes} podeEscrever={podeEscrever} />;
  else if (item.id === 'despesas') tela = <Despesas />;
  else if (item.id === 'whatsapp') tela = <Whatsapp />;
  else if (item.id === 'cobrancas') tela = <Cobrancas />;
  else if (item.id === 'mensagens') tela = <Mensagens />;
  else if (item.id === 'estado') tela = <Estado />;
  else if (item.id === 'notificacoes') tela = <Notificacoes />;
  else if (item.id === 'configuracoes') tela = <Configuracoes />;
  else if (item.id === 'assinatura') tela = <Assinatura />;
  else if (item.id === 'templates') tela = <Templates produtos={produtos} />;
  else if (item.id === 'planos') tela = <Planos produtos={produtos} definirProdutos={setProdutos} clientes={clientes} erroCarga={erroProdutos} podeEscrever={podeEscrever} />;
  else tela = <EmBreve item={item} />;

  return (
    <ToastProvider>
      <Shell
        usuario={usuario} grupos={grupos} caminho={item?.caminho ?? caminho} aoNavegar={irPara} aoSair={aoSair}
        prefixo={prefixo} acoesTopo={<Sino />} aoAlterarSenha={() => setAlterandoSenha(true)} papelRotulo={papelRotulo ?? (usuario?.papel === 'operador' ? 'Operador' : 'Administrador')}
      >
        {aviso && !inativa && <AvisoVencimento aviso={aviso} ehAdmin={usuario?.papel === 'admin' && !prefixo} />}
        {tela}
      </Shell>
      {alterandoSenha && <AlterarSenha aoFechar={() => setAlterandoSenha(false)} />}
    </ToastProvider>
  );
}
