import { expect, test, type Page } from '@playwright/test';

import { openHostRoom } from './helpers';

/**
 * The builder round trip (Phase 3 exit criterion: "A builder-made string round-trips through
 * JSON export/import").
 *
 * One browser does the whole loop in the real UI: the host creates a room, then on its board
 * before Start it starts from a template, adds a structure, reorders the entries, changes a
 * duration and an invitation, maps a carry-over,
 * export the JSON, wipe the builder, import the exported text — and the draft comes back
 * identical. The store's own unit tests (`apps/web/test/builder.test.ts`) prove deep equality
 * per field; this test proves the wiring: that the export button produces a document the
 * import box accepts and that nothing is lost on the way through the browser.
 */

/** The exported document text from the builder's export panel. */
async function exportedText(page: Page): Promise<string> {
  const details = page.locator('details', { hasText: 'Export text' });
  await details.locator('summary').click();
  return (await page.getByTestId('builder-export-text').textContent()) ?? '';
}

/** The structure ids the entries show, in order. */
async function entryIds(page: Page): Promise<string[]> {
  return page
    .getByTestId('builder-entry')
    .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-structure') ?? ''));
}

test.describe('LS string builder', () => {
  test('build → export → import comes back identical', async ({ page }) => {
    test.setTimeout(120_000);
    await openHostRoom(page);
    await expect(page.getByTestId('builder')).toBeVisible();

    // 1 — Start from the kickoff template: three structures, ready to run.
    await page.getByTestId('builder-template').filter({ hasText: 'Kickoff' }).click();
    await expect(page.getByTestId('builder-entry')).toHaveCount(3);
    expect(await entryIds(page)).toEqual([
      'impromptu-networking',
      '1-2-4-all',
      'fifteen-percent-solutions',
    ]);

    // 2 — Give the string its own title and invitation.
    await page.getByTestId('builder-title').fill('E2E round trip');
    await page.getByTestId('builder-invitation').fill('What should we try this quarter?');

    // 3 — Add a structure and move it to the front.
    await page.getByTestId('builder-picker-toggle').click();
    await page
      .locator('[data-testid="builder-pick"][data-structure="what-so-what-now-what"]')
      .click();
    await expect(page.getByTestId('builder-entry')).toHaveCount(4);
    // Locate the entry by its structure id: the row moves, an index-based locator would not.
    const added = page.locator(
      '[data-testid="builder-entry"][data-structure="what-so-what-now-what"]',
    );
    for (let move = 0; move < 3; move += 1) await added.getByTestId('builder-move-up').click();
    expect(await entryIds(page)).toEqual([
      'what-so-what-now-what',
      'impromptu-networking',
      '1-2-4-all',
      'fifteen-percent-solutions',
    ]);

    // 4 — Set a duration and an invitation on one entry.
    const second = page.getByTestId('builder-entry').nth(1);
    await second.getByTestId('builder-duration').fill('1500');
    await expect(second.getByTestId('builder-duration-label')).toHaveText(
      /13 min 30 s \(written 9 min\)/,
    );
    await second.getByTestId('builder-entry-invitation').fill('Who do I not know yet?');

    // 5 — Map a carry-over by hand: what the room collected in 1-2-4-All into 15% Solutions.
    // That entry already has the builder's automatic suggestion, so adding a mapping gives it
    // two, and the second is the one this test edits.
    const lastEntry = page.locator(
      '[data-testid="builder-entry"][data-structure="fifteen-percent-solutions"]',
    );
    await expect(lastEntry.getByTestId('builder-carry')).toHaveCount(1);
    await lastEntry.getByTestId('builder-carry-add').click();
    await expect(lastEntry.getByTestId('builder-carry')).toHaveCount(2);
    await lastEntry.getByTestId('builder-carry-from').last().selectOption('harvest');
    await lastEntry.getByTestId('builder-carry-to').last().selectOption('solo-notes');
    await lastEntry.getByTestId('builder-carry-scope').last().selectOption('group');

    // The string is complete: the export is enabled and the document is a string file.
    await expect(page.getByTestId('builder-export')).toBeEnabled();
    const original = await exportedText(page);
    expect(original.length).toBeGreaterThan(100);
    const document = JSON.parse(original) as {
      format: string;
      string: {
        title: string;
        steps: { structureId: string; durationMs?: number; invitation?: string }[];
      };
      structures: { id: string; summaryScreen?: { title: string } }[];
    };
    expect(document.format).toBe('libcon.ls-string');
    expect(document.string.title).toBe('E2E round trip');
    expect(document.string.steps.map((step) => step.structureId)).toEqual([
      'what-so-what-now-what',
      'impromptu-networking',
      '1-2-4-all',
      'fifteen-percent-solutions',
    ]);
    expect(document.string.steps[1]?.durationMs).toBe(1500);
    expect(document.string.steps[1]?.invitation).toBe('Who do I not know yet?');

    // 6 — Start a fresh string, so nothing of the old draft is left in the builder.
    await page.getByTestId('builder-fresh').click();
    await expect(page.getByTestId('builder-entry')).toHaveCount(0);

    // 7 — Import the exported text: the draft is back, identical.
    await page.getByTestId('builder-import-input').fill(original);
    await page.getByTestId('builder-import').click();
    await expect(page.getByTestId('builder-entry')).toHaveCount(4);
    expect(await entryIds(page)).toEqual([
      'what-so-what-now-what',
      'impromptu-networking',
      '1-2-4-all',
      'fifteen-percent-solutions',
    ]);
    await expect(page.getByTestId('builder-title')).toHaveValue('E2E round trip');
    await expect(page.getByTestId('builder-invitation')).toHaveValue(
      'What should we try this quarter?',
    );
    const importedSecond = page.getByTestId('builder-entry').nth(1);
    await expect(importedSecond.getByTestId('builder-entry-invitation')).toHaveValue(
      'Who do I not know yet?',
    );
    const importedThird = page.locator(
      '[data-testid="builder-entry"][data-structure="fifteen-percent-solutions"]',
    );
    await expect(importedThird.getByTestId('builder-carry-from').last()).toHaveValue('harvest');
    await expect(importedThird.getByTestId('builder-carry-to').last()).toHaveValue('solo-notes');
    await expect(importedThird.getByTestId('builder-carry-scope').last()).toHaveValue('group');

    // The strongest check: exporting the imported draft gives the same document again.
    expect(await exportedText(page)).toBe(original);
  });

  test('keeps the draft in this browser across a reload', async ({ page }) => {
    test.setTimeout(120_000);
    await openHostRoom(page);
    await page.getByTestId('builder-template').filter({ hasText: 'Retrospective' }).click();
    await expect(page.getByTestId('builder-entry')).toHaveCount(3);
    await page.getByTestId('builder-title').fill('Saved across reloads');

    await page.reload();
    // A refreshed host rejoins its own room on its own: no role choice and no "Open the room"
    // click, and the builder draft (this browser's) is still there.
    await expect(page.getByTestId('builder')).toBeVisible();
    await expect(page.getByTestId('start-button')).toHaveCount(0);
    await expect(page.getByTestId('builder-entry')).toHaveCount(3);
    await expect(page.getByTestId('builder-title')).toHaveValue('Saved across reloads');
    expect(await entryIds(page)).toEqual([
      'what-so-what-now-what',
      'lean-coffee',
      'fifteen-percent-solutions',
    ]);
  });

  test('refuses a document that is not a string file', async ({ page }) => {
    await openHostRoom(page);
    await page.getByTestId('builder-import-input').fill('{"hello":"world"}');
    await page.getByTestId('builder-import').click();
    await expect(page.getByTestId('builder-import-error')).toBeVisible();
  });
});
