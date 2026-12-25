/**
 * Identify the element under a pin in a same-origin gallery frame. The frame keeps the real
 * `RoomScreen`; `document.elementFromPoint` reads the DOM at the frame's own CSS coordinates,
 * and the selector we record stays short enough to paste into a review note.
 */
import type { BoardScroll, PinRect } from './feedback.js';

export interface PinTarget {
  readonly selector: string;
  readonly text: string;
  /** The element's box in the frame viewport, rounded to CSS pixels; absent with no element. */
  readonly rect?: PinRect;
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

/** Read a short selector, the element's 80-character text and its viewport box. */
export function describeElement(element: Element | null): PinTarget {
  if (element === null) return { selector: '', text: '' };
  const box = element.getBoundingClientRect();
  const rect: PinRect = {
    x: Math.round(box.left),
    y: Math.round(box.top),
    width: Math.round(box.width),
    height: Math.round(box.height),
  };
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
      return { selector: `[data-testid="${escapeAttr(testId)}"]`, text, rect };
    }
    const classes = [...current.classList]
      .filter((name) => !name.startsWith('svelte-'))
      .slice(0, 2)
      .map(escapeClass);
    parts.unshift(`${tag}${classes.length > 0 ? `.${classes.join('.')}` : ''}`);
    current = current.parentElement;
  }
  return { selector: parts.join(' > '), text, rect };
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

/** The frame's `.stage-board` scroll position and size, or undefined when it has none. */
export function boardScrollOf(document: Document | null | undefined): BoardScroll | undefined {
  try {
    const board = document?.querySelector('.stage-board');
    if (!board) return undefined;
    return {
      scrollTop: Math.round(board.scrollTop),
      scrollHeight: board.scrollHeight,
      clientHeight: board.clientHeight,
    };
  } catch {
    // An unloaded frame cannot be read; the pin is still useful without the scroll context.
    return undefined;
  }
}
