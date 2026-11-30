import { useEffect, useState } from 'react';
import { Cookie } from 'lucide-react';
import { aceitarTudo, assinar, lerConsentimento, recusarOpcionais, revogarConsentimento } from '../lib/consentimento.js';
import { Botao } from './blocos.jsx';

const CATEGORIAS = [
  { id: 'necessarios', nome: 'Necessários', fixo: true, texto: 'Cookie de sessão (mantém você conectado, só neste site) e as escolhas de tela que você faz: tema, menu recolhido, colunas da tabela, ocultar valores. Sem eles o sistema não funciona.' },
  { id: 'analiticos', nome: 'Análise de uso', fixo: false, texto: 'Hoje não usamos nenhuma. Se um dia usarmos, só será ativada depois do seu aceite.' },
  { id: 'marketing', nome: 'Publicidade e marketing', fixo: false, texto: 'Hoje não usamos nenhuma. Se um dia usarmos, só será ativada depois do seu aceite.' },
];

// Aviso de cookies: aparece até a pessoa responder; depois fica só um link discreto para rever/revogar a escolha.
// Recusar ou ignorar = nenhum rastreamento opcional (veja lib/consentimento.js). Sem armazenamento disponível, o aviso reaparece.
export default function BannerCookies() {
  const [registro, setRegistro] = useState(() => lerConsentimento());
  const [detalhes, setDetalhes] = useState(false);
  const [reaberto, setReaberto] = useState(false);

  useEffect(() => assinar((novo) => { setRegistro(novo); setReaberto(false); setDetalhes(false); }), []);

  if (registro && !reaberto) {
    return (
      <button type="button" onClick={() => setReaberto(true)} aria-haspopup="dialog" title="Rever ou alterar sua escolha de cookies"
        className="fixed bottom-2 left-2 z-40 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-fg-muted shadow-sm hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <Cookie className="h-3.5 w-3.5" aria-hidden="true" />Preferências de cookies
      </button>
    );
  }

  return (
    <section role="dialog" aria-modal="false" aria-labelledby="cookies-titulo" className="fixed inset-x-2 bottom-2 z-50 mx-auto max-w-2xl rounded-2xl border border-line bg-surface p-4 shadow-lg sm:p-5">
      <h2 id="cookies-titulo" className="flex items-center gap-2 text-base font-semibold text-fg"><Cookie className="h-4 w-4" aria-hidden="true" />Cookies e privacidade</h2>
      <p className="mt-1.5 text-sm text-fg-muted">
        Usamos só o que é necessário para o sistema funcionar. Não usamos cookies de publicidade nem de rastreamento. Se isso mudar, nada opcional é ligado sem o seu aceite.
        {' '}<a href="/privacidade.html" target="_blank" rel="noopener noreferrer" className="font-medium text-primary-text underline underline-offset-2">Política de privacidade</a>
      </p>
      <button type="button" onClick={() => setDetalhes((d) => !d)} aria-expanded={detalhes} className="mt-2 text-sm font-medium text-primary-text underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {detalhes ? 'Ocultar detalhes' : 'Ver o que usamos'}
      </button>
      {detalhes && (
        <ul className="mt-3 space-y-2 text-sm">
          {CATEGORIAS.map((c) => (
            <li key={c.id} className="rounded-lg border border-line p-3">
              <p className="font-medium text-fg">{c.nome} <span className="ml-1 text-xs font-normal text-fg-subtle">{c.fixo ? 'sempre ativos' : 'desligados'}</span></p>
              <p className="mt-0.5 text-fg-muted">{c.texto}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {registro && <Botao variante="fantasma" onClick={() => revogarConsentimento()}>Apagar minha escolha</Botao>}
        <Botao variante="neutro" onClick={() => recusarOpcionais()}>Recusar opcionais</Botao>
        <Botao onClick={() => aceitarTudo()}>Aceitar</Botao>
      </div>
    </section>
  );
}
