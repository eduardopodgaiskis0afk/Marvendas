# Auditoria de segurança — gestor-V1 (30/11/2026)

Escopo: código do front (React/Vite), API de compradores (`server/`), Super ADM (`server/adm/`), worker, banco SQLite (3 bancos), integrações (WhatsApp/Evolution/Meta, banco de pagamento), Docker local da Evolution, dependências e histórico do git. Método: leitura do código real, busca de segredos, execução da suíte (726 testes do servidor + 99 do front passam) e `npm audit` (0 vulnerabilidades, raiz e `server/`).

**WordPress: não aplicável.** O sistema não usa WordPress, plugins nem temas; nada disso foi encontrado. Os itens de WordPress do pedido ficam fora.

Nada de real foi copiado para este documento. Nenhum segredo foi encontrado no git, no `dist/` nem no front (o único acerto da busca, `CHAVE_TROCADA`, é um nome de estado, não uma chave).

## Resumo

| Gravidade | Qtde | Itens |
|---|---|---|
| Crítica | 0 | — |
| Alta | 0 | — |
| Média | 2 | M1 front sem cabeçalhos/CSP definidos pelo código; M2 limites de tentativas só em memória |
| Baixa | 5 | B1 `Origin` ausente (corrigido); B2 bloqueio de conta usável contra a vítima (aceito no projeto); B3 webhook da Evolution só por token na URL; B4 imagem Docker `latest`; B5 e-mail de checkout pode ser usado para enviar convites a terceiros (limitado por IP) |

### Corrigido nesta auditoria
- **B1** `server/sessao.js`: requisição que muda dados, com cookie de sessão e sem `Origin`, passa a ser recusada (403). Testes ajustados para mandar `Origin` como um navegador.
- **B4** `docker/evolution/docker-compose.yml`: a imagem aceita `EVOLUTION_IMAGE` para fixar a versão (falta o usuário escolher a tag testada).
- **Consentimento de cookies**: `src/lib/consentimento.js` (+ 7 testes), `src/ui/BannerCookies.jsx`, montado em `src/main.jsx` (todas as telas, inclusive a página pública de pagamento). Aceitar / Recusar opcionais / rever e apagar a escolha. Recusar ou não responder = nada opcional carrega; `executarSeConsentido` é o único caminho permitido para ligar qualquer rastreamento futuro.
- **Política de privacidade** (`public/privacidade.html`): seção 8 reescrita (categorias, como revogar, o que cada cookie faz) e nova seção 8-A (como o pagamento funciona, quais dados usa, o que vai a terceiros, que dados de cartão não são guardados). O texto continua marcado como **rascunho para revisão jurídica**: razão social, CNPJ, encarregado, hospedagem e prazos ainda são `[ENTRE COLCHETES]`.
- **M1** `public/_headers`: CSP e demais cabeçalhos para o front estático (vale em Cloudflare Pages/Netlify; em Nginx, copiar para a configuração). **Não foi possível validar aqui** porque não há hospedagem: testar depois de publicar.

## Achados e como validar

**M1 — Front sem cabeçalhos de segurança definidos no código** (`index.html`, `dist/`). O `helmet` só protege a API; o HTML/JS estático depende da hospedagem. Risco: XSS vira mais fácil de explorar; clickjacking. Correção: `public/_headers` (acima) ou os mesmos cabeçalhos no servidor. Validar: `curl -I https://SEU-SITE/` mostra CSP, HSTS, `X-Content-Type-Options`; DevTools sem violações de CSP; securityheaders.com.

**M2 — Limites de tentativas em memória** (`server/seguranca.js`, `express-rate-limit`). Com mais de uma instância da API, o limite efetivo é multiplicado pelo número de instâncias, e reiniciar zera. O bloqueio por conta (5 falhas) fica no banco e não sofre disso. Impacto: força bruta por IP mais barata em produção com réplicas. Correção: um processo só, ou armazenar os contadores num `store` compartilhado; definir `TRUST_PROXY` atrás de proxy (o app já avisa). Validar: 12 logins errados seguidos de IPs iguais retornam 429.

**B2 — Bloqueio de conta usável contra a vítima.** Quem erra a senha de propósito trava a conta por até 15 min. Decisão já documentada no código; limitado por IP. Aceitável.

**B3 — Webhook da Evolution só com token na URL** (`routes/whatsapp-webhook.js`). Quem obtiver o token (log de proxy) injeta eventos daquela empresa. Mitigado: 404 neutro, limite de falhas, token regenerável (`/api/config/webhook/regenerar`). Recomendação: validar também um cabeçalho secreto se a Evolution permitir; não logar URL completa no proxy.

**B5 — Convite/e-mail no checkout.** `checkout` (30/h por IP) envia e-mail a um endereço informado pelo visitante. Risco: usar o sistema para mandar e-mail a terceiros. Mitigação existente: limite por IP e resposta igual. Recomendação: limite adicional por destinatário (e-mail) por dia.

## O que foi verificado e está sólido (sem alteração)
Senhas (bcrypt 12, recusa subir com custo menor); sessão (token de 256 bits só em hash, novo a cada login, `__Host-`, `httpOnly`, `SameSite`, expiração/ociosidade, revogação no logout e na troca de senha); Super ADM (processo e banco separados, `SameSite=Strict`, 2 h/20 min, TOTP com anti-replay, step-up, chaves de resgate, lista de IPs opcional, máximo de 5 sessões); reset de senha (token em hash, uso único, 30 min, link montado de `APP_URL`, nunca do `Host`, sem enumeração); IDOR/BOLA (toda consulta filtra `owner_id` da sessão; testes de isolamento); SQL (tudo parametrizado; os `${}` em SQL só montam nomes de colunas de listas fixas); XSS (nenhum `innerHTML`/`dangerouslySetInnerHTML`; CSP `default-src 'none'` na API); CSRF (`SameSite` + `Origin`); CORS (lista explícita); SSRF (https, DNS conferido, IP fixado, sem redirecionamento); webhooks (Meta com HMAC; token + limite nos demais); uploads (imagens reprocessadas; limite de tamanho); CSV (neutraliza fórmulas); logs (mascaram e-mail, telefone, token); erros (JSON genérico, sem stack); cofre (credenciais cifradas, sem leitura de volta); ponte do Super ADM (HMAC, 60 s, uso único); backups/arquivos sensíveis (`.db`, `.env`, `.chave-*` fora do git e nunca no histórico).

## Lista de segurança do sistema

| Item | Status | Risco residual | Observação / como validar |
|---|---|---|---|
| Expiração de sessão | Implementado | Baixo | 12 h (30 dias com "lembrar-me"); ADM 2 h/20 min. Testar cookie vencido → 401. |
| Senhas com hash | Implementado | Baixo | bcrypt 12. `server/senha.test.js`. |
| MFA | Parcial | Médio | Só no Super ADM (TOTP). Compradores não têm MFA: considerar para o admin da conta. |
| Limite de taxa | Parcial | Médio | Ver M2. |
| Validação de inputs | Implementado | Baixo | Validação no servidor em todas as rotas lidas. |
| Sanitização de dados | Implementado | Baixo | CSV, imagens, texto de mensagem (controles). |
| Proteção contra SQL Injection | Implementado | Baixo | Consultas parametrizadas. |
| Migrações seguras / rollback | Parcial | Médio | Migrações numeradas e aplicadas em ordem, mas sem script de rollback: fazer cópia do `.db` antes de migrar (ver Backups). |
| Controle de acesso / IDOR | Implementado | Baixo | `rbac.test.js`, `isolamento.test.js`. |
| Segurança de sessão e cookies | Implementado | Baixo | Conferir `Set-Cookie` em produção (`__Host-`, `Secure`). |
| Gerenciamento de segredos | Implementado | Baixo | Ambiente/cofre; produção não sobe sem chaves. Rotação: `CHAVE_DADOS_ANTERIOR` já suportada; definir calendário. |
| CORS | Implementado | Baixo | Lista explícita, sem `*`. |
| Headers de segurança | Parcial | Médio | API ok; front: M1. |
| HTTPS/TLS | Depende da hospedagem | Médio | `APP_URL` exige https em produção; HSTS no front via `_headers`/servidor. |
| Logs e auditoria | Parcial | Baixo | Logs mascarados, eventos do ADM e histórico por serviço; falta centralizar e alertar. |
| Backups / segurança de backups | Ausente no código | Alto se não houver | Não há rotina no repositório. Fazer cópia diária dos três `.db` (usar `VACUUM INTO` ou parar escrita), cifrada, fora da pasta pública; **testar restauração**. |
| Criptografia | Implementado | Baixo | Contatos AES-256-GCM; credenciais no cofre. Backup sem a chave de dados é inútil: guardar a chave à parte. |
| Dependências | Implementado | Baixo | `npm audit` 0. Rodar antes de cada release; fixar imagem da Evolution. |
| Proteção de dados pessoais / retenção | Implementado (rascunho legal) | Médio | Anonimização em 30 dias, exportação, opt-out. Textos jurídicos precisam de revisão. |
| Consentimento de cookies | Implementado agora | Baixo | Ver acima. Validar: recusar → `localStorage.consentimento-cookies` com `analiticos:false`. |
| Segurança de upload | Implementado | Baixo | Imagens reprocessadas e limitadas. |
| Proteção contra brute force | Implementado | Baixo | Bloqueio progressivo + IP. |
| Segurança de webhooks | Parcial | Baixo | Ver B3. |
| Detecção de atividades suspeitas | Parcial | Médio | ADM registra eventos e avisa por e-mail; compradores: só logs. Alertar em picos de 401/429. |
| Monitoramento | Ausente | Médio | Sem painel/alerta externo. Ao menos monitorar disponibilidade e erros 5xx. |
| Plano de recuperação / resposta a incidentes | Ausente | Médio | A política cita incidentes sem procedimento. Escrever: quem decide, como revogar chaves e sessões (`revogarTodas`), como avisar ANPD/titulares. |
| Integridade de arquivos | Parcial | Baixo | Dependências travadas por `package-lock.json`; instalar com `npm ci`. |
| WordPress e plugins | Não aplicável | — | O sistema não usa WordPress. |

## Hospedagem (fora do código)
- Servir só por HTTPS com redirecionamento 80→443 e HSTS; `TRUST_PROXY` igual ao número de proxies.
- Cabeçalhos do front: usar `public/_headers` ou o equivalente (Nginx: `add_header ... always;`).
- Desligar listagem de diretórios; não publicar `server/`, `docs/`, `tasks/`, `.git`.
- API e Super ADM em portas/processos separados; o Super ADM atrás de VPN ou com `ipsPermitidos`.
- Rotação: trocar `CHAVE_PONTE` e a chave do cofre pelos procedimentos do `docs/arquitetura-isolamento.md`; trocar de imediato qualquer segredo que apareça em log, chat ou commit.

## Prioridade de correção
1. Rotina de backup testada e cifrada (maior risco real: perda de dados).
2. Cabeçalhos do front na hospedagem (M1) e HTTPS/HSTS.
3. Plano de resposta a incidentes + alertas básicos.
4. MFA opcional para o admin da conta; limite compartilhado (M2) se houver mais de uma instância.
5. Revisão jurídica da política de privacidade; fixar a imagem da Evolution; calendário de rotação de chaves.

## Checklist final
- [x] Sem segredos no git, no `dist/` ou no front
- [x] Dependências sem vulnerabilidades conhecidas
- [x] Autenticação, sessão, CSRF, IDOR, SQL, XSS, SSRF, uploads, CSV revisados
- [x] Consentimento de cookies e política de privacidade atualizados
- [x] Suítes passando (servidor 726, front 99)
- [ ] Cabeçalhos do front validados em produção
- [ ] Backups cifrados e restauração testada
- [ ] Alertas e plano de incidentes
- [ ] Revisão jurídica da política e dos termos
- [ ] Versão da Evolution fixada
