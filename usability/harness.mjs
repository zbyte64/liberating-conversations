/**
 * Browser harness for the agent usability review (`pnpm usability`, see `usability/run.mjs`).
 *
 * A tester agent imports this module from its eval tool and drives one headless Chromium in
 * which every simulated person gets an isolated browser context (own storage, so own
 * identity). Screenshots, findings and console errors land in the scenario's run directory:
 *
 *   <dir>/shots/NNN-<person>-<label>.png   viewport (or full-page) screenshots
 *   <dir>/shots.jsonl                       one row per screenshot: person, label, note, url
 *   <dir>/findings.jsonl                    one row per logged finding
 *   <dir>/console.json                      console errors/warnings and page errors, on close
 *
 * Chromium comes from the repo's Playwright install under `.cache/` (the same one
 * `pnpm test:e2e` prepares), with its downloaded system libraries on `LD_LIBRARY_PATH`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Environment Playwright's Chromium needs on this machine (browsers and libs in `.cache/`). */
export function playwrightEnv(base = process.env) {
  const libs = ['usr/lib/x86_64-linux-gnu', 'lib/x86_64-linux-gnu'].map((dir) =>
    path.join(ROOT, '.cache/pw-libs', dir),
  );
  return {
    ...base,
    PLAYWRIGHT_BROWSERS_PATH:
      base['PLAYWRIGHT_BROWSERS_PATH'] ?? path.join(ROOT, '.cache/ms-playwright'),
    LD_LIBRARY_PATH: [...libs, base['LD_LIBRARY_PATH']].filter(Boolean).join(':'),
  };
}

/** Launches the harness's Chromium; `env` must be set before Playwright resolves browsers. */
export async function launchChromium() {
  const env = playwrightEnv();
  process.env['PLAYWRIGHT_BROWSERS_PATH'] = env.PLAYWRIGHT_BROWSERS_PATH;
  const { chromium } = createRequire(path.join(ROOT, 'package.json'))('@playwright/test');
  return chromium.launch({ env });
}

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

/**
 * Starts a tester's session.
 * @param {{ agent: string, dir: string, base: string }} options scenario id, run directory
 *   for its artefacts, and the app's origin.
 */
export async function start({ agent, dir, base }) {
  mkdirSync(path.join(dir, 'shots'), { recursive: true });
  const browser = await launchChromium();
  const pages = {};
  const errors = [];
  let shots = 0;

  return {
    dir,
    base,
    pages,

    /** A new person with their own browser context; returns their Playwright Page. */
    async user(
      name,
      { width = 1280, height = 800, mobile = false, reducedMotion = 'no-preference' } = {},
    ) {
      const context = await browser.newContext({
        baseURL: base,
        viewport: { width, height },
        isMobile: mobile,
        hasTouch: mobile,
        deviceScaleFactor: mobile ? 2 : 1,
        reducedMotion,
        permissions: ['clipboard-read', 'clipboard-write'],
        // `--base` may be the Docker instance, which serves a self-signed certificate.
        ignoreHTTPSErrors: true,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') {
          errors.push({
            user: name,
            type: message.type(),
            text: message.text().slice(0, 500),
            url: page.url(),
          });
        }
      });
      // Room connectivity: a dropped socket is evidence the tester can only infer from the page.
      page.on('websocket', (socket) => {
        const record = (type, text) =>
          errors.push({
            user: name,
            type,
            text: `${socket.url().split('#')[0]} ${text}`,
            url: page.url(),
          });
        socket.on('socketerror', (error) => record('websocket-error', String(error)));
        socket.on('close', () => record('websocket-close', 'closed'));
      });
      page.on('pageerror', (error) =>
        errors.push({
          user: name,
          type: 'pageerror',
          text: String(error).slice(0, 500),
          stack: error.stack?.slice(0, 2000),
          url: page.url(),
        }),
      );
      pages[name] = page;
      return page;
    },

    /** Saves a viewport screenshot (or the full page) and returns its absolute path. */
    async shot(page, label, note = '', { fullPage = false } = {}) {
      shots += 1;
      const user = Object.keys(pages).find((name) => pages[name] === page) ?? 'page';
      const file = path.join(
        dir,
        'shots',
        `${String(shots).padStart(3, '0')}-${slug(user)}-${slug(label)}.png`,
      );
      await page.screenshot({ path: file, fullPage });
      appendFileSync(
        path.join(dir, 'shots.jsonl'),
        JSON.stringify({ file, user, label, note, url: page.url(), at: new Date().toISOString() }) +
          '\n',
      );
      return file;
    },

    /** The accessibility tree of what this person sees, as text. */
    async see(page, selector = 'body') {
      const tree = await page.locator(selector).ariaSnapshot();
      return tree.length > 12000 ? `${tree.slice(0, 12000)}\n…(truncated)` : tree;
    },

    /**
     * Logs one finding. `type`: bug | friction | a11y | visual | copy | praise;
     * `severity`: blocker | major | minor | cosmetic.
     */
    finding(finding) {
      const row = { agent, at: new Date().toISOString(), ...finding };
      appendFileSync(path.join(dir, 'findings.jsonl'), JSON.stringify(row) + '\n');
      return row;
    },

    /** Console errors/warnings and uncaught page errors collected so far. */
    errors() {
      return errors.slice();
    },

    async close() {
      writeFileSync(path.join(dir, 'console.json'), JSON.stringify(errors, null, 2));
      await browser.close();
    },
  };
}
