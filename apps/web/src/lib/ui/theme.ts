/**
 * The device's theme choice: follow the system, or pin day or night. The pin lives in
 * browser storage (never sent anywhere) and `app.html` applies it before first paint; without
 * a pin daisyUI picks `libcon-day`, or `libcon-night` when the system prefers dark.
 */

export type ThemeChoice = 'system' | 'libcon-day' | 'libcon-night';

const THEME_KEY = 'libcon.theme';

export function loadThemeChoice(storage: Storage | undefined): ThemeChoice {
  const value = storage?.getItem(THEME_KEY);
  return value === 'libcon-day' || value === 'libcon-night' ? value : 'system';
}

export function applyThemeChoice(
  choice: ThemeChoice,
  storage: Storage | undefined,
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
