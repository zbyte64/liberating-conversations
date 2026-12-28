import { expect, test } from '@playwright/test';

import { agreeFrame, openHostRoom } from './helpers';

// `decor` is a spot the definition never declares: drawing only (ADR 0040 §6). It sits on top
// of most of the right zone, so a hit-test there sees it first.
const BOARD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="left" x="0" y="0" width="50" height="100" fill="#eef"/><rect data-zone="right" x="50" y="0" width="50" height="100" fill="#efe"/><circle data-zone="decor" data-zone-role="spot" cx="75" cy="50" r="24" fill="#fdd"/></svg>';

const CUSTOM_DEFINITION = {
  id: 'x-e2e-demo',
  title: 'E2E Custom',
  summary: 'A small custom structure uploaded as JSON.',
  attribution: { authors: 'Ada' },
  invitation: 'Where does the card go?',
  boards: [{ id: 'small', title: 'Small board', svg: BOARD_SVG }],
  steps: [
    {
      id: 'place',
      title: 'Place a card',
      prompt: 'Write a card and place it on the board.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: {
            kind: 'notes',
            zones: [
              { id: 'left', label: 'Left' },
              { id: 'right', label: 'Right' },
            ],
          },
          label: 'Cards',
        },
      ],
      visibility: 'all',
      surface: { component: 'template-board', board: 'small' },
    },
  ],
};

const CUSTOM_STRING_FILE = {
  format: 'libcon.ls-string',
  version: '0.2',
  string: {
    id: 'custom-e2e',
    title: 'Custom e2e',
    summary: 'One custom structure.',
    invitation: 'Where does it go?',
    steps: [{ structureId: 'x-e2e-demo', run: 'full', carryOver: [] }],
    structures: [CUSTOM_DEFINITION],
  },
  structures: [
    {
      id: 'x-e2e-demo',
      title: 'E2E Custom',
      summary: 'A small custom structure uploaded as JSON.',
      invitation: 'Where does the card go?',
      attribution: { authors: 'Ada' },
      boards: [{ id: 'small', title: 'Small board', svg: BOARD_SVG }],
      steps: [
        {
          id: 'place',
          title: 'Place a card',
          prompt: 'Write a card and place it on the board.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          rounds: 1,
          timer: { pausable: true, extendable: true, skippable: true },
          visibility: 'all',
          surface: { component: 'template-board', board: 'small' },
          artifacts: [
            {
              id: 'notes',
              kind: 'notes',
              scope: 'participant',
              carry: 'own',
              label: 'Cards',
              zones: [
                { id: 'left', label: 'Left' },
                { id: 'right', label: 'Right' },
              ],
            },
          ],
        },
      ],
    },
  ],
};

test.describe('custom structures (ADR 0040)', () => {
  test('uploads a string with a custom x- structure, starts it, places a card in a zone and labels it Custom', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openHostRoom(page);

    await page.getByTestId('builder-import-file').setInputFiles({
      name: 'custom.ls-string.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(CUSTOM_STRING_FILE)),
    });
    await expect(page.getByTestId('builder-import-input')).toHaveValue(/x-e2e-demo/);
    await page.getByTestId('builder-import').click();

    const entry = page.locator('[data-testid="builder-entry"][data-structure="x-e2e-demo"]');
    await expect(entry).toHaveCount(1);
    await expect(entry.getByTestId('builder-entry-title')).toContainText('E2E Custom');
    await expect(entry.getByTestId('builder-entry-custom')).toHaveText('Custom');
    await expect(page.getByTestId('builder-not-ready')).toBeHidden();

    await page.getByTestId('start-session').click();
    await agreeFrame([page]);
    await expect(page.getByTestId('step-title')).toHaveText('Place a card');
    await expect(page.getByTestId('room-custom-structure')).toHaveText('Custom');
    await expect(page.getByTestId('flow-structure')).toHaveText('E2E Custom');

    // The small board is drawn in the sandboxed frame, with its two zones.
    const frame = page.frameLocator('iframe[data-testid="svg-board-frame"]');
    await expect(frame.locator('[data-zone="left"]')).toHaveCount(1);
    await expect(frame.locator('[data-zone="right"]')).toHaveCount(1);

    await page.getByTestId('note-input').fill('a card for the left zone');
    await page.getByTestId('note-input').press('Enter');
    const tray = page.getByTestId('board-tray');
    await expect(tray.getByTestId('note-card')).toHaveCount(1);
    await tray.getByTestId('zone-menu').selectOption('left');

    const board = page.getByTestId('template-cards');
    await expect(board.getByTestId('zone-menu')).toHaveValue('left');
    const left = frame.locator('[data-zone="left"]');
    await expect(left).toHaveAttribute('data-occupied', 'true');
  });

  test('a card dropped on a zone the markup draws but the step does not declare lands in the declared zone under it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openHostRoom(page);
    await page.getByTestId('builder-import-file').setInputFiles({
      name: 'custom.ls-string.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(CUSTOM_STRING_FILE)),
    });
    await expect(page.getByTestId('builder-import-input')).toHaveValue(/x-e2e-demo/);
    await page.getByTestId('builder-import').click();
    await page.getByTestId('start-session').click();
    await agreeFrame([page]);
    await expect(page.getByTestId('step-title')).toHaveText('Place a card');

    const frame = page.frameLocator('iframe[data-testid="svg-board-frame"]');
    const decor = frame.locator('[data-zone="decor"]');
    await expect(decor).toHaveCount(1);

    await page.getByTestId('note-input').fill('dropped on the decoration');
    await page.getByTestId('note-input').press('Enter');
    await page.getByTestId('board-tray').getByTestId('zone-menu').selectOption('left');
    const board = page.getByTestId('template-cards');
    const card = board.getByTestId('note-card');
    await expect(board.getByTestId('zone-menu')).toHaveValue('left');

    // Drag the card's centre onto the middle of the undeclared spot.
    const cardBox = await card.boundingBox();
    const frameBox = await page.locator('iframe[data-testid="svg-board-frame"]').boundingBox();
    if (!cardBox || !frameBox) throw new Error('the board and card must be laid out');
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(frameBox.x + frameBox.width * 0.75, frameBox.y + frameBox.height * 0.5, {
      steps: 8,
    });
    await page.mouse.up();

    // The move is accepted into the declared region under the spot; the spot never counts.
    await expect(board.getByTestId('zone-menu')).toHaveValue('right');
    await expect(frame.locator('[data-zone="right"]')).toHaveAttribute('data-occupied', 'true');
    await expect(frame.locator('[data-zone="left"]')).not.toHaveAttribute('data-occupied', 'true');
    await expect(decor).not.toHaveAttribute('data-occupied', 'true');
  });
});
