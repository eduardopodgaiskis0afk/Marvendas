import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';

const app = express();
app.use(cors({ origin: 'http://localhost:5173' })); // endereço do seu Vite
app.use(express.json());

// Cria (ou abre) o arquivo do banco e a tabela de usuários
const db = new Database('recarga.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    nome       TEXT NOT NULL,
    email      TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    criado_em  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const buscarPorEmail = db.prepare('SELECT id FROM usuarios WHERE email = ?');
const buscarUsuarioCompleto = db.prepare(
  'SELECT id, nome, email, senha_hash FROM usuarios WHERE email = ?'
);

// Hash falso: usado quando o e-mail não existe, para o tempo de resposta
// ser parecido e ninguém descobrir quais e-mails estão cadastrados
const HASH_FALSO = bcrypt.hashSync('senha-falsa', 10);
const inserirUsuario = db.prepare(
  'INSERT INTO usuarios (nome, email, senha_hash) VALUES (?, ?, ?)'
);

app.post('/api/cadastro', async (req, res) => {
  const { nome, email, senha } = req.body ?? {};

  // O servidor valida de novo: nunca confie só na validação do navegador
  if (typeof nome !== 'string' || nome.trim().split(/\s+/).length < 2) {
    return res.status(400).json({ erro: 'Informe seu nome e sobrenome.' });
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ erro: 'Digite um e-mail válido.' });
  }
  if (typeof senha !== 'string' || senha.length < 8) {
    return res.status(400).json({ erro: 'A senha precisa ter 8 ou mais caracteres.' });
  }

  const emailNormalizado = email.trim().toLowerCase();

  if (buscarPorEmail.get(emailNormalizado)) {
    return res.status(409).json({ erro: 'Este e-mail já está cadastrado.' });
  }

  try {
    // A senha NUNCA vai para o banco em texto puro, só o hash
    const senhaHash = await bcrypt.hash(senha, 10);
    const info = inserirUsuario.run(nome.trim(), emailNormalizado, senhaHash);
    return res.status(201).json({ id: info.lastInsertRowid, nome: nome.trim(), email: emailNormalizado });
  } catch (erro) {
    if (erro.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ erro: 'Este e-mail já está cadastrado.' });
    }
    console.error(erro);
    return res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, senha } = req.body ?? {};

  if (typeof email !== 'string' || typeof senha !== 'string' || !email || !senha) {
    return res.status(400).json({ erro: 'Preencha e-mail e senha para continuar.' });
  }

  const usuario = buscarUsuarioCompleto.get(email.trim().toLowerCase());

  // Sempre compara, mesmo se o usuário não existir (veja HASH_FALSO)
  const senhaConfere = await bcrypt.compare(senha, usuario ? usuario.senha_hash : HASH_FALSO);

  if (!usuario || !senhaConfere) {
    // Mensagem igual nos dois casos, de propósito
    return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
  }

  return res.json({ id: usuario.id, nome: usuario.nome, email: usuario.email });
});

const PORTA = 3001;
app.listen(PORTA, () => console.log(`API rodando em http://localhost:${PORTA}`));