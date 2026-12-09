/**
 * @file Vite build and dev-server configuration for KumaNode web UI.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5176,
    proxy: {
      '/api': 'http://127.0.0.1:4886',
      '/events': 'http://127.0.0.1:4886',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
