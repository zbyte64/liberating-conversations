import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the production build in real workerd, not the dev server, so
 * what CI exercises is what ships.
 *
 * **One server, one origin.** `pnpm run e2e:serve` builds the app and starts
 * `scripts/test-server.mjs`, which runs `wrangler dev` with an entry that (a) serves the
 * built app and (b) hands `/room/:roomId` to the signaling Worker's Room Durable Object
 * through a Durable Object binding — the deployed shape of the room path, with the room's
 * real code. The browser opens `ws://<origin>/room/<id>` on the app's own origin.
 *
 * (`vite preview` cannot serve this: it is SvelteKit's Node preview middleware, which
 * answers before any Worker entry, and a Worker cannot forward a WebSocket upgrade to
 * another local process. `docs/adr/0025-same-origin-signaling-and-local-origins.md` has the
 * details and the probe results.)
 *
 * Set `PLAYWRIGHT_BASE_URL` to test an already-running instance (e.g. a preview deploy).
 */
const PORT = Number(process.env['E2E_PORT'] ?? 4173);
const HOST = process.env['E2E_HOST'] ?? 'localhost';
const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? `http://${HOST}:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  // Random by design: run with `pnpm fuzz`. Pinned fuzz cases (`e2e/fuzz/cases.spec.ts`) stay in.
  // The gallery spec needs the dev server (`playwright.gallery.config.ts`, `pnpm e2e:gallery`).
  // Vitest files (`*.test.ts`, e.g. the fuzz probe helpers) are not Playwright specs.
  testIgnore: ['**/fuzz/random.spec.ts', '**/gallery.spec.ts', '**/*.test.ts'],
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 2 : undefined,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    // The suite can also point at a `--https` instance (PLAYWRIGHT_BASE_URL=https://…), whose
    // certificate is self-signed. On the default HTTP run this changes nothing.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Functional runs are deterministic: no glides (ADR 0032). Motion tests opt in per context.
    reducedMotion: 'reduce',
  },
  // Chromium runs the whole suite. Firefox and WebKit only run the board sandbox acceptance
  // spec (ADR 0040 §4): every engine must refuse scripts and external loads in a board frame.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'firefox',
      testMatch: 'board-sandbox.spec.ts',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testMatch: 'board-sandbox.spec.ts',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: process.env['PLAYWRIGHT_BASE_URL']
    ? undefined
    : [
        {
          command: `pnpm run e2e:serve`,
          cwd: process.cwd(),
          url: baseURL,
          reuseExistingServer: !process.env['CI'],
          timeout: 240_000,
          env: {
            XDG_CONFIG_HOME: process.env['XDG_CONFIG_HOME'] ?? '/tmp',
            // The instance's own origin: invite links and the room URL both use it.
            PUBLIC_ORIGIN: baseURL,
            CLOUDFLARE_ROOT: process.cwd(),
          },
        },
      ],
});
