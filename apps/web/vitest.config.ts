import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `test/` holds the suite; a test that pins one module may sit next to it in `src/`.
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
