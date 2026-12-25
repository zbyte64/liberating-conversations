/**
 * Layout motion for a view change: measure where the `[data-layout-id]` cards sit before the
 * DOM updates, then glide them to their new places once it has. Measuring in `$effect.pre` and
 * gliding in `$effect` keeps Svelte's scheduler out of it (nothing flushes synchronously).
 * Under reduced motion the moved cards flash instead.
 */
import { glideMoved, layoutRects } from './motion';
import type { MotionKind } from './motion-kind';

/**
 * Call once in a component's script. `scope` is the element Motion measures, `key` is the
 * value whose change moves cards, and `kind` classifies a change from `previous` to `next`.
 */
export function useLayoutMotion<T>(
  scope: () => Element | null,
  key: () => T,
  kind: (previous: T | null, next: T) => MotionKind,
): void {
  let previous: T | null = null;
  let seeded = false;
  let pending: { readonly before: Map<string, DOMRect> } | null = null;

  $effect.pre(() => {
    const next = key();
    if (!seeded) {
      seeded = true;
      previous = next;
      return;
    }
    if (next === previous) return;
    const from = previous;
    previous = next;
    const element = scope();
    if (element === null || kind(from, next) === 'none') {
      pending = null;
      return;
    }
    pending = { before: layoutRects(element) };
  });

  $effect(() => {
    // Track the key so this runs after the DOM update the pre-effect measured for.
    void key();
    const waiting = pending;
    if (waiting === null) return;
    pending = null;
    const element = scope();
    if (element !== null) glideMoved(element, waiting.before);
  });
}
