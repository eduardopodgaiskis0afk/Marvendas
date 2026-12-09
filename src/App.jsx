import { useState, useEffect } from "react";
import Login from "./pages/auth/Login/Login.jsx";
import Cadastro from "./pages/auth/register/Register.jsx";
import RecuperarSenha from "./pages/auth/passaword-reset/password.jsx";
import RedefinirSenha from "./pages/auth/redefinir-senha/RedefinirSenha.jsx";
import ConviteAtivacao from "./pages/auth/convite/ConviteAtivacao.jsx";
import CancelarTroca from "./pages/auth/cancelar-troca/CancelarTroca.jsx";
import Checkout from "./pages/vitrine/Checkout.jsx";
import Vitrine from "./pages/vitrine/Vitrine.jsx";
import PlanosVitrine from "./pages/vitrine/PlanosVitrine.jsx";
import Painel from "./painel/Painel.jsx";

function telaDoHash() {
  const hash = window.location.hash;
  if (hash === "#cadastro") return "Cadastro";
  if (hash === "#recuperar") return "Recuperar";
  if (hash === "#redefinir" || hash.startsWith("#redefinir/")) return "Redefinir";
  if (hash === "#convite" || hash.startsWith("#convite/")) return "Convite";
  if (hash === "#planos") return "Vitrine";
  if (hash.startsWith("#comprar/")) return "Checkout";
  if (hash.startsWith("#cancelar-troca/")) return "CancelarTroca";
  return "Login";
}

export default function App() {
  const [telaAtual, setTelaAtual] = useState(telaDoHash());
  const [usuario, setUsuario] = useState(null); // { id, nome, email }
  const [verificandoSessao, setVerificandoSessao] = useState(true);

  // Ao abrir/recarregar a página, pergunta ao servidor se ainda há sessão válida (cookie)
  useEffect(() => {
    let cancelado = false;
    fetch("/api/me", { credentials: "same-origin" })
      .then((resposta) => (resposta.ok ? resposta.json() : null))
      .catch(() => null)
      .then((dados) => {
        if (cancelado) return;
        if (dados) {
          setUsuario(dados);
          // quem abre um convite de ativação continua nele, mesmo que já haja outra sessão aberta neste navegador
          setTelaAtual((atual) => (atual === "Convite" ? atual : "Home"));
        }
        setVerificandoSessao(false);
      });
    return () => { cancelado = true; };
  }, []);

  const sair = async () => {
    // Revoga a sessão no servidor; mesmo se a rede falhar, a tela volta ao login
    try {
      await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      /* sem conexão: o cookie expira sozinho */
    }
    setUsuario(null);
    setTelaAtual("Login");
    window.history.replaceState(null, "", "/#login"); // o painel usa caminhos: volta à raiz
  };

  // Qualquer chamada da API que receba 401 (sessão expirada/revogada) manda de volta ao login
  useEffect(() => {
    const aoExpirar = () => {
      setUsuario(null);
      setTelaAtual("Login");
      window.history.replaceState(null, "", "/");
    };
    window.addEventListener("sessao-expirada", aoExpirar);
    return () => window.removeEventListener("sessao-expirada", aoExpirar);
  }, []);

  useEffect(() => {
    const aoMudarHash = () => {
      setTelaAtual((atual) => (atual === "Home" ? atual : telaDoHash()));
    };
    window.addEventListener("hashchange", aoMudarHash);
    return () => window.removeEventListener("hashchange", aoMudarHash);
  }, []);

  if (verificandoSessao) return null; // evita piscar a tela de login antes de saber se há sessão

  if (telaAtual === "Login") {
    return (
      <Login
        onLoginSucesso={(dadosDoUsuario) => {
          setUsuario(dadosDoUsuario);
          setTelaAtual("Home");
        }}
      />
    );
  }

  if (telaAtual === "Cadastro") {
    return (
      <Cadastro onCadastroSucesso={() => { window.location.hash = "#login"; }} />
    );
  }

  if (telaAtual === "Recuperar") {
    return <RecuperarSenha />;
  }

  if (telaAtual === "Redefinir") {
    return <RedefinirSenha />;
  }

  if (telaAtual === "CancelarTroca") {
    return <CancelarTroca />;
  }

  if (telaAtual === "Checkout") {
    return <Checkout />;
  }

  if (telaAtual === "Vitrine") {
    return <Vitrine><PlanosVitrine /></Vitrine>;
  }

  if (telaAtual === "Convite") {
    return <ConviteAtivacao />;
  }

  return <Painel usuario={usuario} aoSair={sair} />;
}
