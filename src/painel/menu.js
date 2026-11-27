// Menu do painel (compradores e, com os mesmos itens, o Super Admin). `icone` é só um NOME: o Shell resolve o
// componente. Quem manda no acesso é o servidor (403/404); esconder item aqui é só conforto.
// A seção exclusiva do Super Admin NÃO mora aqui (vem do módulo restrito, carregado sob demanda), de propósito:
// este arquivo está no bundle de todos os compradores.
import { casar } from '../ui/caminho.js';

const AMBOS = ['admin', 'operador'];
const SO_ADMIN = ['admin'];

export const MENU = [
  {
    grupo: 'Principal',
    itens: [
      { id: 'dashboard', rotulo: 'Dashboard', caminho: '/', icone: 'dashboard', papeis: AMBOS },
      { id: 'clientes', rotulo: 'Clientes', caminho: '/clientes', icone: 'clientes', papeis: AMBOS },
      { id: 'cobrancas', rotulo: 'Cobranças', caminho: '/cobrancas', icone: 'cobrancas', papeis: SO_ADMIN },
      { id: 'despesas', rotulo: 'Despesas', caminho: '/despesas', icone: 'despesas', papeis: SO_ADMIN },
      { id: 'whatsapp', rotulo: 'WhatsApp', caminho: '/whatsapp', icone: 'whatsapp', papeis: SO_ADMIN },
      { id: 'mensagens', rotulo: 'Mensagens', caminho: '/mensagens', icone: 'mensagens', papeis: SO_ADMIN },
      { id: 'notificacoes', rotulo: 'Notificações', caminho: '/notificacoes', icone: 'notificacoes', papeis: AMBOS },
      { id: 'planos', rotulo: 'Planos', caminho: '/planos', icone: 'planos', papeis: AMBOS },
      { id: 'templates', rotulo: 'Templates', caminho: '/templates', icone: 'templates', papeis: SO_ADMIN },
      { id: 'estado', rotulo: 'Estado do sistema', caminho: '/estado', icone: 'estado', papeis: SO_ADMIN },
      { id: 'configuracoes', rotulo: 'Configurações', caminho: '/configuracoes', icone: 'configuracoes', papeis: SO_ADMIN },
      { id: 'assinatura', rotulo: 'Assinatura', caminho: '/assinatura', icone: 'assinatura', papeis: SO_ADMIN },
    ],
  },
];

export const todosOsItens = (extra = []) => [...MENU, ...extra].flatMap((g) => g.itens);
export const CAMINHOS_DO_PAINEL = todosOsItens().map((i) => i.caminho);

// Grupos com só os itens que o papel pode usar (grupo vazio some). Papel desconhecido: nada.
export function itensVisiveis(usuario, extra = []) {
  const papel = usuario?.papel;
  return [...MENU, ...extra]
    .map((g) => ({ ...g, itens: g.itens.filter((i) => i.papeis.includes(papel)) }))
    .filter((g) => g.itens.length > 0);
}

export function itemDoCaminho(caminho, extra = []) {
  const itens = todosOsItens(extra);
  const achado = casar(caminho, itens.map((i) => i.caminho));
  return achado ? itens.find((i) => i.caminho === achado) : null;
}
