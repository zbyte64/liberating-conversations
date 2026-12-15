/**
 * The device's theme choice: follow the system, or pin day or night. The pin lives in
 * `localStorage` (never sent anywhere) and `app.html` applies it before first paint; without a
 * pin daisyUI picks `libcon-day`, or `libcon-night` when the system prefers dark.
 */

export type ThemeChoice = 'system' | 'libcon-day' | 'libcon-night';

const THEME_KEY = 'libcon.theme';

export function loadThemeChoice(
  storage: Storage | undefined = globalThis.localStorage,
): ThemeChoice {
  const value = storage?.getItem(THEME_KEY);
  return value === 'libcon-day' || value === 'libcon-night' ? value : 'system';
}

export function applyThemeChoice(
  choice: ThemeChoice,
  storage: Storage | undefined = globalThis.localStorage,
  root: HTMLElement = document.documentElement,
): void {
  if (choice === 'system') {
    storage?.removeItem(THEME_KEY);
    root.removeAttribute('data-theme');
  } else {
    storage?.setItem(THEME_KEY, choice);
    root.setAttribute('data-theme', choice);
  }
}

/** The order the toggle cycles through. */
export function nextThemeChoice(choice: ThemeChoice): ThemeChoice {
  return choice === 'system' ? 'libcon-day' : choice === 'libcon-day' ? 'libcon-night' : 'system';
}
