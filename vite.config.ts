import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? '3000');
const validApiPort = Number.isInteger(apiPort) && apiPort >= 1 && apiPort <= 65535 ? apiPort : 3000;
const devPort = Number(process.env.VITE_DEV_PORT ?? '5173');
const validDevPort = Number.isInteger(devPort) && devPort >= 1 && devPort <= 65535 ? devPort : 5173;

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: validDevPort,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${validApiPort}`,
        changeOrigin: false,
      },
      '/ws': {
        target: `ws://127.0.0.1:${validApiPort}`,
        ws: true,
      },
    },
  },
});
