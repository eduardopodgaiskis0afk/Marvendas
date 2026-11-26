import express from 'express';
import { planosDaVitrine } from '../lib/planos-sistema.js';

// Vitrine PÚBLICA (T15): o que qualquer visitante pode ver antes de comprar. Só planos ATIVOS marcados para a vitrine (campos
// fechados: nome, preço, duração, limite, funcionalidades) e os textos de "como funciona". Lê só o plataforma.db: nenhum dado
// de comprador, de cliente final ou de outro plano existe nesta resposta.
export const COMO_FUNCIONA = Object.freeze([
  { titulo: 'Escolha o seu plano', texto: 'Compare os planos e escolha o que cabe na sua carteira de clientes.' },
  { titulo: 'Crie a sua conta', texto: 'Depois do pagamento, você recebe um link para definir a sua própria senha.' },
  { titulo: 'Cadastre clientes e serviços', texto: 'Cada cliente pode ter vários serviços, cada um com valor, vencimento e recorrência próprios.' },
  { titulo: 'Conecte WhatsApp e Pix', texto: 'Use o seu número e a sua conta de recebimento: o dinheiro vai direto para você.' },
  { titulo: 'As cobranças saem sozinhas', texto: 'Avisos antes, no dia e depois do vencimento, e confirmação quando o cliente paga.' },
]);
export const FUNCIONALIDADES_GERAIS = Object.freeze([
  'Cobranças recorrentes automáticas por WhatsApp',
  'Vencimentos personalizados por cliente e por serviço',
  'Painel com recebido, a receber e inadimplentes',
  'Seus dados e os dos seus clientes ficam só com você',
]);

export function rotasVitrine(plataforma) {
  const router = express.Router();
  router.get('/', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=60'); // dado público: pode ficar em cache por 1 min (o plano some em até 1 min)
    return res.json({ planos: planosDaVitrine(plataforma), comoFunciona: COMO_FUNCIONA, funcionalidades: FUNCIONALIDADES_GERAIS });
  });
  return router;
}
