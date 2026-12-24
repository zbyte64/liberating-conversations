import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';

import { consoleClick, finishStructure, newRoom, writeNote } from './helpers';

const NOTE = 'ADA SOLO NOTE';

interface Size {
  readonly w: number;
  readonly h: number;
}

/** The innermost rendered post-it holding Ada's note, on the visible step. */
async function noteCard(page: Page): Promise<Locator> {
  const card = page.locator('.sticky-note, .note-face').filter({ hasText: NOTE }).last();
  await expect(card).toBeVisible();
  return card;
}

/** The unrotated card size, as the design rule measures it. */
async function sizeOf(card: Locator): Promise<Size> {
  return card.evaluate((node) => {
    const element = node as HTMLElement;
    return { w: element.offsetWidth, h: element.offsetHeight };
  });
}

function expectSameSize(label: string, base: Size, measured: readonly [string, Size][]): void {
  for (const [name, current] of measured) {
    expect(
      Math.abs(current.w - base.w),
      `${label}: ${name} width stays ${base.w}px`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(current.h - base.h),
      `${label}: ${name} height stays ${base.h}px`,
    ).toBeLessThanOrEqual(2);
  }
}

interface Walked {
  readonly solo: Size;
  readonly rounds: readonly Size[];
  readonly harvest: Size;
  readonly summary: Size;
}

/** Walk Impromptu Networking from the solo step to the summary as Ada. */
async function walk(browser: Browser, guestOptions: BrowserContextOptions): Promise<Walked> {
  const room = await newRoom(browser, 'impromptu-networking', ['Ada', 'Bo'], guestOptions);
  try {
    const ada = room.guests[0]!.page;
    await consoleClick(room.page, 'start-session');
    await expect(ada.getByTestId('step-title')).toHaveText('Think for a minute');
    await writeNote(ada, NOTE);
    const solo = await sizeOf(await noteCard(ada));
    await expect(ada.getByTestId('earlier-notes')).toHaveCount(0);

    await consoleClick(room.page, 'advance-step');
    await expect(ada.getByTestId('step-title')).toHaveText('Meet, in rounds');
    const rounds: Size[] = [];
    for (const round of [1, 2, 3]) {
      await expect(ada.getByTestId('partner-round-number')).toHaveText(String(round));
      rounds.push(await sizeOf(await noteCard(ada)));
      if (round < 3) await consoleClick(room.page, 'advance-step');
    }
    await expect(ada.getByTestId('earlier-notes')).toHaveCount(0);

    await consoleClick(room.page, 'advance-step');
    await expect(ada.getByTestId('step-title')).toHaveText('What the room said');
    await expect(ada.getByTestId('earlier-notes')).toBeVisible();
    const harvestBoard = ada.getByTestId('earlier-board');
    const harvest = await sizeOf(
      harvestBoard.locator('.sticky-note, .note-face').filter({ hasText: NOTE }).last(),
    );
    // One harvested entry makes the harvest a curated output, so the summary keeps the raw
    // personal notes behind its summary-notes disclosure.
    const harvestInput = ada.getByTestId('artifact-input');
    await harvestInput.fill('A thing the room said');
    await harvestInput.press('Enter');
    await expect(ada.getByTestId('artifact-entry')).toHaveCount(1);

    await finishStructure(room.page);
    await expect(ada.getByTestId('summary-screen')).toBeVisible();
    const details = ada.getByTestId('summary-notes');
    await details.locator('summary').click();
    const summaryCard = details.locator('.note-face').filter({ hasText: NOTE }).last();
    await expect(summaryCard).toBeVisible();
    const summary = await sizeOf(summaryCard);
    return { solo, rounds, harvest, summary };
  } finally {
    await room.close();
  }
}

test.describe('a note keeps its place and its shape through a structure', () => {
  test('impromptu networking at 1280×800: visible on every step and the summary, same size', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const walked = await walk(browser, { viewport: { width: 1280, height: 800 } });
    expectSameSize('desktop', walked.solo, [
      ['round 1', walked.rounds[0]!],
      ['round 2', walked.rounds[1]!],
      ['round 3', walked.rounds[2]!],
      ['harvest', walked.harvest],
      ['summary', walked.summary],
    ]);
  });

  test('impromptu networking on a phone (column view): same size from step to step', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const walked = await walk(browser, { ...devices['Pixel 7'] });
    expectSameSize('phone', walked.solo, [
      ['round 1', walked.rounds[0]!],
      ['round 2', walked.rounds[1]!],
      ['round 3', walked.rounds[2]!],
      ['harvest', walked.harvest],
    ]);
  });
});
