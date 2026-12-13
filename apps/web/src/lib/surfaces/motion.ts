/**
 * The motion grammar (catalog §2.3, VISUAL_LIBRARIES.md §4.2): only state changes move
 * things, every glide uses one curve, and `prefers-reduced-motion` is read here and nowhere
 * else. A view change goes through `transition()`, which lets Motion glide every
 * `[data-layout-id]` card from where it was to where the new view puts it — or, under
 * reduced motion, applies the change instantly and briefly highlights what moved.
 */
import {
  animateLayout,
  flushLayoutSnapshots,
  motionValue,
  styleEffect,
  type AnimationOptions,
} from 'motion';
import { flushSync } from 'svelte';
import type { Attachment } from 'svelte/attachments';

import type { MotionKind } from './motion-kind';

const GLIDE: AnimationOptions = { duration: 0.5, ease: [0.22, 1, 0.36, 1] }; // catalog §2.3: 400–600 ms
export const GRAMMAR: Record<Exclude<MotionKind, 'none'>, AnimationOptions> = {
  carry: GLIDE,
  regroup: GLIDE,
};
export const POP_MS = 150; // note added
export const TEAR_MS = 200; // note deleted
const FLASH_MS = 600; // the reduced-motion highlight

export const PAPER_SHADOW = '0 1px 2px rgb(0 0 0 / 0.18), 0 6px 14px rgb(0 0 0 / 0.12)';
export const LIFTED_SHADOW = '0 4px 8px rgb(0 0 0 / 0.22), 0 16px 32px rgb(0 0 0 / 0.2)';

let reduceQuery: MediaQueryList | undefined;
/** The one place prefers-reduced-motion is read (VISUAL_LIBRARIES.md §1 rule 6). */
export function reducedMotion(): boolean {
  reduceQuery ??= window.matchMedia('(prefers-reduced-motion: reduce)');
  return reduceQuery.matches;
}

/**
 * Apply a view change; animate it as `kind` says, or flash what moved under reduced motion.
 * Synchronous either way: the caller's next line sees the new view and the new DOM.
 */
export function transition(scope: Element | null, update: () => void, kind: MotionKind): void {
  if (kind === 'none' || scope === null) {
    update();
    return;
  }
  if (reducedMotion()) {
    const before = layoutRects(scope);
    update();
    flushSync();
    flashChanged(scope, before);
    return;
  }
  animateLayout(
    scope,
    () => {
      update();
      flushSync();
    },
    GRAMMAR[kind],
  );
  flushLayoutSnapshots(); // snapshot + update + commit now, not on the next microtask
}

function layoutRects(scope: Element): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>();
  for (const element of scope.querySelectorAll<HTMLElement>('[data-layout-id]')) {
    const id = element.dataset['layoutId'];
    if (id !== undefined) rects.set(id, element.getBoundingClientRect());
  }
  return rects;
}

function flashChanged(scope: Element, before: Map<string, DOMRect>): void {
  for (const element of scope.querySelectorAll<HTMLElement>('[data-layout-id]')) {
    const was = before.get(element.dataset['layoutId'] ?? '');
    const now = element.getBoundingClientRect();
    if (was !== undefined && Math.abs(was.left - now.left) < 1 && Math.abs(was.top - now.top) < 1) {
      continue;
    }
    element.dataset['flash'] = '';
    setTimeout(() => delete element.dataset['flash'], FLASH_MS);
  }
}

/** Svelte transition params for a note being added; instant under reduced motion. */
export const popIn = () => ({ duration: reducedMotion() ? 0 : POP_MS, start: 0.85, opacity: 0 });
/** Svelte transition params for a note torn off; instant under reduced motion. */
export const tearOut = () => ({ duration: reducedMotion() ? 0 : TEAR_MS, x: 48, opacity: 0 });

/** Shadow and radius as motion values, so a scaling card's paper is not squashed (guide §4.2). */
export function paper(lifted: boolean): Attachment<HTMLElement> {
  return (node) =>
    styleEffect(node, {
      boxShadow: motionValue(lifted ? LIFTED_SHADOW : PAPER_SHADOW),
      borderRadius: motionValue('2px'),
    });
}
