import {
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';
import { advanceTo, newRoom, writeNote, type Room } from './helpers';

/**
 * The Spiral Journal, end to end (Step 5.1; catalog §2.2): a spiral to draw, four prompts that
 * each fill one quadrant, circles on the cards that stand out, and a share step that carries only
 * the circled cards onto each person's journal page.
 */

const PROTECT = 'Protect — what must we protect?';
const RESIST = 'Resist — what must we resist?';
const INVENT = 'Invent — what must we invent?';
const LET_GO = 'Let go — what must we let go of?';
const CIRCLE = 'Circle — reread and circle';
const SHARE = 'Share — your circled ideas';

/** Advances through the named steps in order, so a test reaches a later step through the ones between. */
async function advanceThrough(room: Room, ...titles: string[]): Promise<void> {
  for (const title of titles) await advanceTo(room, title);
}

async function startJournal(
  browser: Browser,
  names: readonly string[],
  guestOptions: BrowserContextOptions = {},
): Promise<Room> {
  const room = await newRoom(browser, 'spiral-journal', names, guestOptions);
  await room.page.getByTestId('start-session').click();
  return room;
}

function journalCard(page: Page, text: string): Locator {
  return page.getByTestId('note-card').filter({ hasText: text });
}

/** Whether the card's centre sits inside the named quadrant of the board. False while unlaid out. */
async function inZone(page: Page, card: Locator, zone: string): Promise<boolean> {
  const at = await card.boundingBox();
  const box = await page
    .frameLocator('iframe[data-testid="svg-board-frame"]')
    .locator(`[data-zone="${zone}"]`)
    .boundingBox();
  if (!at || !box) return false;
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

test.describe('the Spiral Journal', () => {
  test('the spiral step draws a decorative spiral and asks for no note', async ({ browser }) => {
    test.setTimeout(120_000);
    const room = await startJournal(browser, ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the journal test needs a guest');
    try {
      const board = ada.page.getByTestId('template-board');
      await expect(board).toHaveAttribute('data-template', 'spiral-page');
      await expect(ada.page.getByTestId('template-caption')).toHaveText(
        'All spirals are perfect, whether neat or wobbly.',
      );
      const frame = ada.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(frame.locator('path').first()).toBeAttached();
      await expect(frame.locator('svg')).toBeVisible();
      await expect(ada.page.getByTestId('note-input')).toHaveCount(0);
    } finally {
      await room.close();
    }
  });

  test('a card written in a prompt step lands in its quadrant and stays there', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await startJournal(browser, ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the journal test needs a guest');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(ada.page, 'protect me');
      const protect = journalCard(ada.page, 'protect me');
      await expect.poll(() => inZone(ada.page, protect, 'top-left')).toBe(true);

      await advanceTo(room, RESIST);
      await expect.poll(() => inZone(ada.page, protect, 'top-left')).toBe(true);
      await writeNote(ada.page, 'resist me');
      await expect
        .poll(() => inZone(ada.page, journalCard(ada.page, 'resist me'), 'top-right'))
        .toBe(true);
    } finally {
      await room.close();
    }
  });

  test('circling a card by pointer and by keyboard toggles it', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startJournal(browser, ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the journal test needs a guest');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(ada.page, 'circle me');
      await advanceThrough(room, RESIST, INVENT, LET_GO, CIRCLE);

      const card = journalCard(ada.page, 'circle me');
      const toggle = card.locator('..').getByTestId('status-toggle');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(card.getByTestId('circle-mark')).toBeVisible();

      await toggle.focus();
      await ada.page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(card.getByTestId('circle-mark')).toHaveCount(0);

      await ada.page.keyboard.press('Space');
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    } finally {
      await room.close();
    }
  });

  test('only circled cards reach the share step, and a partner never sees the rest', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await startJournal(browser, ['Ada', 'Bo']);
    const ada = room.guests[0];
    const bo = room.guests[1];
    if (!ada || !bo) throw new Error('the journal test needs two guests');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(ada.page, 'keep this');
      await writeNote(ada.page, 'skip this');
      await advanceThrough(room, RESIST, INVENT, LET_GO, CIRCLE);
      await journalCard(ada.page, 'keep this').locator('..').getByTestId('status-toggle').click();
      await expect(
        journalCard(ada.page, 'keep this').locator('..').getByTestId('status-toggle'),
      ).toHaveAttribute('aria-pressed', 'true');

      await advanceTo(room, SHARE);
      const adaPage = bo.page.getByTestId('journal-page').filter({ hasText: 'Ada' });
      await expect(adaPage.getByTestId('journal-card')).toHaveText(['keep this']);
      await expect(bo.page.getByText('skip this', { exact: true })).toHaveCount(0);
      // The author keeps their own uncircled card visible, read-only, under Your notes.
      await expect(ada.page.getByTestId('journal-page')).not.toContainText('skip this');
      await expect(
        ada.page.getByTestId('earlier-notes').getByText('skip this', { exact: true }),
      ).toBeVisible();
    } finally {
      await room.close();
    }
  });

  test('a guest cannot see another journal during the solo steps', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startJournal(browser, ['Ada', 'Bo']);
    const ada = room.guests[0];
    const bo = room.guests[1];
    if (!ada || !bo) throw new Error('the journal test needs two guests');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(bo.page, 'bo secret');
      await expect(journalCard(bo.page, 'bo secret')).toBeVisible();
      await writeNote(ada.page, 'ada visible');
      await expect(journalCard(ada.page, 'ada visible')).toBeVisible();
      await expect(ada.page.getByText('bo secret')).toHaveCount(0);
    } finally {
      await room.close();
    }
  });

  test('the journal fits a 360px phone with no horizontal overflow', async ({ browser }) => {
    test.setTimeout(240_000);
    const room = await startJournal(browser, ['Ada', 'Bo'], {
      viewport: { width: 360, height: 720 },
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the journal test needs a guest');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(ada.page, 'a phone card');
      await expect(journalCard(ada.page, 'a phone card')).toBeVisible();
      expect(await noHorizontalOverflow(ada.page)).toBe(true);

      await advanceThrough(room, RESIST, INVENT, LET_GO, CIRCLE);
      await journalCard(ada.page, 'a phone card')
        .locator('..')
        .getByTestId('status-toggle')
        .click();
      expect(await noHorizontalOverflow(ada.page)).toBe(true);

      await advanceTo(room, SHARE);
      await expect(ada.page.getByTestId('journal-pages')).toBeVisible();
      expect(await noHorizontalOverflow(ada.page)).toBe(true);
    } finally {
      await room.close();
    }
  });

  test('circling is instant under reduced motion', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await startJournal(browser, ['Ada'], { reducedMotion: 'reduce' });
    const ada = room.guests[0];
    if (!ada) throw new Error('the journal test needs a guest');
    try {
      await advanceTo(room, PROTECT);
      await writeNote(ada.page, 'quick mark');
      await advanceThrough(room, RESIST, INVENT, LET_GO, CIRCLE);
      await journalCard(ada.page, 'quick mark').locator('..').getByTestId('status-toggle').click();
      const mark = journalCard(ada.page, 'quick mark').getByTestId('circle-mark');
      await expect(mark).toBeVisible();
      const animation = await mark
        .locator('path')
        .first()
        .evaluate((element) => getComputedStyle(element).animationName);
      expect(animation).toBe('none');
    } finally {
      await room.close();
    }
  });
});
