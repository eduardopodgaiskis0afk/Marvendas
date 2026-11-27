import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { avaliarEnvio, cancelarFilaPendente, desligarWhatsapp, lerConexao } from '../lib/whatsapp/conexao.js';
import { RISCO_HASH, RISCO_TEXTO, RISCO_VERSAO, cienciaVigente } from '../lib/whatsapp/risco.js';
import { lerConfig } from '../lib/config-conta.js';
import { reiniciarRampa, retomar, saudeDaEmpresa } from '../lib/whatsapp/saude.js';
import { registrarRespostaRecebida } from '../lib/whatsapp/opt-out.js';
import { ErroDestino, conferirDestino } from '../lib/whatsapp/http-seguro.js';
import { hashDoWebhook, novoTokenWebhook } from '../lib/whatsapp/webhook.js';
import { MENSAGENS_ENVIO } from '../lib/whatsapp/meta.js';
import { ESTADOS_SISTEMA } from '../lib/whatsapp/evolution-sistema.js';

// Conexão de WhatsApp da empresa (só o admin). Tudo da empresa da sessão: o QR é gerado e conferido só para ela, nunca gravado.
// Interruptor: desligado ou desconectado = zero envios. Provedor com risco de banimento exige ciência registrada (versão + hash).
const MOTIVOS = {
  BLOQUEADO_PLATAFORMA: 'O WhatsApp desta conta foi bloqueado pela plataforma. Fale com o suporte.',
  PAUSA_GLOBAL: 'Os envios de WhatsApp estão pausados pela plataforma no momento. Tente mais tarde.',
  ASSINATURA_INATIVA: 'A assinatura desta conta não está ativa: nenhum envio é feito.',
  PAUSADO: 'O envio foi pausado automaticamente por muitas falhas. Veja a saúde e retome quando resolver.',
  DESLIGADO: 'O envio está desligado. Ligue o interruptor para enviar.',
  DESCONECTADO: 'O WhatsApp não está conectado. Conecte o número primeiro.',
  SEM_CIENCIA: 'Registre a ciência do aviso de risco antes de ligar o envio.',
  PROVEDOR_INDISPONIVEL: 'O WhatsApp desta empresa não está configurado. Escolha e configure um método na aba WhatsApp.',
};
const LISTA_MAX = 100;

export function rotasWhatsapp(db, sessoes, { provedores, cofre, cripto, limitadores, relogio = () => new Date(), appUrl = 'http://localhost:5173', destino = {}, servicoSistema = () => null, bloqueioPlataforma = () => ({ contaBloqueada: null, pausaGlobal: null }), auditarEmergencia = () => {} }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('whatsapp:gerenciar'));
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];

  const atualizar = db.prepare('UPDATE whatsapp_conexoes SET estado = ?, numero = ?, ligado = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const ligar = db.prepare('UPDATE whatsapp_conexoes SET ligado = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const registrarCiencia = db.prepare('UPDATE whatsapp_conexoes SET ciencia_versao = ?, ciencia_hash = ?, ciencia_usuario_id = ?, ciencia_em = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?');
  const simulacao = db.prepare('SELECT id, tipo, para, texto, com_imagem, criada_em FROM whatsapp_simulacao WHERE owner_id = ? ORDER BY id DESC LIMIT ?');
  const limparSimulacao = db.prepare('DELETE FROM whatsapp_simulacao WHERE owner_id = ?');

  const registrarQueda = db.prepare('UPDATE whatsapp_conexoes SET queda_em = ? WHERE owner_id = ?');
  const provedorDe = (c) => provedores[c.provedor];
  const paraApi = (dono) => {
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    const risco = p?.riscoBanimento === true;
    return {
      provedor: p ? { id: p.id, rotulo: p.rotulo, riscoBanimento: risco, simulavel: p.simulavel === true, naoConfigurado: false } : { id: 'NENHUM', rotulo: 'WhatsApp não configurado', riscoBanimento: false, simulavel: false, naoConfigurado: true },
      // sem provedor real disponível nunca aparece conectado/ligado (ex.: conta que estava na antiga simulação)
      estado: p ? c.estado : 'DESCONECTADO',
      numero: p ? c.numero : null,
      quedaEm: c.queda_em,
      ligado: p ? c.ligado === 1 : false,
      risco: risco ? { versao: RISCO_VERSAO, texto: RISCO_TEXTO, hash: RISCO_HASH, cienciaVigente: cienciaVigente(c), cienciaEm: c.ciencia_em } : null,
      credencialEvolution: cofre ? cofre.status(dono).find((x) => x.tipo === 'evolution_chave')?.configurado === true : false,
      evolution: { url: c.evolution_url, instancia: c.evolution_instancia, webhookConfigurado: c.webhook_hash !== null, disponivel: Boolean(provedores.EVOLUTION) },
      meta: {
        phoneNumberId: c.meta_phone_number_id, wabaId: c.meta_waba_id, validadaEm: c.meta_validada_em,
        webhookConfigurado: c.meta_webhook_hash !== null, ultimoEventoEm: c.meta_ultimo_evento_em,
        credencialToken: cofre ? cofre.status(dono).find((x) => x.tipo === 'meta_token')?.configurado === true : false,
        credencialSegredoApp: cofre ? cofre.status(dono).find((x) => x.tipo === 'meta_segredo_app')?.configurado === true : false,
        disponivel: Boolean(provedores.META_CLOUD),
      },
      // O2: QR Code pelo servidor do sistema. A empresa vê só se o serviço está pronto e o estado DA SUA conexão (nunca endereço, chave
      // global nem nome da instância).
      sistema: (() => {
        const g = provedores.EVOLUTION_SISTEMA ? servicoSistema() : null;
        return {
          disponivel: Boolean(provedores.EVOLUTION_SISTEMA) && g?.configurada === true,
          servicoOk: g?.estado === 'OK',
          servicoEstado: g?.configurada ? (g.estado === 'OK' ? 'OK' : g.estado === 'INDISPONIVEL' ? 'INDISPONIVEL' : 'PENDENTE') : null, // só o resumo: nunca o endereço nem o detalhe técnico
          instanciaCriada: c.sistema_instancia !== null && c.sistema_estado !== 'CRIANDO',
          estado: c.sistema_estado,
          rotulo: c.sistema_estado ? ESTADOS_SISTEMA[c.sistema_estado] : null,
          detalhe: c.sistema_detalhe,
          estadoEm: c.sistema_estado_em,
        };
      })(),
      // O3: bloqueio pela plataforma (Super ADM). A empresa vê que está bloqueada e o motivo informado.
      bloqueio: bloqueioPlataforma(dono),
      provedoresDisponiveis: Object.keys(provedores),
    };
  };

  router.get('/', (req, res) => res.json(paraApi(req.usuario.contaId)));

  // Gera o QR (só na memória, só para esta empresa). Já conectado: desconecte antes de parear de novo.
  router.post('/parear', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    if (!p) return res.status(409).json({ erro: MOTIVOS.PROVEDOR_INDISPONIVEL });
    if (bloqueioPlataforma(dono).contaBloqueada) return res.status(409).json({ erro: MOTIVOS.BLOQUEADO_PLATAFORMA, codigo: 'BLOQUEADO_PLATAFORMA' });
    if (c.estado === 'CONECTADO') return res.status(409).json({ erro: 'O WhatsApp já está conectado. Desconecte para parear de novo.' });
    res.set('Cache-Control', 'no-store');
    try { return res.json(await p.iniciarPareamento(dono)); } catch (e) { return res.status(e instanceof ErroDestino ? 409 : 502).json({ erro: e instanceof ErroDestino ? e.message : 'O provedor de WhatsApp não respondeu. Tente de novo em instantes.', codigo: e?.codigo }); }
  });

  // Só no provedor de teste: faz de conta que o celular leu o QR.
  router.post('/parear/simular-leitura', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    if (!p?.simulavel) return res.status(404).json({ erro: 'Não disponível neste provedor.' });
    const r = p.confirmarPareamento(dono, req.body?.qr);
    if (r === null) return res.status(400).json({ erro: 'QR inválido.' });
    if (r.expirado) return res.status(409).json({ erro: 'O QR expirou. Gere outro.' });
    const numero = lerConfig(db, dono).whatsapp_empresa ?? '+5500000000000';
    atualizar.run('CONECTADO', numero, 0, dono); // conecta DESLIGADO: ligar é uma decisão separada
    return res.json(paraApi(dono));
  });

  router.post('/desconectar', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const antes = lerConexao(db, dono);
    const pv = provedorDe(antes);
    if (typeof pv?.desconectar === 'function' && antes.estado === 'CONECTADO') { try { await pv.desconectar(dono); } catch { /* segue: do nosso lado fica desconectado de qualquer jeito */ } }
    atualizar.run('DESCONECTADO', null, 0, dono);
    cancelarFilaPendente(db, dono);
    reiniciarRampa(db, dono); // outro número = rampa de novo desde o começo
    return res.json(paraApi(dono));
  });

  // O3: botão de EMERGÊNCIA da empresa — desliga os envios, cancela a fila e desconecta o número na hora. Sempre permitido.
  router.post('/emergencia', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const r = await desligarWhatsapp(db, provedores, dono);
    try { auditarEmergencia(dono); } catch { /* a auditoria não pode impedir o desligamento */ }
    return res.json({ ...paraApi(dono), emergencia: { canceladas: r.canceladas, logoutNoProvedor: r.logout } });
  });

  router.put('/interruptor', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const alvo = req.body?.ligado;
    if (typeof alvo !== 'boolean') return res.status(400).json({ erro: 'Informe se o envio fica ligado (sim ou não).' });
    const c = lerConexao(db, dono);
    if (alvo) {
      const b = bloqueioPlataforma(dono);
      if (b.contaBloqueada) return res.status(409).json({ erro: MOTIVOS.BLOQUEADO_PLATAFORMA, codigo: 'BLOQUEADO_PLATAFORMA' });
      if (b.pausaGlobal) return res.status(409).json({ erro: MOTIVOS.PAUSA_GLOBAL, codigo: 'PAUSA_GLOBAL' });
      const p = provedorDe(c);
      if (!p) return res.status(409).json({ erro: MOTIVOS.PROVEDOR_INDISPONIVEL });
      if (c.estado !== 'CONECTADO') return res.status(409).json({ erro: MOTIVOS.DESCONECTADO });
      if (p.riscoBanimento && !cienciaVigente(c)) return res.status(409).json({ erro: MOTIVOS.SEM_CIENCIA, codigo: 'SEM_CIENCIA' });
    }
    ligar.run(alvo ? 1 : 0, dono);
    if (!alvo) cancelarFilaPendente(db, dono);
    return res.json(paraApi(dono));
  });

  // Aceite do aviso de risco: vale para ESTA versão e ESTE texto (hash). Texto desatualizado é recusado.
  router.post('/ciencia', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    if (!provedorDe(c)?.riscoBanimento) return res.status(409).json({ erro: 'Este provedor não exige ciência de risco.' });
    if (req.body?.versao !== RISCO_VERSAO || req.body?.hash !== RISCO_HASH) return res.status(400).json({ erro: 'O aviso mudou. Leia a versão atual antes de aceitar.' });
    registrarCiencia.run(RISCO_VERSAO, RISCO_HASH, req.usuario.id, relogio().toISOString(), dono);
    return res.json(paraApi(dono));
  });

  // Mensagem de teste: sempre para o WhatsApp DA EMPRESA (nunca um número informado na requisição).
  router.post('/teste', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const g = avaliarEnvio(db, provedores, dono);
    if (!g.ok) return res.status(409).json({ erro: MOTIVOS[g.motivo], codigo: g.motivo });
    const cfg = lerConfig(db, dono);
    if (!cfg.whatsapp_empresa) return res.status(409).json({ erro: 'Informe o WhatsApp da empresa em Configurações para receber o teste.' });
    const texto = `Teste de conexão enviado por ${cfg.nome_empresa ?? 'sua empresa'}. Se você recebeu esta mensagem, está tudo certo.`;
    const r = await g.provedor.enviarTexto({ dono, tipo: 'TESTE', para: cfg.whatsapp_empresa, texto });
    return res.json(r?.ok === true ? { ok: true } : { ok: false, motivo: r?.motivo ?? 'FALHA', mensagem: MENSAGENS_ENVIO[r?.motivo] ?? 'Não foi possível enviar a mensagem de teste.' });
  });

  // Painel de saúde: enviadas, falhas, bloqueios, opt-outs, rampa e se a fila está pausada (disjuntor). Só números.
  router.get('/saude', (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedorDe(lerConexao(db, dono));
    return res.json(saudeDaEmpresa(db, dono, relogio(), p?.riscoBanimento === true));
  });

  // Retomar a fila depois de uma pausa automática: decisão do admin (nunca volta sozinha). A contagem do disjuntor recomeça daqui.
  router.post('/saude/retomar', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    if (!retomar(db, dono, relogio())) return res.status(409).json({ erro: 'A fila não está pausada.' });
    return res.json({ ok: true });
  });

  // Só no provedor de teste: faz de conta que um cliente respondeu (ex.: PARAR). No provedor real isto vem do webhook (T37).
  router.post('/simular-resposta', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedorDe(lerConexao(db, dono));
    if (p?.simulavel !== true) return res.status(409).json({ erro: 'Só disponível no modo de simulação.' });
    const r = registrarRespostaRecebida(db, cripto, { dono, de: req.body?.de, texto: req.body?.texto, agora: relogio() });
    return res.json(r);
  });

  // ---------- Evolution do próprio comprador ----------
  // Endereço e instância (a CHAVE vai pelo cofre, em Configurações). O endereço passa pela proteção anti-SSRF ANTES de gravar.
  router.put('/evolution', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    if (c.estado === 'CONECTADO' && c.provedor === 'EVOLUTION') return res.status(409).json({ erro: 'Desconecte o WhatsApp antes de mudar o servidor do Evolution.' });
    const instancia = req.body?.instancia;
    if (typeof instancia !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(instancia)) return res.status(400).json({ erro: 'O nome da instância pode ter letras, números, hífen e sublinhado (até 80).' });
    let base;
    try { base = await conferirDestino(req.body?.url, destino); } catch (e) { if (e instanceof ErroDestino) return res.status(400).json({ erro: e.message, codigo: e.codigo }); throw e; }
    db.prepare('UPDATE whatsapp_conexoes SET evolution_url = ?, evolution_instancia = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(base, instancia, dono);
    return res.json(paraApi(dono));
  });

  // Gera (ou troca) o token do webhook e tenta avisar o Evolution. A URL completa só aparece AGORA (depois só o hash existe).
  router.post('/evolution/webhook', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedores.EVOLUTION;
    if (!p || !c.evolution_url || !c.evolution_instancia) return res.status(409).json({ erro: 'Informe o endereço e a instância do Evolution primeiro.' });
    const token = novoTokenWebhook();
    db.prepare('UPDATE whatsapp_conexoes SET webhook_hash = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(hashDoWebhook(token), dono);
    const url = `${appUrl.replace(/\/+$/, '')}/api/webhook/whatsapp/${token}`;
    let avisado;
    try { avisado = await p.configurarWebhook(dono, url); } catch { avisado = false; }
    res.set('Cache-Control', 'no-store');
    return res.json({ url, avisado });
  });

  // API oficial da Meta: identificadores (não são segredo; token e segredo do app vão pelo cofre). Mudar o número invalida a validação.
  router.put('/meta', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    if (c.provedor === 'META_CLOUD' && (c.estado === 'CONECTADO' || c.ligado === 1)) return res.status(409).json({ erro: 'Desconecte o WhatsApp antes de mudar os dados da API oficial.' });
    const { phoneNumberId, wabaId } = req.body ?? {};
    if (typeof phoneNumberId !== 'string' || !/^\d{5,30}$/.test(phoneNumberId)) return res.status(400).json({ erro: 'O identificador do número (Phone Number ID) tem só dígitos, de 5 a 30.' });
    const waba = wabaId === undefined || wabaId === null || wabaId === '' ? null : wabaId;
    if (waba !== null && (typeof waba !== 'string' || !/^\d{5,30}$/.test(waba))) return res.status(400).json({ erro: 'O identificador da conta WhatsApp Business tem só dígitos, de 5 a 30.' });
    const mudou = phoneNumberId !== c.meta_phone_number_id || waba !== c.meta_waba_id;
    db.prepare('UPDATE whatsapp_conexoes SET meta_phone_number_id = ?, meta_waba_id = ?, meta_validada_em = CASE WHEN ? THEN NULL ELSE meta_validada_em END, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(phoneNumberId, waba, mudou ? 1 : 0, dono);
    return res.json(paraApi(dono));
  });

  // Valida a conexão de VERDADE (chamada à Meta com o token do cofre). Só uma resposta boa grava a data de validação; qualquer falha a apaga.
  router.post('/meta/validar', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedores.META_CLOUD;
    if (!p) return res.status(409).json({ erro: 'A API oficial não está disponível neste servidor.' });
    const c = lerConexao(db, dono);
    const r = await p.validarConexao(dono);
    db.prepare('UPDATE whatsapp_conexoes SET meta_validada_em = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(r.ok ? relogio().toISOString() : null, dono);
    if (!r.ok && c.provedor === 'META_CLOUD' && c.estado === 'CONECTADO') { atualizar.run('DESCONECTADO', null, 0, dono); registrarQueda.run(relogio().toISOString(), dono); cancelarFilaPendente(db, dono); }
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: r.ok, codigo: r.codigo, mensagem: r.mensagem, numero: r.numero ?? null, nomeVerificado: r.nomeVerificado ?? null });
  });

  // Teste de envio por MODELO (hello_world) para o WhatsApp DA EMPRESA (nunca um número da requisição). Exige conexão validada.
  router.post('/meta/teste', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const p = provedores.META_CLOUD;
    const c = lerConexao(db, dono);
    if (!p || !c.meta_validada_em) return res.status(409).json({ erro: 'Valide a conexão com a Meta antes de enviar um teste.' });
    const cfg = lerConfig(db, dono);
    if (!cfg.whatsapp_empresa) return res.status(409).json({ erro: 'Informe o WhatsApp da empresa em Configurações para receber o teste.' });
    const r = await p.enviarModeloTeste({ dono, para: cfg.whatsapp_empresa });
    return res.json(r.ok ? { ok: true } : { ok: false, motivo: r.motivo, mensagem: MENSAGENS_ENVIO[r.motivo] ?? 'Não foi possível enviar a mensagem de teste.' });
  });

  // API oficial da Meta: gera (ou troca) o token do webhook. A URL e o token de verificação só aparecem AGORA (depois só o hash existe);
  // quem cadastra a URL na Meta usa a URL como "Callback URL" e o token como "Verify token".
  router.post('/meta/webhook', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    lerConexao(db, dono);
    const token = novoTokenWebhook();
    db.prepare('UPDATE whatsapp_conexoes SET meta_webhook_hash = ?, meta_ultimo_evento_em = NULL, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(hashDoWebhook(token), dono);
    res.set('Cache-Control', 'no-store');
    return res.json({ url: `${appUrl.replace(/\/+$/, '')}/api/webhook/meta/${token}`, tokenVerificacao: token });
  });

  // Troca de provedor (Simulação ↔ Evolution): só desconectado e desligado; a ciência de risco vale por provedor.
  router.put('/provedor', ...limite, (req, res) => {
    const dono = req.usuario.contaId;
    const alvo = req.body?.provedor;
    if (typeof alvo !== 'string' || !Object.hasOwn(provedores, alvo)) return res.status(400).json({ erro: 'Provedor inválido.' });
    const c = lerConexao(db, dono);
    if (c.estado === 'CONECTADO' || c.ligado === 1) return res.status(409).json({ erro: 'Desconecte o WhatsApp antes de trocar de provedor.' });
    if (alvo === 'EVOLUTION') {
      const tem = cofre ? cofre.status(dono).find((x) => x.tipo === 'evolution_chave')?.configurado === true : false;
      if (!c.evolution_url || !c.evolution_instancia || !tem) return res.status(409).json({ erro: 'Configure o endereço, a instância e a chave do Evolution primeiro.' });
    }
    if (alvo === 'EVOLUTION_SISTEMA' && servicoSistema()?.configurada !== true) return res.status(409).json({ erro: 'O WhatsApp por QR Code do sistema ainda não foi configurado pela plataforma.' });
    if (alvo === 'META_CLOUD') {
      const tem = cofre ? cofre.status(dono).find((x) => x.tipo === 'meta_token')?.configurado === true : false;
      if (!c.meta_phone_number_id || !tem) return res.status(409).json({ erro: 'Informe o identificador do número e o token da API oficial primeiro.' });
      if (!c.meta_validada_em) return res.status(409).json({ erro: 'Valide a conexão com a Meta antes de usar a API oficial.' });
    }
    db.prepare('UPDATE whatsapp_conexoes SET provedor = ?, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?').run(alvo, dono);
    reiniciarRampa(db, dono);
    return res.json(paraApi(dono));
  });

  // Pergunta ao provedor se o número está conectado e acerta o estado local (depois de ler o QR, ou para conferir).
  router.post('/atualizar', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedorDe(c);
    if (typeof p?.estado !== 'function') return res.status(409).json({ erro: 'Este provedor não precisa de atualização.' });
    try {
      const e = await p.estado(dono);
      // modo do sistema: o número é SÓ o que a Evolution informou (nunca um número de outra fonte)
      const numero = p.id === 'EVOLUTION_SISTEMA' ? (e.numero ?? null) : (e.numero ?? lerConfig(db, dono).whatsapp_empresa ?? c.numero ?? null);
      if (e.conectado && c.estado !== 'CONECTADO') { atualizar.run('CONECTADO', numero, 0, dono); reiniciarRampa(db, dono); }
      if (e.conectado && c.estado === 'CONECTADO' && e.numero && e.numero !== c.numero) db.prepare('UPDATE whatsapp_conexoes SET numero = ? WHERE owner_id = ?').run(e.numero, dono);
      if (!e.conectado && c.estado === 'CONECTADO') { atualizar.run('DESCONECTADO', null, 0, dono); registrarQueda.run(relogio().toISOString(), dono); cancelarFilaPendente(db, dono); }
    } catch (err) { return res.status(err instanceof ErroDestino ? 409 : 502).json({ erro: err instanceof ErroDestino ? err.message : 'O Evolution não respondeu. Tente de novo em instantes.', codigo: err?.codigo }); }
    return res.json(paraApi(dono));
  });

  // O2: apaga a conexão do sistema desta empresa (na Evolution e aqui) para criar uma nova no próximo "Conectar". Só desconectado.
  router.post('/sistema/recriar', ...limite, async (req, res) => {
    const dono = req.usuario.contaId;
    const c = lerConexao(db, dono);
    const p = provedores.EVOLUTION_SISTEMA;
    if (!p) return res.status(404).json({ erro: 'Não disponível.' });
    if (c.provedor === 'EVOLUTION_SISTEMA' && (c.estado === 'CONECTADO' || c.ligado === 1)) return res.status(409).json({ erro: 'Desconecte o WhatsApp antes de recriar a conexão.' });
    try { await p.excluirInstancia(dono); } catch (e) { return res.status(e instanceof ErroDestino ? 409 : 502).json({ erro: e instanceof ErroDestino ? e.message : 'O servidor de WhatsApp não respondeu. Tente de novo em instantes.', codigo: e?.codigo }); }
    return res.json(paraApi(dono));
  });

  const exigeSimulacao = (req, res, next) => (provedorDe(lerConexao(db, req.usuario.contaId))?.simulavel === true ? next() : res.status(404).json({ erro: 'Não disponível.' }));
  router.get('/simulacao', exigeSimulacao, (req, res) => {
    const q = req.query.limite;
    if (q !== undefined && !(typeof q === 'string' && /^\d{1,3}$/.test(q) && Number(q) >= 1 && Number(q) <= LISTA_MAX)) return res.status(400).json({ erro: `O limite deve ser de 1 a ${LISTA_MAX}.` });
    const linhas = simulacao.all(req.usuario.contaId, q === undefined ? 50 : Number(q));
    return res.json({ itens: linhas.map((l) => ({ id: l.id, tipo: l.tipo, para: l.para, texto: l.texto, comImagem: l.com_imagem === 1, criadaEm: l.criada_em })) });
  });

  router.delete('/simulacao', exigeSimulacao, ...limite, (req, res) => res.json({ removidas: Number(limparSimulacao.run(req.usuario.contaId).changes) }));

  return router;
}
