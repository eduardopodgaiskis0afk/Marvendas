// Saúde do WhatsApp (T36): ritmo, rampa de número novo e disjuntor. Tudo por empresa. Só leitura/escrita em whatsapp_saude e
// contagem na fila (mensagens_outbox). Funções puras no que dá: o relógio e o sorteio entram por parâmetro (testes determinísticos).
import { hoje } from '../datas.js';

export const BALDE_CAPACIDADE = 10;          // rajada máxima
export const INTERVALO_FICHA_S = Object.freeze({ min: 3, max: 8 }); // uma ficha nova a cada 3–8 s (sorteado: jitter)
export const RAMPA_BASE = 20;                // mensagens/dia no primeiro dia de um número novo
export const RAMPA_FATOR = 1.3;              // sobe 30% ao dia, só se a taxa de falha ficou baixa
export const RAMPA_NIVEL_MAX = 40;
export const DISJUNTOR = Object.freeze({ janela: 50, minimo: 20, limiteFalha: 0.05 }); // > 5% de falha nas últimas 50 (mín. 20)
export const BACKOFF_BASE_MIN = 2;           // 2, 4, 8 minutos entre tentativas do MESMO aviso
export const MAX_AVISOS_POR_DESTINATARIO_DIA = 1;
const DIA_MS = 86_400_000;

const linha = (db, dono) => {
  db.prepare('INSERT OR IGNORE INTO whatsapp_saude (owner_id) VALUES (?)').run(dono);
  return db.prepare('SELECT * FROM whatsapp_saude WHERE owner_id = ?').get(dono);
};

// Sem criar linha (usado na guarda de envio, que só lê).
export const pausaDe = (db, dono) => db.prepare('SELECT pausado_em, pausa_motivo, pausa_taxa FROM whatsapp_saude WHERE owner_id = ? AND pausado_em IS NOT NULL').get(dono) ?? null;

// ---------- ritmo: balde de fichas com jitter ----------
// Cada envio gasta 1 ficha. As fichas voltam a cada 3–8 s (o intervalo é sorteado a cada conta: o ritmo nunca é "de metrônomo").
export function consumirFicha(db, dono, agora, aleatorio = Math.random) {
  const l = linha(db, dono);
  const decorrido = l.tokens_em ? Math.max(0, (agora.getTime() - Date.parse(l.tokens_em)) / 1000) : Infinity;
  const intervalo = INTERVALO_FICHA_S.min + aleatorio() * (INTERVALO_FICHA_S.max - INTERVALO_FICHA_S.min);
  let fichas = Math.min(BALDE_CAPACIDADE, l.tokens + decorrido / intervalo);
  const ok = fichas >= 1;
  if (ok) fichas -= 1;
  db.prepare('UPDATE whatsapp_saude SET tokens = ?, tokens_em = ? WHERE owner_id = ?').run(fichas, agora.toISOString(), dono);
  return ok;
}

// ---------- estatística (janela por data) ----------
export function estatisticas(db, dono, desdeIso) {
  const c = (sql) => Number(db.prepare(sql).get(dono, desdeIso).n);
  const enviadas = c("SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'ENVIADA' AND enviada_em >= ?");
  const falhas = c("SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'FALHOU' AND motivo = 'PROVEDOR' AND criada_em >= ?");
  const bloqueadas = c("SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'BLOQUEADA' AND criada_em >= ?");
  const entregues = c("SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'ENVIADA' AND entregue_em >= ?");
  const lidas = c("SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'ENVIADA' AND lida_em >= ?");
  const tentativas = enviadas + falhas;
  return { enviadas, falhas, bloqueadas, entregues, lidas, tentativas, taxaFalha: tentativas === 0 ? 0 : falhas / tentativas };
}

// ---------- rampa (número novo) ----------
export const limiteDaRampa = (nivel) => Math.floor(RAMPA_BASE * RAMPA_FATOR ** nivel);

// A cada 24 h de rampa: sobe um nível SE o número foi usado de verdade (≥ metade do limite) e a taxa de falha ficou baixa.
export function atualizarRampa(db, dono, agora) {
  const l = linha(db, dono);
  if (!l.rampa_em) { db.prepare('UPDATE whatsapp_saude SET rampa_em = ? WHERE owner_id = ?').run(agora.toISOString(), dono); return; }
  if (agora.getTime() - Date.parse(l.rampa_em) < DIA_MS) return;
  const e = estatisticas(db, dono, l.rampa_em); // o dia de rampa que ACABOU de fechar (de rampa_em até agora)
  const subir = e.enviadas >= limiteDaRampa(l.rampa_nivel) / 2 && e.taxaFalha <= DISJUNTOR.limiteFalha && l.rampa_nivel < RAMPA_NIVEL_MAX;
  db.prepare('UPDATE whatsapp_saude SET rampa_nivel = ?, rampa_em = ? WHERE owner_id = ?').run(l.rampa_nivel + (subir ? 1 : 0), agora.toISOString(), dono);
}

// Número novo = recomeça do nível 0 (chamado ao desconectar/parear outro número).
export const reiniciarRampa = (db, dono) => { linha(db, dono); db.prepare('UPDATE whatsapp_saude SET rampa_nivel = 0, rampa_em = NULL WHERE owner_id = ?').run(dono); };

// Só provedores com risco de banimento (QR de celular) têm rampa; a API oficial tem os próprios níveis da Meta.
export function situacaoRampa(db, dono, agora, riscoBanimento) {
  if (!riscoBanimento) return { ativa: false, nivel: null, limite: Infinity, usado: 0 };
  const l = linha(db, dono);
  const usado = estatisticas(db, dono, new Date(agora.getTime() - DIA_MS).toISOString()).enviadas;
  return { ativa: true, nivel: l.rampa_nivel, limite: limiteDaRampa(l.rampa_nivel), usado };
}

// ---------- disjuntor ----------
export function pausar(db, dono, motivo, taxa, agora) {
  linha(db, dono);
  db.prepare('UPDATE whatsapp_saude SET pausado_em = ?, pausa_motivo = ?, pausa_taxa = ? WHERE owner_id = ? AND pausado_em IS NULL').run(agora.toISOString(), motivo, taxa, dono);
}
export function retomar(db, dono, agora) {
  linha(db, dono);
  const topo = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM mensagens_outbox WHERE owner_id = ?').get(dono).id;
  const r = db.prepare('UPDATE whatsapp_saude SET pausado_em = NULL, pausa_motivo = NULL, pausa_taxa = NULL, retomado_em = ?, base_outbox_id = ? WHERE owner_id = ? AND pausado_em IS NOT NULL').run(agora.toISOString(), topo, dono);
  return Number(r.changes) === 1;
}

// Olha as últimas 50 tentativas (depois da última retomada). Acima de 5% de falha (com pelo menos 20 tentativas): ABRE o disjuntor.
export function avaliarDisjuntor(db, dono, agora) {
  const l = linha(db, dono);
  if (l.pausado_em) return { pausado: true, taxa: l.pausa_taxa };
  const linhas = db.prepare("SELECT estado FROM mensagens_outbox WHERE owner_id = ? AND id > ? AND (estado = 'ENVIADA' OR (estado = 'FALHOU' AND motivo = 'PROVEDOR')) ORDER BY id DESC LIMIT ?").all(dono, l.base_outbox_id, DISJUNTOR.janela);
  const falhas = linhas.filter((x) => x.estado === 'FALHOU').length;
  const taxa = linhas.length === 0 ? 0 : falhas / linhas.length;
  if (linhas.length >= DISJUNTOR.minimo && taxa > DISJUNTOR.limiteFalha) { pausar(db, dono, 'TAXA_DE_FALHA', taxa, agora); return { pausado: true, taxa }; }
  return { pausado: false, taxa };
}

// ---------- por destinatário ----------
// Avisos do MESMO dia de calendário (no fuso da empresa): 08:05 numa terça e 08:01 na quarta não se atrapalham.
export function avisosNoDia(db, dono, clienteId, agora, fuso) {
  const hojeLocal = hoje(agora, fuso);
  const linhas = db.prepare("SELECT criada_em FROM mensagens_outbox WHERE owner_id = ? AND cliente_id = ? AND tipo = 'AVISO' AND estado IN ('PENDENTE', 'ENVIADA') AND criada_em >= ?").all(dono, clienteId, new Date(agora.getTime() - 2 * DIA_MS).toISOString());
  return linhas.filter((l) => hoje(new Date(l.criada_em), fuso) === hojeLocal).length;
}

// ---------- backoff do MESMO aviso ----------
// Depois de n falhas, espera 2^(n-1) × 2 min antes de tentar de novo. `ultima` = instante da última falha.
export function esperaDoBackoff(n, ultimaIso) {
  if (!n || !ultimaIso) return 0;
  return Date.parse(ultimaIso) + BACKOFF_BASE_MIN * 2 ** (n - 1) * 60_000;
}

// ---------- painel ----------
export function saudeDaEmpresa(db, dono, agora, riscoBanimento) {
  const l = linha(db, dono);
  const dia = estatisticas(db, dono, new Date(agora.getTime() - DIA_MS).toISOString());
  const semana = estatisticas(db, dono, new Date(agora.getTime() - 7 * DIA_MS).toISOString());
  const optOuts = Number(db.prepare('SELECT COUNT(*) n FROM clientes WHERE owner_id = ? AND opt_out_whatsapp = 1 AND excluido_em IS NULL').get(dono).n);
  const rampa = situacaoRampa(db, dono, agora, riscoBanimento);
  return {
    pausa: l.pausado_em ? { em: l.pausado_em, motivo: l.pausa_motivo, taxaFalha: l.pausa_taxa } : null,
    ultimas24h: dia, ultimos7d: semana, optOuts,
    rampa: rampa.ativa ? { nivel: rampa.nivel, limiteDiario: rampa.limite, usadoNas24h: rampa.usado } : null,
    ritmo: { capacidade: BALDE_CAPACIDADE, intervaloFichaSegundos: INTERVALO_FICHA_S },
    disjuntor: { janela: DISJUNTOR.janela, minimo: DISJUNTOR.minimo, limiteFalha: DISJUNTOR.limiteFalha },
  };
}
