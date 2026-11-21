# Acesso do Super ADM (T13 e T23b)

> **Estado atual (fase de desenvolvimento):** por decisão do dono, o login do Super ADM é **só usuário e senha**: o código do aplicativo (2FA) está **desligado** (`ADM_2FA` ausente). Tudo o que o 2FA protegia continua no código e nos testes e volta com `ADM_2FA=ligado` no `.env.adm` + `npm run adm:resgate` (cadastra o aplicativo). Sem 2FA a recuperação passa a depender só do código do e-mail oficial. **Antes de produção o 2FA deve ser religado** e a política de senha revisada (item no checklist T42). Os defeitos que não dependem do 2FA seguem valendo: senha forte, bloqueio progressivo, respostas neutras, sessão de 2 h/20 min, alerta de novo acesso.

**Painel único (T23b):** um login em `/acesso-restrito` abre o painel completo, com o MESMO layout dos revendedores (as telas do seu negócio, via ponte automática para a conta de uso próprio) mais a seção **Plataforma** (Revendedores e Segurança da conta). A sessão da ponte acompanha a do Super ADM (2 h no máximo, 20 min sem uso; sair encerra as duas; se uma cair, a outra cai). O login já vale como confirmação de identidade por 10 min.

Só o dono da plataforma entra aqui. A tela e a API ficam **separadas** do login dos compradores (que nunca cita este
acesso), e o processo `api-adm` só enxerga `adm.db` e `plataforma.db` (veja `arquitetura-isolamento.md`).

## 1. Como criar a conta (uma única vez)

```powershell
cd server
npm.cmd run adm:setup
```

O comando pergunta, **no terminal e sem eco**: usuário, e-mail oficial de recuperação, senha (≥ 14 caracteres; frase
longa vale; senhas comuns, repetitivas ou derivadas do usuário são recusadas) e mostra um **QR code** para o aplicativo
autenticador. A conta só é criada depois que você digita o código atual do aplicativo (prova que o 2FA funciona).
No fim aparecem **10 chaves de resgate, uma única vez**: guarde fora do computador.

- Nada de credencial fica no código, em migração ou em variável de ambiente: o `adm.db` nasce **vazio** (testado).
- O comando recusa rodar de novo. O banco só admite **uma** linha em `adm_usuario` (`CHECK id = 1`).
- Senhas e segredos nunca passam por argumento de linha de comando.

## 2. Entrar

Caminho padrão `/acesso-restrito` (troque no build com `VITE_ADM_PATH`). O código dessa tela é um *chunk* separado,
baixado só nesse caminho: o bundle dos compradores **não contém o caminho nem nenhum texto** dela (verificado no build).

1. Usuário + senha → desafio de 5 min (5 tentativas, uso único).
2. Código de 6 dígitos do aplicativo (janela ±1, **anti-replay**: cada código vale uma vez, com troca atômica no banco).

Sessão: cookie `__Host-adm` em produção (`Secure`, `HttpOnly`, `SameSite=Strict`, sem `Domain`), de sessão (sem
"lembrar-me"), **2 h no máximo e 20 min sem uso**, no máximo 5 abertas. Só o **hash** do token fica no banco.

Defesas: bloqueio progressivo por IP (até 60 min) e pela conta (até 15 min), resposta e tempo **idênticos** para usuário
inexistente, senha errada ou conta nem configurada; `Origin` obrigatório nas requisições que mudam dados; lista de IPs
opcional (`ADM_IPS`: fora = 404); alerta por e-mail em cada login e em bloqueios, com link **"Não fui eu"** (uso único,
24 h, token no fragmento da URL): encerra todas as sessões e suspende o acesso por senha até a recuperação.

## 3. Recuperar o acesso

Tela "Recuperar acesso" (3 caminhos). A resposta do pedido é **sempre** *"Se o e-mail estiver autorizado, as instruções
foram enviadas."*, para qualquer e-mail, e o trabalho (banco e envio) roda depois de responder.

| Situação | O que exige | Resultado |
|---|---|---|
| Tenho e-mail e aplicativo | e-mail + **código de 8 dígitos** do e-mail (10 min, 5 tentativas, uso único) **+** código do aplicativo, **na mesma chamada** | nova senha; sessões encerradas |
| Perdi o aplicativo | chave de resgate **+** código do e-mail → QR novo → 1º código do app novo | 2FA trocado só após confirmar; nova senha |
| Perdi o e-mail | chave de resgate **+** código do aplicativo + novo e-mail | e-mail trocado; o antigo é avisado |
| Perdi tudo | `npm run adm:resgate` **no servidor** (acesso à máquina e à `CHAVE_ADM`) | refaz senha, e-mail, 2FA e chaves |

A chave de resgate substitui **só o fator perdido**, nunca os dois. O código do e-mail **não** vale como 2FA no login.
Cada chave vale uma vez; usar uma marca "refazer chaves" no painel. Tudo o que falha responde igual e conta no bloqueio.

## 4. Painel "Segurança da conta"

Toda alteração exige **senha atual + código novo no corpo da requisição** (uma sessão roubada, sozinha, não muda nada;
erro de confirmação conta no bloqueio; senha errada **não** queima o código do dono): trocar usuário, senha (derruba as
outras sessões), e-mail de recuperação (**vale após 24 h**, o atual é avisado e pode cancelar), reconfigurar 2FA (segredo
novo fica pendente até o 1º código), **gerar novas chaves** (as antigas morrem), **encerrar todas as sessões**. Também
lista sessões (navegador e rede aproximados, sem IP completo) e o **histórico** (tabela somente de acréscimo, por gatilho,
sem senha, código, usuário digitado nem IP completo).

## 4B. Contas dos compradores e "Meu ambiente" (T14)

**Situações da conta** (impostas por *trigger* no `plataforma.db`, não só pelo código; um teste compara o código com o banco nas 16 combinações):

| De | Para |
|---|---|
| Pendente | Ativo · Temporário · Desativado |
| Ativo | Desativado |
| Temporário | Ativo · Desativado |
| Desativado | Ativo · Temporário |

*Temporário* exige data de fim (futura, até 1 ano) e só ele a tem; vencida, vira *Desativado* (`expirarTemporarias`, ligada ao worker na T18). Nada é apagado.
Mudar a situação exige **senha + código novo + motivo** e fica no `audit_log` (somente de acréscimo) e no histórico de segurança.

**Conta de uso próprio** (o seu negócio dentro da plataforma): é sempre *Ativa* e o Super ADM não consegue desativá-la.
Quem a escolhe é **você, no servidor**, com `npm run conta:uso-proprio` (pede o e-mail da conta). **Não existe rota** para isso
no Super ADM, de propósito: a designação autoritativa mora no `privado.db` (`ponte_config`), que o processo dele não abre; o
campo `uso_proprio` do `plataforma.db` é só um espelho de exibição que a reconciliação (a cada 10 min) realinha.

**Ponte de identidade ("Meu ambiente")**: com a identidade confirmada (senha + código) o Super ADM recebe um **bilhete** assinado
(HMAC, `CHAVE_PONTE` igual nos dois processos), que vale **60 s e uma vez** e **não carrega conta**: o `api-app` o troca por uma
sessão comum de comprador **só na conta designada**. Mesmo um `api-adm` comprometido, que consegue assinar bilhetes, só entra na sua
própria conta. A `CHAVE_PONTE` não decifra nenhum dado de comprador.

**Teste de isolamento gerado** (`server/isolamento.test.js`): percorre o esquema e as rotas REAIS (nada escrito à mão) com 2 compradores
e o Super ADM: toda tabela privada some na conexão dele; toda rota do app dos compradores dá 404 no Super ADM e vice-versa; a
sessão de um não vale no outro; nenhuma resposta nem byte do Super ADM contém cliente, telefone, plano ou e-mail de comprador;
um comprador nunca alcança recurso de outro (404, banco inalterado); lista de rotas do Super ADM é **fechada** (rota nova sem política falha).

## 5. Produção (checklist deste módulo)

- `NODE_ENV=production`, **HTTPS**, `CHAVE_ADM` (obrigatória), `ADM_URL` https, `ADM_ORIGENS`, `SMTP_URL` + `EMAIL_REMETENTE`
  (sem SMTP nada é enviado e a recuperação por e-mail não funciona), `TRUST_PROXY` se houver proxy/CDN.
- Hospedagem do front com **fallback de SPA** para o caminho restrito e cabeçalho `X-Robots-Tag: noindex` nele.
- Restrinja por rede (`ADM_IPS` e/ou VPN) se o seu acesso vier de IPs conhecidos.
- `CHAVE_PONTE` (a mesma no `api-app` e no `api-adm`) é obrigatória; sem ela nenhum dos dois sobe. Depois do primeiro deploy rode `npm run conta:uso-proprio`.
- Guarde `CHAVE_ADM` e as chaves de resgate **fora** do servidor de dados e do repositório; teste a recuperação antes de lançar.
- Cada ação sensível pede um código **novo**: depois de usar um, espere o aplicativo trocar (≤ 30 s).

## 6. Limites assumidos

- O bloqueio da **conta** pode ser acionado por um atacante (até 15 min). É o preço de impedir adivinhação; o dono ainda
  tem a recuperação (e-mail + aplicativo), que usa contadores à parte.
- A lista de senhas comuns é pequena (fecha o óbvio, não substitui uma base de vazamentos como a do HIBP).
- Quem tem **administrador do servidor** alcança a `CHAVE_ADM` e o `adm.db`; para fechar isso: hosts/volumes separados e KMS (T42).
- `GET /api/adm/saude` é público e devolve só contagens de migrações (para o monitoramento).

## 7. Como foi verificado

`npm test`: suíte do módulo em `server/adm/*.test.js` (TOTP com os vetores da RFC 6238, senha, chaves, setup, login,
recuperação, painel, concorrência, separação dos logins), **15 mutações** em pontos críticos (anti-replay, bloqueio,
expiração, CSRF, cada fator da recuperação, uso único das chaves, CAS) **todas derrubam algum teste**, e uma sondagem
adversarial contra o **processo real em produção** (cabeçalhos, payloads maliciosos, cookies forjados, força bruta,
Origin, tempo neutro 817 ms × 817 ms com bcrypt 14, nenhum segredo nos logs nem nos bytes do `adm.db`).
