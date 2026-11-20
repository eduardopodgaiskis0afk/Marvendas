import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // O front chama /api/... na mesma origem; o Vite encaminha para o servidor.
    // Assim o cookie de sessão é de mesma origem (sem CORS) e igual ao de produção.
    // O Super ADM roda em OUTRO processo (porta 3002): /api/adm vai para ele, o resto para a api-app. A ordem importa.
    proxy: { '/api/adm': 'http://localhost:3002', '/api': 'http://localhost:3001' },
  },
})
