import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { consoleClick, knocker, openHostRoom } from './helpers';

/**
 * A facilitator changes the next structure while the summary screen is up. The host builds the
 * Retrospective string (What, So What, Now What? → Lean Coffee → 15% Solutions), finishes its
 * first structure early, changes what comes next to 15% Solutions, and both people move into
 * that structure.
 */
test.describe('changing the next structure from the summary screen', () => {
  test('the facilitator switches what comes next and the room moves into it', async ({
    browser,
    page: hostPage,
  }) => {
    test.setTimeout(180_000);
    const shots = path.resolve('test-results/change-next');
    mkdirSync(shots, { recursive: true });

    // Build the three-structure Retrospective string on the room's board before Start.
    await openHostRoom(hostPage);
    await hostPage.getByTestId('builder-template').filter({ hasText: 'Retrospective' }).click();
    await expect(hostPage.getByTestId('builder-entry')).toHaveCount(3);
    await expect(hostPage.getByTestId('builder-not-ready')).toBeHidden();
    const invite = (await hostPage.getByTestId('invite-url').textContent()) ?? '';
    const guest = await knocker(browser, invite, 'Ada');
    try {
      await expect(hostPage.getByTestId('knock')).toHaveCount(1);
      await hostPage
        .getByTestId('lobby-list')
        .getByRole('listitem')
        .filter({ hasText: 'Ada' })
        .getByTestId('admit')
        .click();
      await expect(guest.page.getByTestId('own-name')).toHaveText('Ada');

      // Start on the built string and finish What, So What, Now What? from the expanded console.
      await hostPage.getByTestId('start-session').click();
      await expect(hostPage.getByTestId('flow-structure')).toHaveText('What, So What, Now What?');
      await consoleClick(hostPage, 'end-structure');
      await hostPage.getByTestId('end-structure-confirm').click();
      await expect(hostPage.getByTestId('summary-screen')).toBeVisible();
      await expect(guest.page.getByTestId('summary-screen')).toBeVisible();

      // The footer names the next structure and the prompt fills it in. The guest sees no picker.
      await expect(hostPage.getByTestId('summary-next')).toContainText('Up next: Lean Coffee');
      await expect(hostPage.getByTestId('summary-prompt')).toContainText('Lean Coffee');
      await expect(guest.page.getByTestId('summary-prompt')).toContainText('Lean Coffee');
      await expect(guest.page.getByTestId('change-next')).toHaveCount(0);
      await expect(guest.page.getByTestId('summary-waiting')).toBeVisible();

      // Open the inline picker; both groups are there, and the current next is not a choice.
      await hostPage.getByTestId('change-next').click();
      await expect(hostPage.getByTestId('change-next-picker')).toBeVisible();
      await expect(hostPage.locator('#change-next-suggested')).toContainText('Goes well next');
      await expect(hostPage.locator('#change-next-others')).toContainText('Other structures');
      await expect(
        hostPage.locator('[data-testid="change-next-option"][data-structure-id="lean-coffee"]'),
      ).toHaveCount(0);
      await expect(hostPage.getByTestId('change-next-option').first()).toBeFocused();
      await hostPage.screenshot({ path: path.join(shots, 'picker-desktop.png') });

      // Escape closes the picker and returns focus to its trigger.
      await hostPage.keyboard.press('Escape');
      await expect(hostPage.getByTestId('change-next-picker')).toHaveCount(0);
      await expect(hostPage.getByTestId('change-next')).toBeFocused();

      // Open it at a phone's size, capture the layout, then Cancel closes it and returns focus.
      await hostPage.setViewportSize({ width: 390, height: 844 });
      await hostPage.getByTestId('change-next').click();
      await expect(hostPage.getByTestId('change-next-picker')).toBeVisible();
      await hostPage.screenshot({ path: path.join(shots, 'picker-phone.png') });
      await hostPage.getByTestId('change-next-cancel').click();
      await expect(hostPage.getByTestId('change-next-picker')).toHaveCount(0);
      await expect(hostPage.getByTestId('change-next')).toBeFocused();
      await hostPage.setViewportSize({ width: 1280, height: 720 });

      // Pick 15% Solutions instead of the string's second entry.
      await hostPage.getByTestId('change-next').click();
      const option = hostPage.locator(
        '[data-testid="change-next-option"][data-structure-id="fifteen-percent-solutions"]',
      );
      await expect(option).toBeVisible();
      await option.click();
      await expect(hostPage.getByTestId('change-next-picker')).toHaveCount(0);
      await expect(hostPage.getByTestId('summary-next')).toContainText('Up next: 15% Solutions');
      await expect(hostPage.getByTestId('summary-prompt')).toContainText('15% Solutions');
      await expect(hostPage.getByTestId('summary-prompt')).not.toContainText('Lean Coffee');
      await expect(guest.page.getByTestId('summary-prompt')).toContainText('15% Solutions');
      await expect(guest.page.getByTestId('summary-prompt')).not.toContainText('Lean Coffee');

      // Going on lands both pages in the newly chosen structure.
      await hostPage.getByTestId('next-structure').click();
      await expect(hostPage.getByTestId('flow-structure')).toHaveText('15% Solutions');
      await expect(guest.page.getByTestId('flow-structure')).toHaveText('15% Solutions');
      await expect(guest.page.getByTestId('summary-screen')).toHaveCount(0);
    } finally {
      await guest.context.close();
    }
  });
});
