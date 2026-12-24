import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { advanceTo, newRoom, type Room } from './helpers';

/**
 * 25/10 Crowdsourcing, end to end (catalog Phase 8): the challenge is pinned, ideas are written
 * privately, and five rating rounds route each card blind to a stranger. Ratings stay hidden
 * until the facilitator counts down to the ranked result.
 *
 * Six people sit in the room: the host (who is also seated and rates) and five guests. Every
 * "never sees" assertion is about the card-mill page, not the room as a whole.
 */

const STRUCTURE = '25-10-crowdsourcing';
const CHALLENGE = 'Make the next meeting worth attending';
const HOST = 'Hosty';
const GUESTS = ['Ada', 'Ben', 'Cy', 'Dee', 'Eli'];
/** No names in the ideas, so a card that shows its author is caught by its text. */
const IDEAS = [
  'Shared lunch tables',
  'Teach-back on Fridays',
  'A silent first minute',
  'Rotate the chair',
  'Name tags in pencil',
  'Walk the backlog together',
];

/** One person in the room: their page, their idea, and where they sit in the seating order. */
interface Seat {
  readonly name: string;
  readonly page: Page;
  readonly index: number;
  readonly idea: string;
}

function seatsOf(room: Room): Seat[] {
  return [
    { name: HOST, page: room.page, index: 0, idea: IDEAS[0] ?? '' },
    ...room.guests.map((guest, offset) => ({
      name: GUESTS[offset] ?? '',
      page: guest.page,
      index: offset + 1,
      idea: IDEAS[offset + 1] ?? '',
    })),
  ];
}

/** The page's horizontal extent, for the 360px assertion. */
async function scrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

/** Start the session, pin the challenge, and have every seat write one idea in private. */
async function ideate(room: Room, seats: readonly Seat[]): Promise<void> {
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText('Challenge');
  await room.page.getByTestId('mill-challenge-input').fill(CHALLENGE);
  await room.page.getByTestId('mill-challenge-save').click();
  await advanceTo(room, 'Bold ideas');
  for (const seat of seats) {
    await seat.page.getByTestId('mill-idea-input').fill(seat.idea);
    await seat.page.getByTestId('mill-idea-add').click();
    await expect(seat.page.getByTestId('mill-idea')).toHaveCount(1);
  }
}

/**
 * Advance to round `round` and have every seat read the card it is handed and score it. The
 * score is deterministic per seat and round so a test can predict it. Returns each seat's card.
 */
async function rateRound(
  room: Room,
  seats: readonly Seat[],
  round: number,
): Promise<Map<string, string>> {
  await advanceTo(room, `Round ${round} of 5`);
  const shown = new Map<string, string>();
  for (const seat of seats) {
    await expect(seat.page.getByTestId('mill-card-text')).toHaveCount(1);
    shown.set(seat.name, (await seat.page.getByTestId('mill-card-text').textContent()) ?? '');
    const score = ((seat.index + round) % 5) + 1;
    await seat.page.getByTestId(`mill-score-${score}`).click();
    await expect(seat.page.getByTestId('mill-rated')).toHaveText(
      `Rated ${score}. The card moves on when the round ends.`,
    );
  }
  return shown;
}

/** Run all five rating rounds and return every card each seat was handed, in order. */
async function rateAllRounds(room: Room, seats: readonly Seat[]): Promise<Map<string, string[]>> {
  const handed = new Map<string, string[]>(seats.map((seat) => [seat.name, []]));
  for (let round = 1; round <= 5; round += 1) {
    const shown = await rateRound(room, seats, round);
    for (const [name, text] of shown) handed.get(name)?.push(text);
  }
  return handed;
}

/** The facilitator moves to the countdown step; the held ratings are released by the button. */
async function reachCountdown(room: Room): Promise<void> {
  await advanceTo(room, 'Countdown');
}

test.describe('25/10 Crowdsourcing in the browser', () => {
  test('the challenge is pinned above the cards', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      for (const seat of seats) {
        await expect(seat.page.getByTestId('mill-challenge-banner')).toContainText(CHALLENGE);
      }
      await advanceTo(room, 'Round 1 of 5');
      for (const seat of seats) {
        await expect(seat.page.getByTestId('mill-challenge-banner')).toContainText(CHALLENGE);
      }
    } finally {
      await room.close();
    }
  });

  test('each person writes an idea privately', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      for (const seat of seats) {
        await expect(seat.page.getByTestId('mill-idea')).toHaveCount(1);
        await expect(seat.page.getByTestId('mill-idea').locator('.note-text')).toHaveText(
          seat.idea,
        );
        for (const other of seats) {
          if (other === seat) continue;
          await expect(seat.page.getByTestId('mill-card-text')).toHaveCount(0);
          await expect(seat.page.getByTestId('card-mill')).not.toContainText(other.idea);
        }
      }
    } finally {
      await room.close();
    }
  });

  test('in round 1 each sees a stranger card, without an author, and rates it', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      const shown = await rateRound(room, seats, 1);
      for (const seat of seats) {
        const card = shown.get(seat.name) ?? '';
        const strangers = seats.filter((other) => other !== seat).map((other) => other.idea);
        expect(strangers, `${seat.name} is handed a stranger's idea`).toContain(card);
        expect(card, `${seat.name} is not handed their own idea`).not.toBe(seat.idea);
      }
    } finally {
      await room.close();
    }
  });

  test('across rounds one to five nobody is handed the same card twice', async ({ browser }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      const handed = await rateAllRounds(room, seats);
      for (const seat of seats) {
        const cards = handed.get(seat.name) ?? [];
        expect(cards).toHaveLength(5);
        expect(new Set(cards).size, `${seat.name} is handed five different cards`).toBe(5);
        expect(cards, `${seat.name} is never handed their own card`).not.toContain(seat.idea);
      }
    } finally {
      await room.close();
    }
  });

  test('ratings stay hidden until the countdown', async ({ browser }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      await rateRound(room, seats, 1);
      await rateRound(room, seats, 2);
      for (const seat of seats) {
        await expect(seat.page.getByTestId('mill-total')).toHaveCount(0);
        await expect(seat.page.getByTestId('mill-result')).toHaveCount(0);
      }
      await rateRound(room, seats, 3);
      await rateRound(room, seats, 4);
      await rateRound(room, seats, 5);
      await reachCountdown(room);
      for (const seat of seats) {
        if (seat.page === room.page) continue;
        await expect(seat.page.getByTestId('mill-waiting')).toHaveText(
          'Waiting for the countdown.',
        );
        await expect(seat.page.getByTestId('mill-total')).toHaveCount(0);
      }
    } finally {
      await room.close();
    }
  });

  test('the countdown reveals the ranked cards with their totals', async ({ browser }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      await rateAllRounds(room, seats);
      await reachCountdown(room);
      await room.page.getByTestId('mill-count-down').click();

      const results = room.page.getByTestId('mill-result');
      await expect(results).toHaveCount(seats.length, { timeout: 20_000 });
      const ranks = await results.evaluateAll((items) =>
        items.map((item) => Number(item.getAttribute('data-rank'))),
      );
      const totals = (await results.getByTestId('mill-total').allTextContents()).map(Number);
      expect(ranks, 'the ranks run from the top down').toEqual([...ranks].sort((a, b) => a - b));
      expect(totals, 'the totals fall down the ranked column').toEqual(
        [...totals].sort((a, b) => b - a),
      );
      for (const total of totals) expect(total).toBeGreaterThanOrEqual(5);
      await expect(results.filter({ hasText: '5 scores' })).toHaveCount(seats.length);
      await expect(room.page.getByTestId('mill-yours')).toHaveCount(1);

      const guest = room.guests[0];
      if (!guest) throw new Error('the countdown test needs a guest');
      await expect(guest.page.getByTestId('mill-result')).toHaveCount(seats.length, {
        timeout: 20_000,
      });
    } finally {
      await room.close();
    }
  });

  test('keys 1 to 5 rate the routed card', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, STRUCTURE, GUESTS);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      await advanceTo(room, 'Round 1 of 5');
      const ada = room.guests[0];
      if (!ada) throw new Error('the keyboard test needs a guest');
      await ada.page.keyboard.press('4');
      await expect(ada.page.getByTestId('mill-score-4')).toHaveAttribute('aria-pressed', 'true');
      await expect(ada.page.getByTestId('mill-rated')).toHaveText(
        'Rated 4. The card moves on when the round ends.',
      );
      await ada.page.keyboard.press('2');
      await expect(ada.page.getByTestId('mill-score-2')).toHaveAttribute('aria-pressed', 'true');
      await expect(ada.page.getByTestId('mill-score-4')).toHaveAttribute('aria-pressed', 'false');
      await expect(ada.page.getByTestId('mill-rated')).toHaveText(
        'Rated 2. The card moves on when the round ends.',
      );
    } finally {
      await room.close();
    }
  });

  test('360px: the card is the column note width and buttons stay at least 44px', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const phone: BrowserContextOptions = { viewport: { width: 360, height: 720 } };
    const room = await newRoom(browser, STRUCTURE, GUESTS, phone);
    try {
      const seats = seatsOf(room).filter((seat) => seat.page !== room.page);
      await ideate(room, seatsOf(room));
      await advanceTo(room, 'Round 1 of 5');
      for (const seat of seats) {
        expect(
          await scrollWidth(seat.page),
          `${seat.name} has no horizontal overflow`,
        ).toBeLessThanOrEqual(360);
        const card = await seat.page.getByTestId('mill-card').boundingBox();
        const columnWidth = await seat.page.evaluate(() => {
          const probe = document.createElement('div');
          probe.style.width = 'var(--note-col-w)';
          probe.style.position = 'absolute';
          probe.style.visibility = 'hidden';
          document.body.append(probe);
          const width = probe.getBoundingClientRect().width;
          probe.remove();
          return width;
        });
        expect(
          Math.abs((card?.width ?? 0) - columnWidth),
          `${seat.name}'s card is the column note width`,
        ).toBeLessThanOrEqual(2);
        for (let score = 1; score <= 5; score += 1) {
          const box = await seat.page.getByTestId(`mill-score-${score}`).boundingBox();
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
      }
    } finally {
      await room.close();
    }
  });

  test('reduced motion: the countdown jumps to the result', async ({ browser }) => {
    test.setTimeout(300_000);
    const still: BrowserContextOptions = { reducedMotion: 'reduce' };
    const room = await newRoom(browser, STRUCTURE, GUESTS, still);
    try {
      const seats = seatsOf(room);
      await ideate(room, seats);
      await rateAllRounds(room, seats);
      await reachCountdown(room);
      await room.page.getByTestId('mill-count-down').click();
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('mill-result')).toHaveCount(seats.length, {
          timeout: 5_000,
        });
        await expect(guest.page.getByTestId('mill-number')).toHaveCount(0);
      }
    } finally {
      await room.close();
    }
  });
});
