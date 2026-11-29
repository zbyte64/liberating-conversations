import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the production build served by the Cloudflare adapter
 * (workerd via `vite preview`), not the dev server, so what CI exercises is what ships.
 *
 * Set `PLAYWRIGHT_BASE_URL` to test an already-running instance (e.g. a preview deploy).
 */
const PORT = Number(process.env['E2E_PORT'] ?? 4173);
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
  webServer: process.env['PLAYWRIGHT_BASE_URL']
    ? undefined
    : {
        // Build first, then serve the built Worker locally (Cloudflare adapter output).
        // Build the app, then serve the built Worker through Vite's preview server, which
        // the Cloudflare adapter wires to Wrangler/workerd (routes and SSR included).
        command: `pnpm run e2e:serve`,
        cwd: process.cwd(),
        url: baseURL,
        reuseExistingServer: !process.env['CI'],
        timeout: 180_000,
        env: { XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp' },
      },
});
