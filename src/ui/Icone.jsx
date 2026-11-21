import {
  LayoutDashboard, Users, Receipt, Wallet, MessageCircle, Bell, Package, LayoutTemplate, Settings, ShieldCheck, Circle,
} from 'lucide-react';

// Nome → ícone (o menu guarda só o nome, para o arquivo do menu ficar sem dependência de interface).
const ICONES = {
  dashboard: LayoutDashboard, clientes: Users, cobrancas: Receipt, despesas: Wallet, whatsapp: MessageCircle,
  notificacoes: Bell, planos: Package, templates: LayoutTemplate, configuracoes: Settings, seguranca: ShieldCheck,
};

export default function Icone({ nome, className = 'h-4 w-4' }) {
  const Componente = ICONES[nome] ?? Circle;
  return <Componente className={className} aria-hidden="true" />;
}
