import { expect, test } from '@playwright/test';

import { advanceTo, agreeFrame, newRoom, setSimpleView } from './helpers';

/**
 * K5: the Impact & Effort plane keeps a usable height with a long tray of options on desktop
 * and phone, scrolls as one region on a phone, and takes priority dots in "Discuss and choose".
 */
test.describe('Impact & Effort Map', () => {
  test('keeps the plane tall with 15 long options and offers priority dots', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, 'impact-effort-map', []);
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write options');
      await expect(room.page.getByTestId('placement-board')).toBeVisible();

      const input = room.page.getByTestId('note-input').first();
      for (let index = 0; index < 15; index += 1) {
        await input.fill(
          `Option ${index + 1}: a deliberately long option name that wraps the tray chip several lines`,
        );
        await input.press('Enter');
        await expect(room.page.getByTestId('note-card')).toHaveCount(index + 1);
        await expect(room.page.getByTestId('note-body')).toHaveCount(index + 1);
      }

      await advanceTo(room, 'Place every option');
      await expect(room.page.getByTestId('placement-unplaced')).toHaveCount(15);

      // The plane is an SVG board drawn in its sandboxed frame with the definition's words.
      const board = room.page.frameLocator('iframe[data-testid="svg-board-frame"]');
      await expect(board.locator('[data-axis="effort"]')).toHaveCount(1);
      await expect(board.locator('[data-axis="impact"]')).toHaveCount(1);
      await expect(board.locator('[data-text="axis.effort.label"]')).toHaveText('Effort');
      await expect(board.locator('[data-text="axis.impact.label"]')).toHaveText('Impact');
      await expect(board.locator('[data-text="zone.quick-wins"]')).toHaveText('Quick wins');

      // A drag reads both values from the board's axis paths: 25% effort and 75% impact.
      await room.page.setViewportSize({ width: 1440, height: 900 });
      const frame = await room.page.locator('[data-plane-frame]').boundingBox();
      if (frame === null) throw new Error('the placement plane must be laid out');
      const chip = await room.page.getByTestId('placement-unplaced').first().boundingBox();
      if (chip === null) throw new Error('the first unplaced option chip must be laid out');
      await room.page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2);
      await room.page.mouse.down();
      await room.page.mouse.move(
        frame.x + frame.width * ((56 + 912 * 0.25) / 1000),
        frame.y + frame.height * ((616 - 560 * 0.75) / 690),
        { steps: 8 },
      );
      await room.page.mouse.up();
      const mine = room.page.getByTestId('placement-dot-mine');
      await expect(mine).toHaveCount(1);
      await expect(mine).toHaveAttribute('aria-valuetext', 'Effort 25%, Impact 75%');
      await expect(room.page.getByTestId('placement-unplaced')).toHaveCount(14);

      // The tray shows every unplaced card whole in one sideways-moving row (no nested vertical
      // scroller), and the plane keeps its floor, at both desktop sizes.
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1024, height: 768 },
      ]) {
        await room.page.setViewportSize(viewport);
        const field = await room.page.locator('.placement-field').boundingBox();
        expect(field?.height ?? 0).toBeGreaterThanOrEqual(288);
        const frame = await room.page.locator('[data-plane-frame]').boundingBox();
        expect(frame?.width ?? 0).toBeGreaterThan(200);
        const tray = await room.page.getByTestId('placement-tray').evaluate((element) => {
          const box = element.getBoundingClientRect();
          const chips = [
            ...element.querySelectorAll<HTMLElement>('[data-testid="placement-unplaced"]'),
          ];
          return {
            scrolls: element.scrollHeight > element.clientHeight + 1,
            sideways: element.scrollWidth > element.clientWidth + 1,
            scrollX: element.hasAttribute('data-scroll-x'),
            bottom: box.bottom,
            cardBottoms: chips.map((chip) => chip.getBoundingClientRect().bottom),
          };
        });
        expect(tray.scrolls).toBe(false);
        expect(tray.sideways).toBe(true);
        expect(tray.scrollX).toBe(true);
        expect(Math.max(...tray.cardBottoms)).toBeLessThanOrEqual(tray.bottom + 1);
      }

      // On a phone, in the board view, the card list sits below the plane in the one scrolling
      // surface (the phone's default column view lists the places instead).
      await room.page.setViewportSize({ width: 390, height: 844 });
      await setSimpleView(room.page, 'off');
      const plane = await room.page.locator('.placement-field').boundingBox();
      const tray = await room.page.getByTestId('placement-tray').boundingBox();
      const cards = await room.page.locator('.placement-cards').boundingBox();
      expect(plane).not.toBeNull();
      expect(tray).not.toBeNull();
      expect(cards).not.toBeNull();
      // The plane comes before the option list and the card list in the board's one scroll.
      expect(tray?.y ?? 0).toBeGreaterThanOrEqual((plane?.y ?? 0) + (plane?.height ?? 0) - 1);
      expect(cards?.y ?? 0).toBeGreaterThanOrEqual((tray?.y ?? 0) + (tray?.height ?? 0) - 1);

      // "Discuss and choose" declares priority dots: toggles on cards, sealed count, remaining.
      await room.page.setViewportSize({ width: 1440, height: 900 });
      await advanceTo(room, 'See the spread');
      // The key names each number; a card pressed in it keeps its dots and dims the rest.
      const key = room.page.getByTestId('placement-key-card');
      await expect(key).toHaveCount(15);
      // The key stands beside the plane and never squeezes it out.
      const drawn = await room.page.locator('.placement-frame').boundingBox();
      expect(drawn?.width ?? 0).toBeGreaterThan(400);
      expect(drawn?.height ?? 0).toBeGreaterThan(250);
      const placed = room.page.getByTestId('placement-dot-mine').first();
      const note = (await placed.getAttribute('data-note')) ?? '';
      const other = key.locator(`xpath=self::*[@data-note!="${note}"]`).first();
      await other.click();
      await expect(other).toHaveAttribute('aria-pressed', 'true');
      await expect(placed).toHaveClass(/dim/);
      await room.page.locator(`[data-testid="placement-key-card"][data-note="${note}"]`).click();
      await expect(placed).toHaveClass(/picked/);
      await advanceTo(room, 'Discuss and choose');
      await expect(room.page.getByTestId('placement-votes')).toBeVisible();
      await expect(room.page.getByTestId('placement-votes-sealed')).toContainText(
        'Nobody has voted yet',
      );
      const dot = room.page.getByTestId('placement-vote-dot').first();
      await expect(dot).toBeEnabled();
      await dot.click();
      await expect(room.page.getByTestId('placement-vote-dot').first()).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(room.page.getByTestId('placement-votes-remaining')).toContainText(
        '2 dots remaining',
      );
      await expect(room.page.getByTestId('placement-votes-sealed')).toContainText('1 has voted');
      await dot.click();
      await expect(room.page.getByTestId('placement-votes-remaining')).toContainText(
        '3 dots remaining',
      );
    } finally {
      await room.close();
    }
  });
});
