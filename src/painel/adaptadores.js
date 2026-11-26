// Conversores entre o formato da API (centavos, YYYY-MM-DD) e o formato usado pelas telas.

// A API fala em centavos; o restante da tela ainda usa { valor (reais), comValidade }.
export function produtoDaApi(p) {
  return {
    id: String(p.id),
    nome: p.nome,
    valor: p.valorCentavos / 100,
    comValidade: p.diasValidade !== null,
    diasValidade: p.diasValidade,
    modalidadePadrao: p.modalidadePadrao ?? null,
    diaFixoPadrao: p.diaFixoPadrao ?? null,
    intervaloPadrao: p.intervaloPadrao ?? null,
    limiteTelas: p.limiteTelas ?? null, // vazio = sem limite de telas
    custos: p.custos ?? null, // só o administrador recebe custos e lucro (U7); para os demais é null
    custoTotalCentavos: p.custoTotalCentavos ?? null,
    lucroEstimadoCentavos: p.lucroEstimadoCentavos ?? null,
    margemPercentual: p.margemPercentual ?? null,
    temImagem: p.temImagem === true,
    receitaCentavos: p.receitaCentavos ?? null, // só o admin recebe dinheiro
  };
}

// Cliente como a API entrega ('vencimento' é YYYY-MM-DD) → formato usado pela tela.
export function clienteDaApi(c) {
  return {
    id: String(c.id),
    nome: c.nome,
    contato: c.contato ?? '',
    produtoId: c.produtoId === null ? '' : String(c.produtoId),
    dataVencimento: c.vencimento,
    notificacoes: c.notificacoes !== false,
    telas: c.telas ?? null,
    notas: c.notas ?? '',
    diasRestantes: c.diasRestantes, // calculado pelo servidor (dia de São Paulo)
    renovadoEm: c.renovadoEm,
    criadoEm: c.criadoEm,
    // O cliente vale o PIOR serviço vivo (o que vence primeiro). A data do cadastro (acima) só serve à renovação manual.
    servicosAtivos: c.servicosAtivos ?? 0,
    dataVencimentoEfetivo: c.vencimentoServicos ?? null,
    diasEfetivos: c.diasRestantesServicos ?? null,
  };
}
