// O servidor envia vencimentos como 'YYYY-MM-DD' (data de calendário). Não use new Date('YYYY-MM-DD'):
// isso é meia-noite UTC e, no Brasil (UTC-3), cai no dia anterior. Aqui tudo é feito em dia local.
function partes(data) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(data ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// 'YYYY-MM-DD' → 'DD/MM/YYYY' sem passar por fuso
export function formatarData(data) {
  const p = partes(data);
  return p ? `${String(p[2]).padStart(2, '0')}/${String(p[1]).padStart(2, '0')}/${p[0]}` : '';
}

// Só para PRÉVIA na tela ("se atribuído hoje, vence em..."); o vencimento real é calculado no servidor.
export function previaVencimento(dias) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString('pt-BR');
}

// '+5511912345678' → '(11) 91234-5678'; e-mail e outros formatos ficam como vieram.
export function formatarContato(contato) {
  if (!contato) return '';
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(contato);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : contato;
}
