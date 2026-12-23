/**
 * The motion grammar (catalog §2.3, VISUAL_LIBRARIES.md §4.2): only state changes move
 * things, every glide uses one curve, and `prefers-reduced-motion` is read here and nowhere
 * else. A view change goes through `transition()`, which lets Motion glide every
 * `[data-layout-id]` card from where it was to where the new view puts it — or, under
 * reduced motion, applies the change instantly and briefly highlights what moved.
 *
 * The surfaces' own moments live here too, each started by the state change behind it: the
 * Chatterfall release cascade, the 15% share flip and its fly to the wall, the Impromptu
 * partner shuffle, and auto-animate for small lists that are not note cards.
 */
import autoAnimate from '@formkit/auto-animate';
import {
  animate,
  animateLayout,
  flushLayoutSnapshots,
  motionValue,
  stagger,
  styleEffect,
  type AnimationOptions,
} from 'motion';
import { flushSync } from 'svelte';
import type { Attachment } from 'svelte/attachments';

import { CASCADE_LAND_S, cascadeStep, type MotionKind } from './motion-kind';

const EASE: AnimationOptions['ease'] = [0.16, 1, 0.3, 1];
const GLIDE: AnimationOptions = { duration: 0.5, ease: EASE }; // catalog §2.3: 400–600 ms
export const GRAMMAR: Record<Exclude<MotionKind, 'none'>, AnimationOptions> = {
  carry: GLIDE,
  regroup: GLIDE,
};
export const POP_MS = 150; // note added
export const TEAR_MS = 200; // note deleted
const FLIP_S = 0.3; // share flip
const SHUFFLE_S = 0.6; // finding a partner
const LIST_MS = 250; // a chip joining a small list
const FLASH_MS = 600; // the reduced-motion highlight

// Theme tokens (surfaces-core.css): the paper shadow follows light and dark.
const PAPER_SHADOW = 'var(--shadow-paper)';
const LIFTED_SHADOW = 'var(--shadow-lifted)';

let reduceQuery: MediaQueryList | undefined;
/**
 * The one place prefers-reduced-motion is read (VISUAL_LIBRARIES.md §1 rule 6). Calm mode
 * (`data-calm` on <html>, lib/ui/view-prefs.svelte.ts) asks for the same instant changes.
 */
export function reducedMotion(): boolean {
  reduceQuery ??= window.matchMedia('(prefers-reduced-motion: reduce)');
  return reduceQuery.matches || document.documentElement.hasAttribute('data-calm');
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

/** Where each `[data-layout-id]` card sits now, for `glideMoved` to measure a move against. */
export function layoutRects(scope: Element): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>();
  for (const element of scope.querySelectorAll<HTMLElement>('[data-layout-id]')) {
    const id = element.dataset['layoutId'];
    if (id !== undefined) rects.set(id, element.getBoundingClientRect());
  }
  return rects;
}

function flashChanged(scope: Element, before: Map<string, DOMRect>): void {
  const moved: HTMLElement[] = [];
  for (const element of scope.querySelectorAll<HTMLElement>('[data-layout-id]')) {
    const was = before.get(element.dataset['layoutId'] ?? '');
    const now = element.getBoundingClientRect();
    if (was !== undefined && Math.abs(was.left - now.left) < 1 && Math.abs(was.top - now.top) < 1) {
      continue;
    }
    moved.push(element);
  }
  flash(moved);
}

/** The reduced-motion stand-in for any movement: a brief highlight on what changed. */
function flash(elements: Iterable<HTMLElement>): void {
  for (const element of elements) {
    element.dataset['flash'] = '';
    setTimeout(() => delete element.dataset['flash'], FLASH_MS);
  }
}

/**
 * A move inside one step (a mark that puts a card in another column): the cards that moved
 * glide from where they were, on the regroup grammar. Under reduced motion they flash instead.
 * A step change is `transition()`'s, not this one's.
 */
export function glideMoved(scope: Element, before: Map<string, DOMRect>): void {
  if (reducedMotion()) {
    flashChanged(scope, before);
    return;
  }
  for (const element of scope.querySelectorAll<HTMLElement>('[data-layout-id]')) {
    const was = before.get(element.dataset['layoutId'] ?? '');
    if (was === undefined) continue;
    const now = element.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    animate(element, { x: [dx, 0], y: [dy, 0] }, GRAMMAR.regroup);
  }
}

const settled = new WeakMap<Element, unknown>();

/**
 * A value shown by an element's place without a layout change (another person's dot on an
 * axis): CSS glides it there, and under reduced motion it flashes instead. The element's first
 * value is an arrival, not a move. Attach as `{@attach settle(value)}`, so a new value re-runs it.
 */
export function settle(value: unknown): Attachment<HTMLElement> {
  return (node) => {
    if (settled.has(node) && settled.get(node) !== value && reducedMotion()) flash([node]);
    settled.set(node, value);
  };
}

/**
 * The Chatterfall release (catalog §2.3): the newly released cards turn face-up and fall onto
 * the wall one after another, the whole wall in about a second.
 */
export function cascade(cards: readonly HTMLElement[]): void {
  if (cards.length === 0) return;
  if (reducedMotion()) {
    flash(cards);
    return;
  }
  animate(
    [...cards],
    { opacity: [0, 1], y: [-12, 0], rotateY: [-90, 0] },
    { duration: CASCADE_LAND_S, ease: EASE, delay: stagger(cascadeStep(cards.length)) },
  );
}

/** A card that arrives as a copy of another flies in from where that one sits (15% → wall). */
export function flyFrom(card: HTMLElement, from: DOMRect): void {
  if (reducedMotion()) {
    flash([card]);
    return;
  }
  const to = card.getBoundingClientRect();
  animate(card, { x: [from.left - to.left, 0], y: [from.top - to.top, 0] }, GLIDE);
}

const faces = new WeakMap<Element, string>();

/**
 * Turns a card over when the face it shows changes (the 15% share flip). The face it mounts
 * with does not move; only a change of face does.
 */
export function face(name: string): Attachment<HTMLElement> {
  return (node) => {
    const was = faces.get(node);
    faces.set(node, name);
    if (was === undefined || was === name) return;
    if (reducedMotion()) {
      flash([node]);
      return;
    }
    animate(node, { rotateY: [90, 0] }, { duration: FLIP_S, ease: EASE });
  };
}

/**
 * Finding a partner (catalog §2.3): my seat sways while the new partners' tiles slide in and
 * settle beside it.
 */
export function shuffle(mine: HTMLElement | null, arrived: readonly HTMLElement[]): void {
  if (arrived.length === 0) return;
  if (reducedMotion()) {
    flash(arrived);
    return;
  }
  const options: AnimationOptions = { duration: SHUFFLE_S, ease: 'easeInOut' };
  if (mine !== null) animate(mine, { x: [0, -10, 0] }, options);
  animate([...arrived], { x: [48, -6, 0], opacity: [0, 1, 1] }, options);
}

/**
 * A small list that is not note cards (the partner trail): auto-animate eases chips in and
 * along. Off under reduced motion, decided here rather than by auto-animate's own check.
 */
export const autoList: Attachment<HTMLElement> = (node) => {
  if (reducedMotion()) return;
  const controller = autoAnimate(node, {
    duration: LIST_MS,
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
    disrespectUserMotionPreference: true,
  });
  return () => controller.destroy?.();
};

/** Svelte transition params for a note being added; instant under reduced motion. */
export const popIn = () => ({ duration: reducedMotion() ? 0 : POP_MS, start: 0.85, opacity: 0 });
/** Svelte transition params for a note torn off; instant under reduced motion. */
export const tearOut = () => ({ duration: reducedMotion() ? 0 : TEAR_MS, x: 48, opacity: 0 });

/** Shadow as a motion value, so a scaling card's paper is not squashed (guide §4.2). */
export function paper(lifted: boolean): Attachment<HTMLElement> {
  return (node) =>
    styleEffect(node, {
      boxShadow: motionValue(lifted ? LIFTED_SHADOW : PAPER_SHADOW),
    });
}
