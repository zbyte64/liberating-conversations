import { expect, test, type Page } from '@playwright/test';

/**
 * The network changes while a page loads, and the browser drops what it was fetching. The room
 * page has nothing to show without its script, so before this it stayed blank for good.
 */
const KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEfGhIjKlMnOpQ';
const ROOM = `/r/rAAAAAAAAAAAAAAAAAAAAAA#k=${KEY}`;

/** Drops every request for a matching file while `on()`; counts what it dropped. */
async function dropFiles(page: Page, files: RegExp, on: () => boolean): Promise<() => number> {
  let dropped = 0;
  await page.route(files, async (route) => {
    if (!on()) return route.continue();
    dropped += 1;
    return route.abort('failed');
  });
  return () => dropped;
}

/** True until the page has been loaded once more. */
function firstLoadOnly(page: Page): () => boolean {
  let loads = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads += 1;
  });
  return () => loads <= 1;
}

for (const [what, files] of [
  ['its page files', /_app\/immutable\/nodes\/.*\.js/],
  ['its first script', /_app\/immutable\/entry\/start.*\.js/],
  ['every script', /_app\/immutable\/.*\.js/],
] as const) {
  test(`a room page that lost ${what} loads again and keeps its key`, async ({ page }) => {
    const dropped = await dropFiles(page, files, firstLoadOnly(page));
    await page.goto(ROOM);
    await expect(page.getByTestId('display-name')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('load-notice')).toHaveCount(0);
    expect(dropped()).toBeGreaterThan(0);
    // The app takes the key out of the address once it has read it, and keeps it for this tab.
    const kept = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
    expect(kept).toContain(KEY);
    // A later loss starts its own count.
    expect(await page.evaluate(() => sessionStorage.getItem('libcon.reloads'))).toBeNull();
  });
}

test('lost styles are fetched again without loading the page again', async ({ page }) => {
  let down = true;
  const dropped = await dropFiles(page, /_app\/immutable\/.*\.css/, () => down);
  let loads = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads += 1;
  });
  const lost = page.waitForEvent('requestfailed');
  await page.goto(ROOM);
  await lost;
  down = false;
  await expect(page.getByTestId('display-name')).toBeVisible({ timeout: 20_000 });
  // The app's own colour on the body, which only its stylesheet knows.
  const colour = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect.poll(colour, { timeout: 15_000 }).not.toBe('rgba(0, 0, 0, 0)');
  expect(dropped()).toBeGreaterThan(0);
  expect(loads).toBe(1);
});

test('a page that keeps failing stops, says so, and loads when asked', async ({ page }) => {
  let down = true;
  await dropFiles(page, /_app\/immutable\/.*\.js/, () => down);
  let loads = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest()) loads += 1;
  });
  await page.goto(ROOM);
  const notice = page.getByTestId('load-notice');
  await expect(notice).toContainText('did not finish loading', { timeout: 30_000 });
  expect(loads).toBe(4);
  down = false;
  await notice.getByRole('button', { name: 'Try again now' }).click();
  await expect(page.getByTestId('display-name')).toBeVisible({ timeout: 20_000 });
});

test('a room opened from the home page still opens when its files are lost', async ({ page }) => {
  let down = false;
  const dropped = await dropFiles(page, /_app\/immutable\/nodes\/.*\.js/, () => down);
  await page.goto('/');
  await page.getByTestId('home-name').fill('Ada');
  await expect(page.getByTestId('create-room')).toBeEnabled();
  down = true;
  page.on('request', (request) => {
    if (request.isNavigationRequest()) down = false;
  });
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/, { timeout: 20_000 });
  await expect(page.getByTestId('builder')).toBeVisible();
  expect(dropped()).toBeGreaterThan(0);
});
