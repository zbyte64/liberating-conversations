import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';
import { advanceTo, newRoom, type Room } from './helpers';

/**
 * Shift & Share, end to end (Phase 8; contract §4): presenters volunteer by writing a station card,
 * each round the audience groups sit at a station with its presenter and rotate, feedback hangs on
 * the station card and reaches the presenter from every round, the plenary folds each station's
 * feedback under it, the keyboard can leave feedback, a phone has no horizontal overflow, and
 * reduced motion moves the marker at once.
 *
 * The host is a seated human too, so the audience is the four guests who are not presenting.
 * Every assertion that concerns "what a guest sees" is scoped to the `station-map` surface.
 */

const NAMES = ['Ada', 'Ben', 'Grace', 'Cy', 'Dot', 'Eve'];
const PRESENTER_TOPICS = ['Launch checklists', 'Feedback loops'];

const STATIONS = 'Stations — who is presenting, and on what?';
const present = (round: number): string => `Round ${round} — present at your station`;
const feedback = (round: number): string => `Round ${round} — questions and feedback, then rotate`;
const PLENARY = 'Plenary — what inspired you?';

const MAP = (page: Page) => page.getByTestId('station-map');

/** Guests Ada and Ben present; Grace, Cy, Dot and Eve are the audience. */
function presenters(room: Room): Page[] {
  return room.guests.slice(0, 2).map((guest) => guest.page);
}
function audience(room: Room): Page[] {
  return room.guests.slice(2).map((guest) => guest.page);
}
function everyPage(room: Room): Page[] {
  return [room.page, ...room.guests.map((guest) => guest.page)];
}

/** A room started on the stations step, with both presenters' station cards written. */
async function startRoom(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'shift-and-share', NAMES, guestOptions);
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText(STATIONS);
  for (const [index, page] of presenters(room).entries()) {
    await MAP(page)
      .getByTestId('station-input')
      .fill(PRESENTER_TOPICS[index] as string);
    await MAP(page).getByTestId('station-save').click();
  }
  await expect(MAP(room.page).getByTestId('station-setup-card')).toHaveCount(2);
  return room;
}

/** Advance the room and wait until every seat's page shows the new step. */
async function advance(room: Room, title: string): Promise<void> {
  await advanceTo(room, title);
  for (const page of everyPage(room)) {
    await expect(page.getByTestId('step-title')).toHaveText(title);
  }
}

/** The station a guest is seated at this round: the station card they are grouped with. */
async function stationOf(page: Page): Promise<string> {
  const marker = MAP(page).getByTestId('station-marker');
  await expect(marker).toHaveAttribute('data-station', /.+/);
  return (await marker.getAttribute('data-station')) ?? '';
}

/** The presenter page whose station card is `stationId`. */
async function presenterAt(room: Room, stationId: string): Promise<Page> {
  for (const page of presenters(room)) {
    if ((await MAP(page).getByTestId('station-card').getAttribute('data-note')) === stationId) {
      return page;
    }
  }
  throw new Error(`no presenter owns station ${stationId}`);
}

async function leaveFeedback(page: Page, text: string): Promise<void> {
  await MAP(page).getByTestId('feedback-add').click();
  await MAP(page).getByTestId('feedback-input').fill(text);
  await MAP(page).getByTestId('feedback-save').click();
}

/** Run rounds `from` to `last`, each to its feedback step. */
async function runRounds(room: Room, from: number, last: number): Promise<void> {
  for (let round = from; round <= last; round += 1) {
    await advance(room, present(round));
    await advance(room, feedback(round));
  }
}

test.describe('Shift & Share on the station map', () => {
  // Seven seats and eight steps: admitting six guests and advancing a round take far longer
  // than the default 30s under a loaded suite (the sibling multi-seat specs set the same).
  test.describe.configure({ timeout: 120_000 });

  test('presenters write station cards and the others see them appear', async ({ browser }) => {
    const room = await startRoom(browser);
    try {
      const grace = audience(room)[0] as Page;
      const cards = MAP(grace).getByTestId('station-setup-card');
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText(PRESENTER_TOPICS[0] as string);
      await expect(cards.nth(1)).toContainText(PRESENTER_TOPICS[1] as string);
    } finally {
      await room.close();
    }
  });

  test('the facilitator takes a presenter down to listen, and an edit saves when focus leaves', async ({
    browser,
  }) => {
    const room = await startRoom(browser);
    try {
      const [keeper, taken] = presenters(room) as [Page, Page];
      await MAP(room.page)
        .getByTestId('station-setup-card')
        .filter({ hasText: PRESENTER_TOPICS[1] as string })
        .getByTestId('station-make-listener')
        .click();
      await expect(MAP(room.page).getByTestId('station-setup-card')).toHaveCount(1);
      await expect(MAP(taken).getByTestId('station-setup-card')).toHaveCount(1);
      await expect(MAP(taken).getByTestId('station-counts')).toContainText('1 presenting');

      await MAP(keeper).getByTestId('station-text-own').click();
      await MAP(keeper).getByTestId('station-edit').fill('Launch checklists, revised');
      await MAP(keeper).getByTestId('station-counts').click();
      await expect(MAP(keeper).getByTestId('station-text-own')).toHaveText(
        'Launch checklists, revised',
      );
    } finally {
      await room.close();
    }
  });

  test('a stations step holds while there are more stations than listeners, and goes ahead once cards come down', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'shift-and-share', NAMES);
    try {
      await room.page.getByTestId('start-session').click();
      await expect(room.page.getByTestId('step-title')).toHaveText(STATIONS);
      for (const [index, guest] of room.guests.entries()) {
        await MAP(guest.page)
          .getByTestId('station-input')
          .fill(`Topic ${index + 1}`);
        await MAP(guest.page).getByTestId('station-save').click();
      }
      await expect(MAP(room.page).getByTestId('station-setup-card')).toHaveCount(NAMES.length);
      await expect(room.page.getByTestId('next-hold')).toContainText(
        `There are ${NAMES.length} stations for 1 listening`,
      );
      await expect(room.page.getByTestId('advance-step')).toHaveAttribute('aria-disabled', 'true');

      for (const guest of room.guests.slice(0, NAMES.length - 1)) {
        await MAP(guest.page).getByTestId('station-tear').click();
      }
      await expect(MAP(room.page).getByTestId('station-setup-card')).toHaveCount(1);
      await expect(room.page.getByTestId('next-hold')).toHaveCount(0);
      await advance(room, present(1));
    } finally {
      await room.close();
    }
  });

  test('round 1 seats each audience group at a different station with the presenter', async ({
    browser,
  }) => {
    const room = await startRoom(browser);
    try {
      await advance(room, present(1));
      const audiencePages = audience(room);
      const stations = await Promise.all(audiencePages.map((page) => stationOf(page)));
      expect(new Set(stations).size).toBe(2);
      for (const [index, page] of audiencePages.entries()) {
        const station = stations[index] as string;
        await expect(MAP(page).getByTestId('station-card')).toHaveAttribute('data-note', station);
        await expect(MAP(page).getByTestId('station-listen')).toContainText("You're listening at");
      }
      for (const page of presenters(room)) {
        await expect(MAP(page).getByTestId('station-presenter-line')).toContainText(
          "You're presenting to",
        );
      }
    } finally {
      await room.close();
    }
  });

  test('feedback hangs on the station card and the presenter sees it', async ({ browser }) => {
    const room = await startRoom(browser);
    try {
      await advance(room, present(1));
      await advance(room, feedback(1));
      const grace = audience(room)[0] as Page;
      const station = await stationOf(grace);
      await expect(MAP(grace).getByTestId('station-next')).toContainText(
        'Next round you rotate to',
      );
      await leaveFeedback(grace, 'Name the metric first');

      const presenter = await presenterAt(room, station);
      const slip = MAP(presenter).getByTestId('feedback-slip');
      await expect(slip).toHaveCount(1);
      await expect(slip).toContainText('Name the metric first');
      await expect(MAP(presenter).getByTestId('station-slips')).toContainText(
        'Name the metric first',
      );
    } finally {
      await room.close();
    }
  });

  test('round 2 moves each audience group to the other station, and the presenter keeps round-1 feedback', async ({
    browser,
  }) => {
    const room = await startRoom(browser);
    try {
      await advance(room, present(1));
      await advance(room, feedback(1));
      const grace = audience(room)[0] as Page;
      const before = await stationOf(grace);
      await leaveFeedback(grace, 'Keep the demo short');

      await advance(room, present(2));
      const after = await stationOf(grace);
      expect(after).not.toBe(before);

      const presenter = await presenterAt(room, before);
      await expect(MAP(presenter).getByTestId('feedback-slip')).toContainText(
        'Keep the demo short',
      );
    } finally {
      await room.close();
    }
  });

  test('the plenary shows both stations with their feedback', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startRoom(browser);
    try {
      await advance(room, present(1));
      await advance(room, feedback(1));
      for (const page of audience(room)) {
        await leaveFeedback(page, 'Thank you for showing this');
      }
      await runRounds(room, 2, 2);
      await advance(room, PLENARY);

      const stations = MAP(room.page).getByTestId('plenary-station');
      await expect(stations).toHaveCount(2);
      for (let index = 0; index < 2; index += 1) {
        const station = stations.nth(index);
        await expect(station.getByTestId('plenary-feedback-count')).toContainText('feedback');
        await station.getByTestId('plenary-feedback-count').click();
        await expect(station.getByTestId('feedback-slip').first()).toBeVisible();
      }

      const ada = presenters(room)[0] as Page;
      await MAP(ada).getByTestId('inspired-input').fill('The shared checklist');
      await MAP(ada).getByTestId('inspired-save').click();
      await expect(MAP(audience(room)[0] as Page).getByTestId('inspired-entry')).toContainText(
        'The shared checklist',
      );
    } finally {
      await room.close();
    }
  });

  test('keyboard-only feedback reaches the presenter', async ({ browser }) => {
    const room = await startRoom(browser);
    try {
      await advance(room, present(1));
      await advance(room, feedback(1));
      const grace = audience(room)[0] as Page;
      const station = await stationOf(grace);

      await MAP(grace).getByTestId('feedback-add').focus();
      await grace.keyboard.press('Enter');
      await MAP(grace).getByTestId('feedback-input').focus();
      await grace.keyboard.type('Keyboard only');
      await MAP(grace).getByTestId('feedback-save').focus();
      await grace.keyboard.press('Enter');

      const presenter = await presenterAt(room, station);
      await expect(MAP(presenter).getByTestId('feedback-slip')).toContainText('Keyboard only');
    } finally {
      await room.close();
    }
  });

  test('a 360px phone has no horizontal overflow (guests)', async ({ browser }) => {
    const room = await startRoom(browser, { viewport: { width: 360, height: 720 } });
    try {
      const overflow = (page: Page) =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );

      for (const page of room.guests.map((guest) => guest.page)) {
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      }
      await advance(room, present(1));
      await advance(room, feedback(1));
      for (const page of room.guests.map((guest) => guest.page)) {
        await expect(MAP(page)).toBeVisible();
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      }
    } finally {
      await room.close();
    }
  });

  test('reduced motion moves the marker at once and highlights it', async ({ browser }) => {
    const room = await startRoom(browser, { reducedMotion: 'reduce' });
    try {
      await advance(room, present(1));
      await advance(room, feedback(1));
      const grace = audience(room)[0] as Page;
      const before = await stationOf(grace);

      await grace.evaluate(() => {
        (window as Window & { __flashed?: boolean }).__flashed = false;
        new MutationObserver((records) => {
          for (const record of records) {
            if (record.target instanceof HTMLElement && record.target.hasAttribute('data-flash')) {
              (window as Window & { __flashed?: boolean }).__flashed = true;
            }
          }
        }).observe(document.body, {
          subtree: true,
          attributes: true,
          attributeFilter: ['data-flash'],
        });
      });

      await advance(room, present(2));
      expect(await stationOf(grace)).not.toBe(before);
      await expect
        .poll(() =>
          grace.evaluate(() => (window as Window & { __flashed?: boolean }).__flashed === true),
        )
        .toBe(true);
    } finally {
      await room.close();
    }
  });
});
