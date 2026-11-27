import { Activity, MessageSquareText, Plug, ShieldCheck, Store, Tags } from 'lucide-react';

// Seção "Plataforma": só o Super Admin a recebe (este módulo é carregado sob demanda no caminho restrito e entra no
// painel como `menuExtra`). Os ícones vão como componentes, para o menu dos compradores não ganhar nenhum nome novo.
export const MENU_PLATAFORMA = [
  {
    grupo: 'Plataforma',
    itens: [
      { id: 'revendedores', rotulo: 'Revendedores', caminho: '/revendedores', Icone: Store, papeis: ['admin'] },
      { id: 'planos-sistema', rotulo: 'Planos do sistema', caminho: '/planos-sistema', Icone: Tags, papeis: ['admin'] },
      { id: 'textos-padrao', rotulo: 'Textos padrão', caminho: '/textos-padrao', Icone: MessageSquareText, papeis: ['admin'] },
      { id: 'estado-plataforma', rotulo: 'Estado da plataforma', caminho: '/estado-plataforma', Icone: Activity, papeis: ['admin'] },
      { id: 'integracoes', rotulo: 'Integrações', caminho: '/integracoes', Icone: Plug, papeis: ['admin'] },
      { id: 'seguranca', rotulo: 'Segurança da conta', caminho: '/seguranca', Icone: ShieldCheck, papeis: ['admin'] },
    ],
  },
];
