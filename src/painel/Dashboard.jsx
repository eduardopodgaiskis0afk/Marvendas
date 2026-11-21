import { Bell, Package, Users } from 'lucide-react';
import { formatarData } from '../lib/datas.js';
import { Botao, Cartao, CartaoNumero, Pagina, Vazio } from '../ui/blocos.jsx';
import { irPara } from '../ui/roteador.js';

// Quantos dias antes do vencimento o cliente aparece em "Próximos vencimentos"
const DIAS_ALERTA = 3;
const rotuloPrazo = (dias) => (dias === 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : `Em ${dias} dias`);
const iniciais = (nome) => nome.split(' ').slice(0, 2).map((p) => p[0]).join('').toUpperCase();

// Visão geral atual (a T24 troca por métricas, resumo financeiro e gráficos). Só mostra o que já existe de verdade.
export default function Dashboard({ clientes, produtos, usuario }) {
  const proximos = clientes
    .filter((c) => c.diasRestantes !== null && c.diasRestantes >= 0 && c.diasRestantes <= DIAS_ALERTA)
    .sort((a, b) => a.diasRestantes - b.diasRestantes);
  const ativos = clientes.filter((c) => c.diasRestantes === null || c.diasRestantes >= 0).length;
  const primeiroNome = (usuario?.nome ?? '').trim().split(/\s+/)[0] || '';

  return (
    <Pagina titulo={primeiroNome ? `Olá, ${primeiroNome}` : 'Dashboard'} descricao="Um resumo do que está acontecendo com a sua base de clientes.">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CartaoNumero rotulo="Clientes ativos" valor={ativos} Icone={Users} />
        <CartaoNumero rotulo="Planos cadastrados" valor={produtos.length} Icone={Package} tom="sucesso" />
        <CartaoNumero rotulo="Vencendo em breve" valor={proximos.length} Icone={Bell} tom="alerta" detalhe={`Nos próximos ${DIAS_ALERTA} dias`} />
      </div>

      <Cartao titulo="Próximos vencimentos" acoes={<Botao variante="neutro" onClick={() => irPara('/clientes')}>Ver clientes</Botao>} semPadding>
        {proximos.length === 0 ? (
          <Vazio titulo="Nada vence nos próximos dias" texto={`Nenhum cliente vence nos próximos ${DIAS_ALERTA} dias.`} Icone={Bell} />
        ) : (
          <ul className="divide-y divide-line">
            {proximos.map((c) => {
              const plano = produtos.find((p) => p.id === c.produtoId);
              return (
                <li key={c.id} className="flex items-center gap-4 px-5 py-4">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-text">{iniciais(c.nome)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{c.nome}</p>
                    <p className="truncate text-sm text-fg-muted">{plano?.nome || 'Plano removido'} · vence em {formatarData(c.dataVencimento)}</p>
                  </div>
                  <span className={`whitespace-nowrap text-sm font-medium ${c.diasRestantes <= 1 ? 'text-warn' : 'text-fg-muted'}`}>{rotuloPrazo(c.diasRestantes)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Cartao>
    </Pagina>
  );
}
