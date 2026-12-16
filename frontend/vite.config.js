import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// O proxy evita CORS no desenvolvimento: tudo que começa com /api é
// encaminhado para o back-end Express (localhost:3000).
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Permite importar a partir de src/ usando "@/...".
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: {
      '/gerador-bm': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
