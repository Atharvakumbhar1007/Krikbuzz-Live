import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const apiPort = Number(process.env.API_PORT ?? process.env.PORT ?? '3000');
const validApiPort = Number.isInteger(apiPort) && apiPort >= 1 && apiPort <= 65535 ? apiPort : 3000;
const devPort = Number(process.env.VITE_DEV_PORT ?? '5173');
const validDevPort = Number.isInteger(devPort) && devPort >= 1 && devPort <= 65535 ? devPort : 5173;

export default defineConfig({
  root: 'client',
  plugins: [
    react(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      devOptions: {
        enabled: false,
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/, /\/[^/?]+\.[^/]+$/],
        cleanupOutdatedCaches: true,
        skipWaiting: false,
        clientsClaim: true,
        runtimeCaching: [],
      },
    }),
  ],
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
