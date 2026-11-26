import { useState } from 'react';
import { FileUp } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';

// Importação de CSV em duas etapas: 1) prévia (nada é gravado) 2) confirmar. O servidor valida tudo de novo.
const TAMANHO_MAX = 300_000;
const MODELO = 'nome;whatsapp;plano;vencimento;notificacoes;telas;notas\r\nMaria Souza;(11) 91234-5678;Mensal;05/12/2026;sim;2;Prefere de manhã\r\n';

export default function ImportarClientes({ aoFechar, aoImportar }) {
  const [arquivo, setArquivo] = useState('');
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const escolher = async (e) => {
    const f = e.target.files?.[0];
    setPrevia(null); setErro('');
    if (!f) return;
    if (f.size > TAMANHO_MAX) return setErro('Arquivo grande demais (máximo 300 KB, até 500 clientes).');
    const texto = await f.text();
    setArquivo(texto); setNomeArquivo(f.name);
    setOcupado(true);
    const r = await chamarApi('/api/clientes/importar', { metodo: 'POST', corpo: { csv: texto, confirmar: false } });
    setOcupado(false);
    if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível ler o arquivo.');
    return setPrevia(r.dados);
  };

  const confirmar = async () => {
    setOcupado(true);
    const r = await chamarApi('/api/clientes/importar', { metodo: 'POST', corpo: { csv: arquivo, confirmar: true } });
    setOcupado(false);
    if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível importar.');
    return aoImportar(r.dados.importados);
  };

  const baixarModelo = () => {
    const url = URL.createObjectURL(new Blob([`\ufeff${MODELO}`], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'modelo-clientes.csv' });
    a.click();
    URL.revokeObjectURL(url);
  };

  const invalidas = previa?.linhas.filter((l) => !l.ok) ?? [];
  return (
    <Modal titulo="Importar clientes (CSV)" descricao="Até 500 clientes por arquivo. Você vê o resultado antes de gravar." aoFechar={aoFechar}
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao onClick={confirmar} carregando={ocupado} disabled={!previa || previa.validos === 0}>{previa ? `Importar ${previa.validos} cliente${previa.validos === 1 ? '' : 's'}` : 'Importar'}</Botao></>}>
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">Colunas: <strong>nome</strong> e <strong>plano</strong> (obrigatórias), whatsapp, vencimento (AAAA-MM-DD ou DD/MM/AAAA), notificacoes (sim/não), telas e notas. O plano precisa existir, com o mesmo nome.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm font-medium text-fg hover:bg-surface-2 focus-within:ring-2 focus-within:ring-primary">
            <FileUp className="h-4 w-4" aria-hidden="true" />Escolher arquivo
            <input type="file" accept=".csv,text/csv" onChange={escolher} className="sr-only" />
          </label>
          <Botao variante="fantasma" onClick={baixarModelo}>Baixar modelo</Botao>
          {nomeArquivo && <span className="text-sm text-fg-muted">{nomeArquivo}</span>}
        </div>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {previa && typeof previa.vagas === 'number' && previa.validos > previa.vagas && <Aviso tom="alerta">Seu limite de clientes permite mais {previa.vagas}, mas o arquivo tem {previa.validos} linhas válidas. Nada será importado até caber no limite.</Aviso>}
        {previa && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 text-sm">
              <Selo>{previa.total} linha{previa.total === 1 ? '' : 's'}</Selo>
              <Selo tom="sucesso">{previa.validos} válida{previa.validos === 1 ? '' : 's'}</Selo>
              {previa.invalidos > 0 && <Selo tom="perigo">{previa.invalidos} com problema</Selo>}
            </div>
            {invalidas.length > 0 && (
              <>
                <p className="text-sm text-fg-muted">Linhas com problema não serão importadas:</p>
                <ul className="max-h-48 space-y-1 overflow-auto rounded-lg border border-line p-3 text-sm">
                  {invalidas.slice(0, 50).map((l) => <li key={l.linha}><span className="font-medium">Linha {l.linha}</span>{l.nome ? ` (${l.nome})` : ''}: {l.erro}</li>)}
                  {invalidas.length > 50 && <li className="text-fg-subtle">…e mais {invalidas.length - 50}.</li>}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
