import { ShieldCheck, Store } from 'lucide-react';

// Seção "Plataforma": só o Super Admin a recebe (este módulo é carregado sob demanda no caminho restrito e entra no
// painel como `menuExtra`). Os ícones vão como componentes, para o menu dos compradores não ganhar nenhum nome novo.
export const MENU_PLATAFORMA = [
  {
    grupo: 'Plataforma',
    itens: [
      { id: 'revendedores', rotulo: 'Revendedores', caminho: '/revendedores', Icone: Store, papeis: ['admin'] },
      { id: 'seguranca', rotulo: 'Segurança da conta', caminho: '/seguranca', Icone: ShieldCheck, papeis: ['admin'] },
    ],
  },
];
