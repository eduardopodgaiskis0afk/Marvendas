# Como iniciar e parar o sistema (local)

Tudo roda **só nesta máquina** (endereço 127.0.0.1). Nada é publicado, nada fica exposto na rede ou na internet.

## Uma vez só (preparação)

1. Node.js **22.5 ou mais novo** (o projeto foi testado com o 26).
2. Instale as dependências, uma vez:
   ```powershell
   npm install
   ```
   ```powershell
   cd server; npm install; cd ..
   ```
3. Primeiro Super Admin (área restrita), uma vez: `cd server` e `npm run adm:setup` (veja `docs/super-adm-acesso.md`).

## Iniciar

```powershell
npm run iniciar
```

Sobe, de uma vez: o site (5173), a api (3001), a área restrita (3002) e o worker (automação: régua de cobrança, envios agendados,
bloqueios, estado do sistema). O worker reinicia sozinho se cair. Quando aparecer o quadro final:

- Sistema: <http://localhost:5173>
- Área restrita (Super Admin): <http://localhost:5173/acesso-restrito>

**Parar:** `Ctrl+C` no mesmo terminal (para os quatro processos).

Os dados ficam em `server/dados/` (fora do git). Para testar com outro banco, defina `DB_DIR` antes, por exemplo
`$env:DB_DIR = "$env:TEMP\gestor-teste"; npm run iniciar`.

## WhatsApp por QR Code (Evolution no Docker) — opcional

Precisa do **Docker Desktop** instalado e aberto.

```powershell
npm run evolution:preparar
```
Cria `docker/evolution/.env` (fora do git) com uma **API Key global** e uma senha de banco aleatórias. Não sobrescreve se já existir.

```powershell
npm run evolution:subir
```
Na primeira vez o Docker **baixa** as imagens (evolution-api, postgres, redis); pode demorar alguns minutos. A Evolution fica em
<http://localhost:8080>, só nesta máquina. Postgres e Redis não ficam acessíveis fora do Docker.

Depois, com o sistema iniciado, entre como **Super Admin › Plataforma › Integrações** e informe:
- Endereço: `http://localhost:8080`
- API Key: o valor de `AUTHENTICATION_API_KEY` em `docker/evolution/.env`

O sistema verifica a chave de verdade. Com "funcionando", cada empresa conecta em **WhatsApp › Conexão por QR Code** sem informar
servidor nem chave.

Outros comandos:

| Comando | O que faz |
|---|---|
| `npm run evolution:estado` | Mostra os contêineres e se a API responde |
| `npm run evolution:logs` | Últimas linhas do log da Evolution |
| `npm run evolution:parar` | Para a Evolution (as conexões continuam guardadas nos volumes do Docker) |

### Privacidade da Evolution local

O `.env` gerado deixa a Evolution guardar **só a instância** (necessária para a conexão de cada empresa). Mensagens, contatos,
conversas e histórico **não** são gravados nela, a telemetria fica desligada e o log fica só com erros e avisos. Os eventos de
entregue/lida continuam chegando ao sistema (conferido no código oficial).

### Se os eventos do WhatsApp não chegarem

A Evolution, dentro do Docker, chama a api em `http://host.docker.internal:3001` (variável `WHATSAPP_WEBHOOK_BASE`). Por padrão a api
escuta só em `127.0.0.1`. **Isso ainda não foi testado com o Docker nesta máquina.** Se a conexão por QR mostrar "Aguardando a leitura"
mesmo depois de ler o QR, ou se entregue/lida nunca aparecerem:

1. Clique em **Já li o QR Code** (o sistema também consulta a Evolution diretamente, sem depender do evento).
2. Se ainda assim os eventos não chegarem, inicie com a api escutando em todas as interfaces:
   `$env:INICIAR_API_HOST = "0.0.0.0"; npm run iniciar`.
   **Atenção:** isso deixa a api (porta 3001) acessível pela sua rede local. Use só em rede de confiança e mantenha o firewall do
   Windows bloqueando conexões externas a essa porta.

## Problemas comuns

| Mensagem | O que fazer |
|---|---|
| "Faltam as dependências" | Rode os `npm install` da preparação |
| "Port 5173 is already in use" | Outro `npm run iniciar` (ou `npm run dev`) já está aberto: feche-o |
| "O Docker não está disponível" | Abra o Docker Desktop e espere ficar pronto |
| Integrações mostra "Serviço indisponível" | A Evolution não está rodando: `npm run evolution:estado` |
| Integrações mostra "A Evolution recusou a API Key" | A chave informada não é a de `docker/evolution/.env` |
