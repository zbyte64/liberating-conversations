import { SvelteSet } from 'svelte/reactivity';

/**
 * The shared "Read all of it" state for clamped card text: which cards overflow their clamp and
 * which the reader has opened in full. Keys are the card identities the panels pass in.
 */
export class NoteExpansion {
  /** Notes whose text runs past the card's clamp: only those get a "Read all of it" control. */
  readonly clipped = new SvelteSet<string>();
  /** Notes the reader has opened in full. */
  readonly expanded = new SvelteSet<string>();

  /** Keeps `clipped` true for a card whose text is taller than its clamp (re-measured on resize). */
  clipWatch(key: string) {
    return (node: HTMLElement) => {
      const measure = () => {
        if (node.scrollHeight > node.clientHeight + 1) this.clipped.add(key);
        else this.clipped.delete(key);
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    };
  }

  /** Opens or re-clamps one card's text. */
  toggle(key: string): void {
    if (this.expanded.has(key)) this.expanded.delete(key);
    else this.expanded.add(key);
  }
}
