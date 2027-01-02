import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  admit,
  advanceTo,
  agreeFrame,
  knocker,
  newRoom,
  openHostRoom,
  type Joiner,
  type Room,
} from './helpers';
import { joinAgent, type ScriptedAgent } from './support/agent.js';

/**
 * ADR 0035's democratic primitives, end to end in a real room: the surfaces a group actually
 * operates (topic queue, placement board, verdict board, chain ladder, open seats, statement
 * builder, value chain map, side boards) and the behaviour behind them — sealed ballots,
 * revealed spreads, consent with rework, self-attaching chains, open seats, build routing and
 * budget chips, per-slot votes and statement assembly, group placement with depends-on links,
 * and string-level side boards used before the session starts.
 */

function guest(room: Room, index: number): Page {
  const joiner = room.guests[index];
  if (!joiner) throw new Error(`the test needs guest ${index}`);
  return joiner.page;
}

function topicCard(page: Page, text: string): Locator {
  return page.locator('[data-testid="topic-card"]').filter({ hasText: text });
}

function statementCard(page: Page, slot: string, text: string): Locator {
  return page.locator(`[data-testid="slot-card"][data-slot="${slot}"]`).filter({ hasText: text });
}

/** Focus a tray chip, place it with the first key, then move its dot with the arrow keys. */
async function placeCardFromKeyboard(
  page: Page,
  text: string,
  keys: readonly string[],
): Promise<string> {
  const chip = page.getByTestId('placement-unplaced').filter({ hasText: text });
  const noteId = await chip.getAttribute('data-note');
  if (noteId === null) throw new Error(`no note id for unplaced card ${text}`);
  await chip.focus();
  const [first, ...rest] = keys;
  if (first === undefined) throw new Error('a keyboard placement needs at least one key');
  await page.keyboard.press(first);
  const dot = page.locator(`[data-testid="placement-dot-mine"][data-note="${noteId}"]`);
  await expect(dot).toHaveCount(1);
  for (const key of rest) {
    const before = await dot.getAttribute('aria-valuetext');
    await dot.focus();
    await page.keyboard.press(key);
    await expect.poll(() => dot.getAttribute('aria-valuetext')).not.toBe(before);
  }
  // Arrow nudges are sent once the keys go quiet; leaving the dot sends the last one now, so a
  // step that ends right after cannot drop it.
  await dot.blur();
  return noteId;
}

test.describe('democratic primitives in the browser', () => {
  test('Lean Coffee: sealed dot votes order the topics and round 1 discusses the top one', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'lean-coffee', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write topics');
      await expect(room.page.getByTestId('topic-queue')).toBeVisible();

      // Each person writes one topic: Hosty writes first so their tie breaks in write order.
      for (const [page, text] of [
        [room.page, 'Hiring pipeline'],
        [ada, 'Retro cadence'],
        [bo, 'Tooling budget'],
      ] as const) {
        await page.getByTestId('topic-input').fill(text);
        await page.getByTestId('topic-add').click();
        await expect(topicCard(page, text)).toHaveCount(1);
      }

      await advanceTo(room, 'Introduce topics');
      for (const page of [room.page, ada, bo])
        await expect(page.getByTestId('topic-card')).toHaveCount(3);

      await advanceTo(room, 'Dot vote');
      for (const page of [room.page, ada, bo]) {
        await expect(page.getByTestId('topic-queue-sealed')).toContainText('Nobody has voted yet');
        await expect(page.getByTestId('topic-votes')).toHaveCount(0);
        await expect(page.locator('[data-testid="topic-card"][data-rank]')).toHaveCount(0);
      }

      // Hosty dots Retro cadence and Tooling budget.
      await topicCard(room.page, 'Retro cadence').getByTestId('topic-dot').click();
      await topicCard(room.page, 'Tooling budget').getByTestId('topic-dot').click();
      await expect(room.page.getByTestId('topic-dot-hint')).toContainText('1 dot');
      await expect(room.page.locator('[data-testid="topic-dot"][aria-pressed="true"]')).toHaveCount(
        2,
      );

      // Ada dots Tooling budget; Bo sees only the sealed count, never the dots or counts.
      await topicCard(ada, 'Tooling budget').getByTestId('topic-dot').click();
      await expect(bo.getByTestId('topic-queue-sealed')).toContainText('2 have voted');
      await expect(bo.locator('[data-testid="topic-dot"][aria-pressed="true"]')).toHaveCount(0);
      await expect(bo.getByTestId('topic-votes')).toHaveCount(0);

      // Bo dots Tooling budget and Hiring pipeline: Tooling budget wins with 3, tie broken by order.
      await topicCard(bo, 'Tooling budget').getByTestId('topic-dot').click();
      await topicCard(bo, 'Hiring pipeline').getByTestId('topic-dot').click();
      await expect(bo.getByTestId('topic-dot-hint')).toContainText('1 dot');

      await advanceTo(room, 'Round 1 — discuss');
      await expect(room.page.getByTestId('topic-queue-sealed')).toHaveCount(0);
      await expect(room.page.getByTestId('topic-round')).toContainText('Round 1');
      await expect(room.page.getByTestId('topic-round')).toContainText('Tooling budget');

      const ranked = room.page.locator('[data-testid="topic-card"][data-rank]');
      await expect(ranked).toHaveCount(3);
      await expect(
        room.page.locator(
          '[data-testid="topic-card"][data-rank="1"] [data-testid="topic-card-text"]',
        ),
      ).toHaveText('Tooling budget');
      await expect(
        room.page.locator(
          '[data-testid="topic-card"][data-rank="2"] [data-testid="topic-card-text"]',
        ),
      ).toHaveText('Hiring pipeline');
      await expect(
        room.page.locator(
          '[data-testid="topic-card"][data-rank="3"] [data-testid="topic-card-text"]',
        ),
      ).toHaveText('Retro cadence');
      await expect(
        room.page.locator('[data-testid="topic-card"][data-current="true"]'),
      ).toContainText('Tooling budget');
      await expect(
        room.page.locator('[data-testid="topic-card"][data-rank="1"]').getByTestId('topic-votes'),
      ).toHaveText('3 votes');

      // The lanes are the SVG board's zones, occupied by the topics in each lane.
      const lanes = room.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(lanes.locator('[data-text="zone.to-discuss"]')).toHaveText('To discuss');
      await expect(lanes.locator('[data-text="zone.discussing"]')).toHaveText('Discussing');
      await expect(lanes.locator('[data-text="zone.discussed"]')).toHaveText('Discussed');
      await expect(lanes.locator('[data-zone="discussing"]')).toHaveAttribute(
        'data-occupied',
        'true',
      );
      await expect(lanes.locator('[data-zone="to-discuss"]')).toHaveAttribute(
        'data-occupied',
        'true',
      );
      await expect(lanes.locator('[data-zone="discussed"]')).not.toHaveAttribute(
        'data-occupied',
        'true',
      );

      // The public keep-going / move-on poll belongs to the round's current topic.
      await expect(room.page.getByTestId('topic-poll')).toBeVisible();
      await expect(room.page.getByTestId('topic-poll-topic')).toHaveText('Tooling budget');
      const options = room.page.getByTestId('topic-poll-option');
      await expect(options).toHaveCount(2);
      await expect(options.nth(0)).toContainText('Keep going');
      await expect(options.nth(1)).toContainText('Move on');
      await ada.locator('[data-testid="topic-poll-option"][data-option="keep-going"]').click();
      await expect(ada.getByTestId('topic-poll-mine')).toContainText('Keep going');
      await expect(
        room.page.locator('[data-testid="topic-poll-option"][data-option="keep-going"]'),
      ).toContainText('1');

      await room.page.setViewportSize({ width: 390, height: 844 });
      await expect(room.page.getByTestId('topic-poll')).toBeVisible();
    } finally {
      await room.close();
    }
  });

  test('Impact & Effort Map: held placements reveal both dots and the spread', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'impact-effort-map', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write options');
      await expect(room.page.getByTestId('placement-board')).toBeVisible();

      for (const [page, text] of [
        [room.page, 'Fix onboarding'],
        [ada, 'New pricing page'],
      ] as const) {
        await page.getByTestId('note-input').fill(text);
        await page.getByTestId('note-input').press('Enter');
        await expect(page.getByTestId('answer-saved')).toBeVisible();
      }

      await advanceTo(room, 'Place every option');
      await expect(room.page.getByTestId('placement-sealed')).toContainText(
        'No one has placed yet',
        { timeout: 15_000 },
      );
      for (const page of [room.page, ada, bo]) {
        await expect(page.getByTestId('placement-card')).toHaveCount(2);
      }

      // Both guests place the same card ("Fix onboarding") independently, by keyboard.
      await placeCardFromKeyboard(ada, 'Fix onboarding', [
        'Home',
        'Shift+ArrowUp',
        'Shift+ArrowUp',
      ]);
      await expect(
        ada.locator('[data-testid="placement-card"]').filter({ hasText: 'Fix onboarding' }),
      ).toContainText('You: Effort 0%, Impact 90%');

      await placeCardFromKeyboard(bo, 'Fix onboarding', [
        'End',
        'Shift+ArrowDown',
        'Shift+ArrowDown',
      ]);
      await expect(
        bo.locator('[data-testid="placement-card"]').filter({ hasText: 'Fix onboarding' }),
      ).toContainText('You: Effort 100%, Impact 10%');

      // Before the step ends, neither guest sees the other's dot or the spread.
      await expect(ada.getByTestId('placement-sealed')).toContainText('2 people have placed');
      await expect(ada.getByTestId('placement-dot')).toHaveCount(0);
      await expect(ada.getByTestId('placement-spread')).toHaveCount(0);
      await expect(
        ada.locator('[data-testid="placement-card"]').filter({ hasText: 'Fix onboarding' }),
      ).toContainText('You: Effort 0%, Impact 90%');
      await expect(bo.getByTestId('placement-dot')).toHaveCount(0);

      await advanceTo(room, 'See the spread');
      await expect(room.page.getByTestId('placement-open')).toBeVisible();
      await expect(room.page.getByTestId('placement-dot')).toHaveCount(2);

      // Ada sees her own dot, Bo's dot, and both axes' spread; Bo sees the mirror.
      const placedCard = (page: Page) =>
        page.locator('[data-testid="placement-card"]').filter({ hasText: 'Fix onboarding' });
      await expect(ada.getByTestId('placement-dot')).toHaveCount(1);
      await expect(ada.getByTestId('placement-dot-mine')).toHaveCount(1);
      await expect(
        placedCard(ada).locator('[data-testid="placement-spread"][data-axis="effort"]'),
      ).toContainText('range 0%–100% across 2 people');
      await expect(
        placedCard(ada).locator('[data-testid="placement-spread"][data-axis="impact"]'),
      ).toContainText('range 10%–90% across 2 people');
      await expect(bo.getByTestId('placement-dot')).toHaveCount(1);
      await expect(bo.getByTestId('placement-dot-mine')).toHaveCount(1);
      await expect(
        placedCard(room.page).locator('[data-testid="placement-spread"][data-axis="effort"]'),
      ).toContainText('range 0%–100% across 2 people');
    } finally {
      await room.close();
    }
  });

  test('Consent Round: agreements and objections reveal the outcome and objected cards take rework', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'consent-round', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Compose proposals');
      await expect(room.page.getByTestId('verdict-board')).toBeVisible();
      await expect(room.page.getByTestId('composer-prefix')).toHaveText('We propose that ');

      await room.page.getByTestId('note-input').fill('we meet every Friday');
      await room.page.getByTestId('note-input').press('Enter');
      await expect(room.page.getByTestId('answer-saved')).toBeVisible();

      await ada.getByTestId('note-input').fill('we keep a decision log');
      await ada.getByTestId('note-input').press('Enter');
      await expect(ada.getByTestId('answer-saved')).toBeVisible();

      await advanceTo(room, 'Clarifying questions');
      await advanceTo(room, 'Quick reactions');
      await advanceTo(room, 'Consent round');
      await expect(room.page.getByTestId('next-up')).toContainText('if needed');
      await expect(room.page.getByTestId('verdict-card')).toHaveCount(2);
      await expect(room.page.getByTestId('verdict-board')).toContainText(
        'We propose that we meet every Friday',
      );
      await expect(room.page.getByTestId('verdict-board')).toContainText(
        'We propose that we keep a decision log',
      );

      const friday = (page: Page) =>
        page.getByTestId('verdict-card').filter({ hasText: 'we meet every Friday' });
      const log = (page: Page) =>
        page.getByTestId('verdict-card').filter({ hasText: 'we keep a decision log' });

      await expect(room.page.getByTestId('verdict-sealed')).toBeVisible();
      await expect(room.page.getByTestId('verdict-tallies')).toHaveCount(0);
      await expect(friday(room.page).getByTestId('verdict-outcome')).toHaveAttribute(
        'data-outcome',
        'pending',
      );

      for (const [page, objection] of [
        [room.page, false],
        [ada, false],
        [bo, true],
      ] as const) {
        await friday(page)
          .locator(
            `[data-testid="verdict-option"][data-option="${objection ? 'object' : 'agree'}"]`,
          )
          .click();
        await log(page).locator('[data-testid="verdict-option"][data-option="agree"]').click();
      }

      // Before the reveal Ada sees her own answer only; Bo's objection is not visible.
      await expect(ada.getByTestId('verdict-sealed')).toContainText('3 people have responded');
      await expect(friday(ada).getByTestId('verdict-outcome')).toHaveAttribute(
        'data-outcome',
        'pending',
      );
      await expect(
        friday(ada).locator('[data-testid="verdict-option"][data-option="object"]'),
      ).toHaveAttribute('aria-pressed', 'false');

      await advanceTo(room, 'Resolve objections');
      await expect(room.page.getByTestId('verdict-open')).toContainText('tallies are open');
      await expect(friday(room.page).getByTestId('verdict-outcome')).toHaveAttribute(
        'data-outcome',
        'objected',
      );
      await expect(friday(room.page).getByTestId('verdict-outcome')).toContainText('Objected');
      await expect(
        friday(room.page).locator('[data-testid="verdict-tally"][data-option="agree"]'),
      ).toContainText('2');
      await expect(
        friday(room.page).locator('[data-testid="verdict-tally"][data-option="object"]'),
      ).toContainText('1');
      await expect(log(room.page).getByTestId('verdict-outcome')).toHaveAttribute(
        'data-outcome',
        'agreed',
      );
      await expect(log(room.page).getByTestId('verdict-rework')).toHaveCount(0);
      await expect(friday(room.page).getByTestId('verdict-rework')).toBeVisible();

      await friday(bo).getByTestId('rework-input').fill('We meet every other Friday instead.');
      await friday(bo).getByTestId('rework-save').click();
      await expect(friday(bo).getByTestId('rework-note')).toContainText(
        'We meet every other Friday instead.',
      );
      await expect(friday(ada).getByTestId('rework-note')).toContainText(
        'We meet every other Friday instead.',
      );
      await expect(friday(ada).getByTestId('rework-note')).toContainText('Bo');

      // New words ask after the reason, which goes on the record with the decision.
      const edit = friday(room.page).getByTestId('proposal-edit-input');
      const why = friday(room.page).getByTestId('proposal-edit-driver');
      await expect(why).toHaveCount(0);
      await edit.fill('We propose that we meet every Friday at ten');
      await why.fill('mornings are free');
      await friday(room.page).getByTestId('proposal-edit-save').click();
      await expect(friday(ada)).toContainText('mornings are free');
      await expect(why).toHaveCount(0);
      await edit.fill('We propose that we meet every Friday at noon');
      await expect(friday(room.page).getByTestId('proposal-edit-form')).toContainText(
        'Does this reason still fit?',
      );
      await expect(why).toHaveValue('mornings are free');
    } finally {
      await room.close();
    }
  });

  test('Nine Whys: whys stack above the root, newest on top, and the depth indicator increments', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'nine-whys', []);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write the root purpose');
      await expect(room.page.getByTestId('chain-ladder')).toBeVisible();
      await expect(room.page.getByTestId('chain-ladder')).toHaveAttribute('data-direction', 'up');
      await room.page.getByTestId('chain-root-input').fill('We meet so people feel heard');
      await room.page.getByTestId('chain-root-save').click();
      await expect(room.page.getByTestId('chain-card')).toHaveCount(1);
      await expect(room.page.getByTestId('chain-depth')).toHaveText('Depth 1 of 9');
      await expect(room.page.getByTestId('chain-node-depth')).toHaveText('1');

      await advanceTo(room, 'Ask why, eight times');
      const root = room.page.getByTestId('chain-card').filter({
        hasText: 'We meet so people feel heard',
      });
      await root.getByTestId('chain-why').click();
      await room.page
        .getByTestId('chain-why-input')
        .fill('because decisions stick when people own them');
      await room.page.getByTestId('chain-why-save').click();
      await expect(room.page.getByTestId('chain-card')).toHaveCount(2);
      await expect(room.page.getByTestId('chain-depth')).toHaveText('Depth 2 of 9');
      await expect(
        room.page
          .getByTestId('chain-card')
          .filter({ hasText: 'decisions stick when people own them' }),
      ).toHaveAttribute('data-depth', '2');

      const second = room.page.getByTestId('chain-card').filter({
        hasText: 'because decisions stick when people own them',
      });
      await second.getByTestId('chain-why').click();
      await room.page.getByTestId('chain-why-input').fill('so the work reflects what people know');
      await room.page.getByTestId('chain-why-input').press('Enter');
      await expect(room.page.getByTestId('chain-card')).toHaveCount(3);
      await expect(room.page.getByTestId('chain-depth')).toHaveText('Depth 3 of 9');
      await expect(
        room.page
          .getByTestId('chain-card')
          .filter({ hasText: 'so the work reflects what people know' }),
      ).toHaveAttribute('data-depth', '3');
      await expect(room.page.getByTestId('chain-node-depth')).toHaveText(['1', '2', '3']);
    } finally {
      await room.close();
    }
  });

  test('Fishbowl: seats are open, the circle count updates, and a full circle refuses another seat', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const names = ['Ada', 'Bo', 'Cy', 'Dee', 'Eli'];
    const room = await newRoom(browser, 'fishbowl', names);
    const guests = names.map((_, index) => guest(room, index));
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...guests]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Frame the question');
      await room.page
        .getByTestId('spotlight-question-input')
        .fill('When did you feel heard in this room?');
      await room.page.getByTestId('spotlight-question-save').click();
      await expect(room.page.getByTestId('spotlight-question')).toContainText(
        'When did you feel heard in this room?',
      );

      await advanceTo(room, 'The open circle');
      const [ada] = guests;
      if (!ada) throw new Error('need Ada');
      await expect(room.page.getByTestId('spotlight-stage')).toHaveAttribute(
        'data-stage',
        'open-seats',
      );
      for (const page of [room.page, ada]) {
        await expect(page.getByTestId('seat-count')).toHaveText('0 of 5 seated');
        await expect(page.getByTestId('seat-empty')).toHaveCount(5);
        await expect(page.getByTestId('seat-chair')).toHaveCount(0);
      }

      // Ada takes a seat; everyone sees the count move and her chair appear.
      await ada.getByTestId('take-seat').click();
      await expect(ada.getByTestId('leave-seat')).toBeVisible();
      await expect(room.page.getByTestId('seat-count')).toHaveText('1 of 5 seated');
      await expect(room.page.getByTestId('seat-chair')).toHaveCount(1);
      await expect(room.page.getByTestId('seat-chair').getByTestId('seat-name')).toHaveText('Ada');
      await expect(room.page.getByTestId('seat-empty')).toHaveCount(4);

      // Leaving frees the chair at once.
      await ada.getByTestId('leave-seat').click();
      await expect(room.page.getByTestId('seat-count')).toHaveText('0 of 5 seated');
      await expect(room.page.getByTestId('seat-empty')).toHaveCount(5);
      await expect(ada.getByTestId('take-seat')).toBeEnabled();

      // Fill the five seats: the circle is full and the sixth person cannot take one.
      for (const page of guests) {
        await page.getByTestId('take-seat').click();
        await expect(page.getByTestId('leave-seat')).toBeVisible();
      }
      await expect(room.page.getByTestId('seat-count')).toHaveText('5 of 5 seated');
      await expect(room.page.getByTestId('seat-chair')).toHaveCount(5);
      await expect(room.page.getByTestId('seat-full-prompt')).toContainText('The circle is full');
      await expect(room.page.getByTestId('take-seat')).toBeDisabled();
      await expect(room.page.getByTestId('seat-empty')).toHaveCount(0);

      // The facilitator can free a seat for someone who steps away; the seat reopens.
      const adaChair = room.page.getByTestId('seat-chair').filter({ hasText: 'Ada' });
      await adaChair.getByTestId('free-seat').click();
      await expect(room.page.getByTestId('seat-count')).toHaveText('4 of 5 seated');
      await expect(room.page.getByTestId('seat-full-prompt')).toHaveCount(0);
      await expect(ada.getByTestId('take-seat')).toBeEnabled();
      await ada.getByTestId('take-seat').click();
      await expect(room.page.getByTestId('seat-count')).toHaveText('5 of 5 seated');
    } finally {
      await room.close();
    }
  });

  test('Brainwriting Round: handed cards are not your own, builds attach, and the budget caps spending', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, 'brainwriting-round', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    const ideas = [
      [room.page, 'Shared calendar', 'Hosty'],
      [ada, 'Two-minute weekly', 'Ada'],
      [bo, 'Pairing rota', 'Bo'],
    ] as const;
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada, bo]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write ideas');
      for (const [page, text] of ideas) {
        await page.getByTestId('note-input').fill(text);
        await page.getByTestId('note-input').press('Enter');
        await expect(page.getByTestId('answer-saved')).toBeVisible();
      }

      await advanceTo(room, 'Round 1 — build on a card');
      // A dealt idea stays on the table for the round: its author cannot set it aside.
      await expect(
        ada.getByTestId('composer-card-text').filter({ hasText: 'Two-minute weekly' }),
      ).toHaveCount(1);
      await expect(ada.getByTestId('composer-card-delete')).toHaveCount(0);
      for (const [page, ownIdea] of ideas) {
        await expect(page.getByTestId('build-card')).toBeVisible();
        const handed = (await page.getByTestId('build-card-text').textContent())?.trim() ?? '';
        expect(handed.length, 'a card is handed to every writer').toBeGreaterThan(0);
        expect(handed, 'nobody is handed their own card').not.toBe(ownIdea);
        const buildComposer = page
          .locator('[data-testid="step-composer"]')
          .filter({ has: page.getByTestId('build-card') });
        await buildComposer.getByTestId('note-input').fill(`Build on ${handed}`);
        await buildComposer.getByTestId('note-input').press('Enter');
        await expect(page.locator('[data-testid="step-composer"]')).toHaveCount(1);
      }
      // Every build landed in the room, attached to the routed card the writer was handed.
      await expect(
        room.page.locator('[data-testid="artifact"][data-artifact="builds"]'),
      ).toHaveCount(3);
      await expect(
        room.page.getByTestId('artifact-value').filter({ hasText: 'Build on' }),
      ).toHaveCount(3);

      await advanceTo(room, 'Round 2 — build on a card');
      await advanceTo(room, 'Round 3 — build on a card');
      await advanceTo(room, 'Spend the budget');

      await expect(room.page.getByTestId('budget-summary')).toBeVisible();
      await expect(room.page.getByTestId('budget-spent')).toHaveText('spent $0 of $100');
      await expect(room.page.getByTestId('budget-remaining')).toHaveText('$100 remaining');
      await expect(room.page.getByTestId('votes-sealed')).toContainText(
        'opens when this step ends',
      );

      // Six cards (three ideas and three builds); the budget backs other members' cards, so the
      // host's own idea and build take none. Each can carry up to $50 in $10 chips.
      const votes = room.page.getByTestId('artifact-vote');
      await expect(votes).toHaveCount(4);
      const first = votes.nth(0);
      const second = votes.nth(1);
      for (let chip = 1; chip <= 5; chip += 1) {
        await first.click();
        await expect(room.page.getByTestId('budget-spent')).toHaveText(
          `spent $${chip * 10} of $100`,
        );
      }
      await expect(first).toBeDisabled();
      await expect(first).toContainText('$50 on this card');
      await expect(room.page.getByTestId('budget-remaining')).toHaveText('$50 remaining');

      for (let chip = 1; chip <= 5; chip += 1) {
        await second.click();
        await expect(room.page.getByTestId('budget-spent')).toHaveText(
          `spent $${50 + chip * 10} of $100`,
        );
      }
      await expect(room.page.getByTestId('budget-remaining')).toHaveText('$0 remaining');
      for (let index = 0; index < 4; index += 1) {
        await expect(votes.nth(index)).toBeDisabled();
      }

      // Taking one chip back reopens $10 of budget.
      await room.page.getByTestId('artifact-unvote').nth(0).click();
      await expect(room.page.getByTestId('budget-spent')).toHaveText('spent $90 of $100');
      await expect(room.page.getByTestId('budget-remaining')).toHaveText('$10 remaining');
      await expect(first).toBeEnabled();
    } finally {
      await room.close();
    }
  });

  test('Statement Builder: per-slot cards and votes assemble the winning sentence', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'statement-builder', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada, bo]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write the pieces');
      const slot = (page: Page, slotId: string) =>
        page.locator(`[data-testid="slot-column"][data-slot="${slotId}"]`);

      // Two slots are used: who and what (the why stays empty).
      for (const [page, slotId, text] of [
        [room.page, 'who', 'the product team'],
        [room.page, 'what', 'ship a weekly changelog'],
        [ada, 'who', 'every team'],
        [ada, 'what', 'share one lesson each Friday'],
      ] as const) {
        await slot(page, slotId).getByTestId('slot-input').fill(text);
        await slot(page, slotId).getByTestId('slot-input').press('Enter');
        await expect(slot(page, slotId).getByTestId('slot-saved')).toContainText('Saved.');
      }
      await expect(slot(room.page, 'why').getByTestId('slot-empty')).toBeVisible();

      await advanceTo(room, 'Vote in each slot');
      for (const page of [room.page, ada, bo]) {
        await expect(page.getByTestId('statement-sealed')).toBeVisible();
        await expect(page.getByTestId('statement-preview-note')).toBeVisible();
        await expect(slot(page, 'who').getByTestId('slot-card')).toHaveCount(2);
        await expect(slot(page, 'what').getByTestId('slot-card')).toHaveCount(2);
        await expect(slot(page, 'why').getByTestId('slot-card')).toHaveCount(0);
      }

      // Every person puts one dot on Ada's who card and one dot on Hosty's what card; while
      // the ballot is sealed, each slot tally shows only this person's own dots.
      for (const page of [room.page, ada, bo]) {
        await statementCard(page, 'who', 'every team').getByTestId('slot-dot').click();
        await statementCard(page, 'what', 'ship a weekly changelog')
          .getByTestId('slot-dot')
          .click();
      }
      await expect(room.page.locator('[data-testid="slot-tally"][data-slot="who"]')).toContainText(
        'Your dots: 1 · 1 point',
      );
      await expect(room.page.locator('[data-testid="slot-tally"][data-slot="what"]')).toContainText(
        'Your dots: 1 · 1 point',
      );

      await advanceTo(room, 'Read the statement');
      await expect(room.page.getByTestId('statement-sealed')).toHaveCount(0);
      // After the vote the pieces are settled: no composer is shown (the engine refuses too).
      await expect(room.page.getByTestId('slot-composer')).toHaveCount(0);
      await expect(room.page.getByTestId('statement-assembled')).toHaveAttribute(
        'data-complete',
        'false',
      );
      await expect(room.page.getByTestId('statement-assembled')).toContainText(
        'every team will ship a weekly changelog so that [Why]',
      );
      await expect(room.page.getByTestId('statement-missing')).toContainText('Why');
      await expect(slot(room.page, 'who').getByTestId('slot-leader')).toContainText('every team');
      await expect(slot(room.page, 'what').getByTestId('slot-leader')).toContainText(
        'ship a weekly changelog',
      );
      await expect(slot(room.page, 'who').getByTestId('slot-leading')).toHaveCount(1);
      await expect(slot(room.page, 'what').getByTestId('slot-leading')).toHaveCount(1);

      // Each person answers, slot by slot, whether the assembled sentence fits.
      const fitWho = ada.locator('[data-testid="score-question"][data-question="who"]');
      await expect(ada.getByTestId('score-question')).toHaveCount(3);
      await fitWho.locator('[data-testid="score-level"][data-level="green"]').click();
      await expect(
        fitWho.locator('[data-testid="score-level"][data-level="green"]'),
      ).toHaveAttribute('aria-pressed', 'true');

      // Beside the colour, a card says what would fit.
      await ada.getByTestId('note-input').fill('What: say which day');
      await ada.getByTestId('note-input').press('Enter');
      await expect(ada.getByTestId('answer-saved')).toBeVisible();
      // An amber answer sends the room to one rework round: the last step's press is "Next".
      await ada
        .locator('[data-testid="score-question"][data-question="what"]')
        .locator('[data-testid="score-level"][data-level="amber"]')
        .click();
      await expect(room.page.getByTestId('loop-notice')).toContainText(
        'Rework the slots that did not fit',
      );
      await expect(room.page.getByTestId('finish-structure')).toHaveCount(0);
      await advanceTo(room, 'Rework the slots that did not fit');
      // What would fit is there to read while the room rewords, with nowhere to write more.
      await expect(bo.getByText('What: say which day')).toBeVisible();
      await expect(bo.getByTestId('note-input')).toHaveCount(0);
      // The pieces open again for a better card, and the second vote replaces the first.
      await slot(ada, 'what').getByTestId('slot-input').fill('share one lesson every Friday');
      await slot(ada, 'what').getByTestId('slot-input').press('Enter');
      await expect(slot(ada, 'what').getByTestId('slot-saved')).toContainText('Saved.');
      for (const page of [room.page, ada, bo]) {
        await statementCard(page, 'who', 'every team').getByTestId('slot-dot').click();
        await statementCard(page, 'what', 'share one lesson every Friday')
          .getByTestId('slot-dot')
          .click();
      }
      await advanceTo(room, 'Read the statement');
      await expect(room.page.getByTestId('statement-assembled')).toContainText(
        'every team will share one lesson every Friday so that [Why]',
      );
      // The second reading says what the rework changed, and is the same step again.
      await expect(bo.getByTestId('statement-changes')).toContainText('What, before: “');
      await expect(bo.getByTestId('statement-changes').getByRole('listitem')).toHaveCount(1);
      await expect(bo.getByTestId('step-place')).toHaveText('step 3 of 3, again');
      // On a desktop a long prompt is whole for members too, with nothing to open.
      expect(
        await bo.getByTestId('step-prompt').evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(2);
      await expect(bo.getByRole('button', { name: 'Read all of it' })).toHaveCount(0);
      await bo.screenshot({ path: test.info().outputPath('second-reading.png') });
      await room.page.screenshot({ path: test.info().outputPath('second-reading-host.png') });
      await expect(bo.getByText('What: say which day')).toHaveCount(0);
      // The second reading is the last: the press finishes the structure.
      await expect(room.page.getByTestId('loop-notice')).toHaveCount(0);
      await expect(room.page.getByTestId('finish-structure')).toBeVisible();
    } finally {
      await room.close();
    }
  });

  test('Value Chain Map: the group places components together and links them with depends-on', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'value-chain-map', ['Ada', 'Bo']);
    const ada = guest(room, 0);
    const bo = guest(room, 1);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada, bo]);
      await expect(room.page.getByTestId('step-title')).toHaveText('List the components');
      for (const [page, text] of [
        [room.page, 'Checkout API'],
        [ada, 'Payment provider'],
        [bo, 'User app'],
      ] as const) {
        await page.getByTestId('note-input').fill(text);
        await page.getByTestId('note-input').press('Enter');
        await expect(page.getByTestId('answer-saved')).toBeVisible();
      }

      await advanceTo(room, 'Place the components');
      for (const page of [room.page, ada, bo]) {
        await expect(page.getByTestId('placement-board')).toBeVisible();
        await expect(page.getByTestId('placement-unplaced')).toHaveCount(3);
      }

      // Any member of the group moves the shared dots: Hosty places one, Ada another, Bo the third.
      const checkoutId = await placeCardFromKeyboard(room.page, 'Checkout API', [
        'Home',
        'Shift+ArrowUp',
        'Shift+ArrowUp',
      ]);
      const paymentId = await placeCardFromKeyboard(ada, 'Payment provider', [
        'End',
        'Shift+ArrowDown',
        'Shift+ArrowDown',
      ]);
      const userAppId = await placeCardFromKeyboard(bo, 'User app', [
        'Shift+ArrowUp',
        'Shift+ArrowUp',
      ]);
      expect([checkoutId, paymentId, userAppId].every((id) => id.length > 0)).toBe(true);

      // The whole group shares one map: every page sees all three dots and their values.
      for (const page of [room.page, ada, bo]) {
        await expect(page.getByTestId('placement-unplaced')).toHaveCount(0);
        await expect(page.getByTestId('placement-dot-mine')).toHaveCount(3);
      }
      await expect(
        ada.locator(`[data-testid="placement-card"][data-note="${checkoutId}"]`),
      ).toContainText('Your group: Evolution 0%, Visibility to the user 90%');
      await expect(
        room.page.locator(`[data-testid="placement-card"][data-note="${paymentId}"]`),
      ).toContainText('Your group: Evolution 100%, Visibility to the user 10%');

      await advanceTo(room, 'Draw dependencies');
      await expect(room.page.getByTestId('value-chain-map')).toBeVisible();
      await expect(room.page.getByTestId('value-chain-node')).toHaveCount(3);
      const chainBoard = room.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(chainBoard.locator('[data-axis="evolution"]')).toHaveCount(1);
      await expect(chainBoard.locator('[data-axis="visibility"]')).toHaveCount(1);
      await expect(chainBoard.locator('[data-text="axis.evolution.label"]')).toHaveText(
        'Evolution',
      );
      await expect(chainBoard.locator('[data-text="axis.visibility.label"]')).toHaveText(
        'Visibility to the user',
      );
      await expect(chainBoard.locator('[data-text="slot.stop-custom"]')).toHaveText('Custom-built');
      await expect(chainBoard.locator('[data-text="slot.stop-product"]')).toHaveText('Product');
      await expect(chainBoard.locator('[data-text="axis.evolution.high"]')).toHaveText('Commodity');
      // The plane board replaces the network map's ring map.
      await expect(room.page.locator('.svelte-flow')).toHaveCount(0);
      // The nodes sit by the board's paths: Checkout is least evolved and more visible.
      const checkoutBox = await room.page
        .locator(`[data-testid="value-chain-node"][data-note="${checkoutId}"]`)
        .boundingBox();
      const paymentBox = await room.page
        .locator(`[data-testid="value-chain-node"][data-note="${paymentId}"]`)
        .boundingBox();
      if (checkoutBox === null || paymentBox === null) {
        throw new Error('the placed value chain nodes must be laid out');
      }
      expect(paymentBox.x).toBeGreaterThan(checkoutBox.x);
      expect(checkoutBox.y).toBeLessThan(paymentBox.y);
      const paymentRow = room.page.locator(
        `[data-testid="value-chain-component"][data-note="${paymentId}"]`,
      );
      await paymentRow.getByTestId('value-chain-link-target').selectOption(checkoutId);
      await expect(room.page.getByTestId('link-picker')).toBeVisible();
      await room.page.getByTestId('link-pick-depends-on').click();

      const link = room.page.getByTestId('value-chain-link');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('data-relation', 'depends-on');
      await expect(link).toContainText('Payment provider depends-on Checkout API');
      await expect(room.page.locator('.vc-edges line')).toHaveCount(1);

      // The link reaches the rest of the room too.
      await expect(ada.getByTestId('value-chain-link')).toContainText(
        'Payment provider depends-on Checkout API',
      );
      await expect(ada.getByTestId('value-chain-node')).toHaveCount(3);
      await expect(
        ada.locator(`[data-testid="value-chain-node"][data-note="${paymentId}"]`),
      ).toBeVisible();
      await expect(
        ada.locator(`[data-testid="value-chain-node"][data-note="${userAppId}"]`),
      ).toBeVisible();
    } finally {
      await room.close();
    }
  });

  test('Value Chain Map: one person can add two components and keeps both', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'value-chain-map', ['Ada']);
    const ada = guest(room, 0);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada]);
      await expect(room.page.getByTestId('step-title')).toHaveText('List the components');
      const writing = [
        [room.page, ['Checkout API', 'Payment provider']],
        [ada, ['User app', 'Email']],
      ] as const;
      for (const [page, texts] of writing) {
        for (const text of texts) {
          await page.getByTestId('note-input').fill(text);
          await page.getByTestId('note-input').press('Enter');
          await expect(
            page.getByTestId('artifact-value-card').filter({ hasText: text }),
          ).toHaveCount(1);
          await expect(page.getByTestId('composer-card').filter({ hasText: text })).toHaveCount(1);
        }
        await expect(page.getByTestId('composer-card')).toHaveCount(2);
      }

      await advanceTo(room, 'Place the components');
      for (const page of [room.page, ada]) {
        await expect(page.getByTestId('placement-unplaced')).toHaveCount(4);
      }
    } finally {
      await room.close();
    }
  });

  test('Side boards: a recipe carries them, and a guest posts and marks an item addressed before start', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const hostContext = await browser.newContext();
    const host = await hostContext.newPage();
    let agent: ScriptedAgent | null = null;
    let guestJoiner: Joiner | null = null;
    try {
      await openHostRoom(host);
      await host.getByTestId('builder-template').filter({ hasText: 'Kickoff' }).click();
      await expect(host.getByTestId('builder-entry')).toHaveCount(3);

      // The recipe's boards survive the builder's export as a string the room can carry.
      const details = host.locator('details', { hasText: 'Export text' });
      await details.locator('summary').click();
      const exported = JSON.parse(
        (await host.getByTestId('builder-export-text').textContent()) ?? '{}',
      ) as { string?: { boards?: { id: string }[] } };
      expect(exported.string?.boards?.map((board) => board.id)).toEqual([
        'parking-lot',
        'agreements',
        'decisions',
      ]);
      const invite = (await host.getByTestId('invite-url').textContent()) ?? '';

      // A string the room carries before start: an agent proposes the recipe and the host accepts.
      agent = await joinAgent(invite, { name: 'Claude', scope: ['observe', 'design'] });
      await expect(host.getByTestId('knock')).toContainText('Claude');
      await admit(host, 'Claude');
      await expect
        .poll(
          () =>
            agent?.peer.state.roster.find((member) => member.peer === agent?.peer.peerId)
              ?.capabilities ?? [],
          { timeout: 30_000 },
        )
        .toContain('design');
      expect(exported.string).toBeDefined();
      const proposal = await agent.tool('propose_string', {
        string: exported.string ?? {},
      });
      expect(proposal.isError, proposal.text).toBe(false);
      await expect(host.getByTestId('proposal-panel')).toBeVisible({ timeout: 30_000 });
      await host.getByTestId('accept-proposal').click();
      await expect(host.getByTestId('proposal-panel')).toHaveCount(0, { timeout: 30_000 });
      await expect(host.getByTestId('builder-status')).toContainText(
        'Claude’s string is now the draft',
      );

      guestJoiner = await knocker(browser, invite, 'Ada');
      await expect(host.getByTestId('knock')).toHaveCount(1);
      await admit(host, 'Ada');
      await expect(guestJoiner.page.getByTestId('own-name')).toHaveText('Ada');
      await expect(guestJoiner.page.getByTestId('flow-not-started')).toBeVisible();

      // Before start, the guest opens the boards drawer from the rail and posts to the parking lot.
      await expect(guestJoiner.page.getByTestId('rail-boards')).toBeVisible();
      await guestJoiner.page.getByTestId('rail-boards').click();
      const sheet = guestJoiner.page.getByTestId('sheet-boards');
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId('board')).toHaveCount(3);
      const parking = sheet.locator('[data-testid="board"][data-board="parking-lot"]');
      await expect(parking).toBeVisible();
      await parking.getByTestId('board-input').fill('Revisit onboarding next week');
      await parking.getByTestId('board-add').click();
      const noteUnit = parking.getByTestId('board-note-unit');
      const note = noteUnit.getByTestId('board-note');
      await expect(note).toHaveCount(1);
      await expect(note).toContainText('Revisit onboarding next week');
      await expect(note).toHaveAttribute('data-status', 'open');

      // The host sees the item in the same drawer before start.
      await expect(host.getByTestId('rail-boards')).toBeVisible();
      await host.getByTestId('rail-boards').click();
      const hostParking = host
        .getByTestId('sheet-boards')
        .locator('[data-testid="board"][data-board="parking-lot"]');
      await expect(hostParking.getByTestId('board-note')).toContainText(
        'Revisit onboarding next week',
      );

      // The group closes its own loop: the guest marks it addressed and both pages update.
      await noteUnit.getByTestId('board-mark').click();
      await expect(note).toHaveAttribute('data-status', 'addressed');
      await expect(note.getByTestId('board-note-status')).toContainText('addressed');
      await expect(parking.getByTestId('board-open-count')).toHaveText('0 open');
      await expect(parking.getByTestId('board-empty')).toHaveCount(0);
      await expect(hostParking.getByTestId('board-note')).toHaveAttribute(
        'data-status',
        'addressed',
      );
      await expect(hostParking.getByTestId('board-open-count')).toHaveText('0 open');
    } finally {
      await agent?.close();
      await guestJoiner?.context.close();
      await hostContext.close();
    }
  });
});
