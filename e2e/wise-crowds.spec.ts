import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';
import { advanceTo, agreeFrame, newRoom, scrollWidth, type Room } from './helpers';

/**
 * Wise Crowds, end to end (Phase 8; contract §4): volunteers' challenges reach the select step,
 * the facilitator orders the clients, the client picks consultants, the consultants advise while
 * the client listens and the observers keep their notes, the observers share in small groups,
 * the takeaways reveal the advice to the client, and round two runs with the second client. The
 * host is a seated human too: five guests and the host make six seats.
 */

const HOST = 'Hosty';
const NAMES = ['Ada', 'Grace', 'Ben', 'Cy', 'Dot'];
const VOLUNTEERS = ['Ada', 'Grace'];

const challengeOf = (name: string): string => `${name} is stuck on the launch`;

const REFLECT = 'Reflect — your challenge';
const SELECT = 'Select — choose the clients';
const PICK = 'Round 1 — Pick consultants';
const SHARE = 'Round 1 — Share';
const CONSULT = 'Round 1 — Consult';
const SATELLITES = 'Round 1 — Small groups';
const INSIGHTS = 'Round 1 — Insights';
const TAKEAWAYS = 'Round 1 — Takeaways';
const PICK_2 = 'Round 2 — Pick consultants';

interface Seat {
  readonly name: string;
  readonly page: Page;
}

/** Every seated human: the host first, then the guests in the order they were named. */
function seated(room: Room): Seat[] {
  return [
    { name: HOST, page: room.page },
    ...room.guests.map((guest, index) => ({ name: NAMES[index] as string, page: guest.page })),
  ];
}

function pageOf(room: Room, name: string): Page {
  const seat = seated(room).find((entry) => entry.name === name);
  if (!seat) throw new Error(`no seat named ${name}`);
  return seat.page;
}

/** A room of the named guests plus the host, started, with every seat's challenge written. */
async function startWise(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'wise-crowds', NAMES, guestOptions);
  await room.page.getByTestId('start-session').click();
  await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
  await expect(room.page.getByTestId('step-title')).toHaveText(REFLECT);
  for (const seat of seated(room)) {
    await seat.page.getByTestId('spotlight-challenge-input').fill(challengeOf(seat.name));
    await seat.page.getByTestId('spotlight-challenge-save').click();
    if (VOLUNTEERS.includes(seat.name)) await seat.page.getByTestId('spotlight-ready').check();
  }
  return room;
}

/** Advance the room and wait until every seat's page shows the new step. */
async function advanceAll(room: Room, title: string): Promise<void> {
  await advanceTo(room, title);
  for (const seat of seated(room)) {
    await expect(seat.page.getByTestId('step-title')).toHaveText(title);
  }
}

/** The facilitator puts the named volunteers in client slots 1, 2, … by tapping. */
async function orderClients(room: Room, names: readonly string[]): Promise<void> {
  const host = room.page;
  for (const [index, name] of names.entries()) {
    await card(host, name).click();
    await slot(host, index + 1).click();
  }
}

function card(page: Page, name: string): Locator {
  return page.getByTestId('spotlight-card').filter({ hasText: challengeOf(name) });
}

function slot(page: Page, round: number): Locator {
  return page.locator(`[data-testid="spotlight-slot"][data-round="${round}"]`);
}

function invite(page: Page, name: string): Locator {
  return page.getByTestId('spotlight-invite').filter({ hasText: name });
}

/** The client picks three consultants, one at a time, on a page that offers the chips. */
async function pickConsultants(page: Page, names: readonly string[]): Promise<void> {
  for (const name of names) {
    await invite(page, name).click();
    await expect(invite(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
}

async function writeIn(page: Page, padTestId: string, text: string): Promise<void> {
  const pad = page.getByTestId(padTestId);
  await pad.getByTestId('note-input').fill(text);
  await pad.getByTestId('note-input').press('Enter');
}

test.describe('Wise Crowds in the browser (Phase 8)', () => {
  test('volunteers become ordered clients, pick consultants, listen while advice and observations stay where they belong, and hand over in round two', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const room = await startWise(browser);
    try {
      // Only volunteers' challenges reach the select step.
      await advanceAll(room, SELECT);
      for (const seat of seated(room)) {
        await expect(seat.page.getByTestId('spotlight-card')).toHaveCount(VOLUNTEERS.length);
        for (const name of VOLUNTEERS) {
          await expect(seat.page.getByTestId('spotlight-cards')).toContainText(challengeOf(name));
        }
        await expect(seat.page.getByTestId('spotlight-cards')).not.toContainText(
          challengeOf('Ben'),
        );
      }

      // The facilitator orders two clients, Ada from the keyboard alone and Grace by tapping,
      // and the queue shows them to everyone.
      await card(room.page, 'Ada').press('Enter');
      await slot(room.page, 1).press('Enter');
      await card(room.page, 'Grace').click();
      await slot(room.page, 2).click();
      for (const seat of seated(room)) {
        await expect(slot(seat.page, 1)).toContainText('Ada');
        await expect(slot(seat.page, 2)).toContainText('Grace');
      }

      // The client picks three consultants from the keyboard and the chairs fill; a non-client
      // cannot pick.
      await advanceAll(room, PICK);
      const grace = pageOf(room, 'Grace');
      await expect(grace.getByTestId('spotlight-pick-status')).toHaveText(
        'Ada is choosing consultants.',
      );
      await expect(grace.getByTestId('spotlight-invite')).toHaveCount(0);
      const ada = pageOf(room, 'Ada');
      for (const name of ['Ben', 'Cy', 'Dot']) {
        await invite(ada, name).press('Enter');
        await expect(invite(ada, name)).toHaveAttribute('aria-pressed', 'true');
      }
      await expect(
        ada.locator('[data-testid="spotlight-invite"][aria-pressed="true"]'),
      ).toHaveCount(3);
      for (const seat of seated(room)) {
        await expect(seat.page.getByTestId('spotlight-chair')).toHaveCount(4);
        await expect(seat.page.getByTestId('spotlight-empty-chair')).toHaveCount(0);
      }

      // In consult the client's chair has already turned (reduced motion is the suite's
      // default: no tween to wait out); the client listens and never sees advice, and the
      // observers' notes stay private.
      await advanceAll(room, SHARE);
      await advanceAll(room, CONSULT);
      const flip = ada.locator(
        '[data-testid="spotlight-chair"][data-client="true"] [data-testid="spotlight-chair-flip"]',
      );
      await expect
        .poll(() => flip.evaluate((node) => (node as HTMLElement).style.transform), {
          timeout: 300,
        })
        .toMatch(/rotateY\(180deg\)/);
      await expect(ada.getByTestId('spotlight-listening')).toBeVisible();
      await expect(ada.getByTestId('spotlight-advice')).toHaveCount(0);

      await writeIn(pageOf(room, 'Ben'), 'spotlight-advice', 'Name the two bottlenecks');
      await expect(pageOf(room, 'Cy').getByTestId('spotlight-advice')).toContainText(
        'Name the two bottlenecks',
      );
      await expect(ada.getByTestId('spotlight-stage')).not.toContainText(
        'Name the two bottlenecks',
      );

      await writeIn(pageOf(room, 'Grace'), 'spotlight-observations', 'They pause before answering');
      await expect(pageOf(room, 'Grace').getByTestId('spotlight-observations')).toContainText(
        'They pause before answering',
      );
      await expect(room.page.getByTestId('spotlight-stage')).not.toContainText(
        'They pause before answering',
      );
      await expect(pageOf(room, 'Ben').getByTestId('spotlight-stage')).not.toContainText(
        'They pause before answering',
      );

      // The small groups hold only observers, and their observations are shared within the group.
      await advanceAll(room, SATELLITES);
      await writeIn(grace, 'spotlight-satellite', 'They listen well');
      await expect(room.page.getByTestId('spotlight-satellite')).toContainText('They listen well');
      await expect(ada.getByTestId('spotlight-satellite')).toHaveCount(0);
      await expect(ada.getByTestId('spotlight-satellites-line')).toBeVisible();
      await expect(pageOf(room, 'Ben').getByTestId('spotlight-stage')).not.toContainText(
        'They listen well',
      );

      // At the takeaways the client sees the advice, and their takeaways stay theirs.
      await advanceAll(room, INSIGHTS);
      await advanceAll(room, TAKEAWAYS);
      await expect(ada.getByTestId('spotlight-advice-board')).toContainText(
        'Name the two bottlenecks',
      );
      await writeIn(ada, 'spotlight-takeaways', 'Keep the first step small');
      const ben = pageOf(room, 'Ben');
      await expect(ben.getByTestId('spotlight-takeaways-line')).toHaveText(
        'Ada is sharing their takeaways.',
      );
      await expect(ben.getByTestId('spotlight-stage')).not.toContainText(
        'Keep the first step small',
      );

      // Round two runs with the second client, who picks by pointer.
      await advanceAll(room, PICK_2);
      await expect(grace.getByTestId('spotlight-invite')).not.toHaveCount(0);
      await expect(ada.getByTestId('spotlight-pick-status')).toHaveText(
        'Grace is choosing consultants.',
      );
      await pickConsultants(grace, ['Ada', 'Cy', HOST]);
      await expect(ben.getByTestId('spotlight-chair')).toHaveCount(4);
      await expect(
        ben.locator('[data-testid="spotlight-chair"][data-client="true"]'),
      ).toContainText('Grace');
    } finally {
      await room.close();
    }
  });

  test('a phone fits: no horizontal overflow on any guest’s page', async ({ browser }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, 'wise-crowds', NAMES, {
      viewport: { width: 360, height: 720 },
    });
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
      await expect(room.page.getByTestId('step-title')).toHaveText(REFLECT);
      for (const seat of seated(room)) {
        await seat.page.getByTestId('spotlight-challenge-input').fill(challengeOf(seat.name));
        await seat.page.getByTestId('spotlight-challenge-save').click();
        if (VOLUNTEERS.includes(seat.name)) await seat.page.getByTestId('spotlight-ready').check();
      }
      const fits = async (): Promise<void> => {
        for (const guest of room.guests) {
          expect(await scrollWidth(guest.page)).toBeLessThanOrEqual(360);
        }
      };
      await fits();
      await advanceAll(room, SELECT);
      await fits();
      await orderClients(room, ['Ada', 'Grace']);
      await advanceAll(room, PICK);
      await fits();
      await pickConsultants(pageOf(room, 'Ada'), ['Ben', 'Cy', 'Dot']);
      await advanceAll(room, SHARE);
      await fits();
      await advanceAll(room, CONSULT);
      await fits();
    } finally {
      await room.close();
    }
  });
});
