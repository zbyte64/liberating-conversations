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
 * Min Specs, end to end (Phase 8; catalog §Min Specs): a facilitator's purpose pinned on every
 * step, solo specs that combine in a group, a sieve where the group keeps or strikes each spec
 * with a reason, a pile that a struck spec can be restored from, and a room-wide consolidation
 * that carries only what was kept.
 */

const PURPOSE = 'Ship the release safely';
const FREEZE = 'Freeze the branch';
const CHECKLIST = 'Run the release checklist';
const NOTIFY = 'Notify support';
const FRIDAY = 'Ship on Friday';
const LOGS = 'Check the logs';

const PURPOSE_STEP = 'Purpose — what must we achieve?';
const MAX = 'Max specs — every must and must-not';
const COMBINE = 'Combine — add the specs you missed';
const SIEVE = 'Sieve — test each spec against the purpose';
const SECOND = 'Second pass — the second test';
const CONSOLIDATE = 'Consolidate — one minimum list for the room';

const GUESTS = ['Ada', 'Grace', 'Ben', 'Cy'];

/** A room started on the purpose step, with the facilitator's purpose set. */
async function startWithPurpose(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'min-specs', GUESTS, guestOptions);
  await room.page.getByTestId('start-session').click();
  await expect(room.page.getByTestId('step-title')).toHaveText(PURPOSE_STEP);
  await room.page.getByTestId('purpose-input').fill(PURPOSE);
  await room.page.getByTestId('purpose-save').click();
  return room;
}

/** The room through max specs and combine, into the sieve; Ada's two specs and one each for the rest. */
async function sieveRoom(
  browser: Browser,
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await startWithPurpose(browser, guestOptions);
  await advanceTo(room, MAX);
  const [ada, grace, ben, cy] = room.guests.map((guest) => guest.page);
  await writeSpec(ada!, FREEZE);
  await writeSpec(ada!, CHECKLIST);
  await writeSpec(grace!, NOTIFY);
  await writeSpec(ben!, FRIDAY);
  await writeSpec(cy!, LOGS);
  await advanceTo(room, COMBINE);
  await advanceTo(room, SIEVE);
  return room;
}

async function writeSpec(page: Page, text: string): Promise<void> {
  await page.getByTestId('spec-input').fill(text);
  await page.getByTestId('spec-save').click();
}

function specCard(page: Page, text: string): Locator {
  return page.getByTestId('spec-card').filter({ hasText: text });
}

function struckCard(page: Page, text: string): Locator {
  return page.getByTestId('struck-card').filter({ hasText: text });
}

/** Strike a spec with the pointer, giving the reason typed into the reason field. */
async function strikeWithReason(page: Page, text: string, reason: string): Promise<void> {
  await specCard(page, text).getByTestId('strike-toggle').click();
  await page.getByTestId('reason-input').fill(reason);
  await page.getByTestId('reason-input').press('Enter');
}

test.describe('Min Specs', () => {
  test('the facilitator’s purpose is pinned on every later step', async ({ browser }) => {
    const room = await startWithPurpose(browser);
    try {
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('purpose-waiting')).toHaveCount(0);
        await expect(guest.page.getByTestId('purpose-banner')).toContainText(PURPOSE);
      }
      await advanceTo(room, MAX);
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('purpose-banner')).toContainText(PURPOSE);
      }
      await advanceTo(room, COMBINE);
      for (const guest of room.guests) {
        await expect(guest.page.getByTestId('purpose-banner')).toContainText(PURPOSE);
      }
    } finally {
      await room.close();
    }
  });

  test('solo specs stay private until the group combines them', async ({ browser }) => {
    const room = await startWithPurpose(browser);
    try {
      await advanceTo(room, MAX);
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await writeSpec(ada!, FREEZE);
      await expect(specCard(ada!, FREEZE)).toHaveCount(1);
      await expect(specCard(grace!, FREEZE)).toHaveCount(0);

      await advanceTo(room, COMBINE);
      await expect(specCard(grace!, FREEZE)).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  test('Grace strikes Ada’s spec with a reason, the pile shows who, and restore brings it back', async ({
    browser,
  }) => {
    const room = await sieveRoom(browser);
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await expect(room.page.getByTestId('spec-counter')).toHaveText('5 max specs → 5 min specs');

      await strikeWithReason(grace!, FREEZE, 'duplicates the checklist');
      await expect(struckCard(grace!, FREEZE)).toContainText('struck by Grace');
      await expect(struckCard(grace!, FREEZE).getByTestId('struck-reason')).toHaveText(
        'duplicates the checklist',
      );
      await expect(struckCard(ada!, FREEZE)).toContainText('struck by Grace');
      await expect(specCard(ada!, FREEZE)).toHaveCount(0);
      await expect(ada!.getByTestId('spec-counter')).toHaveText('5 max specs → 4 min specs');

      await struckCard(grace!, FREEZE).getByTestId('restore-button').click();
      await expect(specCard(grace!, FREEZE)).toHaveCount(1);
      await expect(struckCard(ada!, FREEZE)).toHaveCount(0);
      await expect(ada!.getByTestId('spec-counter')).toHaveText('5 max specs → 5 min specs');
    } finally {
      await room.close();
    }
  });

  test('a spec is struck and restored from the keyboard alone', async ({ browser }) => {
    const room = await sieveRoom(browser);
    try {
      const grace = room.guests[1]!.page;
      const strike = specCard(grace, FREEZE).getByTestId('strike-toggle');
      await strike.focus();
      await grace.keyboard.press('Enter');
      await expect(grace.getByTestId('reason-input')).toBeFocused();
      await grace.keyboard.press('Escape');
      await expect(struckCard(grace, FREEZE)).toBeVisible();
      await expect(struckCard(grace, FREEZE).getByTestId('struck-reason')).toHaveCount(0);

      const restore = struckCard(grace, FREEZE).getByTestId('restore-button');
      await restore.focus();
      await grace.keyboard.press('Enter');
      await expect(specCard(grace, FREEZE)).toHaveCount(1);
      await expect(specCard(grace, FREEZE).getByTestId('strike-toggle')).toBeFocused();
    } finally {
      await room.close();
    }
  });

  test('a struck spec is gone from the second pass and consolidation; kept and unmarked ones reach the room', async ({
    browser,
  }) => {
    const room = await sieveRoom(browser);
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await strikeWithReason(grace!, FREEZE, '');
      for (const text of [CHECKLIST, NOTIFY, FRIDAY]) {
        await specCard(grace!, text).getByTestId('keep-toggle').click();
      }

      await advanceTo(room, SECOND);
      await expect(specCard(ada!, CHECKLIST)).toHaveCount(1);
      await expect(specCard(ada!, FREEZE)).toHaveCount(0);
      await expect(ada!.getByTestId('struck-pile')).toHaveCount(0);

      await advanceTo(room, CONSOLIDATE);
      for (const text of [CHECKLIST, NOTIFY, FRIDAY, LOGS]) {
        await expect(specCard(ada!, text)).toHaveCount(1);
      }
      await expect(specCard(ada!, FREEZE)).toHaveCount(0);
      await expect(ada!.getByTestId('struck-pile')).toHaveCount(0);
      await expect(ada!.getByTestId('spec-counter')).toHaveText('4 min specs');
    } finally {
      await room.close();
    }
  });

  test('at 360px the sieve does not overflow and the struck pile is a details element', async ({
    browser,
  }) => {
    const room = await sieveRoom(browser, { viewport: { width: 360, height: 720 } });
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await strikeWithReason(grace!, FREEZE, 'duplicates the checklist');
      await expect(struckCard(ada!, FREEZE)).toBeAttached();
      await expect(ada!.getByTestId('struck-pile')).toHaveJSProperty('tagName', 'DETAILS');
      for (const page of [ada!, grace!]) {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      }
    } finally {
      await room.close();
    }
  });

  test('under reduced motion a strike is instant, with no animation running', async ({
    browser,
  }) => {
    const room = await sieveRoom(browser, { reducedMotion: 'reduce' });
    try {
      const [ada, grace] = room.guests.map((guest) => guest.page);
      await strikeWithReason(grace!, FREEZE, '');
      await expect(struckCard(ada!, FREEZE)).toBeVisible();
      expect(await ada!.evaluate(() => document.getAnimations().length)).toBe(0);
      expect(await grace!.evaluate(() => document.getAnimations().length)).toBe(0);
    } finally {
      await room.close();
    }
  });
});
