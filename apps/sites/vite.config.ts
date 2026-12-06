import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Shared static files (demo salon logo). Production: tenant logos live in R2.
  publicDir: resolve(__dirname, '../../packages/ui/public'),
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/public': 'http://127.0.0.1:8787',
    },
  },
});
