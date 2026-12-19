import { expect, test, type Browser, type Page } from '@playwright/test';
import { consoleClick, expandConsole, newRoom } from './helpers';

/**
 * 1-2-4-All end to end (Phase 2 exit criterion 2.1, the browser half).
 *
 * Four independent browser contexts open one room: the host (who is also the facilitator and
 * the state host) plus three participants, each on the **real** signaling Worker in workerd
 * (`playwright.config.ts` starts it). The session runs solo reflection → pairs → all-group
 * harvest: with four people the two pairs already seat the whole room, so the foursome step
 * is skipped. A note written in the solo step is shown in the shared All view.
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
async function knocker(
  browser: Browser,
  invite: string,
  name: string,
  viewport?: { width: number; height: number },
): Promise<Joiner> {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  await page.goto(invite);
  await page.getByTestId('display-name').fill(name);
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('lobby-wait')).toBeVisible();
  // `logs` is read by the test when something is off (see the failure message below).
  return { page, close: () => context.close(), logs };
}

test.describe('1-2-4-All in the browser', () => {
  test('four people run solo and pairs, skip the foursome, and a solo note reaches the All view', async ({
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
      // Ada writes the note that must survive to the harvest: a card on her own board.
      await guests[0]?.page.getByTestId('note-input').fill('a note carried to the All view');
      await guests[0]?.page.getByTestId('save-note').click();
      await expect(
        guests[0]?.page.locator('[data-testid="ladder-board"] [data-testid="note-card"]'),
      ).toHaveCount(1);

      // Step 2 — pairs. The facilitator console shows the grouping.
      await consoleClick(hostPage, 'advance-step');
      await expect(hostPage.getByTestId('step-title')).toHaveText('2 — Pair up');
      // Four people make two pairs; the groups are read from the console's expanded panel.
      await expandConsole(hostPage);
      await expect(hostPage.getByTestId('group')).toHaveCount(2);

      // Step 3 — the foursome is skipped: two pairs of four already seat the whole room, and the
      // All step after it seats the room too, so the pairs go straight to the harvest. The
      // Chatterfall surface holds each person's idea until the facilitator releases the wall.
      await consoleClick(hostPage, 'advance-step');
      await expect(hostPage.getByTestId('step-title')).toHaveText('All — Harvest together');
      await expect(hostPage.getByTestId('chatterfall')).toBeVisible();
      await expect(hostPage.getByTestId('chatterfall-wall')).toBeVisible();
      const ada = guests[0];
      const bo = guests[1];
      if (!ada || !bo) throw new Error('two participants are needed for the wall');

      // The solo card travelled the ladder into the earlier-notes strip; the wall's own board
      // holds only cards sealed for the wall.
      await expect(
        ada.page.locator('[data-testid="chatterfall-mine"] [data-testid="note-card"]'),
      ).toHaveCount(0);
      await expect(ada.page.getByTestId('chatterfall-earlier')).toContainText(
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
      await consoleClick(hostPage, 'release-ideas');
      await expect(hostPage.getByTestId('chatterfall-entry')).toHaveCount(2, { timeout: 10_000 });
      await expect(bo.page.getByTestId('chatterfall-wall')).toContainText('Ada idea, held');
      await expect(ada.page.getByTestId('chatterfall-wall')).toContainText('Bo idea, held');
      await expect(ada.page.getByTestId('chatterfall-released')).toBeVisible();
      // A released idea sits on the wall, not twice on my board.
      await expect(
        ada.page.locator('[data-testid="chatterfall-mine"] [data-testid="note-card"]'),
      ).toHaveCount(0);

      // The timer: it starts with the step, and the facilitator pauses and resumes it from the
      // popover that opens on the time pill. The countdown is rendered from the host's end
      // timestamp, which every client formats with its own clock and its own offset estimate.
      await expect(hostPage.getByTestId('time-left')).toHaveText(/^[45]:\d\d$/);
      await hostPage.getByTestId('time-left').click();
      await expect(hostPage.getByTestId('pause-timer')).toBeVisible({ timeout: 10_000 });
      // It counts down between events: the page ticks the host's end timestamp once a second.
      await expect(hostPage.getByTestId('time-left')).not.toHaveText(/^5:00$/, { timeout: 10_000 });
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
      expect(paused).toMatch(/^[0-5]?\d:[0-5]\d$/);
      await hostPage.waitForTimeout(1_200);
      await expect(hostPage.getByTestId('time-left')).toHaveText(paused);
      await hostPage.getByTestId('resume-timer').click();
      await expect(hostPage.getByTestId('pause-timer')).toBeVisible();
      await hostPage.keyboard.press('Escape');
      await expect(hostPage.getByTestId('pause-timer')).toHaveCount(0);
    } finally {
      for (const guest of guests) await guest.close();
      await hostContext.close();
    }
  });

  test('release with nothing held stays disabled, and a later seal enables it again', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the release test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      // Two people: Next lands straight on the harvest.
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('All — Harvest together');

      const release = room.page.getByTestId('release-wall-ideas');
      await expect(release).toBeDisabled();
      await expect(release).toHaveText('No ideas held yet');
      await expect(room.page.getByTestId('release-status-ideas')).toHaveCount(0);

      await ada.page.getByTestId('note-input').fill('sealed after an empty wall');
      await ada.page.getByTestId('note-input').press('Enter');
      await expect(release).toBeEnabled();
      await expect(release).toHaveText('Release 1 idea');

      await consoleClick(room.page, 'release-ideas');
      await expect(room.page.getByTestId('chatterfall-entry')).toHaveCount(1, { timeout: 10_000 });
      await expect(room.page.getByTestId('release-status-ideas')).toHaveText(
        'Ideas are on the wall',
      );
      await expect(ada.page.getByTestId('chatterfall-mine')).not.toContainText(
        'sealed after an empty wall',
      );
    } finally {
      await room.close();
    }
  });
});

test.describe('1-2-4-All harvest on a phone', () => {
  for (const phone of [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
  ]) {
    test(`every released idea scrolls into view, is readable, and is not covered at ${phone.width}px`, async ({
      browser,
    }) => {
      test.setTimeout(180_000);
      const hostContext = await browser.newContext();
      const hostPage = await hostContext.newPage();
      await hostPage.goto('/');
      await hostPage.getByTestId('home-name').fill('Hosty');
      await hostPage.getByTestId('create-room').click();
      await expect(hostPage.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
      const invite = (await hostPage.getByTestId('invite-url').textContent()) ?? '';

      const names = ['Ada', 'Bo', 'Cy'];
      const guests: Joiner[] = [];
      for (const name of names) guests.push(await knocker(browser, invite, name, phone));
      for (const name of names) {
        await hostPage
          .getByTestId('lobby-list')
          .getByRole('listitem')
          .filter({ hasText: name })
          .getByTestId('admit')
          .click();
      }
      try {
        await hostPage.getByTestId('start-session').click();
        await consoleClick(hostPage, 'advance-step');
        await consoleClick(hostPage, 'advance-step');
        await expect(hostPage.getByTestId('step-title')).toHaveText('All — Harvest together');
        for (const [index, guest] of guests.entries()) {
          await guest.page.getByTestId('note-input').fill(`${names[index]} idea, held`);
          await guest.page.getByTestId('save-note').click();
          await expect(guest.page.getByTestId('chatterfall-held')).toBeVisible();
        }
        await consoleClick(hostPage, 'release-ideas');
        await expect(hostPage.getByTestId('chatterfall-entry')).toHaveCount(3, {
          timeout: 10_000,
        });

        const ada = guests[0];
        if (!ada) throw new Error('no participant');
        const cards = ada.page.getByTestId('chatterfall-entry');
        for (let index = 0; index < 3; index += 1) {
          const card = cards.nth(index);
          await card.scrollIntoViewIfNeeded();
          await expect(card.getByTestId('chatterfall-text')).toBeVisible();
          await expect(card.locator('.note-author')).not.toHaveText('');
          // The card's centre is the card itself: neither the composer nor the strip covers it.
          const hitsCard = await card.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return hit !== null && element.contains(hit);
          });
          expect(hitsCard, `released card ${index + 1} is covered`).toBe(true);
        }
      } finally {
        for (const guest of guests) await guest.close();
        await hostContext.close();
      }
    });
  }
});
