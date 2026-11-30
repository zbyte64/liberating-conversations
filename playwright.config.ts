import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the production build served by the Cloudflare adapter
 * (workerd via `vite preview`), not the dev server, so what CI exercises is what ships.
 *
 * Set `PLAYWRIGHT_BASE_URL` to test an already-running instance (e.g. a preview deploy).
 */
const PORT = Number(process.env['E2E_PORT'] ?? 4173);
const SIGNALING_PORT = Number(process.env['E2E_SIGNALING_PORT'] ?? 8788);
const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 2 : undefined,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Two servers, both local: the app (the built Worker served by Vite preview, which the
  // Cloudflare adapter wires to workerd) and the signaling Worker (real workerd through
  // `wrangler dev`). `PUBLIC_ORIGIN` is the app's own origin, so the app builds its
  // signaling URL against the second server without any hostname in the code.
  webServer: process.env['PLAYWRIGHT_BASE_URL']
    ? undefined
    : [
        {
          command: `node scripts/wrangler.mjs dev --config workers/signaling/wrangler.toml --port ${SIGNALING_PORT} --ip 127.0.0.1 --var PUBLIC_ORIGIN:${baseURL}`,
          cwd: process.cwd(),
          url: `http://127.0.0.1:${SIGNALING_PORT}/health`,
          reuseExistingServer: !process.env['CI'],
          timeout: 120_000,
          stdout: 'ignore',
          stderr: 'pipe',
        },
        {
          command: `pnpm run e2e:serve -- --port ${PORT}`,
          cwd: process.cwd(),
          url: baseURL,
          reuseExistingServer: !process.env['CI'],
          timeout: 180_000,
          env: {
            XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp',
            PUBLIC_ORIGIN: baseURL,
          },
        },
      ],
});
