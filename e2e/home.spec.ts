import { expect, test } from '@playwright/test';

test.describe('app shell', () => {
  test('serves the landing page with the instance origin', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Conversations with structure',
    );
    await expect(page.getByTestId('origin-value')).toHaveText(
      process.env['PLAYWRIGHT_EXPECTED_ORIGIN'] ?? new URL(page.url()).origin,
    );
  });

  test('serves the prerendered about page', async ({ page }) => {
    await page.goto('/about');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('About');
  });

  test('builds an invite link whose key stays in the fragment', async ({ page }) => {
    await page.goto('/r/sample-room');
    await expect(page.getByTestId('room-id')).toHaveText('sample-room');
    const invite = await page.getByTestId('invite-url').textContent();
    expect(invite).toContain('/r/sample-room#k=');
    const signaling = await page.getByTestId('signaling-url').textContent();
    expect(signaling).toMatch(/^wss?:\/\/.+\/room\/sample-room$/);
  });
});
