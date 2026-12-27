import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The app's own root, also when the workspace runs this project from the repository root:
  // the Svelte plugin bundles the Svelte component libraries it finds in this package's
  // dependencies (`@lucide/svelte`), which Node cannot load as `.svelte` files.
  root: import.meta.dirname,
  // The rune modules (`.svelte.ts`, e.g. the room controller) need the Svelte compiler;
  // tests render from plain data and never mount a component.
  plugins: [svelte()],
  test: {
    // `test/` holds the suite; a test that pins one module may sit next to it in `src/`.
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
