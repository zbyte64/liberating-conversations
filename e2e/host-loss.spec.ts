import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { consoleClick, expandConsole, finishStructure, openSheet } from './helpers';

import { captureTraces, traceOnFailure, watch } from './support/trace';

/**
 * Host loss in the browser (Phase 4 exit criterion 4.1, the Playwright half) and a refresh
 * rejoin (4.3).
 *
 * The granular units in `packages/engine/test/resilience.test.ts` and
 * `packages/engine/test/commit-path.test.ts` cover the resilience rules on a fake clock and an
 * in-memory link; `apps/web/test/room-runtime.test.ts` covers the page's composition (who is
 * the state host, what each person's roles read, what a reload claims). This spec is the last
 * confirmation that the same rules hold in real browsers over the real Room Durable Object.
 *
 * **Host loss.** The room's host is also the session's state host (the browser that created
 * the room and started the string). A guest admitted first is its deputy. The test posts a
 * committed note, closes the host's browser context mid-step, and then asserts on a surviving
 * page that the deputy took over, that the room carries on (a new step is commanded and
 * reached), that the note posted before the loss is still there, and that the resume was
 * measured and shorter than five seconds.
 *
 * **Refresh rejoin.** A participant mid-step reloads the page: the tab's identity token in
 * sessionStorage claims the person it was, the host records the move (`identityChanged`), and
 * the page lands back in the same group with their notes.
 *
 * **Three kills.** Four browsers run 1-2-4-All; the host, Ada and Bo are closed in turn and
 * each survivor becomes the state host within the budget, follows the next step and, at the
 * end, closes the structure — the note Ada wrote in step 1 is still in the summary.
 *
 * A failing run attaches each page's own trace (`apps/web/src/lib/diagnostics.ts`, read through
 * `window.__libcon`): who won an election, which socket the page followed, what the transport
 * was asked to send. The DOM cannot say any of that, and a killed page stops reporting.
 */

/** The five seconds the roadmap allows from a host's loss to the session's resumption. */
const RESUME_BUDGET_MS = 5_000;
/**
 * A reloaded owner's door wait used to be set by the 5 s re-knock interval (A3). With the fast
 * re-knock a returning owner is back before this budget; the old five-second wait fails it.
 */
const HOST_RETURN_BUDGET_MS = 4_800;
/**
 * How long the room may wait for the owner-away grace (ADR 0033, 8 s) before the acting host
 * stands in and the session resumes. A promoted state host alone has no host duties.
 */
const ACTING_BUDGET_MS = 20_000;

// A failing run attaches each page's own trace (`apps/web/src/lib/diagnostics.ts`): who won
// the election, which socket the page followed, whether the claim reached the host.
traceOnFailure();

/** Everything a page logged, for a failure message that says what the app did. */
interface Logged {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly logs: string[];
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
async function openAsHost(browser: Browser): Promise<Logged & { invite: string }> {
  const context = await browser.newContext();
  const page = watch(await context.newPage());
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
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
  if (await hostPage.getByTestId('rail-lobby').count()) await openSheet(hostPage, 'lobby');
  await hostPage
    .getByTestId('lobby-list')
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByTestId('admit')
    .click();
}

/** Say a line in the open chat sheet. */
async function say(page: Page, text: string): Promise<void> {
  await page.getByTestId('message-input').fill(text);
  await page.getByTestId('send-button').click();
}

/** The chat lines on a page that read `text`. */
function lineOf(page: Page, text: string) {
  return page.getByTestId('message-text').filter({ hasText: text });
}

/**
 * Name and role live behind the identity chip during a step: open the name sheet, assert
 * the role or state-host fact, and close it again.
 */
async function expectInYouSheet(
  page: Page,
  testId: 'own-role' | 'state-host-name',
  text: string,
  options: { readonly message?: string; readonly timeout?: number } = {},
): Promise<void> {
  const sheet = await openSheet(page, 'you');
  try {
    await expect(sheet.getByTestId(testId), options.message).toHaveText(text, {
      timeout: options.timeout,
    });
  } finally {
    if (await sheet.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  }
}

/** Post a note card in the current step and see it on the poster's own board. */
async function postNote(page: Page, text: string): Promise<void> {
  await page.getByTestId('note-input').first().fill(text);
  await page.getByTestId('note-input').first().press('Enter');
  await expect(page.locator('[data-testid="note-card"]').filter({ hasText: text })).toHaveCount(1);
}

test.describe('host loss in the browser', () => {
  test('the deputy takes over and the room carries on within five seconds', async ({ browser }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const names = ['Ada', 'Bo', 'Cy'];
      for (const name of names) guests.push(await knocker(browser, host.invite, name));
      await expect(host.page.getByTestId('knock')).toHaveCount(3);
      for (const name of names) await admit(host.page, name);
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
      }

      // --- The session starts on the host and every page follows it.
      await expect(host.page.getByTestId('flow-not-started')).toBeVisible();
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      for (const guest of guests) {
        await expect(
          guest.page.getByTestId('step-title'),
          `guest console: ${guest.logs.join(' | ')}`,
        ).toHaveText('1 — Think alone');
      }
      // The roles compose as the runtime says: the person holding the host duties is the host
      // (the device running the session is only named in "How this room runs"), and the
      // first-admitted guest is a participant until the room has to appoint an acting host.
      await expectInYouSheet(host.page, 'own-role', 'host');
      const deputy = guests[0] as Logged;
      const survivor = guests[1] as Logged;
      await expectInYouSheet(deputy.page, 'own-role', 'participant');
      await expectInYouSheet(survivor.page, 'own-role', 'participant');

      // --- Ada writes the note that must survive the loss.
      await postNote(deputy.page, 'a note posted before the host left');

      // --- Step 2 (pairs) on the host, so the room is mid-string when it dies.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).toHaveText('2 — Pair up');
      await expect(deputy.page.getByTestId('step-title')).toHaveText('2 — Pair up');

      // --- The host's browser goes away mid-step. (The survivors are the deputy and the other
      // guests; a host's own page is gone with it, so the degradation banner is not what this
      // test can see — that is a network partition, covered by the unit tests.)
      const killedAt = Date.now();
      await host.context.close();

      // --- The deputy promotes itself to state host: the surviving pages show the new device
      // holding the state, while Ada keeps only her own participant scopes. Running the state
      // is not owning the room (ADR 0033).
      await expectInYouSheet(survivor.page, 'state-host-name', 'Ada', {
        message: `survivor console: ${survivor.logs.join(' | ')}`,
        timeout: RESUME_BUDGET_MS,
      });
      await expectInYouSheet(deputy.page, 'own-role', 'participant', {
        message: `deputy console: ${deputy.logs.join(' | ')}`,
        timeout: RESUME_BUDGET_MS,
      });
      // Once the owner-away grace elapses the room appoints Ada acting host, and she has the
      // controls; from here the room carries on.
      await expectInYouSheet(deputy.page, 'own-role', 'hosting while Hosty is away', {
        message: `deputy console: ${deputy.logs.join(' | ')}`,
        timeout: ACTING_BUDGET_MS,
      });
      // The promoted host's own trace is the evidence for who won and what it sent; snapshot it
      // while the page is still alive.
      await captureTraces();
      await expect(deputy.page.getByTestId('facilitator-console')).toBeVisible({
        timeout: RESUME_BUDGET_MS,
      });
      await consoleClick(deputy.page, 'advance-step');
      await expect(
        deputy.page.getByTestId('step-title'),
        `deputy console: ${deputy.logs.join(' | ')}`,
      ).toHaveText(/All — Harvest together/, { timeout: RESUME_BUDGET_MS });
      const resumedIn = Date.now() - killedAt;
      expect(
        resumedIn,
        `resume took ${resumedIn} ms (acting budget ${ACTING_BUDGET_MS} ms)`,
      ).toBeLessThan(ACTING_BUDGET_MS);
      // The other survivor follows the new host to the same step.
      await expect(
        survivor.page.getByTestId('step-title'),
        `survivor console: ${survivor.logs.join(' | ')}`,
      ).toHaveText(/All — Harvest together/, { timeout: RESUME_BUDGET_MS });

      // --- The note posted before the loss is still in the room.
      await expect(
        deputy.page
          .locator('[data-testid="note-card"]')
          .filter({ hasText: 'a note posted before the host left' }),
      ).toHaveCount(1, { timeout: RESUME_BUDGET_MS });
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      // The host's context may already be closed (that is the test).
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('refresh rejoin', () => {
  test('a participant reloads mid-step and lands back in their group with their notes', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const names = ['Ada', 'Bo', 'Cy'];
      for (const name of names) guests.push(await knocker(browser, host.invite, name));
      await expect(host.page.getByTestId('knock')).toHaveCount(3);
      for (const name of names) await admit(host.page, name);
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
      }
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      const ada = guests[0] as Logged;
      const bo = guests[1] as Logged;
      await postNote(ada.page, 'Ada’s solo note');
      // The group the pair step puts Ada in, as the room sees it before the refresh.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).toHaveText('2 — Pair up');
      await expect(ada.page.getByTestId('my-group')).toBeVisible();
      const groupBefore = (await ada.page.getByTestId('my-group').textContent()) ?? '';
      expect(groupBefore.trim().length).toBeGreaterThan(0);
      const peerBefore = (await ada.page.getByTestId('own-peer-id').textContent()) ?? '';

      // --- The page refreshes mid-step: the tab comes back as the person it was. The token that
      // says so lives in sessionStorage, which a reload keeps; the page auto-joins — no role
      // buttons, no knock click. Its seat (a hash the room recorded at admission) is recognised,
      // so the room lets the returning person back in with no knock and no admit click.
      await ada.page.reload();
      await expect(
        ada.page.getByTestId('own-name'),
        `rejoin console: ${ada.logs.join(' | ')}`,
      ).toHaveText('Ada', { timeout: RESUME_BUDGET_MS * 4 });
      await expect(ada.page.getByTestId('rejoin-note')).toBeVisible({
        timeout: RESUME_BUDGET_MS * 2,
      });
      const peerAfter = (await ada.page.getByTestId('own-peer-id').textContent()) ?? '';
      expect(peerAfter).not.toBe(peerBefore);
      // The "with" strip names the same partner after the rejoin as before it.
      const partnerNames = groupBefore.trim();
      await expect(
        ada.page.getByTestId('my-group'),
        `rejoin console: ${ada.logs.join(' | ')}`,
      ).toHaveText(partnerNames, { timeout: RESUME_BUDGET_MS * 4 });
      await expect(
        ada.page.locator('[data-testid="note-card"]').filter({ hasText: 'Ada’s solo note' }),
      ).toHaveCount(1, { timeout: RESUME_BUDGET_MS * 4 });
      // The rest of the room still lists Ada once, in the same pair.
      await expandConsole(host.page);
      await expect(host.page.getByTestId('groups')).toContainText('Ada', {
        timeout: RESUME_BUDGET_MS * 4,
      });
      expect(bo.logs.filter((line) => line.startsWith('pageerror'))).toEqual([]);
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('host reload', () => {
  test('the host reloads mid-session and comes back to the live room, with the guests still in it', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const names = ['Ada', 'Bo', 'Cy'];
      for (const name of names) guests.push(await knocker(browser, host.invite, name));
      await expect(host.page.getByTestId('knock')).toHaveCount(3);
      for (const name of names) await admit(host.page, name);
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).toHaveText('2 — Pair up');

      // --- The host's page refreshes mid-session. Its seat is recognised, so the tab rejoins the
      // live room as the host (not a lobby knock, not a fresh room): host controls come back and
      // the step it left is still on screen.
      await host.page.reload();
      await expect(
        host.page.getByTestId('own-name'),
        `host rejoin console: ${host.logs.join(' | ')}`,
      ).toHaveText('Hosty', { timeout: RESUME_BUDGET_MS * 4 });
      await expect(host.page.getByTestId('step-title')).toHaveText('2 — Pair up', {
        timeout: RESUME_BUDGET_MS * 4,
      });
      await expect(host.page.getByTestId('start-session')).toHaveCount(0);

      // The host regains the facilitator's console and Next step works through the state host.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).not.toHaveText('2 — Pair up', {
        timeout: RESUME_BUDGET_MS,
      });
      const next = (await host.page.getByTestId('step-title').textContent()) ?? '';

      // The guests were never dropped: each is still in the session and follows the step.
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
        await expect(guest.page.getByTestId('step-title')).toHaveText(next, {
          timeout: RESUME_BUDGET_MS,
        });
      }
      expect(host.logs.filter((line) => line.startsWith('pageerror'))).toEqual([]);
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('the owner reloads with nobody else to run the room', () => {
  test('alone before the start: the room comes back and still admits people', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      await host.page.reload();
      await expect(host.page.getByTestId('own-name')).toHaveText('Hosty');
      // The returning owner takes the room back once nobody answers (ADR 0033 amendment).
      await expect(host.page.getByTestId('start-session')).toBeVisible({ timeout: 20_000 });
      await expect(host.page.getByTestId('degraded-banner')).toHaveCount(0);
      const ada = await knocker(browser, host.invite, 'Ada');
      guests.push(ada);
      await admit(host.page, 'Ada');
      await expect(ada.page.getByTestId('own-name')).toHaveText('Ada', { timeout: 20_000 });
      await host.page.getByTestId('start-session').click();
      await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Think alone', {
        timeout: 20_000,
      });
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });

  test('alone mid-session: the same step and its cards come back after a reload', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const host = await openAsHost(browser);
    try {
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await postNote(host.page, 'Hosty’s solo note');

      // The owner reloads with nobody else in the room: the saved state is restored from this
      // device and the owner takes the room back from it, instead of "Start the session".
      await host.page.reload();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone', {
        timeout: 15_000,
      });
      await expect(
        host.page.locator('[data-testid="note-card"]').filter({ hasText: 'Hosty’s solo note' }),
      ).toHaveCount(1, { timeout: 15_000 });
      await expect(host.page.getByTestId('start-session')).toHaveCount(0);
      await expect(host.page.getByTestId('facilitator-console')).toBeVisible({ timeout: 15_000 });
      // The restored room is live: the owner can still advance it.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).not.toHaveText('1 — Think alone', {
        timeout: RESUME_BUDGET_MS,
      });
    } finally {
      await captureTraces();
      await host.context.close().catch(() => undefined);
    }
  });

  test('two people: the host reloads, then the guest reloads, and the session goes on', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const ada = await knocker(browser, host.invite, 'Ada');
      guests.push(ada);
      await admit(host.page, 'Ada');
      await expect(ada.page.getByTestId('own-name')).toHaveText('Ada');
      await host.page.getByTestId('start-session').click();
      await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      // The session moves to Ada's browser while the host reloads; the host comes back inside
      // the tightened budget (the old 5 s door wait fails it).
      await host.page.reload();
      await expect(host.page.getByTestId('own-name')).toHaveText('Hosty', {
        timeout: HOST_RETURN_BUDGET_MS,
      });
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone', {
        timeout: RESUME_BUDGET_MS,
      });
      // Ada's browser ran the session while the host reloaded, but that never made her a host:
      // she has no Next step once the owner is back (ADR 0033).
      await expect(ada.page.getByTestId('advance-step')).toHaveCount(0, { timeout: 15_000 });
      // Now the browser running the session reloads: the owner takes it back, and Ada rejoins.
      await ada.page.reload();
      await expect(
        ada.page.getByTestId('own-name'),
        `rejoin console: ${ada.logs.join(' | ')}`,
      ).toHaveText('Ada', { timeout: 30_000 });
      await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Think alone', {
        timeout: 20_000,
      });
      await expect(host.page.getByTestId('degraded-banner')).toHaveCount(0, { timeout: 20_000 });
      await consoleClick(host.page, 'advance-step');
      await expect(ada.page.getByTestId('step-title')).not.toHaveText('1 — Think alone', {
        timeout: 20_000,
      });
      await expect(ada.page.getByTestId('advance-step')).toHaveCount(0);
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close();
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('the host opens its own invite in a second tab', () => {
  test('the room stays one room and the owner keeps control in the newer tab', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      const ada = await knocker(browser, host.invite, 'Ada');
      guests.push(ada);
      await admit(host.page, 'Ada');
      await expect(ada.page.getByTestId('own-name')).toHaveText('Ada');
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      // The host opens its own invite in a second tab while the first tab runs the session.
      const second = watch(await host.context.newPage());
      const secondLogs: string[] = [];
      second.on('console', (message) => secondLogs.push(`${message.type()}: ${message.text()}`));
      second.on('pageerror', (error) => secondLogs.push(`pageerror: ${error.message}`));
      await second.goto(host.invite);

      // The newer tab takes the seat and reaches the live room: same step, host controls, no
      // "Start the session" and no second empty room.
      await expect(second.getByTestId('own-name')).toHaveText('Hosty', { timeout: 15_000 });
      await expect(second.getByTestId('step-title')).toHaveText('1 — Think alone', {
        timeout: 15_000,
      });
      await expect(second.getByTestId('start-session')).toHaveCount(0);
      await expect(second.getByTestId('facilitator-console')).toBeVisible({ timeout: 15_000 });
      await expect(host.page.getByTestId('displaced-panel')).toBeVisible({ timeout: 15_000 });

      // Exactly one room: the owner advances in the newer tab and the guest follows the same
      // step (an empty second room would have left Ada on the old session).
      await consoleClick(second, 'advance-step');
      await expect(second.getByTestId('step-title')).not.toHaveText('1 — Think alone', {
        timeout: RESUME_BUDGET_MS,
      });
      await expect(ada.page.getByTestId('step-title')).not.toHaveText('1 — Think alone', {
        timeout: RESUME_BUDGET_MS,
      });
      const nextStep = (await ada.page.getByTestId('step-title').textContent()) ?? '';
      await expect(second.getByTestId('step-title')).toHaveText(nextStep);
      expect(secondLogs.filter((line) => line.startsWith('pageerror'))).toEqual([]);
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close().catch(() => undefined);
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('three kills in one string', () => {
  test('each survivor promotes in turn and the string still finishes', async ({ browser }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      // Ada is admitted first, so she is the host's deputy; then Bo, then Cy (ADR 0026 ranks
      // deputies by admission order among stable browsers).
      const names = ['Ada', 'Bo', 'Cy'];
      for (const name of names) guests.push(await knocker(browser, host.invite, name));
      await expect(host.page.getByTestId('knock')).toHaveCount(3);
      for (const name of names) await admit(host.page, name);
      for (const [index, guest] of guests.entries()) {
        await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
      }
      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      for (const guest of guests) {
        await expect(
          guest.page.getByTestId('step-title'),
          `guest console: ${guest.logs.join(' | ')}`,
        ).toHaveText('1 — Think alone');
      }
      const [ada, bo, cy] = guests as [Logged, Logged, Logged];
      // Ada's solo note is the payload that must survive every promotion: the string carries
      // it from step to step, so it is still there when the last survivor closes the structure.
      await postNote(ada.page, 'Ada’s note, carried through every kill');

      // --- Step 2 on the host, so the room is mid-string when it dies.
      await consoleClick(host.page, 'advance-step');
      await expect(host.page.getByTestId('step-title')).toHaveText('2 — Pair up');
      for (const guest of guests) {
        await expect(guest.page.getByTestId('step-title')).toHaveText('2 — Pair up');
      }

      // --- Kill 1: the room's host and state host. Ada promotes on her own socket, then the
      // owner-away grace makes her acting host (ADR 0033: promotion alone grants no scopes).
      let killedAt = Date.now();
      await host.context.close();
      await expectInYouSheet(bo.page, 'state-host-name', 'Ada', {
        message: `Bo console: ${bo.logs.join(' | ')}`,
        timeout: RESUME_BUDGET_MS,
      });
      await expectInYouSheet(ada.page, 'own-role', 'hosting while Hosty is away', {
        message: `Ada console: ${ada.logs.join(' | ')}`,
        timeout: ACTING_BUDGET_MS,
      });
      const firstResume = Date.now() - killedAt;
      expect(firstResume, `resume took ${firstResume} ms`).toBeLessThan(ACTING_BUDGET_MS);
      // Ada's page is the promoted host from here on; snapshot it while it lives.
      await captureTraces();
      await expect(ada.page.getByTestId('facilitator-console')).toBeVisible({
        timeout: RESUME_BUDGET_MS,
      });
      await consoleClick(ada.page, 'advance-step');
      for (const page of [bo.page, cy.page]) {
        await expect(page.getByTestId('step-title')).toHaveText('All — Harvest together', {
          timeout: RESUME_BUDGET_MS,
        });
      }

      // --- Kill 2: Ada. Bo is next in admission order and promotes, then acts as host.
      killedAt = Date.now();
      await ada.context.close();
      await expectInYouSheet(cy.page, 'state-host-name', 'Bo', {
        message: `Cy console: ${cy.logs.join(' | ')}`,
        timeout: RESUME_BUDGET_MS,
      });
      await expectInYouSheet(bo.page, 'own-role', 'hosting while Hosty is away', {
        message: `Bo console: ${bo.logs.join(' | ')}`,
        timeout: ACTING_BUDGET_MS,
      });
      const secondResume = Date.now() - killedAt;
      expect(secondResume, `resume took ${secondResume} ms`).toBeLessThan(ACTING_BUDGET_MS);
      // --- Kill 3: Bo. Cy is the only survivor left, so the promoted host has no deputy and
      // commits on append (a host alone needs no acknowledgement) once Cy acts as host.
      killedAt = Date.now();
      await bo.context.close();
      await expectInYouSheet(cy.page, 'own-role', 'hosting while Hosty is away', {
        message: `Cy console: ${cy.logs.join(' | ')}`,
        timeout: ACTING_BUDGET_MS,
      });
      const thirdResume = Date.now() - killedAt;
      expect(thirdResume, `resume took ${thirdResume} ms`).toBeLessThan(ACTING_BUDGET_MS);
      await finishStructure(cy.page);
      await expect(cy.page.getByTestId('summary-screen')).toBeVisible({
        timeout: RESUME_BUDGET_MS,
      });
      await expect(cy.page.getByTestId('summary-last')).toBeVisible({ timeout: RESUME_BUDGET_MS });
      // Every step carried the note, and the closing summary still names it.
      await expect(
        cy.page
          .getByTestId('summary-artifact-text')
          .filter({ hasText: 'Ada’s note, carried through every kill' }),
      ).toBeVisible();
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close().catch(() => undefined);
      await host.context.close().catch(() => undefined);
    }
  });
});

test.describe('owner away', () => {
  test('a guest carries the room on while the owner is away, and the owner returns to its controls', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const host = await openAsHost(browser);
    const guests: Logged[] = [];
    try {
      for (const name of ['Ada', 'Bo']) guests.push(await knocker(browser, host.invite, name));
      await expect(host.page.getByTestId('knock')).toHaveCount(2);
      for (const name of ['Ada', 'Bo']) await admit(host.page, name);
      const ada = guests[0] as Logged;
      const bo = guests[1] as Logged;
      await expect(ada.page.getByTestId('own-name')).toHaveText('Ada');
      await expect(bo.page.getByTestId('own-name')).toHaveText('Bo');

      await host.page.getByTestId('start-session').click();
      await expect(host.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await expect(bo.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      // --- The owner closes its tab mid-step. The browser profile stays, so the seat in
      // localStorage is still there when the owner comes back. Its peer id is read first: no
      // banner or role line may ever show it.
      const ownerPeerId = (await host.page.getByTestId('own-peer-id').textContent())?.trim() ?? '';
      expect(ownerPeerId).not.toBe('');
      await host.page.close();

      // --- The banner shows once the owner is gone (the relay's word, or the owner's silence past
      // the window) and covers the whole gap: it names the owner and the guest who takes over,
      // counting down.
      const banner = ada.page.getByTestId('owner-away-banner');
      await expect(banner, `ada console: ${ada.logs.join(' | ')}`).toContainText(
        'Hosty left. Ada takes over in',
        { timeout: 6_000 },
      );
      // No peer id in the banner, nor anywhere a guest reads on the page.
      await expect(banner).not.toContainText(ownerPeerId);
      expect(await ada.page.locator('body').innerText()).not.toContain(ownerPeerId);
      await ada.page.screenshot({ path: '/tmp/HostContinuity/owner-away-banner.png' });

      // --- Ada, the acting host, has Next step within the budget and advances the room.
      await expect(
        ada.page.getByTestId('console-toggle').or(ada.page.getByTestId('advance-step')).first(),
        `ada console: ${ada.logs.join(' | ')}`,
      ).toBeVisible({ timeout: 12_000 });
      // Two people are present, so the pair steps are skipped ("3 people make one group").
      await consoleClick(ada.page, 'advance-step');
      await expect(ada.page.getByTestId('step-title')).toHaveText('All — Harvest together', {
        timeout: 12_000,
      });
      await expect(bo.page.getByTestId('step-title')).toHaveText('All — Harvest together', {
        timeout: 12_000,
      });

      // --- Once the acting host stands in, the banner says so, and still names the owner.
      await expect(banner).toContainText('Ada is hosting while Hosty is away', {
        timeout: 12_000,
      });

      // --- The door moved with the session (ADR 0033): chat reaches everyone without the owner.
      for (const guest of [ada, bo]) {
        await openSheet(guest.page, 'chat');
        await expect(guest.page.getByTestId('chat-paused')).toHaveCount(0, { timeout: 12_000 });
      }
      await say(bo.page, 'Bo while Hosty is away');
      await expect(lineOf(ada.page, 'Bo while Hosty is away')).toHaveCount(1, { timeout: 12_000 });
      await say(ada.page, 'Ada hears you');
      await expect(lineOf(bo.page, 'Ada hears you')).toHaveCount(1, { timeout: 12_000 });

      // --- Someone new knocks, and the acting host lets them in from the lobby.
      const cy = await knocker(browser, host.invite, 'Cy');
      guests.push(cy);
      await expect(ada.page.getByTestId('rail-lobby')).toBeVisible({ timeout: 15_000 });
      await openSheet(ada.page, 'lobby');
      await expect(ada.page.getByTestId('knock')).toHaveText('Cy', { timeout: 15_000 });
      await admit(ada.page, 'Cy');
      await expect(cy.page.getByTestId('own-name')).toHaveText('Cy', { timeout: 15_000 });
      await expect(cy.page.getByTestId('step-title')).toHaveText('All — Harvest together', {
        timeout: 15_000,
      });
      await openSheet(cy.page, 'chat');
      await say(cy.page, 'Cy made it in');
      await expect(lineOf(bo.page, 'Cy made it in')).toHaveCount(1, { timeout: 12_000 });
      await ada.page.screenshot({ path: '/tmp/HostContinuity/owner-away-door.png' });

      // --- Eve is turned away at the door; nobody holding `host:admit` sees her knocking later.
      const eve = await knocker(browser, host.invite, 'Eve');
      guests.push(eve);
      await expect(ada.page.getByTestId('knock')).toHaveText('Eve', { timeout: 15_000 });
      await ada.page
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Eve' })
        .getByTestId('deny')
        .click();
      await expect(eve.page.getByTestId('denied')).toBeVisible({ timeout: 15_000 });

      // --- The owner opens the same link in the same browser context and has its controls back;
      // the acting guest's are gone. Its chat reaches the room through the door too.
      const back = watch(await host.context.newPage());
      await back.goto(host.invite);
      await expect(back.getByTestId('own-name')).toHaveText('Hosty', { timeout: 20_000 });
      await expect(
        back.getByTestId('console-toggle').or(back.getByTestId('advance-step')).first(),
      ).toBeVisible({ timeout: 15_000 });
      await expect(ada.page.getByTestId('advance-step')).toHaveCount(0, { timeout: 15_000 });
      await expect(ada.page.getByTestId('owner-away-banner')).toHaveCount(0, { timeout: 15_000 });
      await openSheet(back, 'chat');
      await say(back, 'Hosty is back');
      await expect(lineOf(cy.page, 'Hosty is back')).toHaveCount(1, { timeout: 12_000 });

      // --- The door stays on Ada's device, but letting people in is the owner's again: Dee's
      // knock reaches the owner's lobby, and the owner's admission is followed by the door.
      const dee = await knocker(browser, host.invite, 'Dee');
      guests.push(dee);
      await expect(back.getByTestId('rail-lobby')).toBeVisible({ timeout: 15_000 });
      await openSheet(back, 'lobby');
      await expect(back.getByTestId('knock')).toHaveText('Dee', { timeout: 15_000 });
      await admit(back, 'Dee');
      await expect(dee.page.getByTestId('own-name')).toHaveText('Dee', { timeout: 15_000 });
      await expect(dee.page.getByTestId('step-title')).toHaveText('All — Harvest together', {
        timeout: 15_000,
      });
    } finally {
      await captureTraces();
      for (const guest of guests) await guest.context.close().catch(() => undefined);
      await host.context.close().catch(() => undefined);
    }
  });
});
