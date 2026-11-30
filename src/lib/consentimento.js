// Consentimento de cookies e armazenamento no navegador (LGPD). Lógica pura, sem React: o armazenamento é injetável nos testes.
//
// Categorias:
//  - necessarios: o cookie de sessão (__Host-sid) e as escolhas de interface que a própria pessoa faz (tema, menu recolhido,
//    colunas da tabela, ocultar valores) e este registro de consentimento. Sempre ativos: sem eles o sistema não funciona.
//  - analiticos / marketing: HOJE NÃO EXISTE nenhum. Se um dia houver, o script só pode ser carregado por `executarSeConsentido`,
//    que não faz nada antes do aceite e some de novo se a pessoa revogar. Recusar ou não responder = nada é carregado.
export const CHAVE = 'consentimento-cookies';
export const VERSAO = 1; // sobe quando as categorias mudam: quem aceitou a versão antiga é perguntado de novo
export const CATEGORIAS = Object.freeze(['necessarios', 'analiticos', 'marketing']);
export const OPCIONAIS = Object.freeze(['analiticos', 'marketing']);

const armazenamentoPadrao = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

// Preferência registrada: { versao, em, categorias: { necessarios: true, analiticos, marketing } } ou null (ainda não respondeu).
export function lerConsentimento(armazenamento = armazenamentoPadrao()) {
  try {
    const bruto = armazenamento?.getItem(CHAVE);
    if (!bruto) return null;
    const c = JSON.parse(bruto);
    if (!c || c.versao !== VERSAO || typeof c.categorias !== 'object' || c.categorias === null || typeof c.em !== 'string') return null;
    // só o que for exatamente `true` vale; qualquer lixo no armazenamento é tratado como recusa
    return { versao: VERSAO, em: c.em, categorias: { necessarios: true, analiticos: c.categorias.analiticos === true, marketing: c.categorias.marketing === true } };
  } catch {
    return null;
  }
}

// Registra a escolha. `escolha` = { analiticos?: boolean, marketing?: boolean }; o resto (necessários) é sempre verdadeiro.
export function registrarConsentimento(escolha = {}, { armazenamento = armazenamentoPadrao(), agora = () => new Date() } = {}) {
  const registro = { versao: VERSAO, em: agora().toISOString(), categorias: { necessarios: true, analiticos: escolha.analiticos === true, marketing: escolha.marketing === true } };
  try { armazenamento?.setItem(CHAVE, JSON.stringify(registro)); } catch { /* sem armazenamento: vale só nesta visita */ }
  avisar(registro);
  return registro;
}
export const aceitarTudo = (opcoes) => registrarConsentimento({ analiticos: true, marketing: true }, opcoes);
export const recusarOpcionais = (opcoes) => registrarConsentimento({}, opcoes);

// Revogar = apagar o registro: a pessoa volta a ser perguntada e tudo opcional para de carregar.
export function revogarConsentimento(armazenamento = armazenamentoPadrao()) {
  try { armazenamento?.removeItem(CHAVE); } catch { /* ignora */ }
  avisar(null);
}

// Categoria permitida agora? Necessários sempre; o resto só com aceite registrado.
export function permitido(categoria, armazenamento = armazenamentoPadrao()) {
  if (categoria === 'necessarios') return true;
  if (!OPCIONAIS.includes(categoria)) return false;
  return lerConsentimento(armazenamento)?.categorias[categoria] === true;
}

// Único caminho para iniciar rastreamento: roda `iniciar` só com consentimento (agora, ou assim que a pessoa aceitar).
// Devolve uma função que cancela a espera. Se a pessoa revogar depois, `parar` (opcional) é chamado.
export function executarSeConsentido(categoria, iniciar, { parar, armazenamento = armazenamentoPadrao() } = {}) {
  let ativo = false;
  let encerrado = false;
  const avaliar = () => {
    if (encerrado) return;
    const ok = permitido(categoria, armazenamento);
    if (ok && !ativo) { ativo = true; iniciar(); } else if (!ok && ativo) { ativo = false; parar?.(); }
  };
  avaliar();
  const sair = assinar(avaliar);
  return () => { encerrado = true; sair(); };
}

const ouvintes = new Set();
export function assinar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); }
function avisar(registro) { for (const fn of [...ouvintes]) { try { fn(registro); } catch { /* um ouvinte com erro não impede os outros */ } } }
