import http from 'node:http';

// EVOLUTION FALSO — SÓ PARA OS TESTES AUTOMATIZADOS (nunca faz parte do produto nem tem atalho para rodar). Não é o Evolution real.
// Serve para os testes exercitarem o provedor real contra o mesmo protocolo das rotas que o sistema usa (Evolution API v2). O "QR" é
// uma imagem que diz TESTE e NÃO é escaneável; a "leitura" é feita pelo próprio teste. Escuta só em loopback.
const IMAGEM_QR = (() => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" fill="#fff"/>'
    + '<rect x="16" y="16" width="64" height="64" fill="none" stroke="#000" stroke-width="10"/><rect x="176" y="16" width="64" height="64" fill="none" stroke="#000" stroke-width="10"/>'
    + '<rect x="16" y="176" width="64" height="64" fill="none" stroke="#000" stroke-width="10"/><rect x="36" y="36" width="24" height="24"/><rect x="196" y="36" width="24" height="24"/><rect x="36" y="196" width="24" height="24"/>'
    + '<text x="128" y="132" font-family="sans-serif" font-size="22" font-weight="700" text-anchor="middle" fill="#b91c1c">QR DE TESTE</text>'
    + '<text x="128" y="158" font-family="sans-serif" font-size="13" text-anchor="middle" fill="#000">não escaneável</text></svg>';
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
})();

export function criarEvolutionTeste({ chave = 'chave-teste-local', chaveGlobal = null, instancia = 'minha_instancia', autoConectarMs = 8000, escrever = () => {}, http: cliente = fetch } = {}) {
  const estado = { state: 'close', webhook: null, enviadas: [], timer: null };

  const conectar = () => { clearTimeout(estado.timer); estado.state = 'open'; escrever('WhatsApp de teste CONECTADO (simulado).'); };
  const cair = async () => {
    clearTimeout(estado.timer);
    estado.state = 'close';
    escrever('WhatsApp de teste DESCONECTADO (simulado).');
    if (estado.webhook) {
      try { await cliente(estado.webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'connection.update', instance: instancia, data: { state: 'close' } }) }); } catch { /* o sistema pode estar fora do ar */ }
    }
  };

  const tratar = (req, res) => {
    let t = '';
    req.on('data', (d) => { t += d; });
    req.on('end', async () => {
      const json = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const caminho = req.url.split('?')[0];
      // controles de teste (sem chave): conectar / derrubar à mão
      if (caminho === '/_teste/conectar') { conectar(); return json(200, { state: estado.state }); }
      if (caminho === '/_teste/queda') { await cair(); return json(200, { state: estado.state }); }
      if (caminho === '/_teste/estado') return json(200, { state: estado.state, enviadas: estado.enviadas.length });

      // GET /instance/fetchInstances: só com a chave GLOBAL (como o guard da Evolution v2 com uma chave que não é de instância)
      if (caminho === '/instance/fetchInstances') {
        if (!chaveGlobal || req.headers.apikey !== chaveGlobal) return json(401, { status: 401, error: 'Unauthorized' });
        return json(200, [{ name: instancia, connectionStatus: estado.state, token: 'NAO-DEVE-SER-GUARDADO' }]);
      }
      if (req.headers.apikey !== chave) return json(401, { status: 401, error: 'Unauthorized' });
      if (!caminho.endsWith(`/${instancia}`)) return json(404, { status: 404, error: 'instance not found' });
      let corpo;
      try { corpo = t ? JSON.parse(t) : null; } catch { return json(400, { error: 'JSON inválido' }); }

      if (caminho.startsWith('/instance/connect/')) {
        if (estado.state === 'open') return json(200, { count: 0 }); // já conectado: não há QR (como no Evolution real)
        clearTimeout(estado.timer);
        if (autoConectarMs > 0) estado.timer = setTimeout(conectar, autoConectarMs);
        escrever(autoConectarMs > 0 ? `QR de teste gerado: conecta sozinho em ${Math.round(autoConectarMs / 1000)} s.` : 'QR de teste gerado: abra /_teste/conectar para "ler".');
        return json(200, { base64: IMAGEM_QR, code: 'TESTE-NAO-ESCANEAVEL', count: 1 });
      }
      if (caminho.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: instancia, state: estado.state } });
      if (caminho.startsWith('/instance/logout/')) { clearTimeout(estado.timer); estado.state = 'close'; return json(200, { status: 'SUCCESS' }); }
      if (caminho.startsWith('/webhook/set/')) { estado.webhook = corpo?.webhook?.url ?? null; return json(201, { webhook: { enabled: true } }); }
      if (caminho.startsWith('/message/sendText/') || caminho.startsWith('/message/sendMedia/')) {
        if (estado.state !== 'open') return json(400, { error: 'WhatsApp de teste não está conectado' });
        estado.enviadas.push({ para: corpo?.number });
        escrever(`Mensagem de teste (NÃO enviada a ninguém) para ${corpo?.number}: ${String(corpo?.text ?? corpo?.caption ?? '').slice(0, 200)}`);
        return json(201, { key: { id: `TESTE${estado.enviadas.length}`, remoteJid: `${corpo?.number}@s.whatsapp.net`, fromMe: true }, status: 'PENDING' });
      }
      return json(404, {});
    });
  };
  // "localhost" pode resolver para IPv4 (127.0.0.1) ou IPv6 (::1) conforme a máquina: escuta nos DOIS, só em loopback (nunca na rede).
  const servidores = [http.createServer(tratar), http.createServer(tratar)];

  return {
    estado,
    conectar,
    cair,
    iniciar: (porta = 8080) => new Promise((ok, falha) => {
      servidores[0].once('error', falha);
      servidores[0].listen(porta, '127.0.0.1', () => {
        const p = servidores[0].address().port;
        servidores[1].once('error', () => ok(p)); // sem IPv6 na máquina: segue só com IPv4
        servidores[1].listen(p, '::1', () => ok(p));
      });
    }),
    parar: () => Promise.all(servidores.map((v) => new Promise((ok) => { clearTimeout(estado.timer); v.closeAllConnections?.(); if (!v.listening) return ok(); return v.close(ok); }))),
  };
}
