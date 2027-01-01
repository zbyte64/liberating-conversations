/* global document */
/**
 * Two people watching the assembly in real browsers (desktop and phone), for screenshots.
 * They open the run's own invite link, so the scripted host lets them in as watchers: people
 * never count in an assembly, and they never click anything once inside.
 *
 * Per screen (frame, each step visit, the last summary) and per viewport:
 *   app/shots/NNN-<viewport>-<title>-open.png     what a person meets when the screen opens
 *   app/shots/NNN-<viewport>-<title>-worked.png   the last look before the room moved on
 *   app/shots/NNN-<viewport>-<title>-worked.txt   its accessibility tree
 *   app/shots.jsonl                               one row per picture
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844, mobile: true },
};
const SETTLE_MS = 1200;
const POLL_MS = 500;
/** How often the "worked" picture is refreshed while a screen stays open. */
const REFRESH_MS = 5000;

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);

/** Which screen the page shows, read from what the room renders. */
function readScreen(page) {
  return page.evaluate(() => {
    const text = (id) =>
      document.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim();
    if (text('summary-screen') !== undefined) {
      const structure = text('summary-structure') ?? '';
      return { key: `summary|${structure}`, kind: 'summary', structure, title: 'Summary' };
    }
    if (text('frame-panel') !== undefined) {
      return { key: 'frame', kind: 'frame', structure: '', title: 'Frame' };
    }
    if (text('flow-step') !== undefined) {
      return {
        key: `step|${text('flow-step')}`,
        kind: 'step',
        structure: text('flow-structure') ?? '',
        title: text('step-title') ?? text('flow-step'),
        entry: Number(text('structure-index')) - 1,
      };
    }
    return null;
  });
}

/**
 * @param {{ harness: object, runDir: string, invite: string, viewports: string[],
 *   stopped: () => boolean, log: ReturnType<import('./log.mjs').createLog> }} options
 */
export async function watchRoom({ harness, runDir, invite, viewports, stopped, log }) {
  const shotsDir = path.join(runDir, 'app/shots');
  mkdirSync(shotsDir, { recursive: true });
  const rows = path.join(runDir, 'app/shots.jsonl');
  let count = 0;
  // The run writes `endedAt` before its host leaves: later pictures show a closing room.
  const ended = () => {
    if (stopped()) return true;
    try {
      const file = path.join(runDir, 'run.json');
      return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).endedAt !== undefined;
    } catch {
      return false; // Read while it was being written.
    }
  };

  const save = (viewport, screen, moment, look) => {
    count += 1;
    const name = `${String(count).padStart(3, '0')}-${viewport}-${slug(screen.title)}-${moment}`;
    writeFileSync(path.join(shotsDir, `${name}.png`), look.png);
    if (look.tree !== undefined) writeFileSync(path.join(shotsDir, `${name}.txt`), look.tree);
    const { key: _key, ...where } = screen;
    appendFileSync(
      rows,
      `${JSON.stringify({ id: name, file: `app/shots/${name}.png`, viewport, moment, ...where, at: look.at })}\n`,
    );
  };

  async function watcher(viewport, options) {
    const page = await harness.user(viewport, options);
    await page.goto(invite);
    await page.getByTestId('display-name').fill(`On a ${viewport}`);
    await page.getByTestId('start-button').click();
    await page.getByTestId('lobby-wait').waitFor({ state: 'hidden', timeout: 30_000 });
    log.info(`${viewport} watcher is in the room`);

    let screen = null;
    let latest = null;
    let refreshAt = 0;
    const flush = () => {
      if (screen !== null && latest !== null) save(viewport, screen, 'worked', latest);
      latest = null;
    };
    while (!ended()) {
      try {
        const now = await readScreen(page);
        if (now !== null && now.key !== screen?.key) {
          flush();
          screen = now;
          log.debug(`${viewport} sees ${now.key}`);
          await sleep(SETTLE_MS);
          const png = await page.screenshot();
          const still = await readScreen(page);
          // A screen that passed by during the settle (a summary between two structures) has
          // no picture of its own; the next turn of the loop handles the screen after it.
          if (still?.key !== screen.key) {
            screen = null;
            continue;
          }
          if (ended()) break;
          save(viewport, screen, 'open', { png, at: new Date().toISOString() });
          refreshAt = Date.now() + REFRESH_MS;
        } else if (now !== null && Date.now() >= refreshAt) {
          const at = new Date().toISOString();
          const png = await page.screenshot();
          const tree = (await page.locator('body').ariaSnapshot()).slice(0, 12_000);
          const still = await readScreen(page);
          if (still?.key === screen.key && !ended()) latest = { png, tree, at };
          refreshAt = Date.now() + REFRESH_MS;
        }
      } catch (error) {
        if (ended()) break;
        log.warn(`${viewport} watcher: ${String(error.message ?? error).split('\n')[0]}`);
        await sleep(2000);
      }
      await sleep(POLL_MS);
    }
    flush();
  }

  const results = await Promise.allSettled(
    viewports.map((viewport) => watcher(viewport, VIEWPORTS[viewport])),
  );
  for (const result of results) {
    if (result.status === 'rejected') log.warn(`a watcher failed: ${String(result.reason)}`);
  }
  return count;
}
