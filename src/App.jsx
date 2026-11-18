import { useState, useEffect } from "react";
import Login from "./pages/auth/Login/Login.jsx";
import Cadastro from "./pages/auth/register/Register.jsx";
import RecuperarSenha from "./pages/auth/passaword-reset/password.jsx";
import Home from "./pages/main/Home/Home.jsx";

function telaDoHash() {
  const hash = window.location.hash;
  if (hash === "#cadastro") return "Cadastro";
  if (hash === "#recuperar") return "Recuperar";
  return "Login";
}

export default function App() {
  const [telaAtual, setTelaAtual] = useState(telaDoHash());
  const [usuario, setUsuario] = useState(null); // { id, nome, email }

  const sair = () => {
    setUsuario(null);          // esquece o usuário logado
    setTelaAtual("Login");     // volta para a tela de login
    window.location.hash = "#login";
  };

  useEffect(() => {
    const aoMudarHash = () => {
      setTelaAtual((atual) => (atual === "Home" ? atual : telaDoHash()));
    };
    window.addEventListener("hashchange", aoMudarHash);
    return () => window.removeEventListener("hashchange", aoMudarHash);
  }, []);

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

  return <Home usuario={usuario} aoSair={sair} />;
}