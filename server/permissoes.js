// Matriz de permissões (RBAC). Regra de ouro: NEGAR POR PADRÃO. Papel desconhecido, permissão
// desconhecida ou usuário ausente = sem acesso. A checagem é sempre no servidor; esconder botão
// no front é só conforto.
export const PERMISSOES = Object.freeze({
  admin: new Set([
    'produtos:ler', 'produtos:escrever',
    'clientes:ler', 'clientes:escrever', 'clientes:renovar', 'clientes:excluir',
    'clientes:exportar', 'clientes:anonimizar', // LGPD: só o admin atende pedidos de titulares
    'equipe:gerenciar',
    'dashboard:ler', 'financeiro:ler', // dinheiro do Dashboard: só o admin
    'despesas:ler', 'despesas:escrever',
    'cofre:gerenciar', // credenciais de pagamento/WhatsApp: só o admin da conta
    'contratacoes:ler', 'contratacoes:escrever',
    'templates:gerenciar', // modelos de mensagem da empresa: só o admin
    'config:gerenciar', // configurações da empresa (dados, logos, pagamento): só o admin
    'notificacoes:ler', 'notificacoes:marcar',
    'whatsapp:gerenciar', // conexão, interruptor e ciência de risco do WhatsApp: só o admin
    'mensagens:enviar', // envio manual de mensagem a um cliente: só o admin
    'automacao:gerenciar', // status, simulação e execução da régua: só o admin
    'assinatura:gerenciar', // renovar a propria assinatura e ver o historico de pagamentos: so o admin
  ]),
  // Operador: consulta e cobrança (renovar). Não cadastra/edita/exclui nada nem gerencia a equipe.
  operador: new Set(['produtos:ler', 'clientes:ler', 'clientes:renovar', 'dashboard:ler', 'contratacoes:ler', 'notificacoes:ler', 'notificacoes:marcar']), // vê contadores, nunca dinheiro
});

export function pode(papel, permissao) {
  return Object.hasOwn(PERMISSOES, papel) && PERMISSOES[papel].has(permissao);
}

// Middleware: use depois de exigirLogin (sem sessão → 401 lá; sem permissão → 403 aqui).
export function exigirPermissao(permissao) {
  return (req, res, next) => {
    if (pode(req.usuario?.papel, permissao)) return next();
    return res.status(403).json({ erro: 'Você não tem permissão para esta ação.' });
  };
}
