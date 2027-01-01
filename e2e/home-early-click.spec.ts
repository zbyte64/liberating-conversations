import { expect, test } from '@playwright/test';

/**
 * The server sends the home page whole, before its script has loaded. A press in that time must
 * not be lost: the buttons wait, visibly, until they can answer.
 */
test('“Create a room” pressed before the page’s script has loaded still opens a room', async ({
  page,
}) => {
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.getByTestId('create-room')).toBeDisabled();
  await page.getByTestId('home-name').fill('Early');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/, { timeout: 20_000 });
  await expect(page.getByTestId('builder')).toBeVisible();
});
