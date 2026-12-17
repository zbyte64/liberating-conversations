import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { closeSheet, consoleClick, finishStructure, openSheet } from './helpers';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { captureTraces, traceOnFailure, watch } from './support/trace';

/**
 * Outputs and local history in the browser (Phase 5 exit criteria 5.1–5.3).
 *
 * - **Export, clipboard and a clean post-session trace.** The host exports mid-string, a guest
 *   cannot; after the string closes every peer sees the export, the clipboard summary works,
 *   and everything sent after the session ended carries no session content.
 * - **History survives a browser restart.** A persistent Chrome profile saves a finished
 *   session, lists it after a relaunch, and "delete everything" empties both IndexedDB stores
 *   across another relaunch.
 * - **Consent is respected by every client.** The host's switch reaches the guest, disables
 *   its save button and the social-contract note explains what that means; turning it back on
 *   lets the same guest save.
 *
 * The unit half of 5.1 (the byte-for-byte golden files) is
 * `apps/web/test/session-export.test.ts`; this spec is the browser surface.
 */

// A failing run attaches each page's own trace (`apps/web/src/lib/diagnostics.ts`).
traceOnFailure();

interface Logged {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly logs: string[];
}

/** Every request and every WebSocket frame a page sends, for the post-session assertion. */
interface NetTrace {
  readonly requests: string[];
  readonly frames: string[];
}

function recordNet(page: Page, trace: NetTrace): void {
  page.on('request', (request) => {
    trace.requests.push(`${request.method()} ${request.url()} ${request.postData() ?? ''}`);
  });
  page.on('websocket', (socket) => {
    socket.on('framesent', (frame) => {
      trace.frames.push(String(frame.payload));
    });
  });
}

/** Open the invite link in a fresh context and knock. */
async function knocker(browser: Browser, invite: string, name: string): Promise<Logged> {
  const context = await browser.newContext();
  const page = watch(await context.newPage());
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('start-button').click();
  return { page, context, logs };
}

/** Create the room as its host, open it, and return the invite link. */
async function openAsHost(
  browser: Browser,
  options: { readonly trace?: NetTrace } = {},
): Promise<Logged & { invite: string }> {
  const context = await browser.newContext();
  const page = watch(await context.newPage());
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  if (options.trace) recordNet(page, options.trace);
  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  const invite = (await page.getByTestId('invite-url').textContent()) ?? '';
  await expect(page.getByTestId('own-name')).toHaveText('Hosty');
  return { page, context, logs, invite };
}

/** The host admits the named guest by name (they may all be waiting at once). */
async function admit(hostPage: Page, name: string): Promise<void> {
  await hostPage
    .getByTestId('lobby-list')
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByTestId('admit')
    .click();
}

/** Post a note card in the current step and see it on the poster's own board. */
async function postNote(page: Page, text: string): Promise<void> {
  await page.getByTestId('note-input').first().fill(text);
  await page.getByTestId('note-input').first().press('Enter');
  await expect(page.locator('[data-testid="note-card"]').filter({ hasText: text })).toHaveCount(1);
}

/** Open the export panel's text detail and return its Markdown. */
async function exportText(page: Page): Promise<string> {
  const panel = page.getByTestId('session-export');
  const details = panel.locator('details');
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open))) {
    await details.locator('summary').click();
  }
  await expect(panel.getByTestId('export-text')).toBeVisible();
  return (await panel.getByTestId('export-text').textContent()) ?? '';
}

/** The count of records in both IndexedDB stores, read from the page. */
async function storedCounts(page: Page): Promise<{ sessions: number; history: number }> {
  return page.evaluate(async () => {
    const request = indexedDB.open('libcon.sessions', 2);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('open failed'));
    });
    const count = (store: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction(store, 'readonly');
        const countRequest = transaction.objectStore(store).count();
        countRequest.onsuccess = () => resolve(countRequest.result);
        countRequest.onerror = () => reject(countRequest.error ?? new Error('count failed'));
      });
    const counts = { sessions: await count('sessions'), history: await count('history') };
    database.close();
    return counts;
  });
}

test.describe('outputs and local history in the browser', () => {
  test('export, clipboard, and no session content on the wire after the end', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const trace: NetTrace = { requests: [], frames: [] };
    const host = await openAsHost(browser, { trace });
    const guests: Logged[] = [];
    try {
      await host.context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const guest = await knocker(browser, host.invite, 'Ada');
      guests.push(guest);
      await guest.context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await expect(host.page.getByTestId('knock')).toHaveCount(1);
      await admit(host.page, 'Ada');
      await expect(guest.page.getByTestId('own-name')).toHaveText('Ada');

      const key = new URL(host.invite).hash.replace(/^#k=/, '');
      expect(key.length).toBeGreaterThan(10);

      // --- The session starts; the host writes the note the trace must not repeat.
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await postNote(host.page, 'zebra-note-731');

      // Admission grants the everyday scopes, not `facilitate` (ADR 0030), so mid-string the panel
      // is the host's: who holds that scope is what the roster controls change, and the closing
      // summary opens it to everybody.
      // Mid-string the export lives in the History sheet, for those who may use it.
      await openSheet(host.page, 'history');
      await expect(host.page.getByTestId('session-export')).toBeVisible();
      await closeSheet(host.page);
      await expect(guest.page.getByTestId('session-export')).toHaveCount(0);

      // --- Walk to the all-hands harvest, where the guest writes.
      // Two humans skip the pairs step: one advance reaches the harvest, the last step.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).toHaveText('All — Harvest together');
      // The harvest step's wall is Chatterfall: the guest holds an idea of their own.
      await guest.page.getByTestId('note-input').first().fill('harvest idea');
      await guest.page.getByTestId('note-input').first().press('Enter');
      await expect(guest.page.getByTestId('chatterfall-mine')).toContainText('harvest idea');

      // --- Close the string: everyone now sees the export, with the replicated output.
      await finishStructure(host.page);
      await expect(host.page.getByTestId('summary-last')).toBeVisible();
      await expect(guest.page.getByTestId('summary-screen')).toBeVisible();
      // Everything after this point must carry no session content.
      const mark = { requests: trace.requests.length, frames: trace.frames.length };

      await expect(guest.page.getByTestId('session-export')).toBeVisible();
      expect(await exportText(host.page)).toContain('zebra-note-731');
      expect(await exportText(guest.page)).toContain('zebra-note-731');

      // --- The clipboard summary, read back from the real clipboard.
      await host.page.getByTestId('copy-summary').click();
      await expect(host.page.getByTestId('export-status')).toHaveText('Copied summary.');
      const clipboard = await host.page.evaluate(() => navigator.clipboard.readText());
      expect(clipboard).toContain('1-2-4-All');

      // --- A real download, not only the text panel.
      const downloadPromise = host.page.waitForEvent('download');
      await host.page.getByTestId('export-json').click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/\.session\.json$/);

      // --- A post-session session on this device: the opt-in, the save, and the history page.
      await openSheet(host.page, 'history');
      await host.page.getByTestId('restore-toggle').check();
      await closeSheet(host.page);
      await host.page.getByTestId('save-history').click();
      await expect(host.page.getByTestId('export-status')).toHaveText(
        'Saved to history on this device.',
      );
      // The home page lists the saved session and opens its review straight away.
      await host.page.goto('/');
      await expect(host.page.getByTestId('home-saved-session')).toHaveCount(1);
      await host.page.getByTestId('home-saved-session').click();
      await expect(host.page).toHaveURL(/\/history\?room=/);
      await expect(host.page.getByTestId('history-entry')).toHaveCount(1);
      await expect(host.page.getByTestId('history-review-text')).toContainText('zebra-note-731');
      await host.page.getByTestId('history-delete-all').click();
      await host.page.getByTestId('history-delete-all-confirm').click();
      await expect(host.page.getByTestId('history-empty')).toBeVisible();

      // --- Nothing sent after the string ended repeats what the session said.
      const later = [...trace.requests.slice(mark.requests), ...trace.frames.slice(mark.frames)];
      expect(later.length).toBeGreaterThan(0);
      for (const forbidden of ['zebra-note-731', 'harvest idea', 'Ada', key]) {
        const found = later.filter((entry) => entry.includes(forbidden));
        expect(found, `${forbidden} appeared on the wire after the session ended`).toEqual([]);
      }
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });

  test('history survives a browser restart and delete-everything clears it', async ({
    baseURL,
  }) => {
    test.setTimeout(240_000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libcon-history-'));
    let context: BrowserContext | null = null;
    try {
      // --- First run: turn the opt-in on, run the string to its closing summary (which
      // auto-saves), and find the entry on the history page.
      context = await chromium.launchPersistentContext(dir, { baseURL });
      let page = context.pages()[0] ?? (await context.newPage());
      watch(page);
      await page.goto('/');
      await page.getByTestId('home-name').fill('Hosty');
      await page.getByTestId('create-room').click();
      await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
      await expect(page.getByTestId('own-name')).toHaveText('Hosty');

      await openSheet(page, 'history');
      await page.getByTestId('restore-toggle').check();
      await closeSheet(page);
      await page.getByTestId('start-session').click();
      await expect(page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await postNote(page, 'restart-note-42');
      await consoleClick(page, 'advance-step');
      await finishStructure(page);
      await expect(page.getByTestId('summary-last')).toBeVisible();
      await expect(page.getByTestId('export-status')).toHaveText(
        'Saved to history on this device.',
      );

      await openSheet(page, 'history');
      // The full history opens in a new tab: leaving the room page would read as leaving.
      const opened = context.waitForEvent('page');
      await page.getByRole('link', { name: 'Open the full history' }).click();
      page = await opened;
      watch(page);
      await expect(page.getByTestId('history-entry')).toHaveCount(1);
      await page.getByTestId('history-review').click();
      await expect(page.getByTestId('history-review-text')).toContainText('restart-note-42');
      await page.getByTestId('history-search').fill('restart');
      await expect(page.getByTestId('history-entry')).toHaveCount(1);
      await page.getByTestId('history-search').fill('nomatch');
      await expect(page.getByTestId('history-empty')).toBeVisible();
      await page.getByTestId('history-search').fill('');

      await context.close();
      context = null;

      // --- Restart the browser on the same profile: the entry is still there.
      context = await chromium.launchPersistentContext(dir, { baseURL });
      page = context.pages()[0] ?? (await context.newPage());
      watch(page);
      await page.goto('/history');
      await expect(page.getByTestId('history-entry')).toHaveCount(1);
      await expect(page.getByTestId('history-title')).toHaveText('1-2-4-All');

      // --- Delete everything: one question, then the stores are empty.
      await page.getByTestId('history-delete-all').click();
      await page.getByTestId('history-delete-all-confirm').click();
      await expect(page.getByTestId('history-empty')).toBeVisible();
      const counts = await storedCounts(page);
      expect(counts).toEqual({ sessions: 0, history: 0 });
      await context.close();
      context = null;

      // --- A third start on the same profile: still empty.
      context = await chromium.launchPersistentContext(dir, { baseURL });
      page = context.pages()[0] ?? (await context.newPage());
      watch(page);
      await page.goto('/history');
      await expect(page.getByTestId('history-empty')).toBeVisible();
      await expect(page.getByTestId('history-entry')).toHaveCount(0);
    } finally {
      await captureTraces();
      await context?.close().catch(() => undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the host’s local-saving choice is respected by every client', async ({ browser }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const guest = await knocker(browser, host.invite, 'Ada');
      guests.push(guest);
      await expect(host.page.getByTestId('knock')).toHaveCount(1);
      await admit(host.page, 'Ada');
      await expect(guest.page.getByTestId('own-name')).toHaveText('Ada');
      // The guest opts in locally: the host's choice is what then disables it.
      await openSheet(guest.page, 'history');
      await guest.page.getByTestId('restore-toggle').check();
      await closeSheet(guest.page);

      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await postNote(host.page, 'a note the guest must not keep');

      // --- The host asks everyone not to keep a local copy.
      await openSheet(host.page, 'history');
      await host.page.getByTestId('saving-consent').uncheck();
      await expect(host.page.getByTestId('saving-disabled-note')).toBeVisible();
      await closeSheet(host.page);
      await expect(guest.page.getByTestId('saving-consent')).toHaveCount(0);

      // --- Close the string while saving is disabled: the guest sees why, and cannot save.
      await consoleClick(host.page, 'advance-step');
      await finishStructure(host.page);
      await expect(host.page.getByTestId('summary-last')).toBeVisible();
      await expect(guest.page.getByTestId('summary-screen')).toBeVisible();
      await expect(guest.page.getByTestId('saving-disabled-note')).toBeVisible();
      await expect(guest.page.getByTestId('save-history')).toBeDisabled();
      await expect(guest.page.getByTestId('export-status')).not.toHaveText(/Saved to history/);
      const historyPage = watch(await guest.context.newPage());
      await historyPage.goto('/history');
      await expect(historyPage.getByTestId('history-empty')).toBeVisible();
      await historyPage.close();

      // --- The host changes their mind: the note disappears and the same guest can save.
      await openSheet(host.page, 'history');
      await host.page.getByTestId('saving-consent').check();
      await closeSheet(host.page);
      await expect(guest.page.getByTestId('saving-disabled-note')).toHaveCount(0);
      await expect(guest.page.getByTestId('save-history')).toBeEnabled();
      await guest.page.getByTestId('save-history').click();
      await expect(guest.page.getByTestId('export-status')).toHaveText(
        'Saved to history on this device.',
      );
      const afterPage = watch(await guest.context.newPage());
      await afterPage.goto('/history');
      await expect(afterPage.getByTestId('history-entry')).toHaveCount(1);
      await afterPage.close();
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });
});
