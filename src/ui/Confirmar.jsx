import Modal from './Modal.jsx';
import { Botao } from './blocos.jsx';

// Confirmação de ação destrutiva (excluir etc.). O foco inicial fica em "Cancelar": Enter sem querer não apaga nada.
export default function Confirmar({ titulo, texto, rotuloConfirmar = 'Confirmar', perigo = false, carregando = false, aoConfirmar, aoCancelar }) {
  return (
    <Modal
      titulo={titulo} aoFechar={aoCancelar} largura="max-w-md"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoCancelar} data-foco-inicial>Cancelar</Botao>
          <Botao variante={perigo ? 'perigo' : 'primario'} carregando={carregando} onClick={aoConfirmar}>{rotuloConfirmar}</Botao>
        </>
      )}
    >
      <p className="text-sm text-fg-muted">{texto}</p>
    </Modal>
  );
}
