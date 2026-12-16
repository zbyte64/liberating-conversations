import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import { agentBridgePlugin } from './agent-bridge-plugin.ts';

export default defineConfig({
  plugins: [
    tailwindcss(),
    agentBridgePlugin(),
    // SvelteKit 3 takes its config here instead of svelte.config.js.
    sveltekit({
      // Cloudflare output in `.svelte-kit/cloudflare`; see wrangler.toml.
      adapter: adapter(),
    }),
  ],
  // PUBLIC_ORIGIN is read per request from the Workers bindings (src/hooks.server.ts),
  // never inlined at build time, so one build works on any domain.
});
