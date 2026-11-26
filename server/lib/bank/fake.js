import crypto from 'node:crypto';

// Banco de TESTE (T17): mesma interface que o banco real terá (Fase 5), sem dinheiro de verdade. O contrato:
//   criarCobranca({ valorCentavos }) -> { idExterno, copiaECola }
//   lerWebhook(corpoBruto, assinatura) -> { eventoId, idExterno, valorCentavos } ou lança Error (assinatura/corpo inválidos)
// O webhook é assinado com HMAC-SHA256 do corpo bruto; a conferência é em tempo constante.
export const ASSINATURA_CABECALHO = 'x-assinatura';

export function criarBancoFake({ segredo }) {
  if (typeof segredo !== 'string' || segredo.length < 16) throw new Error('O segredo do webhook deve ter ao menos 16 caracteres.');
  const assinar = (corpo) => crypto.createHmac('sha256', segredo).update(corpo).digest('hex');
  return {
    nome: 'fake',
    criarCobranca({ valorCentavos }) {
      const idExterno = `fake_${crypto.randomBytes(12).toString('hex')}`;
      return { idExterno, copiaECola: `00020126FAKE-PIX-${idExterno}-${valorCentavos}` };
    },
    assinar,
    lerWebhook(corpoBruto, assinatura) {
      if (!Buffer.isBuffer(corpoBruto) || typeof assinatura !== 'string' || !/^[0-9a-f]{64}$/.test(assinatura)) throw new Error('assinatura inválida');
      const esperado = Buffer.from(assinar(corpoBruto), 'hex');
      if (!crypto.timingSafeEqual(esperado, Buffer.from(assinatura, 'hex'))) throw new Error('assinatura inválida');
      let e;
      try { e = JSON.parse(corpoBruto.toString('utf8')); } catch { throw new Error('corpo inválido'); }
      if (typeof e?.eventoId !== 'string' || typeof e?.idExterno !== 'string' || !Number.isSafeInteger(e?.valorCentavos)) throw new Error('evento inválido');
      return { eventoId: e.eventoId, idExterno: e.idExterno, valorCentavos: e.valorCentavos };
    },
  };
}
