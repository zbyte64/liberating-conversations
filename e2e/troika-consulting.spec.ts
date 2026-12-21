import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { advanceTo, consoleClick, finishStructure, newRoom, writeNote, type Room } from './helpers';

/**
 * Troika Consulting, end to end (Phase 8; contract §4): a client's challenge sits on their seat,
 * the consultants talk among themselves while the client listens and their ideas stay theirs,
 * the turn-back shows the ideas and keeps the client's takeaways private, the client rotates
 * each round, the facilitator sees every group, a keyboard can add an idea, a phone fits, and
 * reduced motion turns the chair at once.
 *
 * The host is a seated human too: a room of three guests and the host forms one foursome, and
 * the client of round 1 is the first member in roster order, which is the host.
 */

const HOST = 'Hosty';
const NAMES = ['Ada', 'Grace', 'Ben'];
const SIX = [...NAMES, 'Cy', 'Dot', 'Eve'];

const challengeOf = (name: string): string => `${name} is stuck on the launch`;

const REFLECT = 'Reflect — your challenge';
const PRESENT_1 = 'Round 1 — Present';
const QUESTIONS_1 = 'Round 1 — Questions';
const CONSULT_1 = 'Round 1 — Consult';
const TAKEAWAYS_1 = 'Round 1 — Takeaways';
const PRESENT_2 = 'Round 2 — Present';

interface Seated {
  readonly name: string;
  readonly page: Page;
}

/** Every seated human of the room: the host first, then the guests in the order they were named. */
function seated(room: Room, names: readonly string[]): Seated[] {
  return [
    { name: HOST, page: room.page },
    ...room.guests.map((guest, index) => ({ name: names[index] as string, page: guest.page })),
  ];
}

/** A room of the named guests plus the host, started, with every seat's challenge written. */
async function startGroup(
  browser: Browser,
  names: readonly string[],
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'troika-consulting', names, guestOptions);
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText(REFLECT);
  for (const seat of seated(room, names)) {
    await seat.page.getByTestId('artifact-input').fill(challengeOf(seat.name));
    await seat.page.getByTestId('artifact-save').click();
  }
  return room;
}

/** Advance the room and wait until every seat's page shows the new step. */
async function advanceAll(room: Room, names: readonly string[], title: string): Promise<void> {
  await advanceTo(room, title);
  for (const seat of seated(room, names)) {
    await expect(seat.page.getByTestId('step-title')).toHaveText(title);
  }
}

/**
 * Index into `seated(room, names)` of the round's client, read from a guest's table: the chair the
 * group marks as the client's. A guest's page has one table, so the chair is unambiguous there.
 */
async function clientIndex(room: Room, names: readonly string[]): Promise<number> {
  const chair = room.guests[0]!.page.locator('[data-testid="troika-chair"][data-client="true"]');
  await expect(chair).toHaveCount(1);
  const label = ((await chair.textContent()) ?? '').trim();
  return [HOST, ...names].findIndex((name) => label.startsWith(name));
}

function scrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

test.describe('Troika Consulting in the browser (Phase 8)', () => {
  test('the client’s challenge sits on their seat for the consultants to see', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      const consultant = seats[(client + 1) % seats.length]!.page;
      await expect(consultant.getByTestId('troika-challenge').locator('.note-text')).toHaveText(
        challengeOf(seats[client]!.name),
      );
    } finally {
      await room.close();
    }
  });

  test('in consult the client listens and never sees the consultants’ ideas', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      const clientPage = seats[client]!.page;
      const [first, second] = seats.filter((_, index) => index !== client);
      await expect(clientPage.getByTestId('troika-listening')).toBeVisible();
      await expect(clientPage.getByTestId('troika-ideas')).toHaveCount(0);

      await writeNote(first!.page, 'Name the two bottlenecks');
      await expect(second!.page.getByTestId('troika-ideas')).toContainText(
        'Name the two bottlenecks',
      );
      // The session surface, not the page: a facilitating host keeps the session export.
      await expect(
        clientPage.getByTestId('troika-seats').getByText('Name the two bottlenecks'),
      ).toHaveCount(0);
    } finally {
      await room.close();
    }
  });

  test('at the turn-back the client sees the ideas, and their takeaways stay theirs', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      const clientPage = seats[client]!.page;
      const consultants = seats.filter((_, index) => index !== client);
      await writeNote(consultants[0]!.page, 'Pilot the review on one team');

      await advanceAll(room, NAMES, TAKEAWAYS_1);
      await expect(clientPage.getByTestId('troika-ideas')).toContainText(
        'Pilot the review on one team',
      );
      await clientPage
        .getByTestId('troika-takeaways')
        .getByTestId('note-input')
        .fill('Keep the pilot small');
      await clientPage.getByTestId('troika-takeaways').getByTestId('note-input').press('Enter');
      await expect(clientPage.getByTestId('troika-takeaways')).toContainText(
        'Keep the pilot small',
      );
      for (const consultant of consultants) {
        await expect(consultant.page.getByTestId('troika-ideas')).toContainText(
          'Pilot the review on one team',
        );
        await expect(consultant.page.getByText('Keep the pilot small')).toHaveCount(0);
      }
    } finally {
      await room.close();
    }
  });

  test('round 2 rotates the client to the next member of the group', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      const first = await clientIndex(room, NAMES);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      await advanceAll(room, NAMES, TAKEAWAYS_1);
      await advanceAll(room, NAMES, PRESENT_2);
      const second = await clientIndex(room, NAMES);
      expect(second).not.toBe(first);
      const seats = seated(room, NAMES);
      await expect(seats[second]!.page.getByTestId('troika-challenge')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('the facilitator sees every group and its phase', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, SIX);
    try {
      await advanceAll(room, SIX, PRESENT_1);
      const grid = room.page.getByTestId('troika-grid');
      await expect(grid).toBeVisible();
      await expect(room.page.getByTestId('troika-group-card')).toHaveCount(2);
      // Seven seated humans (six guests and the host) split into a trio and a foursome.
      await expect(grid.getByTestId('troika-chair')).toHaveCount(SIX.length + 1);
      await expect(room.page.getByTestId('troika-phase')).toHaveAttribute('data-phase', 'present');
    } finally {
      await room.close();
    }
  });

  test('a consultant adds an idea with the keyboard alone', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      const consultant = seats.find((_, index) => index !== client)!.page;
      const composer = consultant.getByTestId('troika-ideas').getByTestId('note-input');
      await composer.focus();
      await expect(composer).toBeFocused();
      await consultant.keyboard.type('Pair the reviews');
      await consultant.keyboard.press('Enter');
      await expect(consultant.getByTestId('troika-ideas')).toContainText('Pair the reviews');
    } finally {
      await room.close();
    }
  });

  test('a takeaway never appears in another person’s export and has no release button', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await startGroup(browser, NAMES);
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      // Takeaways are author-only: the console offers no release button for them.
      await expect(
        room.page.locator('[data-testid="facilitator-console"] [data-testid^="release-wall-"]'),
      ).toHaveCount(0);
      await advanceAll(room, NAMES, TAKEAWAYS_1);
      await expect(
        room.page.locator('[data-testid="facilitator-console"] [data-testid^="release-wall-"]'),
      ).toHaveCount(0);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      const clientPage = seats[client]!.page;
      await clientPage
        .getByTestId('troika-takeaways')
        .getByTestId('note-input')
        .fill('PRIVATE TAKEAWAY E2E');
      await clientPage.getByTestId('troika-takeaways').getByTestId('note-input').press('Enter');
      await expect(clientPage.getByTestId('troika-takeaways')).toContainText(
        'PRIVATE TAKEAWAY E2E',
      );

      // Run to the end so everybody has an export: the client's takeaway stays theirs.
      for (let guard = 0; guard < 40; guard += 1) {
        if ((await room.page.getByTestId('finish-structure').count()) > 0) break;
        await consoleClick(room.page, 'advance-step');
      }
      await expect(room.page.getByTestId('finish-structure')).toBeVisible();
      await finishStructure(room.page);
      const other = seats.find((_, index) => index !== client)?.page;
      if (!other) throw new Error('another person is needed for the export check');
      const panel = other.getByTestId('session-export');
      await expect(panel).toBeVisible({ timeout: 15_000 });
      const details = panel.locator('details');
      await details.locator('summary').click();
      const text = (await panel.getByTestId('export-text').textContent()) ?? '';
      expect(text).not.toContain('PRIVATE TAKEAWAY E2E');
    } finally {
      await room.close();
    }
  });

  test('a Troika board fits a 360px phone with no horizontal overflow', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES, { viewport: { width: 360, height: 720 } });
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      // The guests are on phones; the host stays at the desktop size.
      for (const guest of room.guests) {
        expect(await scrollWidth(guest.page)).toBeLessThanOrEqual(360);
      }
    } finally {
      await room.close();
    }
  });

  test('under reduced motion the client’s chair turns at once', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startGroup(browser, NAMES, { reducedMotion: 'reduce' });
    try {
      await advanceAll(room, NAMES, PRESENT_1);
      await advanceAll(room, NAMES, QUESTIONS_1);
      await advanceAll(room, NAMES, CONSULT_1);
      const seats = seated(room, NAMES);
      const client = await clientIndex(room, NAMES);
      // The facilitator's page also draws the grid; the own table comes last in the surface.
      const chair = seats[client]!.page.locator('[data-testid="troika-chair"][data-client="true"]')
        .last()
        .getByTestId('troika-chair-flip');
      await expect
        .poll(() => chair.evaluate((node) => (node as HTMLElement).style.transform), {
          timeout: 300,
        })
        .toMatch(/rotateY\(180deg\)/);
    } finally {
      await room.close();
    }
  });
});
