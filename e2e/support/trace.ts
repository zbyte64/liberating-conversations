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
 * `captureTraces()` in its `finally` *before* closing contexts. A closed page has no trace to
 * read, so the capture is the last moment it exists; the report waits for the runner to say
 * the test failed.
 */

declare global {
  interface Window {
    /** The app's bounded trace (see `apps/web/src/lib/diagnostics.ts`). */
    __libcon?: { text(limit?: number): string };
  }
}

const watched: Page[] = [];
/** What the test captured from its pages before they closed, one block per page. */
let captured: string[] = [];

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

/**
 * Read every watched page's trace now (the test's `finally`, before its contexts close).
 *
 * Cheap enough to always run: a page's trace is a few kilobytes, and the read is one
 * `evaluate`. Whether anything is *reported* is decided later, from the test's status.
 */
export async function captureTraces(): Promise<void> {
  captured = [];
  for (const [index, page] of watched.entries()) {
    const text = await traceOf(page);
    captured.push(`--- trace page ${index} ---\n${text}`);
  }
}

/** Reset the registry per test; on failure, print and attach what it captured. */
export function traceOnFailure(): void {
  test.beforeEach(() => {
    watched.length = 0;
    captured = [];
  });
  // Playwright requires the fixtures parameter to be destructured, even when it is not used.
  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    // A test that left its pages open (no `finally`) still gets a trace.
    if (captured.length === 0) await captureTraces();
    for (const [index, block] of captured.entries()) {
      // The attachment survives in a report; the printed copy is what a terminal run shows.
      console.log(`\n${block}\n`);
      await testInfo.attach(`trace-page-${index}.log`, {
        body: block,
        contentType: 'text/plain',
      });
    }
  });
}
