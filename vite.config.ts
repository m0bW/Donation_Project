import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const shim = (name: string) => fileURLToPath(new URL(`./src/demo/shims/${name}.ts`, import.meta.url));

/**
 * The hosted demo runs local-server/ inside the browser (src/demo/server.ts), so Express and the few Node
 * modules it uses become small stand-ins. Tests and `npm run dev:api` keep the real ones.
 */
const browserServer = [
  { find: /^express$/, replacement: shim('express') },
  { find: /^cors$/, replacement: shim('none') },
  { find: /^node:crypto$/, replacement: shim('crypto') },
  { find: /^node:(fs|path|url)$/, replacement: shim('node') },
  { find: /^@cedar-policy\/cedar-wasm\/nodejs$/, replacement: '@cedar-policy/cedar-wasm/web' },
  { find: /^.*\/shared\/server\/aws(Ai|Routes|Tracking)$/, replacement: shim('none') },
];

// The same setting the local API reads (local-server/env.ts), so changing it in .env moves both.
const apiPort = loadEnv('development', process.cwd(), 'LOCAL_API_PORT').LOCAL_API_PORT || '8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: process.env.VITEST ? [] : browserServer },
  define: process.env.VITEST ? {} : { 'process.env.LOCAL_SESSION_SECRET': 'globalThis.demoSecret' },
  build: {
    rollupOptions: {
      output: {
        // Some hosts serve .mjs with a type browsers refuse to run, so the map worker is published as .js.
        // Hosting answers unknown file types with index.html, so the demo's rules engine (.wasm) goes out as .txt.
        // src/demo/server.ts reads its bytes, so the name doesn't matter.
        assetFileNames: (asset) => {
          const is = (ext: string) => asset.names.some((n) => n.endsWith(ext));
          return `assets/[name]-[hash]${is('.mjs') ? '.js' : is('.wasm') ? '.txt' : '[extname]'}`;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
