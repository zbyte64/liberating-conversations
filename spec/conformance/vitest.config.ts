import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The harnesses in `agent/` are plain Node scripts; only their guard is a unit test.
    include: ['agent/**/*.test.ts'],
    environment: 'node',
  },
});
