import { expect, test, type Locator, type Page } from '@playwright/test';
import { advanceTo, agreeFrame, newRoom, type Room } from './helpers';

/**
 * The network map (Social Network Webbing, VISUAL_LIBRARIES.md §6.2), walked in real rooms.
 *
 * Four guests make one group. Roles come first, each guest places themself as a person, and the
 * connect step draws links between them. The weave step then shows the open triangles, and a
 * new link can carry a commitment. At 360px the map is dots, and the list still reaches every
 * control.
 */

const STRUCTURE = 'social-network-webbing';
const NAMES = ['Ada', 'Grace', 'Linus', 'Mae'] as const;

/** A person's row in a guest's list, found by name. */
const row = (page: Page, name: string): Locator =>
  page.getByTestId('person-row').filter({ hasText: name });

/** A person's node on the map, found by name (the library's wrapper around the card). */
const nodeOf = (page: Page, name: string): Locator =>
  page.locator('.svelte-flow__node').filter({ has: page.locator(`[data-name="${name}"]`) });

/** The map's box on screen, scrolled into view first (a drag needs its points on the page). */
async function mapBox(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const map = page.locator('.svelte-flow');
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  if (!box) throw new Error('the map is not on the page');
  return box;
}

/** Drag a node by its centre to a point, with the pointer, so the library's drag runs. */
async function dragNode(page: Page, name: string, to: { x: number; y: number }): Promise<void> {
  await nodeOf(page, name).scrollIntoViewIfNeeded();
  const box = await nodeOf(page, name).boundingBox();
  if (!box) throw new Error(`no node for ${name} on the map`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

/** Walk the room from the roles step to the connect step, with every guest placed. */
async function toConnect(room: Room): Promise<void> {
  const [ada, grace] = room.guests;
  if (!ada || !grace) throw new Error('the map tests need four guests');
  await room.page.getByTestId('start-session').click();
  await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
  await expect(room.page.getByTestId('step-title')).toHaveText('1 — Roles that matter');
  await ada.page.getByTestId('role-input').fill('Friend');
  await ada.page.getByTestId('role-add').click();
  await expect(grace.page.getByTestId('role-legend-item')).toHaveText('Friend');

  await advanceTo(room, '2 — Us at the core');
  for (const [index, guest] of room.guests.entries()) {
    await guest.page.getByTestId('person-input').fill(NAMES[index] ?? '');
    await guest.page.getByTestId('person-add').click();
  }
  await expect(ada.page.getByTestId('person-row')).toHaveCount(NAMES.length);

  await advanceTo(room, '3 — Who we know');
  await advanceTo(room, '4 — Who is missing');
  await advanceTo(room, '5 — Who knows whom');
}

test.describe('the network map on Social Network Webbing', () => {
  test('links drawn by keyboard and by handle drag reach everyone, a dragged node moves for all, and the weave closes the open triangle', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const room = await newRoom(browser, STRUCTURE, [...NAMES]);
    const [ada, grace] = room.guests;
    if (!ada || !grace) throw new Error('the map test needs four guests');
    try {
      await toConnect(room);
      await expect(ada.page.getByTestId('network-node')).toHaveCount(NAMES.length);

      // Ada drags from her node's handle to Linus's: the relation picker opens and the link
      // reaches Grace.
      const from = await nodeOf(ada.page, 'Ada').locator('.source').boundingBox();
      const to = await nodeOf(ada.page, 'Linus').locator('.target').boundingBox();
      if (!from || !to) throw new Error('the handles are not on the map');
      await ada.page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await ada.page.mouse.down();
      await ada.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await ada.page.mouse.up();
      await expect(ada.page.getByTestId('link-picker')).toBeVisible();
      await ada.page.getByTestId('link-pick-knows').click();
      const linus = grace.page.getByTestId('link-row').filter({ hasText: 'Linus' });
      await expect(grace.page.getByTestId('link-row')).toHaveCount(1);
      await expect(linus).toHaveAttribute('data-relation', 'knows');
      await expect(linus).toContainText('Ada');

      // Ada links herself to Grace: the row's control is reached by keyboard and opened with
      // Enter. Ada now knows Grace and Linus, who are not linked: an open triangle, with both
      // links Ada's (the carry keeps every link per card).
      await row(ada.page, 'Ada').getByTestId('person-link').focus();
      await ada.page.keyboard.press('Enter');
      await ada.page.getByTestId('link-target').selectOption({ label: 'Grace' });
      await expect(ada.page.getByTestId('link-picker')).toBeVisible();
      await ada.page.getByTestId('link-pick-knows').click();
      await expect(grace.page.getByTestId('link-row')).toHaveCount(2);
      await expect(ada.page.getByTestId('link-row')).toHaveCount(2);

      // Ada drags her own node into the corner (the periphery), then to the middle (the core);
      // Grace sees each move.
      const corner = await mapBox(ada.page);
      await dragNode(ada.page, 'Ada', { x: corner.x + 30, y: corner.y + 30 });
      await expect(nodeOf(grace.page, 'Ada').getByTestId('network-node')).toHaveAttribute(
        'data-ring',
        'periphery',
      );
      const board = await mapBox(ada.page);
      await dragNode(ada.page, 'Ada', {
        x: board.x + board.width / 2,
        y: board.y + board.height / 2,
      });
      await expect(nodeOf(ada.page, 'Ada').getByTestId('network-node')).toHaveAttribute(
        'data-ring',
        'core',
      );
      await expect(nodeOf(grace.page, 'Ada').getByTestId('network-node')).toHaveAttribute(
        'data-ring',
        'core',
      );

      await advanceTo(room, '6 — Close the triangles');
      await expect(grace.page.getByTestId('closing-hint')).toContainText(
        /Grace.*Linus|Linus.*Grace/,
      );

      // Introducing them makes a new link (dashed), and the new link takes a commitment.
      await ada.page.getByTestId('closing-introduce').click();
      await ada.page.getByTestId('link-pick-knows').click();
      const introduced = ada.page.getByTestId('link-row').filter({ hasText: 'Grace' }).filter({
        hasText: 'Linus',
      });
      await expect(introduced).toHaveAttribute('data-new', 'true');
      await introduced.getByTestId('commit-open').click();
      await introduced.getByTestId('commit-input').fill('Send Linus the reading list');
      await introduced.getByTestId('commit-add').click();
      await expect(grace.page.getByTestId('commitment-text')).toHaveText(
        'Send Linus the reading list',
      );
    } finally {
      await room.close();
    }
  });

  test('at 360px the map is dots, has no horizontal overflow, and a torn person comes back', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const room = await newRoom(browser, STRUCTURE, [...NAMES], {
      viewport: { width: 360, height: 720 },
    });
    const [ada] = room.guests;
    if (!ada) throw new Error('the 360px test needs four guests');
    try {
      await toConnect(room);

      await expect(ada.page.getByTestId('network-node')).toHaveCount(NAMES.length);
      await expect(ada.page.locator('.svelte-flow__attribution')).toBeVisible();
      const width = await ada.page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(360);

      await row(ada.page, 'Ada').getByTestId('person-remove').click();
      await expect(ada.page.getByTestId('note-undo')).toBeVisible();
      await expect(row(ada.page, 'Ada')).toHaveCount(0);
      await ada.page.getByTestId('note-undo-button').click();
      await expect(row(ada.page, 'Ada')).toHaveCount(1);
    } finally {
      await room.close();
    }
  });

  // The phone and landscape-phone sizes: the step's words no longer take the board, so the role
  // input (the composer pinned at the board's lower edge) is on screen inside the board.
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
    { width: 740, height: 360 },
  ]) {
    test(`at ${viewport.width}x${viewport.height} the role input is on the board, in view`, async ({
      browser,
    }) => {
      test.setTimeout(120_000);
      const room = await newRoom(browser, STRUCTURE, [...NAMES], { viewport });
      const [ada] = room.guests;
      if (!ada) throw new Error('the phone test needs four guests');
      try {
        await room.page.getByTestId('start-session').click();
        await agreeFrame([room.page, ...room.guests.map((guest) => guest.page)]);
        await expect(ada.page.getByTestId('step-title')).toHaveText('1 — Roles that matter');

        const input = ada.page.getByTestId('role-input');
        await expect(input).toBeVisible();
        const field = await input.boundingBox();
        const board = await ada.page.locator('.stage-board').boundingBox();
        if (!field || !board) throw new Error('the role input or the board is not on the page');
        expect(board.height, 'the board keeps a usable height').toBeGreaterThanOrEqual(200);
        expect(field.y, 'the role input starts on the board').toBeGreaterThanOrEqual(board.y - 1);
        expect(
          field.y + field.height,
          'the role input ends on the board, in view',
        ).toBeLessThanOrEqual(Math.min(board.y + board.height, viewport.height) + 1);
      } finally {
        await room.close();
      }
    });
  }
});
