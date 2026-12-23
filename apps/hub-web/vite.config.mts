/// <reference types='vitest' />
import type { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { alphaTab } from '@coderline/alphatab-vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

/**
 * The hub serves this bundle itself in production, so every route the API
 * owns has to reach Fastify in development too — otherwise the dev server
 * answers `/auth/login` with index.html and the session cookie is never set.
 */
const API_PREFIXES = [
  '/auth',
  '/git',
  '/health',
  '/invites',
  '/bands',
  '/songs/',
  '/scores',
  '/companion/',
];
const API_ORIGIN = process.env.HUB_API_ORIGIN ?? 'http://localhost:3000';

/**
 * `/songs/<id>` and `/scores/<id>` are pages this dev server has to serve
 * itself, inside prefixes that are otherwise the API's. Proxying them sends
 * the browser the hub's built index.html, which points at asset hashes the dev
 * server does not have — a blank screen and a 404.
 *
 * The same split the hub makes in `app/plugins/web.ts`. Keep the two in step.
 */
const PAGE = /^\/(scores|songs)\/[^/?]+(\?|$)/;

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/hub-web',
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
    // Workspace packages publish their TypeScript sources under this
    // condition, the same one tsconfig.base.json resolves types through.
    // Without it @orphee/ui resolves to a dist nothing in dev rebuilds.
    conditions: ['@orphee/source', ...defaultClientConditions],
  },
  server: {
    port: 4220,
    host: 'localhost',
    proxy: Object.fromEntries(
      API_PREFIXES.map((prefix) => [
        prefix,
        {
          target: API_ORIGIN,
          changeOrigin: false,
          bypass: (req: IncomingMessage) =>
            req.method === 'GET' && PAGE.test(req.url ?? '') ? req.url : undefined,
        },
      ])
    ),
  },
  preview: {
    port: 4220,
    host: 'localhost',
  },
  // alphaTab ships its own worker, worklet, music font and soundfont; the
  // plugin emits them and rewrites the paths. The same one the companion
  // uses, so the web player and the desktop one render from identical assets.
  plugins: [react(), tailwindcss(), alphaTab()],
  // esbuild pre-bundling would rewrite alphaTab's import.meta.url references
  // before the plugin gets to see its worker and worklet entry points.
  optimizeDeps: {
    exclude: ['@coderline/alphatab'],
  },
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
  define: {
    'import.meta.vitest': undefined,
  },
  test: {
    name: 'hub-web',
    watch: false,
    globals: true,
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    includeSource: ['src/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: './test-output/vitest/coverage',
      provider: 'v8' as const,
    },
  },
}));
