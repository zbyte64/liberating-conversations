import { expect, test } from '@playwright/test';

/**
 * Two independent browser contexts in one test — the shape every multi-peer test in later
 * phases builds on (Phase 1 joins a room from two peers, Phase 6 adds the MCP bridge as a
 * third). Contexts are isolated: separate storage, separate room keys.
 */
test.describe('multiple browser contexts', () => {
  test('two participants see an independent invite for the same room', async ({
    browser,
    baseURL,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      await Promise.all([pageA.goto('/r/paired-room'), pageB.goto('/r/paired-room')]);

      await expect(pageA.getByTestId('room-id')).toHaveText('paired-room');
      await expect(pageB.getByTestId('room-id')).toHaveText('paired-room');

      const originA = await pageA.getByTestId('room-origin').textContent();
      const originB = await pageB.getByTestId('room-origin').textContent();
      expect(originA).toBe(originB);
      expect(originA).toBe(new URL(baseURL ?? 'http://localhost').origin);

      // Each context has its own storage; nothing about the room is shared server-side.
      await pageA.evaluate(() => window.localStorage.setItem('probe', 'a'));
      const storageInB = await pageB.evaluate(() => window.localStorage.getItem('probe'));
      expect(storageInB).toBeNull();
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
