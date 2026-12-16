/**
 * The downloadable bridge: `/agent/libcon-bridge.mjs` (the single-file Node bundle of
 * `packages/mcp-bridge/src/cli.ts`, so an LLM agent can download and run it outside this repo).
 *
 * - `vite dev`: a middleware compiles the bundle from source on each request (fresh after edits).
 * - `vite build`: emitted as a client asset only (never the SSR build), so the Cloudflare
 *   static-assets directory serves it unchanged in production.
 *
 * `werift` stays external on purpose: its dynamic import fails in a standalone download and
 * the bridge already catches that and continues on the relay. The `createRequire` banner gives
 * any bundled CommonJS dependency a real `require` in the ESM output.
 */
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import type { Plugin } from 'vite';

/** The bridge CLI source, resolved from this file at `apps/web/`. */
const ENTRY = fileURLToPath(new URL('../../packages/mcp-bridge/src/cli.ts', import.meta.url));
const BRIDGE_URL_PATH = '/agent/libcon-bridge.mjs';
const BRIDGE_FILE_NAME = 'agent/libcon-bridge.mjs';
const CJS_BANNER =
  "import { createRequire as __libconRequire } from 'node:module'; const require = __libconRequire(import.meta.url);";

/** Bundle the CLI into one standalone Node 22 ESM script. */
async function bundleBridge(): Promise<string> {
  const result = await build({
    entryPoints: [ENTRY],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    external: ['werift'],
    logLevel: 'silent',
    banner: { js: CJS_BANNER },
  });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error('libcon-bridge bundle produced no output');
  return output.text;
}

/** The Vite plugin: dev middleware plus a client-build asset emission. */
export function agentBridgePlugin(): Plugin {
  return {
    name: 'libcon-agent-bridge',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (pathname !== BRIDGE_URL_PATH) {
          next();
          return;
        }
        void bundleBridge().then(
          (source) => {
            response.statusCode = 200;
            response.setHeader('content-type', 'text/javascript; charset=utf-8');
            response.setHeader('cache-control', 'no-store');
            response.end(source);
          },
          (error: unknown) => {
            response.statusCode = 500;
            response.setHeader('content-type', 'text/plain; charset=utf-8');
            response.end(`bridge bundle failed: ${(error as Error).message}`);
          },
        );
      });
    },
    async generateBundle() {
      // Only the client environment's assets are copied into the static output; the SSR
      // build must not carry a Node script.
      if (this.environment.name !== 'client') return;
      const source = await bundleBridge();
      this.emitFile({ type: 'asset', fileName: BRIDGE_FILE_NAME, source });
    },
  };
}
