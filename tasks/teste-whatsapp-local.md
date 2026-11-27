# Testar o WhatsApp por QR Code no seu computador

O **Evolution de teste** (`npm run evolution:teste`) imita o Evolution só para você ver o fluxo no seu localhost:
QR, conexão, envio de teste e queda. **Não é o Evolution real e não conecta a nenhum WhatsApp**: o "QR" diz
"QR DE TESTE / não escaneável", a "leitura" é simulada e as mensagens só aparecem no console dele (ninguém recebe nada).
Para um QR **real** é preciso um servidor Evolution de verdade (veja o fim deste arquivo).

## Subir tudo (3 terminais, PowerShell)

1. **Servidor** (na pasta `gestor-V1/server`): libera o endereço local só em desenvolvimento.
   ```powershell
   $env:EVOLUTION_PERMITIR_LOCAL = '1'; npm run dev:tudo
   ```
2. **Evolution de teste** (outro terminal, também em `gestor-V1/server`):
   ```powershell
   npm run evolution:teste
   ```
3. **Site** (outro terminal, em `gestor-V1`):
   ```powershell
   npm run dev
   ```

## Passo a passo na tela (http://localhost:5173)
1. **WhatsApp → Configuração do QR Code (Evolution)**: endereço `http://localhost:8080`, instância `minha_instancia` → *Salvar*.
2. **Configurações → Chave do WhatsApp (Evolution)**: `chave-teste-local` (pede a sua senha) → *Guardar credencial*.
3. **Configurações**: informe o nome da empresa e o WhatsApp da empresa (o teste de envio vai para ele).
4. **WhatsApp → Como conectar**: no cartão "Conexão alternativa por QR Code" clique **Usar este método** → confirme.
5. Clique **Conectar por QR Code** → leia o aviso, marque a caixa → **Continuar e conectar** → etapa 3 **Gerar QR Code**.
6. O QR de teste aparece e, em ~8 s, **a conexão acontece sozinha** (ou abra `http://localhost:8080/_teste/conectar`).
7. Etapa 6: **Ligar envios** → **Enviar mensagem de teste**. A mensagem aparece no console do Evolution de teste.
8. Para ver a **queda**: abra `http://localhost:8080/_teste/queda` → a tela mostra "Seu WhatsApp foi desconectado" e o botão
   **Reconectar WhatsApp** (para o aviso chegar na hora, antes clique **Gerar endereço de eventos** no cartão do Evolution).

## Variáveis do Evolution de teste (opcionais)
`EVOLUTION_TESTE_PORTA` (8080), `EVOLUTION_TESTE_CHAVE` (chave-teste-local), `EVOLUTION_TESTE_INSTANCIA` (minha_instancia),
`EVOLUTION_TESTE_AUTO_MS` (8000; `0` desliga a conexão automática e exige `/_teste/conectar`).

## Segurança
- `EVOLUTION_PERMITIR_LOCAL` é **ignorada** com `NODE_ENV=production`; em produção o endereço do Evolution continua protegido (só https público).
- O Evolution de teste escuta só em `localhost` (127.0.0.1 e ::1) e recusa rodar em produção.

## Para testar com um WhatsApp de verdade
Instale o Evolution API (veja a documentação oficial do Evolution; normalmente em Docker), crie uma instância, use o endereço
**https** público dele (ou `http://localhost:8080` com `EVOLUTION_PERMITIR_LOCAL=1`, só em desenvolvimento), a chave dele e leia o
QR real com o celular. O restante do fluxo é igual.
