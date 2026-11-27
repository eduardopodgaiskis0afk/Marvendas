import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // O front chama /api/... na mesma origem; o Vite encaminha para o servidor.
    // Assim o cookie de sessão é de mesma origem (sem CORS) e igual ao de produção.
    // O Super ADM roda em OUTRO processo (porta 3002): /api/adm vai para ele, o resto para a api-app. A ordem importa.
    // 127.0.0.1 (e não "localhost"): a api escuta só no IPv4 de loopback com `npm run iniciar`, e "localhost" pode resolver para ::1
    proxy: { '/api/adm': 'http://127.0.0.1:3002', '/api': 'http://127.0.0.1:3001' },
  },
})
