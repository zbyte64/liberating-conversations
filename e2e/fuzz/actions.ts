import { expect, type Locator, type Page } from '@playwright/test';

import { consoleClick, finishStructure } from '../helpers';
import { randomText } from '../../packages/examples/src/fuzz.js';
import { GESTURE_MS, InvariantError, libraryPlan, ROOM_MS } from './case';
import { contextOptions } from './personas';
import { enumerate, listen, ROOTS, type Kind } from './room';
import type { Action, AdvanceVia, Seat, Target, TimerControl } from './types';
import type { Run } from './walk';

const WEIGHTS: Record<Kind, number> = {
  fill: 5,
  number: 1,
  range: 1,
  date: 1,
  click: 4,
  select: 1,
  drag: 1,
  draw: 2,
};

/** One random gesture a person might make, generated in the same RNG order as the walk. */
export async function randomGesture(
  run: Run,
  at: string,
  who: number,
  liveMarkers: () => readonly string[],
): Promise<Action | undefined> {
  const rng = run.rng;
  if (rng.chance(0.04)) return { at, who, kind: 'key', key: 'Escape' };
  const candidates = await enumerate(run.page(who), liveMarkers()).catch(() => []);
  if (candidates.length === 0) return undefined;
  const chosen = rng.weighted(candidates.map((candidate) => [candidate, WEIGHTS[candidate.kind]]));
  const { target } = chosen;
  switch (chosen.kind) {
    case 'fill': {
      const roll = rng.next();
      const commit = chosen.commit && roll < 0.7 ? chosen.commit : roll < 0.9 ? 'enter' : 'none';
      return { at, who, kind: 'fill', target, text: randomText(rng), commit };
    }
    case 'number':
      return {
        at,
        who,
        kind: 'set',
        target,
        value: String(rng.pick([-1, 0, 1, 2, 3, 5, 10, 99, 1_000_000])),
      };
    case 'range': {
      const min = chosen.min ?? 0;
      const steps = Math.max(0, Math.floor(((chosen.max ?? 100) - min) / (chosen.step ?? 1)));
      return {
        at,
        who,
        kind: 'set',
        target,
        value: String(min + rng.int(0, steps) * (chosen.step ?? 1)),
      };
    }
    case 'date': {
      const pad = (value: number) => String(value).padStart(2, '0');
      const date = `${rng.int(2020, 2035)}-${pad(rng.int(1, 12))}-${pad(rng.int(1, 28))}`;
      const time = `${pad(rng.int(0, 23))}:${pad(rng.int(0, 59))}`;
      const value =
        chosen.inputType === 'time'
          ? time
          : chosen.inputType === 'datetime-local'
            ? `${date}T${time}`
            : date;
      return { at, who, kind: 'set', target, value };
    }
    case 'select':
      return {
        at,
        who,
        kind: 'select',
        target,
        index: rng.int(0, Math.max(0, (chosen.options ?? 1) - 1)),
      };
    case 'drag':
      return { at, who, kind: 'drag', target, to: [rng.next(), rng.next()] };
    case 'draw':
      return {
        at,
        who,
        kind: 'draw',
        target,
        points: Array.from({ length: rng.int(2, 6) }, () => [rng.next(), rng.next()] as const),
      };
    case 'click':
      return { at, who, kind: 'click', target };
  }
}

export function locate(page: Page, target: Target): Locator {
  return page.locator(ROOTS[target.root]).locator(target.selector).nth(target.nth);
}

export async function gesture(run: Run, action: Action): Promise<void> {
  const page = run.page(action.who);
  const options = { timeout: GESTURE_MS };
  switch (action.kind) {
    case 'fill': {
      const field = locate(page, action.target);
      await field.fill(action.text, options);
      if (action.commit === 'enter') await field.press('Enter', options);
      else if (action.commit !== 'none') {
        const button = locate(page, action.commit);
        if (await button.isEnabled().catch(() => false)) await button.click(options);
      }
      return;
    }
    case 'click': {
      const target = locate(page, action.target);
      const pick = await inkPickAt(target);
      await target.click(options);
      if (pick !== null) rememberPickedInk(run, pick, action.who);
      return;
    }
    case 'set':
      return locate(page, action.target).fill(action.value, options);
    case 'select':
      await locate(page, action.target).selectOption({ index: action.index }, options);
      return;
    case 'drag': {
      const element = locate(page, action.target);
      await element.scrollIntoViewIfNeeded(options);
      const from = await element.boundingBox(options);
      const board = await page.locator(ROOTS.board).boundingBox(options);
      if (!from || !board) throw new Error('nothing to drag');
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2, { steps: 2 });
      await page.mouse.move(
        board.x + board.width * action.to[0],
        board.y + board.height * action.to[1],
        {
          steps: 8,
        },
      );
      await page.mouse.up();
      return;
    }
    case 'draw': {
      const element = locate(page, action.target);
      await element.scrollIntoViewIfNeeded(options);
      const box = await element.boundingBox(options);
      if (!box) throw new Error('nothing to draw on');
      const [first, ...rest] = action.points;
      if (!first) return;
      await page.mouse.move(box.x + box.width * first[0], box.y + box.height * first[1]);
      await page.mouse.down();
      for (const [x, y] of rest) {
        await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
      }
      await page.mouse.up();
      return;
    }
    case 'key':
      return page.keyboard.press(action.key);
    case 'timer':
      return timer(run, action.control, action.value);
    case 'release':
      return run.host
        .locator('[data-testid^="release-wall-"]:enabled')
        .nth(action.nth)
        .click(options);
    default:
      throw new Error(`not a gesture: ${action.kind}`);
  }
}

async function timer(run: Run, control: TimerControl, value: string | undefined): Promise<void> {
  const page = run.host;
  const options = { timeout: GESTURE_MS };
  if (control === 'start-timer') return page.getByTestId('start-timer').click(options);
  const popover = page.locator('#timer-popover');
  if (!(await popover.isVisible())) await page.getByTestId('time-left').click(options);
  try {
    await expect(popover).toBeVisible(options);
    if (value !== undefined) await page.getByTestId('set-time-input').fill(value, options);
    await page.getByTestId(control).click(options);
  } finally {
    if (await popover.isVisible()) await page.keyboard.press('Escape');
  }
}

export async function advance(run: Run, via: AdvanceVia): Promise<void> {
  await closeOpenSheets(run);
  const page = run.host;
  switch (via) {
    case 'next':
      await consoleClick(page, 'advance-step');
      break;
    case 'finish':
      await finishStructure(page);
      break;
    case 'end-structure': {
      // The facilitator's way out of any step: the expanded console's "Finish this structure".
      await consoleClick(page, 'end-structure');
      await page.getByTestId('end-structure-confirm').click({ timeout: ROOM_MS });
      const toggle = page.getByTestId('console-toggle');
      if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'true') {
        await toggle.click({ timeout: ROOM_MS });
      }
      break;
    }
    case 'next-structure':
      await page.getByTestId('next-structure').click({ timeout: ROOM_MS });
      break;
  }
}

/**
 * Change the structure a non-closing summary leads into: pick it in the summary's picker,
 * update what the walker expects the string to be from here on, and hold every present page
 * to the summary prompt naming the new structure.
 */
export async function changeNext(run: Run, structureId: string): Promise<void> {
  await closeOpenSheets(run);
  const page = run.host;
  const plan = run.plans.get(structureId) ?? libraryPlan(structureId);
  if (!plan) throw new InvariantError(`the picker chose unknown structure “${structureId}”`);
  if (!run.entries[run.structure]) {
    throw new InvariantError(`there is no next entry after structure ${run.structure} to change`);
  }
  await page.getByTestId('change-next').click({ timeout: ROOM_MS });
  await page
    .locator(`[data-testid="change-next-option"][data-structure-id="${structureId}"]:enabled`)
    .click({ timeout: ROOM_MS });
  run.entries = run.entries.map((entry, position) =>
    position === run.structure ? { ...entry, structureId, run: 'full' } : entry,
  );
  run.plans.set(structureId, plan);
  for (const { who, page: present } of run.present) {
    await expect(
      present.getByTestId('summary-prompt'),
      `${run.name(who)} sees the new next structure`,
    ).toContainText(plan.title, { timeout: ROOM_MS });
  }
}

export async function knock(run: Run, who: number): Promise<void> {
  const seat = run.seats[who] as Seat;
  run.loads.set(who, (run.loads.get(who) ?? 0) + 1);
  const context = await run.browser.newContext(contextOptions(seat.persona));
  const page = await context.newPage();
  const logs: string[] = [];
  listen(page, logs);
  await page.goto(run.invite, { timeout: ROOM_MS });
  await page.getByTestId('display-name').fill(seat.persona.name, { timeout: ROOM_MS });
  await page.getByTestId('start-button').click({ timeout: ROOM_MS });
  await expect(page.getByTestId('lobby-wait')).toBeVisible({ timeout: ROOM_MS });
  seat.page = page;
  seat.context = context;
  seat.logs = logs;
  seat.checked = 0;
}

/** Close any sheet/popover a person left open, the way a person would (close or Escape). */
export async function closeOpenSheets(run: Run): Promise<void> {
  for (const { page } of run.present) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const dialogs = page.locator('[role="dialog"]');
      const count = await dialogs.count();
      let open: Locator | null = null;
      for (let index = count - 1; index >= 0; index -= 1) {
        const candidate = dialogs.nth(index);
        if (await candidate.isVisible().catch(() => false)) {
          open = candidate;
          break;
        }
      }
      if (open === null) break;
      const isSheet = await open.evaluate((element) => element.classList.contains('sheet'));
      if (isSheet) {
        const close = open.locator('[data-sheet-close]').first();
        if ((await close.count()) > 0 && (await close.isVisible().catch(() => false))) {
          try {
            await close.click({ timeout: GESTURE_MS });
          } catch {
            await page.keyboard.press('Escape');
          }
        } else {
          await page.keyboard.press('Escape');
        }
      } else {
        await page.keyboard.press('Escape');
      }
      await expect(open)
        .toBeHidden({ timeout: GESTURE_MS })
        .catch(() => undefined);
    }
    const dialogs = page.locator('[role="dialog"]');
    const count = await dialogs.count();
    for (let index = 0; index < count; index += 1) {
      const open = dialogs.nth(index);
      if (await open.isVisible().catch(() => false)) {
        const testId = (await open.getAttribute('data-testid')) ?? 'dialog';
        throw new InvariantError(`a dialog stayed open before moving on: ${testId}`);
      }
    }
  }
}

/**
 * A click on an ink swatch: the note card it recolours (if any) and the swatch's colour.
 * The walker's own palette gesture changes that card's ink, so the card is re-baselined.
 */
function inkPickAt(
  target: Locator,
): Promise<{ readonly noteId: string; readonly owner: string; readonly color: string } | null> {
  return target
    .evaluate((element) => {
      const swatch = element.closest<HTMLElement>('.ink-swatch');
      if (swatch === null) return null;
      const card = swatch.closest<HTMLElement>('.sticky-note, .note-face');
      const noteId = card?.getAttribute('data-note-id') ?? card?.getAttribute('data-note') ?? '';
      if (card === null || noteId === '') return null;
      return {
        noteId,
        owner: card.getAttribute('data-owner') ?? '',
        color: getComputedStyle(swatch).backgroundColor,
      };
    })
    .catch(() => null);
}

function rememberPickedInk(
  run: Run,
  pick: { readonly noteId: string; readonly owner: string; readonly color: string },
  who: number,
): void {
  run.noteInks.set(pick.noteId, {
    who: run.peerToWho.get(pick.owner) ?? who,
    color: pick.color,
  });
}
