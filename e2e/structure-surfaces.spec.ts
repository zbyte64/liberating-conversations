import {
  expect,
  test,
  type BrowserContextOptions,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  advanceTo,
  centreOf,
  consoleClick,
  newRoom,
  setSimpleView,
  writeNote,
  type Joiner,
  type Room,
} from './helpers';

/**
 * The structure-specific visual surfaces, end to end (ROADMAP Phase 7).
 *
 * Each of the four v1 structures declares a purpose-built surface in its definition, and this
 * file walks real rooms through them in the browser:
 *
 * - **What, So What, Now What?** — the filling ladder: the earlier rung stays readable and
 *   inactive, only the running one takes input;
 * - **15% Solutions** — the card: each of my cards is marked "no permission needed" and
 *   "bring to my group"; the cards brought to the group reach the room's wall, and each
 *   person writes one next step;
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

/** The page's horizontal extent, for the 360px assertion. */
async function scrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

/**
 * Advances the room until the 15% share step, whether or not the group step runs for this roster.
 */
async function advanceToShare(room: Room): Promise<void> {
  const share = 'Share what you committed to';
  for (let guard = 0; guard < 4; guard += 1) {
    const title = await room.page.getByTestId('step-title').textContent();
    if (title === share) return;
    await consoleClick(room.page, 'advance-step');
    await expect(room.page.getByTestId('step-title')).not.toHaveText(title ?? '');
  }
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

      // What — with the room: the solo rung stays on screen, dimmed and inactive, while the
      // room's rung takes the input. (Two people skip the group step.)
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('What — with the room');
      await expect(room.page.getByTestId('w3-rung')).toHaveCount(2);
      await expect(room.page.getByTestId('w3-rung').first()).toHaveAttribute('data-active', 'true');
      await expect(room.page.getByTestId('w3-rung').last()).toHaveAttribute('data-active', 'false');
      await expect(room.page.getByTestId('w3-rung').last()).toContainText('the room went quiet');
      await expect(room.page.getByTestId('note-input')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('a double-tap on Next steps one step, and a later press steps again (G2)', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'what-so-what-now-what', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the double-tap test needs one guest');
    const errors: string[] = [];
    for (const page of [room.page, ada.page]) {
      page.on('pageerror', (error) => errors.push(error.message));
    }
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('What — on your own');
      await advanceTo(room, 'What — with the room');

      // The retro's double-tap: a press, then a second press straight after it. The second press
      // waits on Next while the room answers, then lands on the step the room just reached, in its
      // settle window, and is dropped. The window is checked open, then closed, before the title.
      const next = room.page.getByTestId('advance-step');
      await consoleClick(room.page, 'advance-step');
      await next.click();
      await expect(next).toHaveAttribute('data-settling', '');
      await expect(next).not.toHaveAttribute('data-settling');
      await expect(room.page.getByTestId('step-title')).toHaveText('So What — on your own');

      // Once settled, a press is a deliberate one again.
      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('So What — with the room');
      expect(errors).toEqual([]);
    } finally {
      await room.close();
    }
  });

  test('15% Solutions brings only the cards their author marked to the room', async ({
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

      // Two cards. Ada brings one to her group, and marks the other "no permission needed" only.
      await ada.page.getByTestId('note-input').fill('ask once, in the standup');
      await ada.page.getByTestId('note-input').press('Enter');
      await ada.page.getByTestId('note-input').fill('rewrite the agenda myself');
      await ada.page.getByTestId('note-input').press('Enter');
      const cards = ada.page.getByTestId('fifteen-board').getByTestId('note-card');
      await expect(cards).toHaveCount(2);

      // Two quick marks on one card build on each other (neither undoes the other), and a mark
      // never opens the card's editor.
      const brought = cards.filter({ hasText: 'ask once, in the standup' }).locator('..');
      await brought.getByTestId('flag-control').click();
      await brought.getByTestId('flag-share').click();
      await expect(brought.getByTestId('flag-control')).toHaveAttribute('aria-pressed', 'true');
      await expect(brought.getByTestId('flag-share')).toHaveAttribute('aria-pressed', 'true');
      const kept = cards.filter({ hasText: 'rewrite the agenda myself' }).locator('..');
      await kept.getByTestId('flag-control').click();
      await expect(kept.getByTestId('flag-control')).toHaveAttribute('aria-pressed', 'true');
      await expect(kept.getByTestId('flag-share')).toHaveAttribute('aria-pressed', 'false');

      // The share step: the brought card on the room's wall, and only it.
      await advanceToShare(room);
      const wall = ada.page.getByTestId('fifteen-harvest').getByTestId('note-card');
      await expect(wall).toHaveCount(1, { timeout: 10_000 });
      await expect(wall).toContainText('ask once, in the standup');
      await expect(ada.page.getByTestId('fifteen-harvest')).not.toContainText(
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
      // The solo step declares no surface: the generic panels are the fallback. Each person
      // writes their one answer on their own empty sticky (no docked composer), and an answer
      // shows on the board once somebody has written one.
      await expect(room.page.getByTestId('partner-card')).toHaveCount(0);
      await expect(room.page.getByTestId('step-composer')).toHaveCount(0);
      await expect(ada.page.getByTestId('own-answer')).toHaveCount(1);
      await expect(room.page.getByTestId('artifact')).toHaveCount(0);
      await ada.page.getByTestId('note-input').fill('one clear question');
      await ada.page.getByTestId('note-input').press('Enter');
      await expect(room.page.getByTestId('artifact')).toHaveCount(1);
      await expect(room.page.getByTestId('artifact-owner')).toHaveText('Ada');

      await consoleClick(room.page, 'advance-step');
      await expect(room.page.getByTestId('step-title')).toHaveText('Meet, in rounds');
      await expect(ada.page.getByTestId('partner-card')).toBeVisible();
      await expect(ada.page.getByTestId('partner-name')).toHaveCount(1);
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('1');
      const firstPartner = (await ada.page.getByTestId('partner-name').textContent()) ?? '';
      expect(firstPartner.trim().length).toBeGreaterThan(0);
      await expect(ada.page.getByTestId('connection-trail')).toHaveCount(0);

      // Round 2: the new pairing is known at once, so the banner does not linger; the trail
      // names the one already met.
      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('2');
      await expect(ada.page.getByTestId('finding-partner')).toHaveCount(0);
      await expect(ada.page.getByTestId('partner-name')).toHaveCount(1);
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
    // Five guests make six humans: Ada and Bo pair, and the foursome step runs for the dots.
    const room = await newRoom(browser, '1-2-4-all', ['Cy', 'Ada', 'Bo', 'Dee', 'Eve']);
    const ada = room.guests[1];
    const bo = room.guests[2];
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
      // spends a dot on her first card; the ballot is held until the step ends (ADR 0035 §3),
      // so each person sees only their own dots, and the same tap takes one back.
      await expect(ada.page.getByTestId('dot-hint')).toBeVisible();
      const firstCard = adaBoard
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'first idea' });
      const firstDot = firstCard.getByTestId('note-dot');
      await expect(firstDot).toHaveAttribute('aria-pressed', 'false');
      await firstDot.click();
      await expect(firstDot).toHaveAttribute('aria-pressed', 'true');
      await expect(firstCard.getByTestId('note-dot-count')).toHaveText('1');
      // The ballot is sealed: Bo reads no count on the card, only that someone has voted.
      const boFirstCard = bo.page
        .locator('[data-testid="note-card"]')
        .filter({ hasText: 'first idea' });
      await expect(boFirstCard.getByTestId('note-dot-count')).toHaveCount(0);
      // Voting on a neighbour's card is the point of the feature: Bo adds a dot to Ada's
      // card and reads his own dot; Ada still reads only hers.
      await boFirstCard.getByTestId('note-dot').click();
      await expect(boFirstCard.getByTestId('note-dot-count')).toHaveText('1');
      await expect(firstCard.getByTestId('note-dot-count')).toHaveText('1');
      await boFirstCard.getByTestId('note-dot').click();
      await expect(boFirstCard.getByTestId('note-dot-count')).toHaveCount(0);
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
        'restore-toggle',
        'messages',
      ]) {
        await expect(ada.page.getByTestId(testid), testid).toHaveCount(0);
      }
      // The host's console is a drawer: collapsed to its summary, not a wall of buttons.
      const console = room.page.getByTestId('facilitator-console');
      await expect(console).toBeVisible();
      await expect(room.page.getByTestId('console-toggle')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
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
      await card.getByTestId('note-body').focus();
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
      await card.getByTestId('note-body').focus();
      await ada.page.keyboard.press('Delete');
      await expect(ada.page.getByTestId('note-undo')).toBeVisible();
      await ada.page.keyboard.press('Control+z');
      await expect(card).toHaveCount(1);
    } finally {
      await room.close();
    }
  });
});

/** The left edge of a card relative to its board, for "it landed on the right half". */
async function offsetIn(card: Locator, board: Locator): Promise<number> {
  const [cardBox, boardBox] = await Promise.all([card.boundingBox(), board.boundingBox()]);
  return cardBox && boardBox ? cardBox.x - boardBox.x : 0;
}

/**
 * Records whether anything matching `selector` moved from now on — Motion wrote a transform on
 * it, or a script-made Web Animation ran on it (Motion's accelerated values, auto-animate;
 * CSS transitions and keyframes do not count) — or flashed (the reduced-motion highlight).
 * A second call replaces the first.
 */
async function watchMotion(page: Page, selector = '[data-layout-id]'): Promise<void> {
  await page.evaluate((watched) => {
    const flags = window as unknown as {
      __glided: boolean;
      __flashed: boolean;
      __watch: number;
      __watcher?: MutationObserver;
    };
    flags.__watcher?.disconnect();
    flags.__glided = false;
    flags.__flashed = false;
    flags.__watch = (flags.__watch ?? 0) + 1;
    const generation = flags.__watch;
    const scripted = (animation: Animation): boolean =>
      !(animation instanceof CSSTransition) &&
      !(animation instanceof CSSAnimation) &&
      Number(animation.effect?.getTiming().duration) > 0;
    const sample = (): void => {
      if (flags.__watch !== generation) return;
      for (const element of document.querySelectorAll(watched)) {
        if (element.getAnimations().some(scripted)) flags.__glided = true;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    flags.__watcher = new MutationObserver((records) => {
      for (const record of records) {
        const element = record.target;
        if (!(element instanceof HTMLElement) || !element.matches(watched)) continue;
        const transform = element.style.transform;
        if (transform !== '' && transform !== 'none') flags.__glided = true;
        if (element.hasAttribute('data-flash')) flags.__flashed = true;
      }
    });
    flags.__watcher.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'data-flash'],
    });
  }, selector);
}

async function motionFlag(page: Page, flag: '__glided' | '__flashed'): Promise<boolean> {
  return page.evaluate(
    (name) => (window as unknown as Record<string, boolean>)[name] === true,
    flag,
  );
}

/** Motion on, with a video of the run for the visual sign-off (PROGRESS S1/S2). */
function motionOn(viewport: { width: number; height: number }): BrowserContextOptions {
  return {
    viewport,
    reducedMotion: 'no-preference',
    recordVideo: { dir: test.info().outputPath('video'), size: viewport },
  };
}

/** Ada writes two notes at "1 — Think alone"; returns the colour of the first card. */
async function writeCarriedNotes(room: Room, ada: Joiner): Promise<string> {
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
  await writeNote(ada.page, 'carried first');
  await writeNote(ada.page, 'carried second');
  const card = ada.page
    .getByTestId('ladder-board')
    .getByTestId('note-card')
    .filter({ hasText: 'carried first' });
  await expect(card).toHaveCount(1);
  const background = await card.evaluate((node) => (node as HTMLElement).style.background);
  return background;
}

test.describe('the board on dnd-kit and Motion (VISUAL_LIBRARIES §5 spike)', () => {
  test('a card dragged onto the tear strip tears off and comes back with undo', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the tear test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await writeNote(ada.page, 'tear me');
      const board = ada.page.getByTestId('ladder-board');
      const card = board.getByTestId('note-card').filter({ hasText: 'tear me' });
      const start = await centreOf(card);
      await ada.page.mouse.move(start.x, start.y);
      await ada.page.mouse.down();
      await ada.page.mouse.move(start.x + 10, start.y, { steps: 2 });
      // The strip appears only while a card is lifted.
      const strip = ada.page.getByTestId('tear-strip');
      await expect(strip).toBeVisible();
      const target = await centreOf(strip);
      await ada.page.mouse.move(target.x, target.y, { steps: 8 });
      await ada.page.mouse.up();
      await expect(ada.page.getByTestId('note-undo')).toBeVisible();
      await expect(board.getByTestId('note-card')).toHaveCount(0);
      await expect(strip).toHaveCount(0);
      await ada.page.getByTestId('note-undo-button').click();
      await expect(board.getByTestId('note-card')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('a long press lifts a card on touch, a tap edits, a tap dots', async ({ browser }) => {
    test.setTimeout(180_000);
    // Six humans: the foursome step runs, and Ada is in it for the dot tap.
    const room = await newRoom(browser, '1-2-4-all', ['Ada', 'Bo', 'Cy', 'Dee', 'Eve'], {
      hasTouch: true,
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the touch test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      await writeNote(ada.page, 'touch me');
      const board = ada.page.getByTestId('ladder-board');
      const card = board.getByTestId('note-card').filter({ hasText: 'touch me' });
      const start = await centreOf(card);
      const boardBox = await board.boundingBox();
      if (!boardBox) throw new Error('the board must be laid out');
      const end = { x: boardBox.x + boardBox.width * 0.7, y: boardBox.y + boardBox.height * 0.5 };

      // Press and hold past the long-press delay, then drag the finger across the board.
      const cdp = await ada.page.context().newCDPSession(ada.page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: start.x, y: start.y }],
      });
      await ada.page.waitForTimeout(400);
      for (let step = 1; step <= 8; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            {
              x: start.x + ((end.x - start.x) * step) / 8,
              y: start.y + ((end.y - start.y) * step) / 8,
            },
          ],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => offsetIn(card, board)).toBeGreaterThan(boardBox.width * 0.4);

      // A quick tap is not a long press: it opens the editor.
      await card.getByTestId('note-text').tap();
      await expect(ada.page.getByTestId('note-edit')).toBeVisible();
      await ada.page.keyboard.press('Escape');

      // A tap on the dot is a vote, never a lift.
      await advanceTo(room, '2 — Pair up');
      await advanceTo(room, '4 — Join another pair');
      const dot = card.getByTestId('note-dot');
      await dot.tap();
      await expect(dot).toHaveAttribute('aria-pressed', 'true');
    } finally {
      await room.close();
    }
  });

  test('the narrow board reorders by drag (360px)', async ({ browser }) => {
    test.setTimeout(180_000);
    // Four humans: the pairs step runs, which is where the order is checked after a step change.
    const room = await newRoom(browser, '1-2-4-all', ['Ada', 'Bo', 'Cy'], {
      viewport: { width: 360, height: 720 },
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the reorder test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
      for (const text of ['first', 'second', 'third']) await writeNote(ada.page, text);
      const board = ada.page.getByTestId('ladder-board');
      const order = async (): Promise<string[]> =>
        (await board.getByTestId('note-text').allTextContents()).map((text) => text.trim());
      await expect.poll(order).toEqual(['first', 'second', 'third']);

      // The stage scrolls as one region and the composer is docked over its bottom: centre the
      // middle card so both ends of the drag are on screen, not under the dock.
      await board
        .getByTestId('note-card')
        .filter({ hasText: 'second' })
        .evaluate((card) => card.scrollIntoView({ block: 'center' }));
      const start = await centreOf(board.getByTestId('note-card').filter({ hasText: 'third' }));
      const target = await centreOf(board.getByTestId('note-card').filter({ hasText: 'first' }));
      await ada.page.mouse.move(start.x, start.y);
      await ada.page.mouse.down();
      await ada.page.mouse.move(start.x + 10, start.y, { steps: 2 });
      await ada.page.mouse.move(target.x, target.y, { steps: 8 });
      await ada.page.mouse.up();
      await expect.poll(order).toEqual(['third', 'first', 'second']);

      // The step change drops every optimistic place: the order now comes from shared state.
      await advanceTo(room, '2 — Pair up');
      await expect.poll(order).toEqual(['third', 'first', 'second']);
    } finally {
      await room.close();
    }
  });

  for (const form of [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: '360px', viewport: { width: 360, height: 720 } },
  ]) {
    test(`carry-over glides my cards onto the harvest board (${form.name})`, async ({
      browser,
    }) => {
      test.setTimeout(180_000);
      const room = await newRoom(browser, '1-2-4-all', ['Ada'], motionOn(form.viewport));
      const ada = room.guests[0];
      if (!ada) throw new Error('the carry test needs a guest');
      try {
        const background = await writeCarriedNotes(room, ada);
        await watchMotion(ada.page);
        await advanceTo(room, 'All — Harvest together');
        await expect.poll(() => motionFlag(ada.page, '__glided'), { intervals: [20] }).toBe(true);
        // Carried notes wait in their own strip; the wall's board holds only wall cards.
        const earlier = ada.page.getByTestId('chatterfall-earlier');
        await expect(earlier).toContainText('carried first');
        await expect(earlier).toContainText('carried second');
        await expect(ada.page.getByTestId('chatterfall-mine')).not.toContainText('carried first');
        // The card keeps its author's colour across the carry.
        const carried = earlier.getByTestId('note-card').filter({ hasText: 'carried first' });
        expect(await carried.evaluate((node) => (node as HTMLElement).style.background)).toBe(
          background,
        );
      } finally {
        await room.close();
      }
    });
  }

  test('a carried note can be held for the wall from the earlier-notes strip', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the hold test needs a guest');
    try {
      await writeCarriedNotes(room, ada);
      await advanceTo(room, 'All — Harvest together');
      const earlier = ada.page.getByTestId('chatterfall-earlier');
      await expect(earlier).toContainText('carried first');
      const unit = earlier.getByTestId('note-unit').filter({ hasText: 'carried first' });
      await unit.getByTestId('chatterfall-hold').click();
      const mine = ada.page.getByTestId('chatterfall-mine');
      await expect(mine).toContainText('carried first');
      await expect(mine.getByTestId('note-held')).toHaveCount(1);
      await consoleClick(room.page, 'release-ideas');
      await expect(ada.page.getByTestId('chatterfall-wall')).toContainText('carried first', {
        timeout: 10_000,
      });
    } finally {
      await room.close();
    }
  });

  test('reduced motion swaps the glide for a highlight', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada'], { reducedMotion: 'reduce' });
    const ada = room.guests[0];
    if (!ada) throw new Error('the reduced-motion test needs a guest');
    try {
      await writeCarriedNotes(room, ada);
      await watchMotion(ada.page);
      await advanceTo(room, 'All — Harvest together');
      await expect.poll(() => motionFlag(ada.page, '__flashed')).toBe(true);
      expect(await motionFlag(ada.page, '__glided')).toBe(false);
    } finally {
      await room.close();
    }
  });
});

test.describe('motion on the v1 surfaces (VISUAL_LIBRARIES §5 step 2)', () => {
  const desktop = { width: 1280, height: 800 };

  for (const form of [
    { name: 'motion on', motion: true, flag: '__glided' as const },
    { name: 'reduced motion', motion: false, flag: '__flashed' as const },
  ]) {
    test(`released ideas cascade onto the wall (${form.name})`, async ({ browser }) => {
      test.setTimeout(180_000);
      const options: BrowserContextOptions = form.motion
        ? motionOn(desktop)
        : { reducedMotion: 'reduce' };
      const room = await newRoom(browser, '1-2-4-all', ['Ada'], options);
      const ada = room.guests[0];
      if (!ada) throw new Error('the cascade test needs a guest');
      try {
        await room.page.getByTestId('start-session').click();
        await expect(room.page.getByTestId('step-title')).toHaveText('1 — Think alone');
        await advanceTo(room, 'All — Harvest together');
        await writeNote(ada.page, 'an idea held for the wall');
        await expect(ada.page.getByTestId('chatterfall-held')).toBeVisible();
        await expect(ada.page.getByTestId('chatterfall-entry')).toHaveCount(0);

        await watchMotion(ada.page, '[data-testid="chatterfall-entry"]');
        await consoleClick(room.page, 'release-ideas');
        await expect(ada.page.getByTestId('chatterfall-wall')).toContainText(
          'an idea held for the wall',
          { timeout: 10_000 },
        );
        await expect.poll(() => motionFlag(ada.page, form.flag), { intervals: [20] }).toBe(true);
        // However it arrived, the card ends fully on the wall.
        await expect(ada.page.getByTestId('chatterfall-entry')).toHaveCSS('opacity', '1');
      } finally {
        await room.close();
      }
    });
  }

  test('the W3 ladder glides a note from the board into its filled rung', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'what-so-what-now-what', ['Ada'], motionOn(desktop));
    const ada = room.guests[0];
    if (!ada) throw new Error('the ladder motion test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('What — on your own');
      await writeNote(ada.page, 'the room went quiet');
      await expect(ada.page.getByTestId('w3-board')).toContainText('the room went quiet');

      await watchMotion(ada.page, '[data-testid="w3-entry"]');
      await advanceTo(room, 'What — with the room');
      await expect.poll(() => motionFlag(ada.page, '__glided'), { intervals: [20] }).toBe(true);
      await expect(ada.page.getByTestId('w3-rung').last()).toContainText('the room went quiet');
    } finally {
      await room.close();
    }
  });

  test('15% Solutions writes the next step on a card, and the card can be edited', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'fifteen-percent-solutions', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the next-step test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await advanceToShare(room);
      await ada.page.getByTestId('next-step-input').fill('book the room for Thursday');
      await ada.page.getByTestId('next-step-input').press('Enter');
      await expect(ada.page.getByTestId('fifteen-next-step')).toContainText(
        'book the room for Thursday',
      );

      await ada.page.getByTestId('next-step-edit').click();
      await ada.page.getByTestId('next-step-input').fill('book the room for Friday');
      await ada.page.getByTestId('next-step-input').press('Enter');
      await expect(ada.page.getByTestId('fifteen-next-step')).toContainText(
        'book the room for Friday',
      );
    } finally {
      await room.close();
    }
  });

  test('a new partner slides in, and the trail eases its new chip in', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(
      browser,
      'impromptu-networking',
      ['Ada', 'Bo', 'Cy'],
      motionOn(desktop),
    );
    const ada = room.guests[0];
    if (!ada) throw new Error('the shuffle test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Think for a minute');
      await advanceTo(room, 'Meet, in rounds');
      await expect(ada.page.getByTestId('partner-name')).toHaveCount(1);

      await watchMotion(ada.page, '[data-seat="them"]');
      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('partner-round-number')).toHaveText('2');
      await expect.poll(() => motionFlag(ada.page, '__glided'), { intervals: [20] }).toBe(true);

      // auto-animate skips entries off-screen, so the trail is looked at, as a person would.
      await ada.page.getByTestId('connection-trail').scrollIntoViewIfNeeded();
      await watchMotion(ada.page, '[data-testid="trail-entry"]');
      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('trail-entry')).toHaveCount(2);
      await expect.poll(() => motionFlag(ada.page, '__glided'), { intervals: [20] }).toBe(true);
    } finally {
      await room.close();
    }
  });
});

/**
 * Drag a card by its centre to a point on a board, given as fractions of the board: the
 * pointer path a person takes (lift after a few pixels, then travel).
 */
async function dragOnto(page: Page, card: Locator, board: Locator, fx: number, fy: number) {
  const [cardBox, boardBox] = await Promise.all([card.boundingBox(), board.boundingBox()]);
  if (!cardBox || !boardBox) throw new Error('the card and the board must be laid out');
  const x = cardBox.x + cardBox.width / 2;
  const y = cardBox.y + cardBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 10, y, { steps: 2 });
  await page.mouse.move(boardBox.x + boardBox.width * fx, boardBox.y + boardBox.height * fy, {
    steps: 10,
  });
  await page.mouse.up();
}

test.describe('the Ecocycle template (VISUAL_LIBRARIES §5 step 3)', () => {
  test('placements overlay, an occupied trap lights up, and a first step hangs on its card', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    // Tall enough that the tray and the whole diagram are on screen together for the drags.
    const room = await newRoom(browser, 'ecocycle-planning', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const bo = room.guests[0];
    const ada = room.guests[1];
    if (!ada || !bo) throw new Error('the Ecocycle test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My Ecocycle');

      // A new card waits in the tray until it is dragged onto the diagram.
      const adaBoard = ada.page.getByTestId('template-cards');
      await ada.page.getByTestId('note-input').fill('Weekly report');
      await ada.page.getByTestId('note-input').press('Enter');
      const adaTray = ada.page.getByTestId('board-tray');
      await expect(adaTray.getByTestId('note-card')).toHaveCount(1);
      await dragOnto(ada.page, adaTray.getByTestId('note-card'), adaBoard, 0.915, 0.5);
      await expect(adaBoard.getByTestId('note-card')).toHaveCount(1);
      await expect(ada.page.getByTestId('board-tray')).toHaveCount(0);

      const boBoard = bo.page.getByTestId('template-cards');
      await bo.page.getByTestId('note-input').fill('Hackathon');
      await bo.page.getByTestId('note-input').press('Enter');
      await dragOnto(
        bo.page,
        bo.page.getByTestId('board-tray').getByTestId('note-card'),
        boBoard,
        0.25,
        0.75,
      );
      await expect(boBoard.getByTestId('note-card')).toHaveCount(1);
      // Alone, Ada's Ecocycle holds only her own card.
      await expect(adaBoard.getByTestId('note-card')).toHaveCount(1);

      // Pairs: Bo's card lands on Ada's diagram where Bo put it (the birth quarter).
      await advanceTo(room, '2 — Compare in pairs');
      const hackathon = adaBoard.getByTestId('note-card').filter({ hasText: 'Hackathon' });
      await expect(adaBoard.getByTestId('note-card')).toHaveCount(2);
      await expect
        .poll(async () => {
          const [card, board] = await Promise.all([
            hackathon.boundingBox(),
            adaBoard.boundingBox(),
          ]);
          if (!card || !board) return '';
          const cx = (card.x + card.width / 2 - board.x) / board.width;
          const cy = (card.y + card.height / 2 - board.y) / board.height;
          return cx < 0.5 && cy > 0.5 ? 'birth' : `${cx.toFixed(2)},${cy.toFixed(2)}`;
        })
        .toBe('birth');

      await advanceTo(room, '3 — The shared Ecocycle');
      await expect(boBoard.getByTestId('note-card')).toHaveCount(2);
      // The board is an SVG in a sandboxed frame; cards keep their stored zones.
      const frame = (page: Page) => page.frameLocator('iframe[data-testid="svg-board-frame"]');
      const zone = (page: Page, id: string) => frame(page).locator(`[data-zone="${id}"]`);
      await expect(frame(ada.page).locator('[data-text="zone.renewal"]')).toHaveText('Renewal');
      await expect(zone(ada.page, 'rigidity-trap')).toHaveAttribute('data-occupied', 'true');
      await expect(zone(ada.page, 'birth')).toHaveAttribute('data-occupied', 'true');
      // No trap is watched yet: nothing lights.
      await expect(frame(ada.page).locator('[data-zone][data-lit="true"]')).toHaveCount(0);

      // The traps step highlights both traps: both light, the occupied one says so.
      await advanceTo(room, '4 — Find the traps');
      await expect(zone(ada.page, 'rigidity-trap')).toHaveAttribute('data-lit', 'true');
      await expect(zone(bo.page, 'rigidity-trap')).toHaveAttribute('data-lit', 'true');
      await expect(zone(ada.page, 'rigidity-trap')).toHaveAttribute('data-occupied', 'true');
      await expect(zone(ada.page, 'scarcity-trap')).toHaveAttribute('data-lit', 'true');
      await expect(zone(ada.page, 'scarcity-trap')).not.toHaveAttribute('data-occupied', 'true');

      // First steps hang on trapped cards only, in the room's view of the same card.
      await advanceTo(room, '5 — First steps');
      const report = adaBoard.getByTestId('note-card').filter({ hasText: 'Weekly report' });
      await expect(hackathon.locator('..').getByTestId('first-step-add')).toHaveCount(0);
      await report.locator('..').getByTestId('first-step-add').click();
      await ada.page.getByTestId('first-step-input').fill('Pause it for a month');
      await ada.page.getByTestId('first-step-input').press('Enter');
      await expect(report.locator('..').getByTestId('first-step')).toHaveText(
        /Pause it for a month/,
      );
      await expect(
        boBoard
          .getByTestId('note-card')
          .filter({ hasText: 'Weekly report' })
          .locator('..')
          .getByTestId('first-step'),
      ).toHaveText(/Pause it for a month/);
      // Writing the step neither edited nor moved the card it hangs on.
      await expect(ada.page.getByTestId('note-edit')).toHaveCount(0);
      await expect(zone(ada.page, 'rigidity-trap')).toHaveAttribute('data-lit', 'true');
      await expect(zone(ada.page, 'rigidity-trap')).toHaveAttribute('data-occupied', 'true');
    } finally {
      await room.close();
    }
  });

  test('keyboard placement offers the declared zones and stores the chosen one', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'ecocycle-planning', ['Ada'], {
      viewport: { width: 1280, height: 1200 },
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the keyboard zone test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My Ecocycle');
      await ada.page.getByTestId('note-input').fill('Budget review');
      await ada.page.getByTestId('note-input').press('Enter');
      const tray = ada.page.getByTestId('board-tray');
      await expect(tray.getByTestId('note-card')).toHaveCount(1);
      const menu = tray.getByTestId('zone-menu');
      await expect(menu.locator('option')).toContainText([
        'Move to…',
        'Renewal',
        'Maturity',
        'Creative destruction',
        'Birth',
        'Rigidity trap',
        'Scarcity trap',
      ]);
      await menu.selectOption('birth');
      const board = ada.page.getByTestId('template-cards');
      await expect(board.getByTestId('note-card')).toHaveCount(1);
      await expect(board.getByTestId('note-card')).toHaveClass(/placed/);
      await expect(board.getByTestId('zone-menu')).toHaveValue('birth');
      const birth = ada.page
        .frameLocator('iframe[data-testid="svg-board-frame"]')
        .locator('[data-zone="birth"]');
      await expect(birth).toHaveAttribute('data-occupied', 'true');
    } finally {
      await room.close();
    }
  });

  test('at 360px the diagram fits, zooms in to scroll, and the keyboard places a card', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'ecocycle-planning', ['Ada'], {
      viewport: { width: 360, height: 720 },
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the 360px test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My Ecocycle');
      // The diagram on a phone is the board view; the column view (the phone's default) lists
      // its zones instead.
      await setSimpleView(ada.page, 'off');
      await ada.page.getByTestId('note-input').fill('Budget review');
      await ada.page.getByTestId('note-input').press('Enter');
      const tray = ada.page.getByTestId('board-tray');
      await expect(tray.getByTestId('note-card')).toHaveCount(1);

      // The page never scrolls sideways; the whole diagram fits the phone and keeps its shape.
      expect(await scrollWidth(ada.page)).toBeLessThanOrEqual(360);
      const board = ada.page.getByTestId('template-cards');
      const fitted = await board.boundingBox();
      expect(fitted?.width ?? 0).toBeLessThanOrEqual(360);
      expect((fitted?.width ?? 0) / (fitted?.height ?? 1)).toBeCloseTo(1.6, 1);

      // Zoomed in, it keeps its readable size and scrolls in its own frame, not the page.
      await ada.page.getByTestId('diagram-zoom').click();
      const zoomedBox = await board.boundingBox();
      expect(zoomedBox?.width ?? 0).toBeGreaterThan(600);
      expect((zoomedBox?.width ?? 0) / (zoomedBox?.height ?? 1)).toBeCloseTo(1.6, 1);
      expect(await scrollWidth(ada.page)).toBeLessThanOrEqual(360);

      // Keyboard alone: focus the waiting card and nudge it onto the diagram.
      await tray.getByTestId('note-body').focus();
      await ada.page.keyboard.press('Shift+ArrowRight');
      await expect(board.getByTestId('note-card')).toHaveCount(1);
      await expect(ada.page.getByTestId('board-tray')).toHaveCount(0);
      await expect(board.getByTestId('note-card')).toHaveClass(/placed/);
      await expect(board.getByTestId('note-body')).toBeFocused();
    } finally {
      await room.close();
    }
  });
});

/** A point inside a zone of the SVG board: a spot's centre, else the zone's own label. */
async function zoneCentre(page: Page, zone: string): Promise<{ x: number; y: number }> {
  const frame = page.frameLocator('iframe[data-testid="svg-board-frame"]');
  const target = frame.locator(`[data-zone="${zone}"]`);
  if ((await target.getAttribute('data-zone-role')) === 'spot') return centreOf(target);
  return centreOf(frame.locator(`[data-text="zone.${zone}"]`));
}

/** Whether a point on the page lies inside a zone of the SVG board. */
async function inZone(page: Page, zone: string, point: { x: number; y: number }): Promise<boolean> {
  const box = await page
    .frameLocator('iframe[data-testid="svg-board-frame"]')
    .locator(`[data-zone="${zone}"]`)
    .boundingBox();
  return (
    box !== null &&
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height
  );
}

/** Drag a card by its centre to a point on the page: the pointer path a person takes. */
async function dragTo(page: Page, card: Locator, to: { x: number; y: number }): Promise<void> {
  const from = await centreOf(card);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

/** Write a card, which waits in the tray, and drop it into a zone of the diagram. */
async function writeAndPlace(page: Page, text: string, zone: string): Promise<Locator> {
  await writeNote(page, text);
  const tray = page.getByTestId('board-tray').getByTestId('note-card').filter({ hasText: text });
  await expect(tray).toHaveCount(1);
  await dragTo(page, tray, await zoneCentre(page, zone));
  const placed = page
    .getByTestId('template-cards')
    .getByTestId('note-card')
    .filter({ hasText: text });
  await expect(placed).toHaveCount(1);
  return placed;
}

test.describe('Agreement & Certainty', () => {
  test('a challenge dropped in a band sits there, and no band lights up', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'agreement-and-certainty', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const ada = room.guests[1];
    if (!ada) throw new Error('the Agreement & Certainty test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My challenges');
      const placed = await writeAndPlace(ada.page, 'Staff turnover', 'complicated');
      const frame = ada.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(frame.locator('[data-zone="complicated"]')).toHaveAttribute(
        'data-occupied',
        'true',
      );
      await expect(placed).toBeVisible();
      await expect(frame.locator('[data-lit="true"]')).toHaveCount(0);
    } finally {
      await room.close();
    }
  });

  test("the groups step shows my group's challenges over the matrix", async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'agreement-and-certainty', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const bo = room.guests[0];
    const ada = room.guests[1];
    if (!ada || !bo) throw new Error('the Agreement & Certainty test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My challenges');
      await writeAndPlace(bo.page, 'Staff turnover', 'complicated');
      await writeAndPlace(ada.page, 'Price war', 'complex');
      await advanceTo(room, '2 — Our matrix');
      const board = ada.page.getByTestId('template-cards');
      await expect(
        board.getByTestId('note-card').filter({ hasText: 'Staff turnover' }),
      ).toHaveCount(1);
      await expect(board.getByTestId('note-card').filter({ hasText: 'Price war' })).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('an approach hangs on a challenge in step 3, and the room sees it in step 4', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'agreement-and-certainty', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const ada = room.guests[1];
    if (!ada) throw new Error('the Agreement & Certainty test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My challenges');
      await writeAndPlace(ada.page, 'Price war', 'complex');
      await advanceTo(room, '2 — Our matrix');
      await advanceTo(room, '3 — How we approach it');
      const challenge = ada.page
        .getByTestId('template-cards')
        .getByTestId('note-card')
        .filter({ hasText: 'Price war' });
      await challenge.locator('..').getByTestId('first-step-add').click();
      await challenge.locator('..').getByTestId('first-step-input').fill('Pilot a pricing review');
      await challenge.locator('..').getByTestId('first-step-input').press('Enter');
      const approach = ada.page
        .getByTestId('first-step')
        .filter({ hasText: 'Pilot a pricing review' });
      await expect(approach).toHaveCount(1);
      await advanceTo(room, "4 — The room's matrix");
      await expect(approach).toHaveCount(1);
    } finally {
      await room.close();
    }
  });
});

test.describe('Critical Uncertainties', () => {
  test('two dotted uncertainties become the two axes of the scenario matrix', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'critical-uncertainties', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const ada = room.guests[1];
    if (!ada) throw new Error('the Critical Uncertainties test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — What could change');
      await writeNote(ada.page, 'demand rises');
      await writeNote(ada.page, 'rules change');
      await advanceTo(room, '2 — The most threatening');
      await advanceTo(room, '3 — Choose two axes');
      const dot = (text: string) =>
        ada.page.getByTestId('note-card').filter({ hasText: text }).getByTestId('note-dot');
      await dot('demand rises').click();
      await dot('rules change').click();
      await expect(dot('demand rises')).toHaveAttribute('aria-pressed', 'true');
      await expect(dot('rules change')).toHaveAttribute('aria-pressed', 'true');
      await advanceTo(room, "4 — Our quadrant's future");
      const frame = ada.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(frame.locator('[data-text="slot.x-title"]')).toHaveText(
        /demand rises|rules change/,
      );
      await expect(frame.locator('[data-text="slot.y-title"]')).toHaveText(
        /demand rises|rules change/,
      );
    } finally {
      await room.close();
    }
  });

  test('a scenario dragged out of my quadrant lands back in it', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'critical-uncertainties', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const ada = room.guests[1];
    if (!ada) throw new Error('the Critical Uncertainties test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — What could change');
      await advanceTo(room, '2 — The most threatening');
      await advanceTo(room, '3 — Choose two axes');
      await advanceTo(room, "4 — Our quadrant's future");
      const placed = await writeAndPlace(ada.page, 'Slow demand, open rules', 'bottom-right');
      // The clamp bounds the card's model position, so its top-left corner is what lands in the
      // quadrant; the rendered card is wider than CARD_CENTRE, so its visible centre can overhang.
      const corner = async () => {
        const box = await placed.boundingBox();
        return { x: box?.x ?? -1, y: box?.y ?? -1 };
      };
      await expect.poll(async () => inZone(ada.page, 'top-left', await corner())).toBe(true);
      await expect.poll(async () => inZone(ada.page, 'bottom-right', await corner())).toBe(false);
    } finally {
      await room.close();
    }
  });

  test('a strategy dragged to robust lights it in sort, and a first step hangs on it', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'critical-uncertainties', ['Bo', 'Ada'], {
      viewport: { width: 1280, height: 1500 },
    });
    const ada = room.guests[1];
    if (!ada) throw new Error('the Critical Uncertainties test needs two guests');
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — What could change');
      await advanceTo(room, '2 — The most threatening');
      await advanceTo(room, '3 — Choose two axes');
      await advanceTo(room, "4 — Our quadrant's future");
      await writeAndPlace(ada.page, 'Slow demand, open rules', 'top-left');
      await advanceTo(room, '5 — Strategies for it');
      await ada.page.getByTestId('add-to').filter({ hasText: 'Strategies' }).click();
      await writeAndPlace(ada.page, 'Hedge the supply', 'bottom-left');
      const strategy = ada.page
        .getByTestId('template-cards')
        .getByTestId('note-card')
        .filter({ hasText: 'Hedge the supply' });
      await expect(strategy.locator('..').locator('.card-kind')).toHaveText('Strategies');
      await advanceTo(room, '6 — Robust or hedging');
      await dragTo(ada.page, strategy, await zoneCentre(ada.page, 'robust'));
      const frame = ada.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(frame.locator('[data-zone="robust"][data-lit="true"]')).toHaveCount(1);
      await advanceTo(room, '7 — First steps');
      await strategy.locator('..').getByTestId('first-step-add').click();
      await strategy.locator('..').getByTestId('first-step-input').fill('Call two suppliers');
      await strategy.locator('..').getByTestId('first-step-input').press('Enter');
      await expect(
        ada.page.getByTestId('first-step').filter({ hasText: 'Call two suppliers' }),
      ).toHaveCount(1);
    } finally {
      await room.close();
    }
  });
});

/** The page of the guest at `index`, failing the test when the room has no such guest. */
function guestPage(room: Room, index: number): Page {
  const joiner = room.guests[index];
  if (joiner === undefined) throw new Error(`the room has no guest ${index}`);
  return joiner.page;
}

/** My dot on one axis of the axis board. */
function myDot(page: Page, axis: string): Locator {
  return page.locator(`[data-testid="axis-dot-mine"][data-axis="${axis}"]`);
}

/** The axis board's sandboxed SVG frame. */
function axisBoard(page: Page): FrameLocator {
  return page.frameLocator('iframe[data-testid="svg-board-frame"]');
}

/** Places my dot on one axis from the keyboard, as a person does. */
async function placeFromKeyboard(page: Page, axis: string, key: string): Promise<void> {
  await myDot(page, axis).focus();
  await page.keyboard.press(key);
}

async function hostStatement(page: Page, text: string): Promise<void> {
  await page.getByTestId('axis-statement-input').fill(text);
  await page.getByTestId('axis-statement-save').click();
}

test.describe('Folding Spectrogram', () => {
  test('the statement reaches the room, and a dot is placed by keyboard and by pointer', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    // Tall enough that the whole diagram is on screen for the pointer drag.
    const room = await newRoom(browser, 'folding-spectrogram', ['Ada'], {
      viewport: { width: 1280, height: 1200 },
    });
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Statement 1 — Take your place');
      await hostStatement(room.page, 'Remote work is the right default.');
      const ada = guestPage(room, 0);
      await expect(ada.getByTestId('axis-statement')).toContainText(
        'Remote work is the right default.',
      );
      const board = axisBoard(ada);
      await expect(board.locator('[data-axis="stance"]')).toHaveCount(1);
      await expect(board.locator('[data-text="axis.stance.low"]')).toHaveText('Strongly disagree');
      await expect(board.locator('[data-text="axis.stance.label"]')).toHaveText('Where I stand');
      await expect(board.locator('[data-text="axis.stance.high"]')).toHaveText('Strongly agree');

      await placeFromKeyboard(ada, 'stance', 'Home');
      await expect(myDot(ada, 'stance')).toHaveAttribute('aria-valuenow', '0');

      // The pointer lands at 80% of the frame's width; the line runs 5%–95%, so 83%.
      const frame = await ada.getByTestId('axis-frame').boundingBox();
      if (frame === null) throw new Error('the axis frame must be laid out');
      const from = await centreOf(myDot(ada, 'stance'));
      await ada.mouse.move(from.x, from.y);
      await ada.mouse.down();
      await ada.mouse.move(frame.x + frame.width * 0.8, frame.y + frame.height * 0.62, {
        steps: 8,
      });
      await ada.mouse.up();
      await expect(myDot(ada, 'stance')).toHaveAttribute('aria-valuenow', '83');
    } finally {
      await room.close();
    }
  });

  test('a pair folds on the second step, and the line joins my dot to my partner’s', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'folding-spectrogram', ['Ada', 'Bo']);
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Statement 1 — Take your place');
      await hostStatement(room.page, 'Remote work is the right default.');
      const ada = guestPage(room, 0);
      const bo = guestPage(room, 1);
      await placeFromKeyboard(ada, 'stance', 'Home');
      await placeFromKeyboard(bo, 'stance', 'End');
      await expect(myDot(ada, 'stance')).toHaveAttribute('aria-valuenow', '0');
      await expect(myDot(bo, 'stance')).toHaveAttribute('aria-valuenow', '100');

      await advanceTo(room, 'Statement 1 — Across the fold');
      await expect(ada.getByTestId('axis-fold')).toContainText('Bo');
      await expect(axisBoard(ada).locator('[data-axis="stance"]')).toHaveCount(1);
      await expect(ada.locator('.fold-line')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('the spectrum fits a 360px phone, zooms into its own scroller and takes the keyboard', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'folding-spectrogram', ['Ada'], {
      viewport: { width: 360, height: 720 },
    });
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('Statement 1 — Take your place');
      await hostStatement(room.page, 'Remote work is the right default.');
      const ada = guestPage(room, 0);
      // The spectrum on a phone is the board view; the column view lists its places instead.
      await setSimpleView(ada, 'off');
      await expect(ada.getByTestId('axis-frame')).toBeVisible();
      await expect(axisBoard(ada).locator('[data-axis="stance"]')).toHaveCount(1);
      expect(await scrollWidth(ada)).toBeLessThanOrEqual(360);
      const scrolls = (): Promise<boolean> =>
        ada.getByTestId('axis-frame').evaluate((node) => {
          const scroller = node.parentElement;
          return scroller !== null && scroller.scrollWidth > scroller.clientWidth;
        });
      expect(await scrolls()).toBe(false);
      await ada.getByTestId('diagram-zoom').click();
      await expect.poll(scrolls).toBe(true);
      expect(await scrollWidth(ada)).toBeLessThanOrEqual(360);

      await placeFromKeyboard(ada, 'stance', 'End');
      await expect(myDot(ada, 'stance')).toHaveAttribute('aria-valuenow', '100');
    } finally {
      await room.close();
    }
  });
});

test.describe('STAR', () => {
  test('a solo STAR takes all four axes by keyboard, and the compare step shows unnamed dots and the mean', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    // Tall enough that the whole compass is on screen for the pointer drag.
    const room = await newRoom(browser, 'generative-relationships-star', ['Ada', 'Bo'], {
      viewport: { width: 1280, height: 1200 },
    });
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText('1 — My STAR');
      const ada = guestPage(room, 0);
      const bo = guestPage(room, 1);
      const axes = ['separateness', 'tuning', 'action', 'reason'];
      const labels = ['Separateness', 'Tuning', 'Action', 'Reason to work together'];
      const board = axisBoard(ada);
      await expect(board.locator('[data-axis]')).toHaveCount(4);
      for (const [index, axis] of axes.entries()) {
        await expect(board.locator(`[data-axis="${axis}"]`)).toHaveCount(1);
        await expect(board.locator(`[data-text="axis.${axis}.label"]`)).toHaveText(
          labels[index] ?? '',
        );
        await expect(board.locator(`[data-text="axis.${axis}.low"]`)).toHaveText('Not at all');
        await expect(board.locator(`[data-text="axis.${axis}.high"]`)).toHaveText('Fully');
      }
      for (const page of [ada, bo]) {
        for (const axis of axes) await placeFromKeyboard(page, axis, 'End');
      }
      // Separateness runs up from the centre, so ArrowDown moves it back towards the centre.
      await placeFromKeyboard(ada, 'separateness', 'ArrowDown');
      await expect(myDot(ada, 'separateness')).toHaveAttribute('aria-valuenow', '95');
      await expect(ada.locator('.axis-shape.mine')).toHaveCount(1);

      // The tuning arm runs right from the centre: the pointer halfway along it reads 50%.
      const arm = await axisBoard(ada).locator('[data-axis="tuning"]').boundingBox();
      if (arm === null) throw new Error('the tuning arm must be laid out');
      const from = await centreOf(myDot(ada, 'tuning'));
      await ada.mouse.move(from.x, from.y);
      await ada.mouse.down();
      await ada.mouse.move(arm.x + arm.width / 2, arm.y + arm.height / 2, {
        steps: 6,
      });
      await ada.mouse.up();
      await expect(myDot(ada, 'tuning')).toHaveAttribute('aria-valuenow', '50');

      await advanceTo(room, '2 — Our compass');
      await expect(ada.locator('[data-testid="axis-dot"]')).toHaveCount(4);
      await expect(ada.locator('[data-testid="axis-dot"]').first()).toHaveAttribute(
        'aria-label',
        /^Someone:/,
      );
      await expect(ada.locator('.axis-shape.other')).toHaveCount(1);
      await expect(ada.locator('.axis-shape.mean')).toHaveCount(1);
      await expect(ada.getByTestId('axis-fold')).toHaveCount(0);
    } finally {
      await room.close();
    }
  });
});
