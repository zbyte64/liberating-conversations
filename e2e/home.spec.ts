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

  test('creating a room from the landing page yields /r/<id>#k=<key> and the key never reaches the server', async ({
    page,
    baseURL,
  }) => {
    // Every request the browser makes after the room is created: URL and body.
    const seen: string[] = [];
    page.on('request', (request) => {
      seen.push(`${request.method()} ${request.url()}`);
      const body = request.postData();
      if (body) seen.push(body);
    });

    await page.goto('/');
    await page.getByTestId('home-name').fill('Hosty');
    await page.getByTestId('create-room').click();

    // The room ID and the key were generated in the browser: the page shows the whole invite
    // link, and the address bar keeps it only until the key is in this tab's memory (the room
    // page strips the fragment deliberately, so a refresh or a screenshot never carries it).
    await expect(page).toHaveURL(/\/r\/r[A-Za-z0-9_-]{22}$/);
    await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
    await expect(page.getByTestId('invite-url')).toHaveText(
      /^https?:\/\/.+\/r\/r[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/,
    );

    // The key exists only in the fragment. Read it out of the invite the page shows, then
    // prove that nothing the browser sent to any server contains it, and that the page has
    // dropped it from the address bar (`stripKeyFromAddress`).
    const invite = (await page.getByTestId('invite-url').textContent()) ?? '';
    const key = invite.split('#k=')[1] as string;
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new URL(page.url()).hash).toBe('');

    const origin = baseURL ?? new URL(page.url()).origin;
    expect(seen.length).toBeGreaterThan(0);
    for (const entry of seen) {
      // The fragment is never sent; a request URL containing the key would mean it left the
      // browser. (The page's own `signaling-url` test id is a relative path, not a request.)
      expect(entry).not.toContain(key);
    }
    // The room page itself was requested as a path with no fragment.
    expect(seen.some((entry) => entry.startsWith(`GET ${origin}/r/r`))).toBe(true);
  });
});
