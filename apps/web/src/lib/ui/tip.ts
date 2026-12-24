/**
 * Long press shows a tooltip on touch (`.tip`, styles/iconography.css): a person can learn what
 * a glyph means before they press it. Hover and keyboard focus need nothing; a touch held for
 * half a second sets `data-tip-open` until the finger lifts, and the press that follows is not
 * taken as a click.
 *
 * Use: `<button class="tip" data-tip="Reply" aria-label="Reply" {@attach longPressTip}>`.
 */

const HOLD_MS = 500;
/** How long the tip stays after the finger lifts, so it can be read. */
const LINGER_MS = 1500;

/** A tap elsewhere dismisses an open long-press tip so it never sits over the next control. */
let dismissInstalled = false;
function installDismiss(): void {
  if (dismissInstalled || typeof document === 'undefined') return;
  dismissInstalled = true;
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.tip[data-tip-open]')) return;
      for (const open of document.querySelectorAll('.tip[data-tip-open]')) {
        open.removeAttribute('data-tip-open');
      }
    },
    true,
  );
}

export function longPressTip(element: HTMLElement): () => void {
  installDismiss();
  let hold: number | undefined;
  let linger: number | undefined;
  let shown = false;
  /** The click that ends a long press is swallowed; the next tap presses as usual. */
  let swallow = false;

  function clear(): void {
    clearTimeout(hold);
    hold = undefined;
  }

  function down(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return;
    clear();
    hold = window.setTimeout(() => {
      shown = true;
      swallow = true;
      clearTimeout(linger);
      element.setAttribute('data-tip-open', '');
    }, HOLD_MS);
  }

  function up(): void {
    clear();
    if (!shown) return;
    linger = window.setTimeout(() => {
      element.removeAttribute('data-tip-open');
      shown = false;
    }, LINGER_MS);
  }

  function click(event: MouseEvent): void {
    // The press that showed the tip only asked what the glyph means.
    if (!swallow) return;
    swallow = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function menu(event: Event): void {
    if (shown || hold !== undefined) event.preventDefault();
  }

  element.addEventListener('pointerdown', down);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
  element.addEventListener('click', click, { capture: true });
  element.addEventListener('contextmenu', menu);
  return () => {
    clear();
    clearTimeout(linger);
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', up);
    element.removeEventListener('click', click, { capture: true });
    element.removeEventListener('contextmenu', menu);
  };
}
