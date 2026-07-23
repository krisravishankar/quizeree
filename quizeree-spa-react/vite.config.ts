import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local dev proxy target for the Node API (the local functions dev server,
// e.g. `vercel dev`, which listens on :3000 by default). Overridable via the
// VITE_API_PROXY_TARGET env var. No hostnames are hardcoded beyond localhost.
const proxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000';

// The Vite dev server port. Defaults to 5173 (Vite's default) rather than
// 3000 so it does not collide with the functions dev server it proxies to.
// Overridable via VITE_DEV_PORT.
const devPort = Number(process.env.VITE_DEV_PORT) || 5173;

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'build',
  },
  server: {
    port: devPort,
    open: true,
    // Forward same-origin /api requests to the local functions dev server so
    // the app can use a relative `/api/` base in both dev and production.
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
});
