import { expect, test, type Page } from '@playwright/test';

import { advanceTo, consoleClick, newRoom, writeNote, type Room } from './helpers';

const SHAPES = '1 — Five shapes';
const DRAFT_1 = '2 — First draft';
const DRAFT_2 = '3 — Second draft';
const READ = '4 — Read each other’s drawings';
const GALLERY = '5 — Gallery and themes';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function pageBox(page: Page): Promise<Box> {
  const art = page.getByTestId('drawing-art');
  await art.scrollIntoViewIfNeeded();
  const box = await art.boundingBox();
  if (!box) throw new Error('the drawing page must be laid out');
  return box;
}

/** The ink the page holds, as the meter reports it: it grows with each mark and shrinks on undo. */
async function ink(page: Page): Promise<number> {
  return Number(await page.getByTestId('ink-meter').getAttribute('aria-valuenow'));
}

/** One mouse stroke across the page. */
async function sketch(page: Page): Promise<void> {
  const box = await pageBox(page);
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 12 });
  await page.mouse.up();
}

async function startDrawing(room: Room, guest: Room['guests'][number]): Promise<void> {
  await room.page.getByTestId('start-session').click();
  await expect(guest.page.getByTestId('step-title')).toHaveText(SHAPES);
}

test.describe('the drawing page (Drawing Together)', () => {
  test('practice marks stay on the page and clear at the next step', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the drawing test needs one guest');
    try {
      await startDrawing(room, ada);
      await expect(ada.page.getByTestId('practice-label')).toHaveText('Practice — not kept');
      await sketch(ada.page);
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);

      await advanceTo(room, DRAFT_1);
      await expect(ada.page.getByTestId('practice-label')).toHaveCount(0);
      await expect(ada.page.getByTestId('ink-meter')).toHaveAttribute('aria-valuenow', '0');
    } finally {
      await room.close();
    }
  });

  test('a palette symbol dragged onto the draft and a stroke both land; Control+Z takes the last back', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the drawing test needs one guest');
    try {
      await startDrawing(room, ada);
      await advanceTo(room, DRAFT_1);
      await sketch(ada.page);
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);
      const afterStroke = await ink(ada.page);

      const chip = await ada.page.getByTestId('symbol-circle').boundingBox();
      if (!chip) throw new Error('the palette must be laid out');
      const box = await pageBox(ada.page);
      const from = { x: chip.x + chip.width / 2, y: chip.y + chip.height / 2 };
      await ada.page.mouse.move(from.x, from.y);
      await ada.page.mouse.down();
      await ada.page.mouse.move(from.x + 10, from.y, { steps: 2 });
      await ada.page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 12 });
      await ada.page.mouse.up();
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(afterStroke);

      await ada.page.keyboard.press('Control+z');
      await expect.poll(() => ink(ada.page)).toBe(afterStroke);
    } finally {
      await room.close();
    }
  });

  test('the keyboard moves the cursor, stamps a digit’s symbol, and undoes it', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the drawing test needs one guest');
    try {
      await startDrawing(room, ada);
      await advanceTo(room, DRAFT_1);
      await ada.page.getByTestId('drawing-art').focus();
      await ada.page.keyboard.press('3');
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);
      const afterFirst = await ink(ada.page);

      await ada.page.keyboard.press('ArrowRight');
      await ada.page.keyboard.press('ArrowDown');
      await ada.page.keyboard.press('5');
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(afterFirst);

      await ada.page.keyboard.press('Control+z');
      await expect.poll(() => ink(ada.page)).toBe(afterFirst);
    } finally {
      await room.close();
    }
  });

  test('the second draft shows the first one small beside it', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada']);
    const ada = room.guests[0];
    if (!ada) throw new Error('the drawing test needs one guest');
    try {
      await startDrawing(room, ada);
      await advanceTo(room, DRAFT_1);
      await sketch(ada.page);
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);

      await advanceTo(room, DRAFT_2);
      const prior = ada.page.getByTestId('prior-draft');
      await expect(prior).toBeVisible();
      await expect(prior.locator('path').first()).toBeAttached();
      await expect(ada.page.getByTestId('ink-meter')).toHaveAttribute('aria-valuenow', '0');
    } finally {
      await room.close();
    }
  });

  test('the read step shows a partner’s draft large; the gallery shows each drafter and takes themes', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada', 'Ben', 'Cy']);
    const ada = room.guests[0];
    const ben = room.guests[1];
    const cy = room.guests[2];
    if (!ada || !ben || !cy) throw new Error('the drawing pairs need three guests');
    try {
      await startDrawing(room, ada);
      await advanceTo(room, DRAFT_1);
      await sketch(room.page);
      await sketch(ada.page);
      await sketch(ben.page);
      await sketch(cy.page);
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);
      await expect.poll(() => ink(ben.page)).toBeGreaterThan(0);

      await advanceTo(room, DRAFT_2);
      await sketch(room.page);
      await sketch(ada.page);
      await sketch(ben.page);
      await sketch(cy.page);
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);

      await advanceTo(room, READ);
      await expect(ada.page.getByTestId('partner-draft')).toBeVisible();
      await expect(ada.page.getByTestId('partner-draft').locator('path').first()).toBeAttached();
      await expect(ada.page.getByTestId('my-draft-small')).toBeVisible();
      await expect(ada.page.getByTestId('drawing-art')).toHaveCount(0);

      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('round')).toHaveText('round 2 of 3');
      await consoleClick(room.page, 'advance-step');
      await expect(ada.page.getByTestId('round')).toHaveText('round 3 of 3');
      await advanceTo(room, GALLERY);
      await expect(ada.page.getByTestId('gallery-draft')).toHaveCount(4);
      await writeNote(ada.page, 'circles everywhere');
      await expect(ada.page.getByTestId('themes-board')).toContainText('circles everywhere');
    } finally {
      await room.close();
    }
  });

  test('at 360px a finger draws on the page with no horizontal overflow', async ({ browser }) => {
    test.setTimeout(180_000);
    const room = await newRoom(browser, 'drawing-together', ['Ada'], {
      hasTouch: true,
      viewport: { width: 360, height: 720 },
    });
    const ada = room.guests[0];
    if (!ada) throw new Error('the drawing test needs one guest');
    try {
      await startDrawing(room, ada);
      await advanceTo(room, DRAFT_1);
      await expect(ada.page.getByTestId('drawing-art')).toBeVisible();
      const overflow = await ada.page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const box = await pageBox(ada.page);
      const cdp = await ada.page.context().newCDPSession(ada.page);
      const start = { x: box.x + box.width * 0.2, y: box.y + box.height * 0.3 };
      const end = { x: box.x + box.width * 0.8, y: box.y + box.height * 0.7 };
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [start],
      });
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
      await expect.poll(() => ink(ada.page)).toBeGreaterThan(0);
    } finally {
      await room.close();
    }
  });
});
