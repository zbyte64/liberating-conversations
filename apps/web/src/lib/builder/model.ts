/**
 * The builder's draft model: the plain data a planner edits, the constants the schema and
 * controls share, and the fresh draft every new string starts from. Operations live in
 * `draft.ts`; `build.ts` turns a draft into a validated string.
 */
import {
  SHIPPED_BOARDS,
  resolveStructure,
  type Cadence,
  type CarryOver,
  type SideBoard,
  type StructureDefinition,
  type StructureInput,
  type StructureSource,
} from '@libcon/structures';
import type { StarterCard, Tempo } from '@libcon/protocol';

/**
 * The default duration scale of an entry: 1000 keeps the definition's own durations. The scale
 * is in tenths of a percent (250 is 25%, 1500 is 150%, 3000 is 300%); the schema accepts 250 up.
 */
export const FULL_DURATION = 1000;

/** The range the duration control offers: a quarter of the written time (25%) up to 300%. */
export const DURATION_MIN = 250;
export const DURATION_MAX = 3000;

/** A string holds at most this many structures (the published schema's `steps` maximum). */
export const MAX_ENTRIES = 12;

/** A string holds at most this many side boards (the published schema's `boards` maximum). */
export const MAX_BOARDS = 3;

/** The stock title and invitation a brand-new draft starts with. */
export const DEFAULT_TITLE = 'My LS string';
export const DEFAULT_INVITATION = 'What do we want to make progress on?';

/** One structure in a draft: the identity the planner edits, not yet a validated entry. */
export interface DraftEntry {
  /** Stable within the draft, so reordering keeps each entry's controls (and its id). */
  readonly key: string;
  readonly structureId: string;
  /** Override of the structure's own invitation, or undefined to use the definition's. */
  readonly invitation?: string;
  /** Override of the structure's own step prompt, or undefined to use the definition's. */
  readonly prompt?: string;
  /** A per-use scale of the structure's step durations, in percent. */
  readonly durationMs: number;
  /**
   * Per-step tempo overrides by step id of this structure. A step keeps the definition's
   * tempo unless the planner changed it, so this record holds only the steps that differ.
   */
  readonly tempo?: Readonly<Record<string, Tempo>>;
  /** What the previous entry hands to this one. */
  readonly carryOver: readonly CarryOver[];
  /** Note cards the entry opens with (ADR 0071 §3). */
  readonly starterCards?: readonly StarterCard[];
}

/** The builder's state. */
export interface BuilderDraft {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  /** How often the string runs again and who asks each run (ADR 0048). */
  readonly cadence?: Cadence;
  /** String-level side boards carried across every step (ADR 0035 §5). */
  readonly boards?: readonly SideBoard[];
  /** Custom structure definitions carried inside the string (ADR 0040 §1). */
  readonly structures?: readonly StructureInput[];
  readonly entries: readonly DraftEntry[];
}

/** A problem the builder shows beside the controls. */
export interface BuilderIssue {
  /** Which entry it belongs to, or -1 for the string as a whole. */
  readonly index: number;
  readonly message: string;
}

/** A copy of a side board, with fresh zone objects so editing cannot mutate a shared preset. */
export function copySideBoard(board: SideBoard): SideBoard {
  return {
    ...board,
    ...(board.zones !== undefined ? { zones: board.zones.map((zone) => ({ ...zone })) } : {}),
  };
}

/** A fresh copy of the three shipped side boards (ADR 0035 §5). */
function shippedBoards(): SideBoard[] {
  return SHIPPED_BOARDS.map(copySideBoard);
}

/**
 * An empty draft: a title, invitation and the three shipped side boards every new string
 * starts with, for a template or the planner to fill in.
 */
export function newBuilder(options: { readonly id?: string } = {}): BuilderDraft {
  return {
    id: options.id ?? 'my-string',
    title: DEFAULT_TITLE,
    summary: 'A string to shape together.',
    invitation: DEFAULT_INVITATION,
    boards: shippedBoards(),
    entries: [],
  };
}

/** The definition of one structure: its string's inline custom one, else the library. */
export function structureOf(
  id: string,
  source?: StructureSource | null,
): StructureDefinition | undefined {
  return resolveStructure(id, source);
}

/** True when the string has room for one more structure. */
export function canAdd(draft: BuilderDraft): boolean {
  return draft.entries.length < MAX_ENTRIES;
}
