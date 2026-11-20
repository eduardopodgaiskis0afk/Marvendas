import readline from 'node:readline';

// Perguntas no terminal. Segredos NUNCA entram por argumento de linha de comando nem por variável de ambiente
// (ficariam no histórico do shell e na lista de processos): só digitados, sem eco.

export function exigirTerminal() {
  if (!process.stdin.isTTY) {
    console.error('Este comando precisa de um terminal interativo (os segredos são digitados sem eco, nunca por argumento).');
    process.exit(1);
  }
}

export function perguntar(texto) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => rl.question(texto, (r) => { rl.close(); ok(r); }));
}

// Lê uma linha sem mostrar o que é digitado.
export function perguntarOculto(texto) {
  return new Promise((ok, falhar) => {
    process.stdout.write(texto);
    const entrada = process.stdin;
    entrada.setRawMode(true);
    entrada.resume();
    entrada.setEncoding('utf8');
    let valor = '';
    const fim = () => { entrada.setRawMode(false); entrada.pause(); entrada.removeListener('data', aoDigitar); process.stdout.write('\n'); };
    function aoDigitar(trecho) {
      for (const c of trecho) {
        if (c === '\r' || c === '\n') { fim(); return ok(valor); }
        if (c === '\u0003') { fim(); return falhar(new Error('Cancelado.')); } // Ctrl+C
        if (c === '\u007f' || c === '\b') { valor = valor.slice(0, -1); continue; }
        if (c >= ' ') valor += c;
      }
    }
    entrada.on('data', aoDigitar);
  });
}
