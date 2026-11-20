// Utilitário de teste: lista as rotas REAIS de um app Express 5 (routers montados expõem o prefixo em `rawPath`).
// Percorre a árvore de rotas do Express 5 (routers montados expõem o prefixo em `rawPath`)
export function enumerarRotas(app) {
  const achadas = [];
  const andar = (pilha, prefixo = '') => {
    for (const camada of pilha) {
      if (camada.route) {
        const caminho = (prefixo + camada.route.path).replace(/\/$/, '') || '/';
        for (const metodo of Object.keys(camada.route.methods)) achadas.push(`${metodo.toUpperCase()} ${caminho}`);
      } else if (camada.handle?.stack) {
        andar(camada.handle.stack, prefixo + (camada.rawPath && camada.rawPath !== '/' ? camada.rawPath : ''));
      }
    }
  };
  andar(app.router.stack);
  return achadas;
}

