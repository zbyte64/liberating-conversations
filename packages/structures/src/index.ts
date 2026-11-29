/**
 * `@libcon/structures` — declarative Liberating Structures definitions and LS string
 * templates, written in our own words (see docs/CONTENT_GUIDELINE.md).
 *
 * Phase 0 placeholder. Phase 3 adds 1-2-4-All, Impromptu Networking,
 * What, So What, Now What? and 15% Solutions.
 */

/**
 * A structure definition as stored in this package. Content rule: every structure is
 * described in our own words and links to its canonical liberatingstructures.com page.
 */
export interface StructureDefinition {
  /** Stable identifier, e.g. `1-2-4-all`. */
  readonly id: string;
  /** Working title used in our UI. */
  readonly title: string;
  /** Our own summary of the structure, never copied text. */
  readonly summary: string;
  /** Canonical Liberating Structures page for further reading. */
  readonly canonicalUrl: string;
}

/** Registry of definitions shipped with this version. Empty until Phase 3. */
export const STRUCTURES: readonly StructureDefinition[] = [];
