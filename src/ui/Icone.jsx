import {
  LayoutDashboard, Users, Receipt, Wallet, MessageCircle, Bell, Package, LayoutTemplate, Settings, ShieldCheck, Circle, CreditCard, Send, Activity,
} from 'lucide-react';

// Nome → ícone (o menu guarda só o nome, para o arquivo do menu ficar sem dependência de interface).
const ICONES = {
  dashboard: LayoutDashboard, clientes: Users, cobrancas: Receipt, despesas: Wallet, whatsapp: MessageCircle,
  notificacoes: Bell, planos: Package, templates: LayoutTemplate, configuracoes: Settings, seguranca: ShieldCheck, assinatura: CreditCard, mensagens: Send, estado: Activity,
};

// `Personalizado`: componente de ícone vindo de quem monta o menu (módulos carregados à parte), sem entrar no mapa acima.
export default function Icone({ nome, Personalizado, className = 'h-4 w-4' }) {
  const Componente = Personalizado ?? ICONES[nome] ?? Circle;
  return <Componente className={className} aria-hidden="true" />;
}
