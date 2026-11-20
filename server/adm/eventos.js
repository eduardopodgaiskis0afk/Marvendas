// Histórico de segurança do Super ADM (append-only no banco) e resumos "seguros" de rede e navegador.
// Regra: nunca gravar senha, código, usuário digitado, IP completo nem User-Agent inteiro.

// 187.12.34.56 → "187.12.x.x"; 2804:14d:aa:bb::1 → "2804:14d:aa::"; formato estranho → "?"
export function redeAproximada(ip) {
  const s = String(ip ?? '').replace(/^::ffff:/i, '');
  if (s === '::1') return 'local (::1)';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return `${s.split('.').slice(0, 2).join('.')}.x.x`;
  if (/^[0-9a-f:]+$/i.test(s) && s.includes(':')) return `${s.split(':').slice(0, 3).join(':')}::`;
  return '?';
}

// "Chrome em Windows". Heurística simples só para o dono reconhecer a sessão na lista.
export function resumoDoNavegador(ua) {
  const s = String(ua ?? '');
  const nav = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Navegador desconhecido';
  const so = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad|iOS/.test(s) ? 'iOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
  return so ? `${nav} em ${so}` : nav;
}

export function criarEventos(adm, relogio = () => new Date()) {
  const inserir = adm.prepare('INSERT INTO adm_eventos_seguranca (em, tipo, rede_aprox, ua_resumo, detalhe) VALUES (?, ?, ?, ?, ?)');
  return {
    registrar({ tipo, rede = '', ua = '', detalhe = '' }) {
      return Number(inserir.run(relogio().toISOString(), tipo, rede, ua, String(detalhe).slice(0, 200)).lastInsertRowid);
    },
    listar(limite = 100) {
      return adm.prepare('SELECT id, em, tipo, rede_aprox AS rede, ua_resumo AS navegador, detalhe FROM adm_eventos_seguranca ORDER BY id DESC LIMIT ?').all(Math.min(Math.max(1, limite), 500));
    },
  };
}
