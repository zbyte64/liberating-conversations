import { defineConfig } from '@playwright/test';

import base from './playwright.config';

/**
 * `pnpm fuzz`: the random LS-string runs in `e2e/fuzz/random.spec.ts`, against the same server
 * as the e2e suite. See that file for the knobs.
 *
 * The seed is fixed here, in the runner, before any worker starts: workers inherit it, so they
 * all list the same `fuzz seed N` tests.
 */
process.env['FUZZ_SEED'] ||= String(Math.floor(Math.random() * 4_294_967_296));

export default defineConfig({
  ...base,
  testDir: './e2e/fuzz',
  testMatch: 'random.spec.ts',
  testIgnore: [],
  // A failure is a finding to read, not a flake to retry.
  retries: 0,
  reporter: [['list']],
  use: { ...base.use, trace: 'retain-on-failure', screenshot: 'off' },
});
