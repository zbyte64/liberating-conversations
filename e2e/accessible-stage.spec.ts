import { expect, test } from '@playwright/test';

import { agreeFrame, newRoom, openSheet, closeSheet, writeNote } from './helpers';

/**
 * The accessible stage (ADR 0056, ADR 0057), end to end: one-tap answers on the step's prompt
 * card counted for the room without names, the phone's column view placing a card with
 * "Move to…" instead of a drag, an emoji-only note drawn large as a symbol card, and calm mode
 * standing the cards straight.
 */

test.describe('the accessible stage', () => {
  test('a one-tap answer on the prompt card is counted for the room, and taken back', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, '1-2-4-all', ['Ada']);
    const ada = room.guests[0]?.page;
    if (!ada) throw new Error('the answers test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada]);
      await expect(ada.getByTestId('step-title')).toBeVisible();

      const adaAgree = ada.getByTestId('prompt-card').getByTestId('prompt-answer-agree');
      // On a phone each answer still says its word, in one row of touch targets.
      const wide = ada.viewportSize();
      await ada.setViewportSize({ width: 390, height: 844 });
      const answers = ada.getByTestId('prompt-card').getByTestId('prompt-answers');
      for (const word of ['Agree', 'Not sure', 'Disagree', 'Love it']) {
        await expect(answers.getByText(word, { exact: true })).toBeVisible();
      }
      const boxes = await answers.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect();
          return { top: Math.round(box.top), height: box.height };
        }),
      );
      expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
      expect(Math.min(...boxes.map((box) => box.height))).toBeGreaterThanOrEqual(44);
      await ada.screenshot({ path: testInfo.outputPath('phone-answers.png') });
      if (wide !== null) await ada.setViewportSize(wide);
      const hostAgree = room.page.getByTestId('prompt-card').getByTestId('prompt-answer-agree');
      await expect(hostAgree).toHaveAttribute('aria-label', 'Agree, 0 people');

      await adaAgree.click();
      await expect(adaAgree).toHaveAttribute('aria-pressed', 'true');
      await expect(hostAgree).toHaveAttribute('aria-label', 'Agree, 1 person');
      // The host sees the count, not who gave it: their own answer stays unpressed.
      await expect(hostAgree).toHaveAttribute('aria-pressed', 'false');

      // Changing the answer moves the count; tapping it again takes it back.
      await ada.getByTestId('prompt-card').getByTestId('prompt-answer-unsure').click();
      await expect(hostAgree).toHaveAttribute('aria-label', 'Agree, 0 people');
      await expect(
        room.page.getByTestId('prompt-card').getByTestId('prompt-answer-unsure'),
      ).toHaveAttribute('aria-label', 'Not sure, 1 person');
      await ada.getByTestId('prompt-card').getByTestId('prompt-answer-unsure').click();
      await expect(
        room.page.getByTestId('prompt-card').getByTestId('prompt-answer-unsure'),
      ).toHaveAttribute('aria-label', 'Not sure, 0 people');
    } finally {
      await room.close();
    }
  });

  test('on a phone the column view lists the zones and "Move to…" places a card', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'ecocycle-planning', ['Ada'], {
      viewport: { width: 360, height: 720 },
    });
    const ada = room.guests[0]?.page;
    if (!ada) throw new Error('the column view test needs a guest');
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ada]);
      await expect(ada.getByTestId('step-title')).toHaveText('1 — My Ecocycle');
      await expect(ada.getByTestId('stage')).toHaveAttribute('data-column', 'true');

      const column = ada.getByTestId('template-column');
      const unplaced = column.locator('[data-testid="template-zone"][data-zone="unplaced"]');
      const birth = column.locator('[data-testid="template-zone"][data-zone="birth"]');
      await expect(birth.getByTestId('zone-prompt')).toContainText('Birth');

      await ada.getByTestId('note-input').fill('Budget review');
      await ada.getByTestId('note-input').press('Enter');
      await expect(unplaced.getByTestId('note-card')).toHaveCount(1);

      const menu = unplaced.getByTestId('zone-menu');
      await expect(menu.locator('option').first()).toHaveText('Move to…');
      await menu.selectOption('birth');
      await expect(birth.getByTestId('note-card')).toHaveCount(1);
      await expect(birth.getByTestId('note-text')).toHaveText('Budget review');
      await expect(unplaced.getByTestId('note-card')).toHaveCount(0);

      const scrollWidth = await ada.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(360);
    } finally {
      await room.close();
    }
  });

  test('an emoji-only note is a symbol card, and calm mode stands cards straight', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, '1-2-4-all', []);
    const { page } = room;
    try {
      await page.getByTestId('start-session').click();
      await agreeFrame([page]);
      await expect(page.getByTestId('step-title')).toBeVisible();
      await writeNote(page, 'End five minutes early');

      const symbol = '👍';
      await writeNote(page, symbol);
      const symbolCard = page
        .getByTestId('note-card')
        .filter({ has: page.locator('.symbol-text') });
      await expect(symbolCard).toHaveCount(1);
      await expect(symbolCard.getByTestId('note-text')).toContainText(symbol);

      const card = page.getByTestId('note-card').first();
      const sheet = await openSheet(page, 'view');
      await sheet.getByTestId('view-calm').check();
      await closeSheet(page);
      await expect(page.locator('html')).toHaveAttribute('data-calm', '');
      expect(await card.evaluate((element) => getComputedStyle(element).rotate)).toBe('none');
    } finally {
      await room.close();
    }
  });
});
