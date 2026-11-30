import { test, type Page } from '@playwright/test';

/**
 * Browser-test observability for the room.
 *
 * The app keeps a bounded trace of what it did (`apps/web/src/lib/diagnostics.ts`) and
 * exposes it as `window.__libcon`. A multi-context test that fails on a role line is usually
 * failing on something three handlers away — who won an election, which socket the page
 * followed, whether the claim reached the host — and the DOM cannot say. Console lines are
 * not enough: they are unbounded, and a page that has been closed (the whole point of the
 * host-loss tests) stops delivering them.
 *
 * So a spec calls `traceOnFailure()` once, `watch(page)` for every page it opens, and
 * `captureTraces()` in its `finally` *before* closing contexts (a closed page has no trace to
 * read).
 */

declare global {
  interface Window {
    /** The app's bounded trace (see `apps/web/src/lib/diagnostics.ts`). */
    __libcon?: { text(limit?: number): string };
  }
}

const watched: Page[] = [];

/** Register a page whose trace a failing test should attach. */
export function watch(page: Page): Page {
  watched.push(page);
  return page;
}

/** The last trace lines of one page, or why they could not be read. */
export async function traceOf(page: Page, limit = 60): Promise<string> {
  try {
    const text = await page.evaluate((lines) => window.__libcon?.text(lines) ?? '', limit);
    return text === '' ? '(trace empty)' : text;
  } catch (error) {
    return `(trace unavailable: ${error instanceof Error ? error.message.split('\n')[0] : String(error)})`;
  }
}

/** Print and attach every watched page's trace that can still be read. */
export async function captureTraces(): Promise<void> {
  const info = test.info();
  // Only a failing test wants its trace: a passing run stays quiet.
  if (info.errors.length === 0) return;
  for (const [index, page] of watched.entries()) {
    const text = await traceOf(page);
    // A closed page (the host this test killed) has nothing to read, and that is expected.
    if (text.startsWith('(trace unavailable')) continue;
    // The attachment survives in a report; the printed copy is what a terminal run shows.
    console.log(`\n--- trace page ${index} ---\n${text}\n--- end trace page ${index} ---\n`);
    await info.attach(`trace-page-${index}.log`, { body: text, contentType: 'text/plain' });
  }
}

/** Reset the registry per test, and attach what a failing test left open. */
export function traceOnFailure(): void {
  test.beforeEach(() => {
    watched.length = 0;
  });
  // Playwright requires the fixtures parameter to be destructured, even when it is not used.
  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    await captureTraces();
  });
}
