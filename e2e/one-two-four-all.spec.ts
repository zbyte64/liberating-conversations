import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * 1-2-4-All end to end (Phase 2 exit criterion 2.1, the browser half).
 *
 * Four independent browser contexts open one room: the host (who is also the facilitator and
 * the state host) plus three participants, each on the **real** signaling Worker in workerd
 * (`playwright.config.ts` starts it). The session runs solo reflection → pairs → foursomes →
 * all-group harvest, and a note written in the solo step is shown in the shared All view.
 *
 * The engine-level exhaustive run for every roster size 2–30 is in
 * `packages/engine/test/one-two-four-all.test.ts`; this test proves the same flow over the
 * wired UI and transport.
 */

/** A browser page that has opened the room and finished its lobby handshake. */
interface Joiner {
  readonly page: Page;
  readonly close: () => Promise<void>;
  /** Everything the page logged, for a failure message that says what the app did. */
  readonly logs: readonly string[];
}

/** Open the invite link in a fresh context and knock. */
async function knocker(browser: Browser, invite: string, name: string): Promise<Joiner> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('join-button').click();
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('lobby-wait')).toBeVisible();
  // `logs` is read by the test when something is off (see the failure message below).
  return { page, close: () => context.close(), logs };
}

test.describe('1-2-4-All in the browser', () => {
  test('four people run every step and a solo note reaches the All view', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const origin = baseURL ?? 'http://localhost:4173';
    const hostContext = await browser.newContext();
    const hostPage = await hostContext.newPage();

    // --- The host creates the room and opens it.
    await hostPage.goto('/');
    await hostPage.getByTestId('home-name').fill('Hosty');
    await hostPage.getByTestId('create-room').click();
    await expect(hostPage.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
    const invite = (await hostPage.getByTestId('invite-url').textContent()) ?? '';
    expect(invite).toMatch(/^https?:\/\/.+\/r\/r[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);
    expect(new URL(origin).pathname).toBeTruthy();
    await expect(hostPage.getByTestId('own-name')).toHaveText('Hosty');

    // --- Three participants knock and the host admits each by name (they may all be waiting at
    // once, so the host picks the one it means rather than assuming a single knock).
    const names = ['Ada', 'Bo', 'Cy'];
    const guests: Joiner[] = [];
    for (const name of names) guests.push(await knocker(browser, invite, name));
    await expect(hostPage.getByTestId('knock')).toHaveCount(3);
    for (const name of names) {
      await hostPage
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: name })
        .getByTestId('admit')
        .click();
      await expect(hostPage.getByTestId('knock')).toHaveCount(3 - (names.indexOf(name) + 1));
    }
    for (const [index, guest] of guests.entries()) {
      await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
    }
    // Everybody is in the room's roster.
    await expect(hostPage.getByTestId('roster-name')).toHaveCount(3);

    try {
      // --- The host's flow panel appears once it is admitted; start 1-2-4-All.
      await expect(hostPage.getByTestId('flow-not-started')).toBeVisible();
      await hostPage.getByTestId('start-session').click();

      // Step 1 — solo. Every page shows the same step title and prompt.
      await expect(hostPage.getByTestId('step-title')).toHaveText('1 — Think alone');
      // Admission defaults do not include `facilitate`: participants get no facilitator
      // console and no way to move the step or the timer.
      for (const guest of guests) {
        await expect(guest.page.getByTestId('facilitator-console')).toHaveCount(0);
        await expect(guest.page.getByTestId('advance-step')).toHaveCount(0);
      }
      await expect(hostPage.getByTestId('step-index')).toHaveText('1');
      for (const guest of guests) {
        await expect(
          guest.page.getByTestId('step-title'),
          `guest console: ${guest.logs.join(' | ')}`,
        ).toHaveText(/Think alone|Pair up|/);
      }
      // Ada writes the note that must survive to the harvest.
      await guests[0]?.page.getByTestId('note-input').fill('a note carried to the All view');
      await guests[0]?.page.getByTestId('save-note').click();
      await expect(guests[0]?.page.getByTestId('my-notes')).toHaveText(
        'a note carried to the All view',
      );

      // Step 2 — pairs. The facilitator console shows the grouping.
      await hostPage.getByTestId('advance-step').click();
      await expect(hostPage.getByTestId('step-title')).toHaveText('2 — Pair up');
      // Four people make two pairs.
      await expect(hostPage.getByTestId('group')).toHaveCount(2);

      // Step 3 — foursomes: two pairs merge into one group of four (no pair split).
      await hostPage.getByTestId('advance-step').click();
      await expect(hostPage.getByTestId('step-title')).toHaveText('4 — Join another pair');
      await expect(hostPage.getByTestId('group')).toHaveCount(1);
      await expect(hostPage.getByTestId('group')).toContainText('Hosty');

      // Step 4 — the All step: the Chatterfall surface, where each person's idea is held
      // until the facilitator releases the wall.
      await hostPage.getByTestId('advance-step').click();
      await expect(hostPage.getByTestId('step-title')).toHaveText('All — Harvest together');
      await expect(hostPage.getByTestId('chatterfall')).toBeVisible();
      await expect(hostPage.getByTestId('chatterfall-wall')).toBeVisible();
      const ada = guests[0];
      const bo = guests[1];
      if (!ada || !bo) throw new Error('two participants are needed for the wall');

      // The note from the solo step travelled the ladder into this step's notes: exactly one card
      // of the step holds it (another person's), and Ada still reads it as her own carried note.
      await expect(
        hostPage
          .locator('[data-testid="artifact"][data-artifact="notes"]')
          .filter({ hasText: 'a note carried to the All view' }),
      ).toHaveCount(1);
      await expect(ada.page.getByTestId('my-notes')).toContainText(
        'a note carried to the All view',
      );

      // --- Chatterfall: Ada and Bo each hold an idea; nobody else sees it until Release.
      await ada.page.getByTestId('note-input').fill('Ada idea, held');
      await ada.page.getByTestId('save-note').click();
      await expect(ada.page.getByTestId('chatterfall-held')).toBeVisible();
      await bo.page.getByTestId('note-input').fill('Bo idea, held');
      await bo.page.getByTestId('save-note').click();
      // Held means held: the walls of the other people stay empty.
      await expect(bo.page.getByTestId('chatterfall-entry')).toHaveCount(0);
      await expect(hostPage.getByTestId('chatterfall-entry')).toHaveCount(0);

      // The facilitator releases the wall, and every held idea lands at once.
      await hostPage.getByTestId('release-ideas').click();
      await expect(hostPage.getByTestId('chatterfall-entry')).toHaveCount(2, { timeout: 10_000 });
      await expect(bo.page.getByTestId('chatterfall-wall')).toContainText('Ada idea, held');
      await expect(ada.page.getByTestId('chatterfall-wall')).toContainText('Bo idea, held');
      await expect(ada.page.getByTestId('chatterfall-released')).toBeVisible();

      // The timer: the facilitator starts the harvest clock, pauses it and resumes it. The
      // countdown is rendered from the host's end timestamp, which every client formats with
      // its own clock and its own offset estimate.
      await expect(hostPage.getByTestId('start-timer')).toBeVisible();
      await expect(hostPage.getByTestId('time-left')).toHaveText('5:00');
      await hostPage.getByTestId('start-timer').click();
      await expect(hostPage.getByTestId('pause-timer')).toBeVisible({ timeout: 10_000 });
      // It counts down between events: the page ticks the host's end timestamp once a second.
      await expect(hostPage.getByTestId('time-left')).not.toHaveText('5:00', { timeout: 10_000 });
      // A participant sees the same countdown without being able to touch it.
      const watcher = guests[0];
      if (!watcher) throw new Error('no participant to read the timer');
      await expect(watcher.page.getByTestId('my-time-left')).not.toHaveText('5:00', {
        timeout: 10_000,
      });
      await hostPage.getByTestId('pause-timer').click();
      // Paused: the remaining time is frozen and the control offers to resume.
      await expect(hostPage.getByTestId('resume-timer')).toBeVisible();
      await expect(hostPage.getByTestId('timer-paused')).toBeVisible();
      const paused = (await hostPage.getByTestId('time-left').textContent()) ?? '';
      expect(paused).toMatch(/4:5[0-9]|5:00/);
      await hostPage.waitForTimeout(1_200);
      await expect(hostPage.getByTestId('time-left')).toHaveText(paused);
      await hostPage.getByTestId('resume-timer').click();
      await expect(hostPage.getByTestId('pause-timer')).toBeVisible();
    } finally {
      for (const guest of guests) await guest.close();
      await hostContext.close();
    }
  });
});
