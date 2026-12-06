import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Multi-page static build with relative paths, so it can be hosted anywhere as plain files.
export default defineConfig({
  base: './',
  plugins: [react()],
  publicDir: resolve(__dirname, '../../packages/ui/public'),
  build: {
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
        booking: resolve(__dirname, 'booking.html'),
      },
    },
  },
});
