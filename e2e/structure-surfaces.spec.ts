import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * The structure-specific visual surfaces, end to end (ROADMAP Phase 7).
 *
 * Each of the four v1 structures declares a purpose-built surface in its definition, and this
 * file walks real rooms through them in the browser:
 *
 * - **What, So What, Now What?** — the filling ladder: the earlier rung stays readable and
 *   inactive, only the running one takes input;
 * - **15% Solutions** — the card: a line is flagged "within my control" and "willing to
 *   share", and only the shared lines reach the room's harvest;
 * - **Impromptu Networking** — the partner card: the current partner by name, and the
 *   connection trail growing across rounds;
 * - **360px** — every surface on a phone-width viewport, with no horizontal overflow and a
 *   composer that still works;
 * - **the fallback** — a structure that declares no surface (`next-step`) still renders the
 *   generic artifact panels.
 *
 * The rules behind each surface are unit-tested (`packages/engine/test`,
 * `apps/web/test/flow-view.test.ts`, `apps/web/test/fifteen.test.ts`). What is proven here is
 * what a person actually operates: the pages, their testids, and the width they fit in.
 */

/** A guest page that has opened the room and knocked. */
interface Joiner {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly logs: readonly string[];
}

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
  return { page, context, logs };
}

/** A room whose host has built a one-structure string and admitted the named guests. */
interface Room {
  readonly page: Page;
  readonly guests: readonly Joiner[];
  readonly close: () => Promise<void>;
}

async function newRoom(
  browser: Browser,
  structureId: string,
  names: readonly string[],
): Promise<Room> {
  // The builder's draft is what the room starts on, so one structure is built there first.
  const hostContext = await browser.newContext();
  const page = await hostContext.newPage();
  await page.goto('/build');
  await page.getByTestId('builder-fresh').click();
  await page.getByTestId('builder-palette').selectOption(structureId);
  await expect(
    page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
  ).toHaveCount(1);

  await page.goto('/');
  await page.getByTestId('home-name').fill('Hosty');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
  const invite = (await page.getByTestId('invite-url').textContent()) ?? '';
  const guests: Joiner[] = [];
  for (const name of names) guests.push(await knocker(browser, invite, name));
  if (names.length > 0) await expect(page.getByTestId('knock')).toHaveCount(names.length);
  for (const name of names) {
    await page
      .getByTestId('lobby-list')
      .getByRole('listitem')
      .filter({ hasText: name })
      .getByTestId('admit')
      .click();
  }
  for (const [index, guest] of guests.entries()) {
    await expect(guest.page.getByTestId('own-name')).toHaveText(names[index] as string);
  }
  await expect(page.getByTestId('flow-not-started')).toBeVisible();
  return {
    page,
    guests,
    close: async () => {
      for (const guest of guests) await guest.context.close();
      await hostContext.close();
    },
  };
}

/** The page's horizontal extent, for the 360px assertion. */
async function scrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

test.describe('structure surfaces in the browser', () => {
  test('What, So What, Now What? stacks its rungs and fills only the running one', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'what-so-what-now-what', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the ladder test needs one guest');
    try {
      await room.page.getByTestId('start-session').click();

      // What — on your own: one rung, and it is the one that takes input.
      await expect(room.page.getByTestId('step-title')).toHaveText('What — on your own');
      await expect(room.page.getByTestId('w3-ladder')).toBeVisible();
      await expect(room.page.getByTestId('w3-rung')).toHaveCount(1);
      await expect(room.page.getByTestId('w3-rung').first()).toHaveAttribute('data-active', 'true');
      await ada.page.getByTestId('note-input').fill('the room went quiet');
      await ada.page.getByTestId('save-note').click();
      await expect(ada.page.getByTestId('w3-entry').first()).toContainText('the room went quiet');

      // What — in small groups: the solo rung stays on screen, dimmed and inactive, while the
      // group rung takes the input.
      await room.page.getByTestId('advance-step').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('What — in small groups');
      await expect(room.page.getByTestId('w3-rung')).toHaveCount(2);
      await expect(room.page.getByTestId('w3-rung').first()).toHaveAttribute('data-active', 'true');
      await expect(room.page.getByTestId('w3-rung').last()).toHaveAttribute('data-active', 'false');
      await expect(room.page.getByTestId('w3-rung').last()).toContainText('the room went quiet');
      await expect(room.page.getByTestId('note-input')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('15% Solutions shares only the lines their author marked as shareable', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'fifteen-percent-solutions', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the card test needs one guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('What can you do on your own?');
      await expect(ada.page.getByTestId('fifteen-card')).toBeVisible();

      // Two lines, one of which Ada is willing to share.
      await ada.page.getByTestId('note-input').fill('ask once, in the standup');
      await ada.page.getByTestId('save-note').click();
      await ada.page.getByTestId('note-input').fill('rewrite the agenda myself');
      await ada.page.getByTestId('save-note').click();
      await expect(ada.page.getByTestId('fifteen-entry')).toHaveCount(2);

      const shared = ada.page
        .getByTestId('fifteen-entry')
        .filter({ hasText: 'ask once, in the standup' });
      await shared.getByTestId('flag-control').check();
      await shared.getByTestId('flag-share').check();
      // The other line is within Ada's control but she keeps it to herself.
      await ada.page
        .getByTestId('fifteen-entry')
        .filter({ hasText: 'rewrite the agenda myself' })
        .getByTestId('flag-control')
        .check();

      // The room's harvest, in the next step: the shared line and only it.
      await room.page.getByTestId('advance-step').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Ask your group for help');
      await expect(room.page.getByTestId('fifteen-shared')).toHaveCount(1, { timeout: 10_000 });
      await expect(room.page.getByTestId('fifteen-shared')).toContainText(
        'ask once, in the standup',
      );
      await expect(room.page.getByTestId('fifteen-harvest')).not.toContainText(
        'rewrite the agenda myself',
      );
    } finally {
      await room.close();
    }
  });

  test('Impromptu Networking names the partner and grows a connection trail', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'impromptu-networking', ['Ada', 'Bo', 'Cy']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the partner test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Think for a minute');
      // The solo step declares no surface: the generic panels are the fallback.
      await expect(room.page.getByTestId('partner-card')).toHaveCount(0);
      await expect(room.page.getByTestId('artifact')).toHaveCount(1);

      await room.page.getByTestId('advance-step').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Meet, in rounds');
      await expect(ada.page.getByTestId('partner-card')).toBeVisible();
      await expect(ada.page.getByTestId('partner-name')).toHaveCount(1);
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('1');
      const firstPartner = (await ada.page.getByTestId('partner-name').textContent()) ?? '';
      expect(firstPartner.trim().length).toBeGreaterThan(0);
      await expect(ada.page.getByTestId('connection-trail')).toHaveCount(0);

      // Round 2: the banner says the room is finding partners, and the trail names the one
      // already met.
      await room.page.getByTestId('advance-step').click();
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('2');
      await expect(ada.page.getByTestId('finding-partner')).toBeVisible();
      await expect(ada.page.getByTestId('connection-trail')).toBeVisible();
      await expect(ada.page.getByTestId('trail-entry').first()).toHaveText(firstPartner.trim());

      // Round 3: the trail has both people Ada has met.
      await room.page.getByTestId('advance-step').click();
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('3');
      await expect(ada.page.getByTestId('trail-entry')).toHaveCount(2);
    } finally {
      await room.close();
    }
  });

  test('every surface fits and still works at 360px', async ({ browser }) => {
    test.setTimeout(240_000);
    const surfaces: readonly {
      readonly id: string;
      readonly step: string;
      readonly testid: string;
    }[] = [
      { id: '1-2-4-all', step: '1 — Think alone', testid: 'merge-ladder' },
      { id: '1-2-4-all', step: 'All — Harvest together', testid: 'chatterfall' },
      { id: 'impromptu-networking', step: 'Meet, in rounds', testid: 'partner-card' },
      { id: 'what-so-what-now-what', step: 'What — on your own', testid: 'w3-ladder' },
      {
        id: 'fifteen-percent-solutions',
        step: 'What can you do on your own?',
        testid: 'fifteen-card',
      },
    ];
    for (const surface of surfaces) {
      const room = await newRoom(browser, surface.id, []);
      try {
        await room.page.setViewportSize({ width: 360, height: 720 });
        await room.page.getByTestId('start-session').click();
        // Walk to the step that declares the surface (every one of them is at most two steps in
        // except the 1-2-4-All harvest).
        for (let guard = 0; guard < 6; guard += 1) {
          const title = await room.page.getByTestId('step-title').textContent();
          if (title === surface.step) break;
          await room.page.getByTestId('advance-step').click();
          await expect(room.page.getByTestId('step-title')).not.toHaveText(title ?? '');
        }
        await expect(room.page.getByTestId('step-title'), surface.testid).toHaveText(surface.step);
        await expect(room.page.getByTestId(surface.testid)).toBeVisible();
        // No horizontal overflow: the surface and the console fit the phone.
        expect(await scrollWidth(room.page), `${surface.testid} overflows`).toBeLessThanOrEqual(
          360,
        );
        // The composer is still operable at this width.
        const composer = room.page.getByTestId('note-input').first();
        await expect(composer).toBeVisible();
        await composer.fill('a line that fits');
        await room.page.getByTestId('save-note').first().click();
        await expect(room.page.getByTestId('note-input').first()).toHaveValue('');
        expect(
          await scrollWidth(room.page),
          `${surface.testid} overflows after a write`,
        ).toBeLessThanOrEqual(360);
      } finally {
        await room.close();
      }
    }
  });

  test('a structure with no declared surface still renders the generic panels', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'next-step', []);
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('artifact')).toHaveCount(1);
      for (const surface of [
        'merge-ladder',
        'chatterfall',
        'partner-card',
        'w3-ladder',
        'fifteen-card',
      ]) {
        await expect(room.page.getByTestId(surface), surface).toHaveCount(0);
      }
    } finally {
      await room.close();
    }
  });
});
