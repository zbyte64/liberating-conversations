import { expect, test } from '@playwright/test';
import { agreeFrame, openHostRoom, openSheet } from './helpers';

/**
 * The Phase 1 lobby, end to end, in two independent browser contexts connected to the
 * **real** signaling Worker running in workerd (`playwright.config.ts` starts it and sets
 * `PUBLIC_ORIGIN` to the app's own origin, so the app's signaling URL points at it):
 *
 *   the first browser opens a room → the second opens the same invite link, knocks, and
 *   waits → the host admits → both see each other in the roster → they exchange messages.
 */
test.describe('rooms, lobby and messaging', () => {
  test('host creates a room, admits a knocking participant, and they exchange a message', async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const origin = baseURL ?? 'http://localhost:4173';
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const hostPage = await contextA.newPage();
    const guestPage = await contextB.newPage();

    try {
      // --- The host creates a room; the room ID and key are generated in the browser.
      await hostPage.goto('/');
      await hostPage.getByTestId('home-name').fill('Hosty');
      await hostPage.getByTestId('create-room').click();
      await expect(hostPage.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
      const roomPath = new URL(hostPage.url()).pathname;
      const invite = await hostPage.getByTestId('invite-url').textContent();
      expect(invite).toMatch(/^https?:\/\/.+\/r\/r[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);
      // The fragment never reached the server: the page's URL has no hash left.
      expect(new URL(hostPage.url()).hash).toBe('');

      // The name typed on the home page is the host's name: the room opens itself, no asks.
      // First the connection itself (the page says why when it is not in), then the host's
      // lobby and roster views, which render once the room's welcome has arrived.
      await expect(
        hostPage
          .getByTestId('own-name')
          .or(hostPage.getByTestId('connection-note'))
          .or(hostPage.getByTestId('room-error')),
      ).toBeVisible();
      await expect(hostPage.getByTestId('own-name')).toHaveText('Hosty');
      // The roster is the host's own view of the room: empty until someone is admitted, so
      // it is asserted by its content (the section is always there), not by "visible".
      await expect(hostPage.getByRole('heading', { name: 'Roster' })).toBeVisible();
      await expect(hostPage.getByTestId('lobby-empty')).toBeVisible();

      // --- A second browser opens the invite link and knocks.
      await guestPage.goto(new URL(invite as string).toString());
      await expect(guestPage.getByTestId('room-id')).toHaveText(/^r[A-Za-z0-9_-]{22}$/);
      // A separate browser context: its storage is its own, so no name is remembered here.
      await expect(guestPage.getByTestId('display-name')).toHaveValue('');
      await guestPage.getByTestId('display-name').fill('Guesty');
      await guestPage.getByTestId('start-button').click();
      await expect(guestPage.getByTestId('lobby-wait')).toBeVisible();

      // --- The host sees the knock and admits.
      await expect(hostPage.getByTestId('knock')).toHaveText('Guesty');
      await hostPage.getByTestId('admit').click();
      await expect(hostPage.getByTestId('roster-name')).toHaveText(['Guesty']);
      await expect(hostPage.getByTestId('lobby-empty')).toBeVisible();

      // --- The participant leaves the wait screen.
      await openSheet(guestPage, 'chat');
      await expect(guestPage.getByTestId('message-input')).toBeVisible();
      await expect(guestPage.getByTestId('own-name')).toHaveText('Guesty');

      // --- They exchange a message.
      // The guest's own line shows at once (the UI never waits for the round trip); the host
      // hears it through the room. `first()` because the list keeps every line.
      await guestPage.getByTestId('message-input').fill('hello from the guest');
      await guestPage.getByTestId('send-button').click();
      await expect(guestPage.getByTestId('message-text').first()).toHaveText(
        'hello from the guest',
      );
      await openSheet(hostPage, 'chat');
      await expect(hostPage.getByTestId('message-text').first()).toHaveText('hello from the guest');

      await hostPage.getByTestId('message-input').fill('hello back from the host');
      await hostPage.getByTestId('send-button').click();
      await expect(guestPage.getByTestId('message-text').last()).toHaveText(
        'hello back from the host',
      );
      // One copy each way: the guest's list holds its own line and the host's, nothing twice.
      await expect(guestPage.getByTestId('message-text')).toHaveCount(2);

      // The app and the relay share this origin, and the room path is the one opened.
      expect(new URL(hostPage.url()).pathname).toBe(roomPath);
      const roomId = roomPath.split('/r/')[1] as string;
      await openSheet(hostPage, 'history');
      const signaling = await hostPage.getByTestId('signaling-url').textContent();
      expect(signaling).toBe(`${origin.replace(/^http/, 'ws')}/room/${roomId}`);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('the invite link stays in the Lobby sheet once the session runs, and the theme lives in the name sheet', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await openHostRoom(page);
      const invite = (await page.getByTestId('invite-url').textContent())?.trim() ?? '';
      expect(invite).toMatch(/#k=[A-Za-z0-9_-]{43}$/);
      await page.getByTestId('start-session').click();
      await agreeFrame([page]);
      await expect(page.getByTestId('flow-not-started')).toHaveCount(0);

      const lobby = await openSheet(page, 'lobby');
      await expect(lobby.getByTestId('invite-url')).toHaveText(invite);

      // The step's top line is progress and time; the theme sits in the name sheet.
      await page.keyboard.press('Escape');
      const you = await openSheet(page, 'you');
      await you.getByTestId('theme-night').check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'libcon-night');
      await you.getByTestId('theme-system').check();
      await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
      await expect(page.getByTestId('theme-switch')).toHaveCount(1);
    } finally {
      await context.close();
    }
  });
});
