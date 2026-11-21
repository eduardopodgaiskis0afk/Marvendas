import { useState } from 'react';
import { chamar } from './api.js';
import { useAcao } from './acao.js';
import { Botao, Campo, Codigo, Erro, Moldura } from './ui.jsx';

// Login em duas etapas: usuário + senha → código do aplicativo. As mensagens de erro vêm do servidor e são neutras.
export default function Entrar({ aoEntrar, aoRecuperar }) {
  const [usuario, setUsuario] = useState('');
  const [senha, setSenha] = useState('');
  const [desafio, setDesafio] = useState(null);
  const [codigo, setCodigo] = useState('');
  const acao = useAcao();

  const enviarSenha = (e) => {
    e.preventDefault();
    return acao.executar(async () => {
      const r = await chamar('POST', '/login', { username: usuario.trim(), senha });
      if (!r.ok) return { erro: r.dados.erro || 'Não foi possível entrar.' };
      setSenha('');
      if (r.dados.ok) { aoEntrar(); return {}; } // 2FA desligado: usuário e senha bastam
      setDesafio(r.dados.desafio);
      return {};
    });
  };

  const enviarCodigo = (e) => {
    e.preventDefault();
    return acao.executar(async () => {
      const r = await chamar('POST', '/login/2fa', { desafio, codigo });
      if (!r.ok) {
        // desafio expirado/gasto: volta ao começo
        if (r.status === 401) { setCodigo(''); }
        return { erro: r.dados.erro || 'Código inválido ou expirado.' };
      }
      aoEntrar();
      return {};
    });
  };

  if (desafio) {
    return (
      <Moldura titulo="Verificação" subtitulo="Digite o código de 6 dígitos do seu aplicativo autenticador.">
        <form onSubmit={enviarCodigo} className="space-y-5">
          <Codigo valor={codigo} aoMudar={setCodigo} />
          <Erro texto={acao.erro} />
          <Botao carregando={acao.carregando} className="w-full" disabled={codigo.length !== 6}>Confirmar</Botao>
          <Botao tipo="button" variante="neutro" className="w-full" onClick={() => { setDesafio(null); setCodigo(''); acao.limpar(); }}>Voltar</Botao>
        </form>
      </Moldura>
    );
  }

  return (
    <Moldura titulo="Acesso restrito" subtitulo="Somente pessoas autorizadas.">
      <form onSubmit={enviarSenha} className="space-y-5">
        <Campo rotulo="Usuário" valor={usuario} aoMudar={setUsuario} autoComplete="username" />
        <Campo rotulo="Senha" tipo="password" valor={senha} aoMudar={setSenha} autoComplete="current-password" />
        <Erro texto={acao.erro} />
        <Botao carregando={acao.carregando} className="w-full" disabled={!usuario || !senha}>Continuar</Botao>
        <button type="button" onClick={aoRecuperar} className="block mx-auto text-xs text-primary-text hover:text-primary-text">Recuperar acesso</button>
      </form>
    </Moldura>
  );
}
