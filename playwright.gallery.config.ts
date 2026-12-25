import { defineConfig, devices } from '@playwright/test';

/**
 * The design review gallery is dev-only: `/gallery` answers 404 in the production build that
 * `playwright.config.ts` serves. Run its spec against the Vite dev server with:
 *
 *   pnpm e2e:gallery
 *   pnpm exec playwright test --config playwright.gallery.config.ts
 *
 * The default e2e config ignores `gallery.spec.ts` so the production suite stays a
 * production-build check. The dev server's fixed port (5173, `dev:web`) is used as-is.
 */
const PORT = 5173;
const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: 'gallery.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env['PLAYWRIGHT_BASE_URL']
    ? undefined
    : [
        {
          command: 'pnpm run dev:web',
          cwd: process.cwd(),
          url: baseURL,
          reuseExistingServer: !process.env['CI'],
          timeout: 120_000,
        },
      ],
});
