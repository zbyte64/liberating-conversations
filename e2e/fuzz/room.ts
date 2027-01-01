import type { Page } from '@playwright/test';

import { ROOM_MS } from './case';
import type { Target } from './types';

export const ROOTS: Record<Target['root'], string> = {
  board: 'main.stage-board',
  composer: 'section.stage-composer',
};

/** Panels that must never appear while the host is alive and nobody was removed. */
const ALARMS = [
  'room-error',
  'removed-panel',
  'displaced-panel',
  'denied',
  'error-status',
  'degraded-banner',
] as const;

/** Where one page is in the string. */
export type View =
  | {
      readonly kind: 'step';
      /** 1-based, as shown. */
      readonly si: number;
      readonly structureCount: number;
      /** 0-based. */
      readonly sx: number;
      readonly stepCount: number;
      readonly structure: string;
      readonly title: string;
      readonly round: number;
      readonly rounds: number;
      readonly hold?: string;
      readonly refusal?: string;
      readonly alarms: readonly string[];
    }
  | {
      readonly kind: 'summary';
      readonly title: string;
      readonly last: boolean;
      readonly alarms: readonly string[];
    }
  | { readonly kind: 'over' | 'waiting'; readonly alarms: readonly string[] };

export async function readView(page: Page): Promise<View> {
  return page.evaluate((alarmIds) => {
    const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const text = (id: string) => find(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const shown = (id: string) => find(id)?.checkVisibility() ?? false;
    const alarms = alarmIds.filter(shown).map((id) => `${id}: ${text(id).slice(0, 200)}`);
    if (shown('summary-screen')) {
      return {
        kind: 'summary' as const,
        title: text('summary-structure'),
        last: shown('summary-last'),
        alarms,
      };
    }
    if (shown('string-over')) return { kind: 'over' as const, alarms };
    // The position line is screen-reader text: present, never "visible". A folded prompt
    // hides the visible round label, so fall back to the position line's round spans.
    if (find('flow') && find('flow-step') && find('step-title')) {
      const round = /(\d+)\D+(\d+)/.exec(shown('round') ? text('round') : '');
      const roundIndex = round ? Number(round[1]) : Number(text('round-index')) || 1;
      const roundCount = round ? Number(round[2]) : Number(text('round-count')) || 1;
      return {
        kind: 'step' as const,
        si: Number(text('structure-index')),
        structureCount: Number(text('structure-count')),
        sx: Number(find('step-place')?.dataset['stepIndex']),
        stepCount: Number(find('step-place')?.dataset['stepCount']),
        structure: text('flow-structure'),
        title: text('step-title'),
        round: roundIndex,
        rounds: roundCount,
        ...(shown('next-hold') ? { hold: text('next-hold') } : {}),
        ...(shown('flow-refusal') ? { refusal: text('flow-refusal') } : {}),
        alarms,
      };
    }
    return { kind: 'waiting' as const, alarms };
  }, ALARMS);
}

/** What two pages must agree on: the same place in the string. */
export function signature(view: View): string {
  switch (view.kind) {
    case 'step':
      return `${view.structure} · step ${view.sx + 1}/${view.stepCount} “${view.title}” · round ${view.round}/${view.rounds}`;
    case 'summary':
      return `summary of ${view.title}${view.last ? ' (last)' : ''}`;
    default:
      return view.kind;
  }
}

export type Kind = 'fill' | 'number' | 'range' | 'date' | 'click' | 'select' | 'drag' | 'draw';

/** One element a person could do something to, as `enumerate` finds it. */
export interface Candidate {
  readonly kind: Kind;
  readonly target: Target;
  readonly inputType?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: number;
  /** The button that commits a text field (its form's submit, or a nearby save / add). */
  readonly commit?: Target;
  /** The notes artifact a composer field posts to (`data-note-composer`). */
  readonly composer?: string;
  /** An empty required choice beside a composer, with the first real option to pick. */
  readonly choice?: { readonly target: Target; readonly index: number };
}

/**
 * Every visible, enabled thing on the board and in the composer a person could press, type
 * into, drag or draw on. The facilitator's console, the rail and the sheets are out of reach:
 * moving the room on is the driver's job, not a random gesture's.
 */
export async function enumerate(page: Page, markers: readonly string[] = []): Promise<Candidate[]> {
  return page.evaluate(
    ({ roots, markers }) => {
      const DENY =
        /^(next-structure|advance-step|finish-|end-structure|start-session|export-|copy-|session-export|history-|save-history|console-toggle|time-left|rail-|builder-|change-next|start-next-run)/;
      const INTERACTIVE = [
        'button',
        'input',
        'textarea',
        'select',
        '[contenteditable="true"]',
        '[role="button"]',
        'canvas',
        '[data-testid="drawing-page"]',
        '[data-testid$="-card"]',
        '[data-testid$="-node"]',
        '[data-testid$="-dot"]',
        '[data-testid$="-dot-mine"]',
      ].join(',');
      const DRAGGABLE = /(-card|-node|-dot|-dot-mine)$/;
      const visible = (element: Element): boolean => {
        const box = element.getBoundingClientRect();
        return (
          box.width >= 2 &&
          box.height >= 2 &&
          element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        );
      };
      const enabled = (element: Element): boolean =>
        !(element as HTMLButtonElement).disabled &&
        element.getAttribute('aria-disabled') !== 'true' &&
        element.closest('[inert], fieldset:disabled') === null;
      const selectorOf = (element: Element): string => {
        const testid = element.getAttribute('data-testid');
        if (testid) return `[data-testid="${CSS.escape(testid)}"]`;
        const tag = element.tagName.toLowerCase();
        if (tag === 'input') {
          const type = element.getAttribute('type');
          return type ? `input[type="${CSS.escape(type)}"]` : 'input:not([type])';
        }
        if ((element as HTMLElement).isContentEditable) return '[contenteditable="true"]';
        if (tag !== 'button' && element.getAttribute('role') === 'button') return '[role="button"]';
        return tag;
      };
      const targetOf = (rootName: string, root: Element, element: Element) => {
        const selector = selectorOf(element);
        const label =
          element.getAttribute('data-testid') ??
          element.getAttribute('aria-label') ??
          (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
        return {
          root: rootName as 'board' | 'composer',
          selector,
          nth: [...root.querySelectorAll(selector)].indexOf(element),
          label: label || selector,
        };
      };
      const commitOf = (rootName: string, root: Element, field: Element) => {
        const form = field.closest('form');
        let button: Element | null =
          form?.querySelector('button[type="submit"], button:not([type])') ?? null;
        for (let scope = field.parentElement, up = 0; !button && scope && up < 3; up += 1) {
          button = scope.querySelector(
            'button[data-testid$="-save"], button[data-testid$="-add"], button[data-testid$="send-button"]',
          );
          scope = scope.parentElement;
        }
        if (!button || !root.contains(button) || !visible(button)) return;
        return targetOf(rootName, root, button);
      };
      const choiceOf = (rootName: string, root: Element, field: Element) => {
        let scope: Element | null = field.closest('form') ?? field.parentElement;
        let select: HTMLSelectElement | null = null;
        for (let up = 0; scope && up < 4 && select === null; up += 1) {
          for (const candidate of scope.querySelectorAll('select')) {
            const element = candidate as HTMLSelectElement;
            if (
              visible(element) &&
              enabled(element) &&
              element.value === '' &&
              element.options.length > 1
            ) {
              select = element;
              break;
            }
          }
          scope = scope.parentElement;
        }
        if (!select) return;
        const index = [...select.options].findIndex(
          (option) => option.value !== '' && !option.disabled,
        );
        if (index < 0) return;
        return { target: targetOf(rootName, root, select), index };
      };
      const out: Candidate[] = [];
      for (const [rootName, selector] of Object.entries(roots)) {
        const root = document.querySelector(selector);
        if (!root) continue;
        for (const element of root.querySelectorAll(INTERACTIVE)) {
          if (!visible(element) || element.closest('a')) continue;
          const testid = element.getAttribute('data-testid') ?? '';
          if (DENY.test(testid)) continue;
          const tag = element.tagName.toLowerCase();
          const type = (element.getAttribute('type') ?? '').toLowerCase();
          // A marker card is the harness's protected note: its face and the strip under it
          // (its own edit/tear controls moved there by the Face Rule) are never a random
          // gesture's target, so the owner cannot tear down the note the run is tracking.
          const face = ((): Element | null => {
            const own = element.closest('.sticky-note, .note-face');
            if (own !== null) return own;
            const strip = element.closest('.note-strip');
            if (strip === null) return null;
            let scope = strip.parentElement;
            for (let up = 0; scope !== null && up < 2; up += 1, scope = scope.parentElement) {
              const found = scope.querySelector('.sticky-note, .note-face');
              if (found !== null) return found;
            }
            return null;
          })();
          if (
            face !== null &&
            markers.some((marker) => (face.textContent ?? '').includes(marker))
          ) {
            continue;
          }
          const fieldValue =
            element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
              ? element.value
              : (element as HTMLElement).isContentEditable
                ? (element.textContent ?? '')
                : '';
          if (fieldValue.includes('KEEP ')) continue;
          const target = targetOf(rootName, root, element);
          if (testid === 'drawing-page' || tag === 'canvas') {
            out.push({ kind: 'draw', target });
            continue;
          }
          const pressable = tag === 'button' || element.getAttribute('role') === 'button';
          if (DRAGGABLE.test(testid)) out.push({ kind: 'drag', target });
          if (!enabled(element)) continue;
          if (
            tag === 'textarea' ||
            (element as HTMLElement).isContentEditable ||
            (tag === 'input' && ['', 'text', 'search', 'email', 'url', 'tel'].includes(type))
          ) {
            const commit = commitOf(rootName, root, element);
            const composer = element.getAttribute('data-note-composer');
            const choice = choiceOf(rootName, root, element);
            out.push({
              kind: 'fill',
              target,
              ...(commit ? { commit } : {}),
              ...(composer !== null && composer !== '' ? { composer } : {}),
              ...(choice ? { choice } : {}),
            });
          } else if (tag === 'input' && type === 'number') {
            out.push({ kind: 'number', target });
          } else if (tag === 'input' && type === 'range') {
            const input = element as HTMLInputElement;
            out.push({
              kind: 'range',
              target,
              min: Number(input.min || 0),
              max: Number(input.max || 100),
              step: Number(input.step || 1) || 1,
            });
          } else if (tag === 'input' && ['date', 'time', 'datetime-local'].includes(type)) {
            out.push({ kind: 'date', target, inputType: type });
          } else if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
            out.push({ kind: 'click', target });
          } else if (tag === 'select') {
            out.push({
              kind: 'select',
              target,
              options: (element as HTMLSelectElement).options.length,
            });
          } else if (pressable) {
            out.push({ kind: 'click', target });
          }
        }
      }
      return out;
    },
    { roots: ROOTS, markers },
  );
}

/**
 * Console errors that come from the test harness, not the app, and are never logged. Each
 * names its source.
 *
 * - Playwright's trace recorder (`trace: 'retain-on-failure'` records every run) adds its DOM
 *   snapshot script to every new document. A board frame is `sandbox="allow-same-origin"`
 *   without `allow-scripts` (ADR 0040 §4), so Chrome refuses the script and logs this on every
 *   board load. Without tracing no board logs anything.
 */
const BENIGN_CONSOLE: readonly RegExp[] = [
  /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/,
];

export function listen(page: Page, logs: string[]): void {
  // Every action waits at most a room sync; a blocked click becomes a reported failure
  // instead of an unbounded wait that eats the whole fuzz run.
  page.setDefaultTimeout(ROOM_MS);
  page.setDefaultNavigationTimeout(ROOM_MS);
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && BENIGN_CONSOLE.some((pattern) => pattern.test(text))) {
      return;
    }
    logs.push(`${message.type()}: ${text}`);
  });
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
}
