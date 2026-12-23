/**
 * How this device shows a room, chosen in the View sheet and kept in `localStorage` (never sent
 * anywhere). `app.html` applies both before first paint, as `data-simple` and `data-calm` on
 * <html>, so CSS can read them without a flash. The reactive singleton the UI reads lives in
 * `view-prefs.svelte.ts`; these are the pure rules it applies.
 *
 * - Simple view (the column view): every step becomes one column of prompt cards, each followed
 *   by its stack of notes, full width and untilted. `auto` turns it on under 48rem; `on` and
 *   `off` pin it at every width.
 * - Calm mode: no tilt, no motion, no pulse. Every change is instant; amber stays as a still ring.
 */

export type SimpleChoice = 'auto' | 'on' | 'off';

const SIMPLE_KEY = 'libcon.simple';
const CALM_KEY = 'libcon.calm';

/** The width under which `auto` shows the column view (the stage's phone breakpoint). */
export const COLUMN_QUERY = '(max-width: 47.99rem)';

export function loadSimpleChoice(
  storage: Storage | undefined = globalThis.localStorage,
): SimpleChoice {
  const value = storage?.getItem(SIMPLE_KEY);
  return value === 'on' || value === 'off' ? value : 'auto';
}

export function loadCalm(storage: Storage | undefined = globalThis.localStorage): boolean {
  return storage?.getItem(CALM_KEY) === 'on';
}

/** Store a simple-view choice and mirror it on <html>. */
export function applySimpleChoice(
  choice: SimpleChoice,
  storage: Storage | undefined = globalThis.localStorage,
  root: HTMLElement = document.documentElement,
): void {
  if (choice === 'auto') {
    storage?.removeItem(SIMPLE_KEY);
    root.removeAttribute('data-simple');
  } else {
    storage?.setItem(SIMPLE_KEY, choice);
    root.setAttribute('data-simple', choice);
  }
}

/** Store calm mode and mirror it on <html>. */
export function applyCalm(
  calm: boolean,
  storage: Storage | undefined = globalThis.localStorage,
  root: HTMLElement = document.documentElement,
): void {
  if (calm) {
    storage?.setItem(CALM_KEY, 'on');
    root.setAttribute('data-calm', '');
  } else {
    storage?.removeItem(CALM_KEY);
    root.removeAttribute('data-calm');
  }
}

/** Whether `auto` resolves to the column view at this width. */
export function columnFor(choice: SimpleChoice, narrow: boolean): boolean {
  return choice === 'on' || (choice === 'auto' && narrow);
}
