import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { consoleClick } from './helpers';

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
      await ada.page.getByTestId('note-input').press('Enter');
      await expect(ada.page.getByTestId('w3-board')).toContainText('the room went quiet');

      // What — in small groups: the solo rung stays on screen, dimmed and inactive, while the
      // group rung takes the input.
      await consoleClick(room.page, 'advance-step');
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
      await ada.page.getByTestId('note-input').press('Enter');
      await ada.page.getByTestId('note-input').fill('rewrite the agenda myself');
      await ada.page.getByTestId('note-input').press('Enter');
      await expect(ada.page.getByTestId('fifteen-entry')).toHaveCount(2);

      const shared = ada.page
        .getByTestId('fifteen-entry')
        .filter({ hasText: 'ask once, in the standup' });
      await shared.getByTestId('flag-control').click();
      await shared.getByTestId('flag-share').click();
      // The other line is within Ada's control but she keeps it to herself.
      await ada.page
        .getByTestId('fifteen-entry')
        .filter({ hasText: 'rewrite the agenda myself' })
        .getByTestId('flag-control')
        .click();

      // The room's harvest, in the next step: the shared line and only it.
      await consoleClick(room.page, 'advance-step');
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

      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('Meet, in rounds');
      await expect(ada.page.getByTestId('partner-card')).toBeVisible();
      await expect(ada.page.getByTestId('partner-name')).toHaveCount(1);
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('1');
      const firstPartner = (await ada.page.getByTestId('partner-name').textContent()) ?? '';
      expect(firstPartner.trim().length).toBeGreaterThan(0);
      await expect(ada.page.getByTestId('connection-trail')).toHaveCount(0);

      // Round 2: the banner says the room is finding partners, and the trail names the one
      // already met.
      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('2');
      await expect(ada.page.getByTestId('finding-partner')).toBeVisible();
      await expect(ada.page.getByTestId('connection-trail')).toBeVisible();
      await expect(ada.page.getByTestId('trail-entry').first()).toHaveText(firstPartner.trim());

      // Round 3: the trail has both people Ada has met.
      await consoleClick(room.page, 'advance-step');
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
          await consoleClick(room.page, 'advance-step');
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
        await composer.press('Enter');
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

  test('a guest writes three notes solo and keeps all three in pairs (7.6)', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Bo', 'Ada']);
    const bo = room.guests[0];
    const ada = room.guests[1];
    if (!ada || !bo) throw new Error('the board test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');

      // Three cards, one after another: none overwrites the last.
      for (const text of ['first idea', 'second idea', 'third idea']) {
        await ada.page.getByTestId('note-input').fill(text);
        await ada.page.getByTestId('note-input').press('Enter');
      }
      const adaBoard = ada.page.locator('[data-testid="ladder-board"]');
      await expect(adaBoard.locator('[data-testid="note-card"]')).toHaveCount(3);

      // Edit the middle card in place: the others are untouched.
      const middle = adaBoard
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'second idea' });
      await middle.locator('[data-testid="note-text"]').click();
      await ada.page.getByTestId('note-edit').fill('second idea, refined');
      await ada.page.getByTestId('note-edit').press('Enter');
      await expect(adaBoard).toContainText('second idea, refined');
      await expect(adaBoard).toContainText('first idea');
      await expect(adaBoard).toContainText('third idea');

      // Drag the first card to a new place: the position is shared state.
      const first = adaBoard.locator('[data-testid="note-card"]').filter({ hasText: 'first idea' });
      const boardBox = await adaBoard.boundingBox();
      const cardBox = await first.boundingBox();
      if (!boardBox || !cardBox) throw new Error('the board and card must be laid out');
      await ada.page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
      await ada.page.mouse.down();
      await ada.page.mouse.move(
        boardBox.x + boardBox.width * 0.7,
        boardBox.y + boardBox.height * 0.6,
        {
          steps: 8,
        },
      );
      await ada.page.mouse.up();
      // The card moved: its left edge is now past the board's midpoint.
      await expect
        .poll(async () => {
          const box = await first.boundingBox();
          return box ? box.x - boardBox.x : 0;
        })
        .toBeGreaterThan(boardBox.width * 0.4);

      // Pairs: all three of Ada's cards are still hers, and Bo's card joins the same board.
      await bo.page.getByTestId('note-input').fill('Bo solo idea');
      await bo.page.getByTestId('note-input').press('Enter');
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('2 — Pair up');
      await expect(adaBoard.locator('[data-testid="note-card"]')).toHaveCount(4);
      await expect(adaBoard).toContainText('second idea, refined');
      // Ada and Bo are paired by admission order; Bo sees Ada's cards on his board too.
      const boBoard = bo.page.locator('[data-testid="ladder-board"]');
      await expect(boBoard).toContainText('Bo solo idea');
      await expect(boBoard).toContainText('first idea');

      // Tear one card off, then undo: the card comes back without a round trip.
      const third = adaBoard.locator('[data-testid="note-card"]').filter({ hasText: 'third idea' });
      await third.hover();
      await third.getByTestId('note-tear').click();
      await expect(adaBoard.locator('[data-testid="note-card"]')).toHaveCount(3);
      await ada.page.getByTestId('note-undo-button').click();
      await expect(adaBoard.locator('[data-testid="note-card"]')).toHaveCount(4);

      // Tear it off for real: after the undo window it stays gone at the next rung.
      await third.hover();
      await third.getByTestId('note-tear').click();
      await expect(ada.page.getByTestId('note-undo')).toBeVisible();
      // The undo window closes (the delete commits) before the rung changes.
      await ada.page.waitForTimeout(5_300);
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('4 — Join another pair');
      await expect(adaBoard).not.toContainText('third idea');
      await expect(adaBoard).toContainText('first idea');

      // Foursomes: the pick is dot voting on the cards themselves — no drag target. Ada
      // spends a dot on her first card; the count is public and the same tap takes it back.
      await expect(ada.page.getByTestId('dot-hint')).toBeVisible();
      const firstCard = adaBoard
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'first idea' });
      const firstDot = firstCard.getByTestId('note-dot');
      await expect(firstDot).toHaveAttribute('aria-pressed', 'false');
      await firstDot.click();
      await expect(firstDot).toHaveAttribute('aria-pressed', 'true');
      await expect(firstCard.getByTestId('note-dot-count')).toHaveText('1');
      // The dot is shared state: Bo reads the same count on the same card.
      const boFirstCard = bo.page
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'first idea' });
      await expect(boFirstCard.getByTestId('note-dot-count')).toHaveText('1');
      // Voting on a neighbour's card is the point of the feature: Bo adds a dot to Ada's
      // card and both sides read two.
      await boFirstCard.getByTestId('note-dot').click();
      await expect(firstCard.getByTestId('note-dot-count')).toHaveText('2');
      await expect(boFirstCard.getByTestId('note-dot-count')).toHaveText('2');
      await boFirstCard.getByTestId('note-dot').click();
      await expect(firstCard.getByTestId('note-dot-count')).toHaveText('1');
      // Taking it back is the same gesture, and the hint counts the dots left again.
      await firstDot.click();
      await expect(firstDot).toHaveAttribute('aria-pressed', 'false');
      await expect(firstCard.getByTestId('note-dot-count')).toHaveCount(0);
      await expect(ada.page.getByTestId('dot-hint')).toContainText('2 dots');
    } finally {
      await room.close();
    }
  });

  test('the clutter budget: a participant step shows only the board and its controls (7.7)', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the clutter test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(ada.page.getByTestId('merge-ladder')).toBeVisible();

      // None of the room's chrome renders inline for a participant during a surface step.
      for (const testid of [
        'flow-roster',
        'member-controls',
        'cap-toggle',
        'groups',
        'facilitator-console',
        'participant-view',
        'my-notes',
        'restore-toggle',
        'messages',
      ]) {
        await expect(ada.page.getByTestId(testid), testid).toHaveCount(0);
      }
      // The host's console is a drawer: collapsed to its summary, not a wall of buttons.
      const console = room.page.getByTestId('facilitator-console');
      await expect(console).toBeVisible();
      expect(await console.evaluate((node) => (node as HTMLDetailsElement).open)).toBe(false);
      // What the participant does see: the prompt, the board, the composer, the timer.
      await expect(ada.page.getByTestId('step-prompt')).toBeVisible();
      await expect(ada.page.getByTestId('ladder-board')).toBeVisible();
      await expect(ada.page.getByTestId('note-input')).toBeVisible();
      await expect(ada.page.getByTestId('my-time-left')).toBeVisible();
    } finally {
      await room.close();
    }
  });

  test('the board is operable by keyboard alone', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the keyboard test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(ada.page.getByTestId('merge-ladder')).toBeVisible();

      // Write a card without touching the mouse.
      await ada.page.getByTestId('note-input').focus();
      await ada.page.keyboard.type('typed by keyboard');
      await ada.page.keyboard.press('Enter');
      const card = ada.page
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'typed by keyboard' });
      await expect(card).toHaveCount(1);

      // Focus the card, nudge it with the arrows: the place changes.
      await card.focus();
      const before = await card.boundingBox();
      await ada.page.keyboard.press('ArrowRight');
      await ada.page.keyboard.press('ArrowRight');
      await expect
        .poll(async () => {
          const box = await card.boundingBox();
          return box && before ? box.x - before.x : 0;
        })
        .toBeGreaterThan(0);

      // Enter edits in place; Escape cancels; Delete tears off; Ctrl+Z undoes.
      await ada.page.keyboard.press('Enter');
      await expect(ada.page.getByTestId('note-edit')).toBeVisible();
      await ada.page.keyboard.press('Escape');
      await card.focus();
      await ada.page.keyboard.press('Delete');
      await expect(ada.page.getByTestId('note-undo')).toBeVisible();
      await ada.page.keyboard.press('Control+z');
      await expect(card).toHaveCount(1);
    } finally {
      await room.close();
    }
  });
});
