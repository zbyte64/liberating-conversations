import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';
import { advanceTo, newRoom, type Room } from './helpers';

/**
 * Creative Destruction, end to end (Phase 8; catalog §Creative Destruction): the worst result
 * pinned on every later step, solo lists kept private until combined, marks that move a card
 * between columns for the whole group, first steps on stopped cards, and the room's share.
 */

const WORST = 'Our release slips past every deadline';
const SKIP = 'Skip the review';
const MERGE = 'Merge without tests';
const DEPLOY = 'Deploy on Friday';
const IGNORE = 'Ignore the logs';
const FIRST_STEP = 'Ask a second reviewer for every merge';

const WORST_STEP = 'Worst result — what would be the worst outcome?';
const LIST_STEP = 'List ideas — how could we achieve the worst result?';
const COMBINE_STEP = 'Combine — add the ways you missed';
const RECKONING_STEP = 'Reckoning — what are we already doing?';
const DESTRUCTION_STEP = 'Destruction — what do we stop doing?';
const SHARE_STEP = 'Sharing — what must stop, and how?';

const GUESTS = ['Ada', 'Grace', 'Ben', 'Cy'];

/** A room started on the worst-result step, with the facilitator's worst result set. */
async function startWithWorst(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'creative-destruction', GUESTS, guestOptions);
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText(WORST_STEP);
  await room.page.getByTestId('worst-input').fill(WORST);
  await room.page.getByTestId('worst-save').click();
  return room;
}

/** The room in reckoning: each guest listed one way, and the group combined them. */
async function listedRoom(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await startWithWorst(browser, guestOptions);
  await advanceTo(room, LIST_STEP);
  const [ada, grace, ben, cy] = room.guests.map((guest) => guest.page);
  await writeWay(ada!, SKIP);
  await writeWay(grace!, MERGE);
  await writeWay(ben!, DEPLOY);
  await writeWay(cy!, IGNORE);
  await advanceTo(room, COMBINE_STEP);
  await advanceTo(room, RECKONING_STEP);
  return room;
}

/** The room in destruction: Grace marked two ways we do, and one of them is stopped with a first step. */
async function destructionRoom(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await listedRoom(browser, guestOptions);
  const [ada, grace] = room.guests.map((guest) => guest.page);
  await mark(grace!, SKIP, 'we-do-toggle');
  await mark(grace!, DEPLOY, 'we-do-toggle');
  await advanceTo(room, DESTRUCTION_STEP);
  await mark(grace!, SKIP, 'stop-toggle');
  await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'right');
  await reckoningCard(ada!, SKIP).getByTestId('first-step-add').click();
  await ada!.getByTestId('first-step-field').fill(FIRST_STEP);
  await ada!.getByTestId('first-step-field').press('Enter');
  return room;
}

async function writeWay(page: Page, text: string): Promise<void> {
  await page.getByTestId('way-input').fill(text);
  await page.getByTestId('way-save').click();
}

function reckoningCard(page: Page, text: string): Locator {
  return page.getByTestId('reckoning-card').filter({ hasText: text });
}

/** Click a card's corner toggle (`we-do-toggle` or `stop-toggle`). */
async function mark(page: Page, text: string, toggle: string): Promise<void> {
  await reckoningCard(page, text).getByTestId(toggle).click();
}

test.describe('Creative Destruction', () => {
  test('the facilitator’s worst result is pinned on every later step', async ({ browser }) => {
    const room = await startWithWorst(browser);
    try {
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('worst-form')).toHaveCount(0);
        await expect(guest.page.getByTestId('worst-banner')).toContainText(WORST);
      }
      await advanceTo(room, LIST_STEP);
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('worst-banner')).toContainText(WORST);
      }
      await advanceTo(room, COMBINE_STEP);
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('worst-banner')).toContainText(WORST);
      }
    } finally {
      await room.close();
    }
  });

  test('solo lists are private until the group combines them', async ({ browser }) => {
    const room = await startWithWorst(browser);
    try {
      await advanceTo(room, LIST_STEP);
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await writeWay(ada!, SKIP);
      await expect(reckoningCard(ada!, SKIP)).toHaveCount(1);
      await expect(reckoningCard(grace!, SKIP)).toHaveCount(0);

      await advanceTo(room, COMBINE_STEP);
      await expect(reckoningCard(grace!, SKIP)).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('a way marked we do moves to the middle column for the whole group, and clearing moves it back', async ({
    browser,
  }) => {
    const room = await listedRoom(browser);
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'left');

      await mark(grace!, SKIP, 'we-do-toggle');
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'middle');
      await expect(reckoningCard(grace!, SKIP)).toHaveAttribute('data-column', 'middle');

      await mark(grace!, SKIP, 'we-do-toggle');
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'left');
      await expect(reckoningCard(grace!, SKIP)).toHaveAttribute('data-column', 'left');
    } finally {
      await room.close();
    }
  });

  test('in destruction only the ways we do are present; a stopped way takes a first step both see', async ({
    browser,
  }) => {
    const room = await destructionRoom(browser);
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'right');
      await expect(reckoningCard(ada!, DEPLOY)).toHaveAttribute('data-column', 'middle');
      await expect(reckoningCard(ada!, MERGE)).toHaveCount(0);
      await expect(reckoningCard(ada!, IGNORE)).toHaveCount(0);
      await expect(reckoningCard(ada!, SKIP).getByTestId('first-step-slip')).toContainText(
        FIRST_STEP,
      );
      await expect(reckoningCard(grace!, SKIP).getByTestId('first-step-slip')).toContainText(
        FIRST_STEP,
      );
    } finally {
      await room.close();
    }
  });

  test('share shows the stopped ways with their first steps for the whole room, and nothing else', async ({
    browser,
  }) => {
    const room = await destructionRoom(browser);
    try {
      await advanceTo(room, SHARE_STEP);
      for (const guest of room.guests) {
        const page = guest.page;
        await expect(page.getByTestId('reckoning-card')).toHaveCount(1);
        await expect(reckoningCard(page, SKIP)).toHaveAttribute('data-column', 'right');
        await expect(reckoningCard(page, SKIP).getByTestId('first-step-slip')).toContainText(
          FIRST_STEP,
        );
        await expect(page.getByTestId('way-input')).toHaveCount(0);
      }
    } finally {
      await room.close();
    }
  });

  test('keyboard-only marking: focus stays on the toggle as its card changes column', async ({
    browser,
  }) => {
    const room = await listedRoom(browser);
    try {
      const grace = room.guests[1]!.page;
      const toggle = () =>
        reckoningCard(grace, MERGE).getByRole('button', { name: 'We do this: ' + MERGE });

      await toggle().focus();
      await grace.keyboard.press('Enter');
      await expect(reckoningCard(grace, MERGE)).toHaveAttribute('data-column', 'middle');
      await expect(toggle()).toHaveAttribute('aria-pressed', 'true');
      await expect(toggle()).toBeFocused();

      await grace.keyboard.press('Enter');
      await expect(reckoningCard(grace, MERGE)).toHaveAttribute('data-column', 'left');
      await expect(toggle()).toHaveAttribute('aria-pressed', 'false');
      await expect(toggle()).toBeFocused();
    } finally {
      await room.close();
    }
  });

  test('at 360px the columns stack in reading order with no horizontal overflow', async ({
    browser,
  }) => {
    const room = await destructionRoom(browser, { viewport: { width: 360, height: 720 } });
    try {
      const ada = room.guests[0]!.page;
      const columns = ada.getByTestId('reckoning-column');
      await expect(columns).toHaveCount(2);
      const first = (await columns.nth(0).boundingBox())!;
      const second = (await columns.nth(1).boundingBox())!;
      expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
      expect(Math.abs(second.x - first.x)).toBeLessThan(1);
      const overflow = await ada.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    } finally {
      await room.close();
    }
  });

  test('reduced motion: the mark moves the card at once, with a highlight instead of a glide', async ({
    browser,
  }) => {
    const room = await listedRoom(browser, { reducedMotion: 'reduce' });
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await mark(grace!, SKIP, 'we-do-toggle');
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-column', 'middle');
      await expect(reckoningCard(ada!, SKIP)).toHaveAttribute('data-flash', '');
    } finally {
      await room.close();
    }
  });
});
