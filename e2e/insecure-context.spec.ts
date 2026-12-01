import { expect, test } from '@playwright/test';

/**
 * A browser exposes Web Crypto only in a secure context. Playwright runs on localhost
 * (secure), so the insecure branch is reached by overriding the browser's own getter — the
 * environment, not page state.
 */
test.describe('insecure context guidance', () => {
  test('the room page explains the secure-context requirement instead of a crypto error', async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'isSecureContext', { get: () => false }),
    );
    await page.goto(`/r/rInsecureContext0000000#k=${'A'.repeat(43)}`);
    const alert = page.getByTestId('room-error');
    await expect(alert).toContainText('secure context');
    await expect(alert).not.toContainText('Web Crypto is unavailable');
  });

  test('the home page blocks room creation with the same guidance', async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'isSecureContext', { get: () => false }),
    );
    await page.goto('/');
    await expect(page.getByTestId('home-insecure')).toContainText('secure context');
    await page.getByTestId('create-room').click();
    expect(new URL(page.url()).pathname).toBe('/');
  });
});
