import { defineConfig } from 'vitest/config';

// One Vitest project per workspace package. `pnpm test` runs them all once
// (no watch mode); Playwright owns the e2e suite in `e2e/`.
export default defineConfig({
  test: {
    projects: [
      'packages/protocol',
      'packages/engine',
      'packages/agent-peer',
      'packages/structures',
      'packages/examples',
      'packages/transport',
      'packages/mcp-bridge',
      'apps/web',
      'workers/signaling',
      'spec/conformance',
      // Pure fuzz probe helpers (geometry/colour) are unit-tested without Playwright.
      'e2e/fuzz',
    ],
    reporters: process.env['CI'] ? ['default', 'github-actions'] : ['default'],
  },
});
