// Contrato do provedor de WhatsApp. Todo envio passa por uma implementação desta interface; trocar de provedor
// (Mock → Evolution → API oficial) não muda o resto do sistema.
//
//   id                 'MOCK' | 'EVOLUTION' | ...
//   rotulo             nome para a tela
//   riscoBanimento     true quando o provedor usa o WhatsApp de forma NÃO oficial (QR de celular): exige ciência registrada
//   simulavel          true só no provedor de teste: permite "simular a leitura do QR"
//   iniciarPareamento(dono)       → { qr, expiraEm }   o QR NUNCA é gravado nem logado; vale por pouco tempo
//   confirmarPareamento(dono, qr) → { numero } | null  (só provedores simuláveis)
//   enviarTexto({ dono, tipo, para, texto, comImagem, clienteId }) → { ok, id }   (clienteId: para apagar a mensagem ao anonimizar o cliente)
export const CAMPOS_PROVEDOR = Object.freeze(['id', 'rotulo', 'riscoBanimento', 'iniciarPareamento', 'enviarTexto']);

export function validarProvedor(p) {
  for (const campo of CAMPOS_PROVEDOR) if (p?.[campo] === undefined) throw new Error(`Provedor de WhatsApp sem "${campo}".`);
  if (typeof p.riscoBanimento !== 'boolean') throw new Error('O provedor precisa declarar riscoBanimento (verdadeiro ou falso).');
  return p;
}
