import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The rune modules (`.svelte.ts`, e.g. the room controller) need the Svelte compiler;
  // tests render from plain data and never mount a component.
  plugins: [svelte()],
  test: {
    // `test/` holds the suite; a test that pins one module may sit next to it in `src/`.
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
