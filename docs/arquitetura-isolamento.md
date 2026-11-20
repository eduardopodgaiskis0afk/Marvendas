# Isolamento de dados e processos (T12)

O Super ADM administra **assinaturas e métricas agregadas** e **não consegue** alcançar clientes finais, serviços,
WhatsApp nem credenciais dos compradores. Isso é imposto por **estrutura** (arquivos, processos e chaves separados),
não por boa conduta do código. Este documento descreve o que existe e como conferir.

## 1. Três bancos, três processos

| Banco (arquivo) | Conteúdo | Quem abre |
|---|---|---|
| `adm.db` | Segurança do Super ADM (senha, TOTP, chaves de resgate, sessões, eventos; entram na T13) | **só** `api-adm` |
| `plataforma.db` | `contas` (metadados e situação), `audit_log` (somente acréscimo) e **somente números/booleanos**: `uso_conta` (clientes em uso × limite) e `status_servicos` (WhatsApp conectado? pagamento configurado?) | `api-adm`, `api-app`, `worker` |
| `privado.db` | Tudo do comprador: usuários e sessões dele, clientes, produtos, cobranças, recuperação de senha (depois: WhatsApp, cofre) | **só** `api-app` e `worker` |

| Processo | Entrada | Porta | Bancos | Chaves que pode receber |
|---|---|---|---|---|
| `api-app` (compradores, vitrine, checkout, webhooks) | `index.js` | `PORT` (3001) | privado + plataforma | `CHAVE_DADOS`, `CHAVE_COFRE` |
| `api-adm` (Super ADM) | `index-adm.js` | `ADM_PORT` (3002) | adm + plataforma | **só** `CHAVE_ADM` |
| `worker` (retenção, reconciliação; depois régua e WhatsApp) | `worker.js` | sem porta | privado + plataforma | `CHAVE_DADOS`, `CHAVE_COFRE` |

*Efeito prático:* na conexão do `api-adm`, `SELECT * FROM clientes` responde `no such table`. Não há consulta (nem
injeção de SQL) que alcance o que não existe naquela conexão. E o processo **recusa subir** se receber uma chave de
dados no ambiente (`verificarAmbiente`), então a chave que decifra contatos e credenciais nunca está na memória dele.

`conta_id` é só um número que liga os arquivos (SQLite não tem chave estrangeira entre arquivos). O **job de
reconciliação** (worker, a cada 10 min) cria contas que faltam, corrige contadores e **reporta contas órfãs** (sem
apagá-las). O limite real de clientes é imposto no `privado.db`; o contador da plataforma é só exibição.

## 2. Como rodar

Desenvolvimento (os 3 processos, cada um com o ambiente que teria em produção):

```powershell
cd server; npm.cmd run dev:tudo
```

Ou separados: `npm.cmd start` (app), `npm.cmd run start:adm`, `npm.cmd run start:worker`. O app e o worker leem `.env`;
o Super ADM lê **`.env.adm`** (modelo em `.env.adm.example`). Nunca coloque `CHAVE_DADOS`/`CHAVE_COFRE` no `.env.adm`
nem `CHAVE_ADM` no `.env`. O front (`npm run dev`) encaminha `/api/adm` para a porta 3002 e o resto para a 3001.

Quem já usava o app antes da T12 tinha um único `recarga.db`: na primeira subida **com a configuração padrão** (sem
`DB_DIR`) ele é **renomeado** para `dados/privado.db` (com `-wal`/`-shm`); nada é copiado nem apagado, e as contas
existentes aparecem na plataforma com os mesmos ids. **Pare o servidor antigo antes** (no Windows o arquivo em uso
não pode ser renomeado e a subida falha sem alterar nada). Com `DB_DIR` personalizado o `recarga.db` **nunca** é
tocado, a não ser que você aponte `DB_LEGADO` de propósito.

## 3. Produção: permissões de sistema (obrigatório para a barreira valer no disco)

A separação de arquivos só protege de verdade se o **sistema operacional** impedir que o processo do Super ADM leia
o `privado.db`. Faça uma destas (ou ambas):

- **Usuários de sistema distintos:** `app`/`worker` (donos de `privado.db`) e `adm` (dono de `adm.db`); `plataforma.db`
  num grupo compartilhado. `chmod 600 privado.db` para o usuário `app`; o usuário `adm` **sem** permissão no arquivo.
- **Volumes/containers separados:** o container do `api-adm` monta só `adm.db` e `plataforma.db`; o `privado.db` fica
  em outro volume que ele não enxerga. (Ideal: hosts diferentes.)

Defesa em profundidade já no código: toda conexão **recusa `ATTACH`, `DETACH`, `load_extension` e `VACUUM INTO`**,
então mesmo uma consulta mal escrita não consegue abrir outro arquivo. O `node:sqlite` não oferece o bloqueio nativo
do SQLite, por isso a permissão do sistema operacional continua sendo a barreira principal.

## 4. Como conferir (tudo automatizado na suíte `npm test`)

- `bancos.test.js`: o objeto de bancos do ADM não tem o privado; **toda tabela privada** responde `no such table` na
  conexão dele; o ADM nem cria `privado.db` no disco; `ATTACH` e afins são recusados.
- `processos.test.js`: processos **reais**: o `api-adm` recusa subir com qualquer chave de dados; só `/api/adm/saude`
  existe e **todas as rotas de comprador dão 404**; app e worker recusam a chave do ADM; adoção do banco legado.
- `isolamento-estatico.test.js`: o `api-adm` só carrega módulos de uma **lista fechada**; um import novo que leve a
  código de comprador (rotas, cofre, dados pessoais) quebra o teste até alguém decidir conscientemente.
- `plataforma.test.js`: `uso_conta`/`status_servicos` **sem coluna de texto livre** (CHECK na data); depois de criar
  clientes com nome e WhatsApp, o `plataforma.db` só tem o nome do comprador e números; falha ao publicar nunca derruba
  a requisição; reconciliação e órfãs.

## 5. Limites conhecidos (honestos)

- Quem tem **acesso de administrador ao servidor** (root, volumes, variáveis de ambiente) alcança arquivos e chaves de
  **todos** os processos. A barreira vale no nível de aplicação, banco e chaves; para fechar também a infraestrutura:
  hosts/volumes separados e KMS/HSM com papéis distintos (tarefa de lançamento).
- A integridade entre arquivos é por convenção (`conta_id`) + reconciliação, não por chave estrangeira.
- No lançamento (T41) o PostgreSQL substitui as permissões de arquivo por **papéis de banco**: o papel do Super ADM
  sem nenhum privilégio no esquema privado.
