import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // O front chama /api/... na mesma origem; o Vite encaminha para o servidor.
    // Assim o cookie de sessão é de mesma origem (sem CORS) e igual ao de produção.
    proxy: { '/api': 'http://localhost:3001' },
  },
})
