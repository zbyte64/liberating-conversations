import { expect, test } from '@playwright/test';
import { advanceTo, agreeFrame, newRoom } from './helpers';

/**
 * Focus-person review (rec. 10): the focus person takes the single open seat on the self-review
 * board, only they can write their own cards, and those cards open before reviewers write.
 */
test.describe('Focus-person review', () => {
  test('the focus person takes the open seat on the self board, writes first and reveals before reviewers', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = await newRoom(browser, 'focus-review', ['Ada', 'Ben']);
    const [ada] = room.guests;
    if (!ada) throw new Error('the focus review test needs Ada');
    try {
      await room.page.getByTestId('start-session').click();
      await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
      await expect(room.page.getByTestId('step-title')).toHaveText('Write your own cards first');

      // The seat controls sit above the template board, not only on surface-less steps.
      await expect(room.page.getByTestId('open-seats')).toBeVisible();
      await expect(room.page.getByTestId('open-seats-count')).toContainText('0 of 1 seated');
      await expect(room.page.getByTestId('open-seats-count')).toContainText('1 seat left');
      await expect(room.page.getByTestId('open-seats-names')).toContainText(
        'No one is seated yet.',
      );
      // Before anyone takes the seat, the composer stays visible and says how to take it.
      await expect(room.page.getByTestId('composer-writer-only')).toContainText(
        'Only the person in the seat writes here — take the seat to write',
      );
      await expect(room.page.getByTestId('note-input')).toBeDisabled();

      await expect(ada.page.getByTestId('open-seats')).toBeVisible();
      await ada.page.getByTestId('take-seat').click();
      await expect(ada.page.getByTestId('open-seats-count')).toContainText('1 of 1 seated');
      await expect(ada.page.getByTestId('open-seats-count')).toContainText('0 seats left');
      await expect(ada.page.getByTestId('open-seats-names')).toContainText('Seated now: Ada');
      await expect(ada.page.getByTestId('leave-seat')).toBeVisible();
      await expect(ada.page.getByTestId('composer-writer-only')).toHaveCount(0);
      await expect(ada.page.getByTestId('note-input')).toBeEnabled();
      // The self card is held until the step ends, and the composer says who sees it then.
      await expect(ada.page.getByTestId('template-board')).toContainText(
        'Only you until this step ends; then the whole room sees it.',
      );
      await ada.page.getByTestId('note-input').fill('I kept our meetings focused.');
      await ada.page.getByTestId('note-input').press('Enter');
      await expect(
        ada.page.getByTestId('note-card').filter({ hasText: 'I kept our meetings focused.' }),
      ).toBeVisible();

      // The self cards open before reviewers write; reviewers are not in an open-seat step.
      await advanceTo(room, 'Reviewers write their cards');
      await expect(room.page.getByTestId('open-seats')).toHaveCount(0);
      await expect(
        room.page.getByTestId('note-card').filter({ hasText: 'I kept our meetings focused.' }),
      ).toBeVisible();
      await expect(room.page.getByTestId('note-input')).toBeEnabled();
    } finally {
      await room.close();
    }
  });
});
