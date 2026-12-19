import { expect, test } from '@playwright/test';

import { advanceTo, newRoom } from './helpers';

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
      await expect(room.page.getByTestId('step-title')).toHaveText('Write options');
      await expect(room.page.getByTestId('placement-board')).toBeVisible();

      const input = room.page.getByTestId('note-input').first();
      for (let index = 0; index < 15; index += 1) {
        await input.fill(
          `Option ${index + 1}: a deliberately long option name that wraps the tray chip several lines`,
        );
        await input.press('Enter');
        await expect(room.page.getByTestId('composer-card')).toHaveCount(index + 1);
      }

      await advanceTo(room, 'Place every option');
      await expect(room.page.getByTestId('placement-unplaced')).toHaveCount(15);

      // The tray scrolls on its own and the plane keeps its floor at both desktop sizes.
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
          const style = getComputedStyle(element);
          return {
            overflowY: style.overflowY,
            scrolls: element.scrollHeight > element.clientHeight,
          };
        });
        expect(tray.overflowY).toBe('auto');
        expect(tray.scrolls).toBe(true);
      }

      // On a phone the card list sits below the plane in the one scrolling surface.
      await room.page.setViewportSize({ width: 390, height: 844 });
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
      await advanceTo(room, 'Discuss and choose');
      await expect(room.page.getByTestId('placement-votes')).toBeVisible();
      await expect(room.page.getByTestId('placement-votes-sealed')).toContainText('0 have voted');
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
