import { expect } from '@playwright/test';

import { randomStringScript } from '../../packages/examples/src/fuzz.js';
import { authoredFromBuilderLog, BUILDER_MS, InvariantError, ROOM_MS } from './case';
import type { StringFileShape } from './types';
import type { Run } from './walk';

export async function buildString(run: Run): Promise<void> {
  if (run.structureId !== undefined) return buildStructureString(run, run.structureId);
  const page = run.host;
  const entries = page.getByTestId('builder-entry');
  const script = randomStringScript(run.rng, {
    maxStructures: run.settings.maxStructures,
  });
  run.builder.push(...script.log);
  run.authored.push(...authoredFromBuilderLog(script.log));
  for (const op of script.ops) {
    switch (op.kind) {
      case 'template':
        await page
          .locator(`[data-testid="builder-template"][data-template="${op.templateId}"]`)
          .click({ timeout: BUILDER_MS });
        break;
      case 'remove': {
        const before = await entries.count();
        await entries.nth(op.index).getByTestId('builder-remove').click({ timeout: BUILDER_MS });
        await expect(entries).toHaveCount(before - 1, { timeout: BUILDER_MS });
        break;
      }
      case 'add': {
        if (!(await page.getByTestId('builder-picker').isVisible())) {
          await page.getByTestId('builder-picker-toggle').click({ timeout: BUILDER_MS });
        }
        const before = await entries.count();
        await page
          .locator(`[data-testid="builder-pick"][data-structure="${op.structureId}"]:enabled`)
          .click({ timeout: BUILDER_MS });
        await expect(entries).toHaveCount(before + 1, { timeout: BUILDER_MS });
        break;
      }
      case 'move': {
        const direction = op.direction === 'up' ? 'builder-move-up' : 'builder-move-down';
        await entries.nth(op.index).getByTestId(direction).click({ timeout: BUILDER_MS });
        break;
      }
      case 'duration':
        await entries
          .nth(op.index)
          .getByTestId('builder-duration')
          .fill(String(op.scale), { timeout: BUILDER_MS });
        break;
      case 'invitation':
        await entries
          .nth(op.index)
          .getByTestId('builder-entry-invitation')
          .fill(op.text, { timeout: BUILDER_MS });
        break;
      case 'title':
        await page.getByTestId('builder-title').fill(op.text, { timeout: BUILDER_MS });
        break;
    }
  }

  const notReady = page.getByTestId('builder-not-ready');
  if (await notReady.isVisible()) {
    throw new InvariantError(
      `the builder made a string that is not ready: ${(await notReady.textContent({ timeout: BUILDER_MS }))?.trim()} — after: ${run.builder.join('; ')}`,
    );
  }
  await page
    .locator('details', { hasText: 'Export text' })
    .locator('summary')
    .click({ timeout: BUILDER_MS });
  run.stringFile =
    (await page.getByTestId('builder-export-text').textContent({ timeout: ROOM_MS })) ?? '';
}

/** The one-structure string a sweep runs, picked in the builder like a facilitator does. */
export async function buildStructureString(run: Run, structureId: string): Promise<void> {
  const page = run.host;
  await page.getByTestId('builder-picker-toggle').click({ timeout: BUILDER_MS });
  await page
    .locator(`[data-testid="builder-pick"]:enabled[data-structure="${structureId}"]`)
    .click({ timeout: BUILDER_MS });
  await expect(
    page.locator(`[data-testid="builder-entry"][data-structure="${structureId}"]`),
  ).toHaveCount(1, { timeout: ROOM_MS });
  run.builder.push(`pick ${structureId}`);
  const notReady = page.getByTestId('builder-not-ready');
  if (await notReady.isVisible()) {
    throw new InvariantError(
      `the builder made a string that is not ready: ${(await notReady.textContent({ timeout: BUILDER_MS }))?.trim()}`,
    );
  }
  await page
    .locator('details', { hasText: 'Export text' })
    .locator('summary')
    .click({ timeout: BUILDER_MS });
  run.stringFile =
    (await page.getByTestId('builder-export-text').textContent({ timeout: ROOM_MS })) ?? '';
}

/** A replay's string, brought in the way a facilitator brings a saved one: import. */
export async function importString(run: Run): Promise<void> {
  const page = run.host;
  await page.getByTestId('builder-import-input').fill(run.stringFile, { timeout: BUILDER_MS });
  await page.getByTestId('builder-import').click({ timeout: BUILDER_MS });
  await expect(page.getByTestId('builder-import-error')).toBeHidden({ timeout: ROOM_MS });
  await expect(page.getByTestId('builder-not-ready')).toBeHidden({ timeout: ROOM_MS });
}

export function readString(run: Run): void {
  const file = JSON.parse(run.stringFile) as StringFileShape;
  run.entries = file.string.steps;
  run.plans = new Map(file.structures.map((plan) => [plan.id, plan]));
}
