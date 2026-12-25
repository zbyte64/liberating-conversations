/**
 * Identify the element under a pin in a same-origin gallery frame. The frame keeps the real
 * `RoomScreen`; `document.elementFromPoint` reads the DOM at the frame's own CSS coordinates,
 * and the selector we record stays short enough to paste into a review note.
 */

export interface PinTarget {
  readonly selector: string;
  readonly text: string;
}

const MAX_DEPTH = 4;
const TEXT_LIMIT = 80;

function escapeAttr(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeClass(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
}

/** Read a short selector and the element's 80-character text. */
export function describeElement(element: Element | null): PinTarget {
  if (element === null) return { selector: '', text: '' };
  const rawText =
    (element.textContent ?? '').replace(/\s+/g, ' ').trim() ||
    element.getAttribute('aria-label') ||
    element.getAttribute('title') ||
    '';
  const text = rawText.slice(0, TEXT_LIMIT);

  const parts: string[] = [];
  let current: Element | null = element;
  for (let depth = 0; depth < MAX_DEPTH && current !== null; depth += 1) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    const testId = current.getAttribute('data-testid');
    if (testId !== null && testId !== '') {
      return { selector: `[data-testid="${escapeAttr(testId)}"]`, text };
    }
    const classes = [...current.classList]
      .filter((name) => !name.startsWith('svelte-'))
      .slice(0, 2)
      .map(escapeClass);
    parts.unshift(`${tag}${classes.length > 0 ? `.${classes.join('.')}` : ''}`);
    current = current.parentElement;
  }
  return { selector: parts.join(' > '), text };
}

/** Describe what sits under a point in the iframe's viewport, or empty when unreadable. */
export function pinTargetAt(
  document: Document | null | undefined,
  x: number,
  y: number,
): PinTarget {
  if (!document) return { selector: '', text: '' };
  try {
    return describeElement(document.elementFromPoint(x, y));
  } catch {
    // A cross-origin or currently-unloaded frame cannot be inspected; the pin still records
    // its position and comment.
    return { selector: '', text: '' };
  }
}
