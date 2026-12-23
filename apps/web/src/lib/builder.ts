/**
 * The LS string builder's store (ROADMAP Phase 3, bullet 3).
 *
 * A planner composes a string: pick structures, reorder them, set a duration scale and an
 * invitation per structure, and map carry-overs between neighbours. This module is the
 * whole model of that work, kept free of Svelte and of the DOM so it can be unit-tested one
 * rule at a time (`apps/web/test/builder.test.ts`); `LsBuilder.svelte` is a thin view.
 *
 * Everything here is plain data plus pure functions:
 *
 * - `newBuilder()` starts an empty draft (a string needs at least one structure to be valid);
 * - `add`, `remove`, `move`, `setInvitation`, `setDuration`, `setCarryOver` edit a draft and
 *   return a new one — never mutate the old;
 * - `build(draft)` validates through the published `LsString` schema and returns either the
 *   string or the problems to show beside the controls;
 * - `exportDraft` / `importDraft` round-trip the builder through JSON: the same document the
 *   app writes to localStorage and the same one a planner downloads (`format` + `version` are
 *   checked on import, so a stray file is refused with a message rather than half-applied);
 * - `suggestCarryOvers` fills the mappings a planner usually wants — the earlier structure's
 *   harvest output into the later one's first participant artifact — so the common case is
 *   one click.
 */
import {
  SHIPPED_BOARDS,
  STRUCTURES,
  TEMPLATES,
  buildTemplate,
  checkCarryOvers,
  consumedArtifacts,
  defaultCarryOver,
  harvestOutputIds,
  isCustomStructureId,
  lsStringSchema,
  migrateLegacyTempoOverrides,
  parseLsString,
  plansFor,
  readStringFile,
  resolveStructure,
  suggestNext,
  toStringFile,
  type Cadence,
  type SideBoard,
  type CarryOver,
  type Gate,
  type GroupingRule,
  type StructureInput,
  type StructureSource,
  type StructureStep,
  type StuckRung,
  type StructureDefinition,
  type TeamCondition,
  type Tempo,
} from '@libcon/structures';

import { categoryOf, type CategoryId } from '#lib/categories';
import { structureDefinitionFromPlan, type PlanStructureLike } from '#lib/plan-definition';

export type { StuckRung, TeamCondition };

/**
 * Where the builder keeps its work in the browser: one localStorage entry per room, the
 * exported string file as text (so a value in storage is exactly what the Import button
 * accepts). Keying by room keeps a new room clean instead of inheriting the last one.
 */
export const BUILDER_STORAGE_KEY = 'libcon.builder.string';

/** The localStorage key a room's builder draft lives under. */
export function builderStorageKey(roomId: string): string {
  return `${BUILDER_STORAGE_KEY}.${roomId}`;
}

/** The slice of `Storage` the builder needs (a browser passes `localStorage`). */
export interface BuilderStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Save a draft locally. A draft that does not build yet is still saved — that is the point of
 * autosave — as a builder document with the problems left for the screen to show; only a
 * malformed draft cannot be written. Returns the error, or undefined when the write stuck.
 */
export function saveLocally(
  draft: BuilderDraft,
  storage: BuilderStorage,
  roomId: string,
): string | undefined {
  try {
    const text = draft.entries.length === 0 ? JSON.stringify({ draft }) : exportDraft(draft);
    storage.setItem(builderStorageKey(roomId), text);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : 'the draft could not be saved';
  }
}

/** The draft saved locally for this room, if there is one and it still reads back. */
export function loadLocally(storage: BuilderStorage, roomId: string): BuilderDraft | undefined {
  const text = storage.getItem(builderStorageKey(roomId));
  if (text === null) return undefined;
  const read = importDraft(text);
  return read.ok ? read.draft : undefined;
}

/** Forget this room's locally saved draft. */
export function clearLocally(storage: BuilderStorage, roomId: string): void {
  storage.removeItem(builderStorageKey(roomId));
}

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

/** The whole string's running time at each entry's own duration scale. */
export function stringTimeMs(draft: BuilderDraft): number {
  return draft.entries.reduce((total, entry) => {
    const structure = resolveStructure(entry.structureId, draft);
    return structure ? total + structureTimeMs(structure, entry.durationMs) : total;
  }, 0);
}

/**
 * How long a structure runs at a duration scale, the way the session plans it: each step's
 * length is scaled and held to at least five seconds, then repeated for its rounds.
 */
export function structureTimeMs(structure: StructureDefinition, scale: number): number {
  return structure.steps.reduce((total, step) => {
    const length = Math.max(5_000, Math.round((step.durationMs * scale) / 1000));
    return total + length * (step.rounds ?? 1);
  }, 0);
}

/** A duration in words: "45 s", "15 min", "12 min 30 s". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest} s`;
  if (rest === 0) return `${minutes} min`;
  return `${minutes} min ${rest} s`;
}

/** The duration control's label: the time the structure runs now, beside what it was written at. */
export function durationLabel(
  structureId: string,
  scale: number,
  source?: StructureSource | null,
): string {
  const structure = resolveStructure(structureId, source);
  if (structure === undefined) return '';
  const written = formatDuration(structureTimeMs(structure, FULL_DURATION));
  if (scale === FULL_DURATION) return `${written} (as written)`;
  return `${formatDuration(structureTimeMs(structure, scale))} (written ${written})`;
}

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

/** A structure the palette offers. */
export interface PaletteEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The one-sentence promise the card leads with (`promise`, else the first summary sentence). */
  readonly promise: string;
  /** The group sizes the structure runs in, in words (see `groupSizeOf`). */
  readonly groups: string;
  /** How long it runs as written. */
  readonly timeMs: number;
  /** The canonical page of the structure, for "Read the original". */
  readonly originalUrl: string | undefined;
  /** The rungs of the "Where is the group stuck?" ladder this structure serves. */
  readonly serves: readonly StuckRung[];
  /** The team conditions this structure tends (ADR 0045). */
  readonly tends: readonly TeamCondition[];
  /** The structure's category (DESIGN.md "Category colour"), for the builder's filter and label. */
  readonly category: CategoryId;
}

/** One rung of the builder's question ladder: the rung id and the plain question asked. */
export interface StuckQuestion {
  readonly rung: StuckRung;
  readonly question: string;
}

/** The short name of each rung, for the line beside a structure's glyph ("Understand · Choose"). */
export const STUCK_RUNG_LABELS: Readonly<Record<StuckRung, string>> = Object.freeze({
  connect: 'Connect',
  purpose: 'Purpose',
  understand: 'Understand',
  problem: 'Problem',
  ideas: 'Ideas',
  test: 'Test',
  choose: 'Choose',
  commit: 'Commit',
  divided: 'Divided',
});

/** The rung names of a structure, joined with a dot: "Understand · Choose". */
export function rungLabels(serves: readonly StuckRung[] | undefined): string {
  return (serves ?? []).map((rung) => STUCK_RUNG_LABELS[rung]).join(' · ');
}

/** One condition of the builder's team-conditions ladder: its id and the plain question asked. */
export interface TeamQuestion {
  readonly condition: TeamCondition;
  readonly question: string;
}

/** The short name of each team condition, for the line beside a structure's glyph. */
export const TEAM_CONDITION_LABELS: Readonly<Record<TeamCondition, string>> = Object.freeze({
  roles: 'Roles',
  direction: 'Direction',
  support: 'Support',
  health: 'Health',
  collaborate: 'Collaborate',
  communicate: 'Communicate',
  recognition: 'Recognition',
});

/** The team-condition names of a structure, joined with a dot: "Support · Health". */
export function conditionLabels(tends: readonly TeamCondition[] | undefined): string {
  return (tends ?? []).map((condition) => TEAM_CONDITION_LABELS[condition]).join(' · ');
}

/**
 * "Where is the group stuck?" as the builder asks it: the nine rungs in ladder order, each as
 * one plain question. The first question the group cannot answer "yes" to is where to start;
 * `divided` can be asked at any point.
 */
export const STUCK_LADDER: readonly StuckQuestion[] = Object.freeze([
  { rung: 'connect', question: "Do people know each other and why they're here?" },
  { rung: 'purpose', question: 'Do we share a purpose or goal?' },
  { rung: 'understand', question: 'Do we understand the situation?' },
  { rung: 'problem', question: 'Do we know the real problem?' },
  { rung: 'ideas', question: 'Do we have enough ideas?' },
  { rung: 'test', question: 'Have we tested the ideas?' },
  { rung: 'choose', question: 'Have we chosen?' },
  { rung: 'commit', question: "Does everyone know what they'll do?" },
  { rung: 'divided', question: 'Are we divided?' },
] as const);

/**
 * "How is the team doing?" as the builder asks it (ADR 0045): the seven operating conditions
 * in ladder order, each as one plain question. The first question the team cannot answer
 * "yes" to is where the work starts.
 */
export const TEAM_LADDER: readonly TeamQuestion[] = Object.freeze([
  { condition: 'roles', question: 'Do we know who does what and who decides?' },
  { condition: 'direction', question: 'Do we share a direction and know what matters most?' },
  { condition: 'support', question: 'Can we ask for help and get it?' },
  { condition: 'health', question: 'Can we be honest, disagree and recover without blame?' },
  { condition: 'collaborate', question: 'Does our work fit together across people and teams?' },
  { condition: 'communicate', question: 'Do we share what each other needs in time to act?' },
  { condition: 'recognition', question: 'Is good work seen and appreciated?' },
] as const);

/** A problem the builder shows beside the controls. */
export interface BuilderIssue {
  /** Which entry it belongs to, or -1 for the string as a whole. */
  readonly index: number;
  readonly message: string;
}

/** The result of `build`: the string, or the problems that stop it. */
export type BuildResult =
  | { readonly ok: true; readonly string: ReturnType<typeof parseLsString> }
  | { readonly ok: false; readonly issues: readonly BuilderIssue[] };

/** The stock title and invitation a brand-new draft starts with. */
export const DEFAULT_TITLE = 'My LS string';
export const DEFAULT_INVITATION = 'What do we want to make progress on?';

function copySideBoard(board: SideBoard): SideBoard {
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

/** The one-line promise of a structure: its own `promise`, else the summary's first sentence. */
export function structurePromise(structure: StructureDefinition): string {
  const promised = structure.promise?.trim();
  if (promised !== undefined && promised !== '') return promised;
  const summary = structure.summary.trim();
  const end = summary.search(/[.!?](?=\s|$)/);
  return end === -1 ? summary : summary.slice(0, end + 1);
}

/** The label of an artifact declared in any step of a structure. */
function artifactLabelOf(
  structure: StructureDefinition | undefined,
  artifactId: string | undefined,
): string | undefined {
  if (!structure || !artifactId) return undefined;
  for (const step of structure.steps) {
    const artifact = step.artifacts.find((candidate) => candidate.id === artifactId);
    if (artifact !== undefined) return artifact.label;
  }
  return undefined;
}

/** What a structure leaves the room with, in `produces` order, named by each artifact's label. */
export function producesLabels(structure: StructureDefinition): readonly string[] {
  const labels: string[] = [];
  for (const id of structure.produces ?? []) {
    const label = artifactLabelOf(structure, id) ?? id;
    if (!labels.includes(label)) labels.push(label);
  }
  return labels;
}

/** One step's grouping in plain words, for the run face and the carry-over reason. */
export function groupingWords(rule: GroupingRule): string {
  switch (rule.kind) {
    case 'solo':
      return 'each person alone';
    case 'pairs':
      return 'in pairs';
    case 'rotatePairs':
      return rule.rotating ? 'in rotating pairs' : 'in fresh pairs';
    case 'groupsOf':
      return rule.min === rule.max
        ? `in groups of ${rule.min}`
        : `in groups of ${rule.min}–${rule.max}`;
    case 'merge':
      return `merging into groups of ${rule.size}`;
    case 'fold':
      return `folded into groups of ${rule.size}`;
    case 'all':
      return 'everyone together';
    case 'stations':
      return 'small groups at stations';
  }
}

/** A step's grouping in plain words, with its rounds when it repeats. */
export function stepGroupingWords(step: Pick<StructureStep, 'grouping' | 'rounds'>): string {
  const rounds = step.rounds > 1 ? `${step.rounds} rounds, ` : '';
  return `${rounds}${groupingWords(step.grouping)}`;
}

/** One token of the group-shape strip: a small schematic of how a step groups people. */
export interface GroupShapeToken {
  /** The short shape label: "1", "2", "4–6", "All", "Stations". */
  readonly label: string;
  /** How many dots to draw (capped in the drawing); 0 for the special shapes. */
  readonly dots: number;
  readonly kind: 'count' | 'all' | 'stations';
}

/** The grouping shapes of every step in order (e.g. 1 → 2 → 4 → All). */
export function groupShapeOf(
  structure: Pick<StructureDefinition, 'steps'>,
): readonly GroupShapeToken[] {
  return structure.steps.map((step) => {
    const rule = step.grouping;
    switch (rule.kind) {
      case 'solo':
        return { label: '1', dots: 1, kind: 'count' };
      case 'pairs':
      case 'rotatePairs':
        return { label: '2', dots: 2, kind: 'count' };
      case 'groupsOf':
        return {
          label: rule.min === rule.max ? String(rule.min) : `${rule.min}–${rule.max}`,
          dots: Math.min(rule.min, 4),
          kind: 'count',
        };
      case 'merge':
      case 'fold':
        return { label: String(rule.size), dots: Math.min(rule.size, 4), kind: 'count' };
      case 'all':
        return { label: 'All', dots: 0, kind: 'all' };
      case 'stations':
        return { label: 'Stations', dots: 0, kind: 'stations' };
    }
  });
}

/** The distinct step groupings of a structure in order: "alone, pairs, everyone together". */
export function groupSizeOf(structure: StructureDefinition): string {
  const words: string[] = [];
  for (const step of structure.steps) {
    const rule = step.grouping;
    let word: string;
    switch (rule.kind) {
      case 'solo':
        word = 'alone';
        break;
      case 'pairs':
      case 'rotatePairs':
        word = 'pairs';
        break;
      case 'groupsOf':
        word =
          rule.min === rule.max ? `groups of ${rule.min}` : `groups of ${rule.min}–${rule.max}`;
        break;
      case 'merge':
      case 'fold':
        word = `groups of ${rule.size}`;
        break;
      case 'all':
        word = 'everyone together';
        break;
      case 'stations':
        word = 'small groups at stations';
        break;
    }
    if (!words.includes(word)) words.push(word);
  }
  return words.join(', ');
}

/**
 * The structures the palette offers. With no filter, the shipped library in its own order. With
 * a stuck rung or a team condition, only the structures serving or tending it, those that name
 * it first before the rest, so the most direct answers lead the picker.
 */
export function palette(
  rung?: StuckRung | null,
  condition?: TeamCondition | null,
): readonly PaletteEntry[] {
  const entries = STRUCTURES.map((structure) => ({
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    promise: structurePromise(structure),
    groups: groupSizeOf(structure),
    timeMs: structureTimeMs(structure, FULL_DURATION),
    originalUrl: structure.attribution.url,
    serves: structure.serves ?? [],
    tends: structure.tends ?? [],
    category: categoryOf(structure.id).id,
  }));
  if (condition !== undefined && condition !== null) {
    return entries
      .filter((entry) => entry.tends.includes(condition))
      .map((entry, order) => ({
        entry,
        order,
        rank: entry.tends.indexOf(condition),
      }))
      .sort((left, right) => left.rank - right.rank || left.order - right.order)
      .map((ranked) => ranked.entry);
  }
  if (rung === undefined || rung === null) return entries;
  return entries
    .filter((entry) => entry.serves.includes(rung))
    .map((entry, order) => ({
      entry,
      order,
      rank: entry.serves.indexOf(rung),
    }))
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .map((ranked) => ranked.entry);
}

/** A structure that goes well after one in the string, with the reason and template ranking. */
export interface NextSuggestion extends PaletteEntry {
  /** Why it goes well next, in one short line taken from the carry-over it takes. */
  readonly reason: string;
  /** True when this pair appears next to each other in one of the starter templates. */
  readonly inTemplate: boolean;
}

/** Pairs of structures used next to each other in a starter template. */
const TEMPLATE_PAIRS: ReadonlySet<string> = new Set(
  TEMPLATES.flatMap((template) =>
    template.entries.slice(1).map((entry, index) => {
      const previous = template.entries[index];
      return previous === undefined ? '' : `${previous.structureId}>${entry.structureId}`;
    }),
  ),
);

/** A short reason for a next suggestion, taken from the carry-over it takes. */
function suggestionReason(
  from: StructureDefinition | undefined,
  to: StructureDefinition,
  source?: StructureSource | null,
): string {
  if (from !== undefined) {
    const carry = defaultCarryOver(from.id, to.id, source);
    const carryLabel = artifactLabelOf(to, carry?.toArtifact);
    if (carryLabel !== undefined) return `Takes “${carryLabel}”.`;
  }
  const consumed = consumedArtifacts(to)[0];
  if (consumed !== undefined) return `Takes “${consumed.label}”.`;
  const produced = from === undefined ? undefined : harvestOutputIds(from.id, source)[0];
  const producedLabel = artifactLabelOf(from, produced);
  if (producedLabel !== undefined) return `Picks up “${producedLabel}”.`;
  return 'Picks up what this structure leaves off.';
}

/**
 * The structures that go well after `structureId` (from `suggestNext`), ranked so pairs used
 * in the starter templates lead, each with a short reason from the carry-over it takes.
 */
export function nextSuggestions(
  structureId: string,
  source?: StructureSource | null,
): readonly NextSuggestion[] {
  const entries = new Map(palette().map((entry) => [entry.id, entry]));
  const from = resolveStructure(structureId, source);
  return suggestNext(structureId, source)
    .map((id, order) => {
      const entry = entries.get(id);
      const to = resolveStructure(id, source);
      if (entry === undefined || to === undefined) return undefined;
      return {
        entry,
        order,
        inTemplate: TEMPLATE_PAIRS.has(`${structureId}>${id}`),
        reason: suggestionReason(from, to, source),
      };
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== undefined)
    .sort(
      (left, right) =>
        Number(right.inTemplate) - Number(left.inTemplate) || left.order - right.order,
    )
    .map((candidate) => ({
      ...candidate.entry,
      reason: candidate.reason,
      inTemplate: candidate.inTemplate,
    }));
}

/** True when the string has room for one more structure. */
export function canAdd(draft: BuilderDraft): boolean {
  return draft.entries.length < MAX_ENTRIES;
}

/** The definition of one structure: its string's inline custom one, else the library. */
export function structureOf(
  id: string,
  source?: StructureSource | null,
): StructureDefinition | undefined {
  return resolveStructure(id, source);
}

/** A key that is stable for one draft entry: the structure, plus a counter for repeats. */
function keyFor(draft: BuilderDraft, structureId: string): string {
  let index = 1;
  const taken = new Set(draft.entries.map((entry) => entry.key));
  let key = `${structureId}-${index}`;
  while (taken.has(key)) {
    index += 1;
    key = `${structureId}-${index}`;
  }
  return key;
}

/**
 * Add a structure at the end. Its duration starts at 100% and it carries over what the
 * previous entry's suggestion offers (nothing for the first entry, which has no predecessor).
 * Adding the same structure twice is allowed — a string may return to a structure — and gets
 * its own key.
 */
export function add(draft: BuilderDraft, structureId: string): BuilderDraft {
  if (!resolveStructure(structureId, draft) || !canAdd(draft)) return draft;
  const entry: DraftEntry = {
    key: keyFor(draft, structureId),
    structureId,
    durationMs: FULL_DURATION,
    carryOver: [],
  };
  // The new entry is the last one, so only it can gain a suggestion.
  return suggestCarryOvers({ ...draft, entries: [...draft.entries, entry] });
}

/**
 * Insert a structure right after the entry at `index`, pre-wiring its carry-over from that
 * entry with `defaultCarryOver`. The rest of the string re-maps as it does after a move, so a
 * mapping that pointed through the insertion point stays honest.
 */
export function addAfter(draft: BuilderDraft, index: number, structureId: string): BuilderDraft {
  const anchor = draft.entries[index];
  if (!anchor || !resolveStructure(structureId, draft) || !canAdd(draft)) return draft;
  const suggestion = defaultCarryOver(anchor.structureId, structureId, draft);
  const entry: DraftEntry = {
    key: keyFor(draft, structureId),
    structureId,
    durationMs: FULL_DURATION,
    carryOver: suggestion ? [suggestion] : [],
  };
  const entries = [...draft.entries];
  entries.splice(index + 1, 0, entry);
  return repairCarryOvers({ ...draft, entries });
}

/** Remove the entry at `index`; the entries after it shift up. */
export function remove(draft: BuilderDraft, index: number): BuilderDraft {
  if (index < 0 || index >= draft.entries.length) return draft;
  const entries = draft.entries.filter((_, position) => position !== index);
  return repairCarryOvers({ ...draft, entries });
}

/** Move the entry at `from` so that it sits at `to` (both indices, clamped). */
export function move(draft: BuilderDraft, from: number, to: number): BuilderDraft {
  if (from < 0 || from >= draft.entries.length) return draft;
  const target = Math.max(0, Math.min(draft.entries.length - 1, to));
  if (target === from) return draft;
  const entries = [...draft.entries];
  const [entry] = entries.splice(from, 1);
  if (entry) entries.splice(target, 0, entry);
  // A carry-over names the previous structure, so a move can orphan or misdirect one: re-map
  // the moved entry and the entry after it from the structures as they now stand.
  return repairCarryOvers({ ...draft, entries });
}

/** Set (or clear, with an empty string) one entry's invitation override. */
export function setInvitation(
  draft: BuilderDraft,
  index: number,
  invitation: string,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const text = invitation.trim();
  const updated: DraftEntry = {
    ...entry,
    ...(text === '' ? { invitation: undefined } : { invitation: text }),
  };
  return replace(draft, index, updated);
}

/** Set one entry's duration scale, clamped to the control's range. */
export function setDuration(draft: BuilderDraft, index: number, percent: number): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry || !Number.isFinite(percent)) return draft;
  const durationMs = Math.max(DURATION_MIN, Math.min(DURATION_MAX, Math.round(percent)));
  return replace(draft, index, { ...entry, durationMs });
}

/** Replace an entry, dropping empty `invitation`, `prompt` and `tempo` keys so drafts stay comparable. */
function replace(draft: BuilderDraft, index: number, entry: DraftEntry): BuilderDraft {
  const entries = draft.entries.map((candidate, position) => {
    if (position !== index) return candidate;
    const { invitation, prompt, tempo, ...rest } = entry;
    return {
      ...rest,
      ...(invitation === undefined ? {} : { invitation }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(tempo === undefined || Object.keys(tempo).length === 0 ? {} : { tempo }),
    };
  });
  return { ...draft, entries };
}

/** A tempo's gate and quorum copied into fresh plain objects. */
function copyTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate: Gate = {
    ...(gate.deadline !== undefined ? { deadline: gate.deadline } : {}),
    ...(gate.afterMs !== undefined ? { afterMs: gate.afterMs } : {}),
    ...(gate.quorum !== undefined
      ? { quorum: typeof gate.quorum === 'object' ? { allBut: gate.quorum.allBut } : gate.quorum }
      : {}),
    ...(gate.whenAllDone !== undefined ? { whenAllDone: gate.whenAllDone } : {}),
    ...(gate.hand !== undefined ? { hand: gate.hand } : {}),
    silence: gate.silence ?? 'abstain',
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

/** A tempo record with every value copied. */
function copyTempoRecord(record: Readonly<Record<string, Tempo>>): Record<string, Tempo> {
  return Object.fromEntries(
    Object.entries(record).map(([stepId, tempo]) => [stepId, copyTempo(tempo)]),
  );
}

/** Keep only the overrides that differ from the structure step's own tempo. */
function overrideTempoRecord(
  record: Readonly<Record<string, Tempo>>,
  structureId: string,
  source?: StructureSource | null,
): Record<string, Tempo> | undefined {
  const kept: Record<string, Tempo> = {};
  for (const [stepId, tempo] of Object.entries(record)) {
    if (!tempoEquals(tempo, definitionTempo(structureId, stepId, source))) {
      kept[stepId] = copyTempo(tempo);
    }
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/** The tempo a structure's step declares; absent means sync. */
function definitionTempo(
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): Tempo {
  const step = resolveStructure(structureId, source)?.steps.find(
    (candidate) => candidate.id === stepId,
  );
  return step?.tempo ?? { kind: 'sync' };
}

/** A canonical key for a tempo, so equality ignores omitted defaults and key order. */
function tempoKey(tempo: Tempo): string {
  const copy = copyTempo(tempo);
  if (copy.kind === 'sync') return 'sync';
  const { gate } = copy;
  return JSON.stringify({
    kind: copy.kind,
    deadline: gate.deadline ?? null,
    afterMs: gate.afterMs ?? null,
    quorum: gate.quorum ?? null,
    whenAllDone: gate.whenAllDone === true,
    hand: gate.hand === true,
    silence: gate.silence ?? 'abstain',
    personalTimerMs: copy.kind === 'async' ? (copy.personalTimerMs ?? null) : null,
  });
}

/** True when two tempos mean the same thing (a gate's omitted defaults match its explicit ones). */
export function tempoEquals(left: Tempo, right: Tempo): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'sync') return true;
  return tempoKey(left) === tempoKey(right);
}

/** The start of a new async step's gate: it closes once everyone has marked done. */
export function defaultAsyncTempo(): Tempo {
  return { kind: 'async', gate: { whenAllDone: true, silence: 'abstain' } };
}

/** The start of a cohort span's gate: each node closes once its members have marked done. */
export function defaultCohortTempo(): { readonly kind: 'cohort'; readonly gate: Gate } {
  return { kind: 'cohort', gate: { whenAllDone: true, silence: 'abstain' } };
}

/**
 * Why a structure step cannot run with cohort tempo, or undefined when it can. The builder
 * offers Cohort only where this says nothing; elsewhere the reason is shown beside the control.
 */
export function cohortUnavailableReason(
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): string | undefined {
  const step = resolveStructure(structureId, source)?.steps.find(
    (candidate) => candidate.id === stepId,
  );
  if (step === undefined) return undefined;
  const kind = step.grouping.kind;
  if (kind !== 'solo' && kind !== 'pairs' && kind !== 'groupsOf' && kind !== 'merge') {
    return 'Each group cannot have its own gate with this grouping; use each person alone, pairs, groups of a set size, or merging groups instead.';
  }
  if (step.roles !== undefined) {
    return 'This step gives people roles, so its groups cannot move on independently.';
  }
  if (step.routing !== undefined) {
    return 'This step hands cards between people, so its groups cannot move on independently.';
  }
  if (step.rounds !== 1) {
    return 'This step runs more than one round, so each group cannot have its own gate.';
  }
  return undefined;
}

/** The tempo a draft entry runs a step at: its override, else the structure's own tempo. */
export function tempoOfStep(
  entry: Pick<DraftEntry, 'tempo'>,
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): Tempo {
  const override = entry.tempo?.[stepId];
  return copyTempo(override ?? definitionTempo(structureId, stepId, source));
}

/**
 * Set one entry's tempo for one of its steps. A tempo matching the structure step's own tempo
 * removes the override, so the entry only records what the planner changed.
 */
export function setStepTempo(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  tempo: Tempo,
): BuilderDraft {
  const entry = draft.entries[index];
  if (
    !entry ||
    !resolveStructure(entry.structureId, draft)?.steps.some((step) => step.id === stepId)
  ) {
    return draft;
  }
  const next: Record<string, Tempo> = { ...(entry.tempo ?? {}) };
  if (tempoEquals(tempo, definitionTempo(entry.structureId, stepId, draft))) delete next[stepId];
  else next[stepId] = copyTempo(tempo);
  return replace(draft, index, {
    ...entry,
    tempo: Object.keys(next).length === 0 ? undefined : next,
  });
}

/** Switch one step between the sitting timer (sync), the gate (async) and cohort tempo. */
export function setStepTempoMode(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  mode: 'sync' | 'async' | 'cohort',
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const current = tempoOfStep(entry, entry.structureId, stepId, draft);
  if (mode === 'sync') return setStepTempo(draft, index, stepId, { kind: 'sync' });
  if (mode === 'cohort') {
    if (cohortUnavailableReason(entry.structureId, stepId, draft) !== undefined) return draft;
    if (current.kind === 'cohort') return draft;
    const gate = current.kind === 'async' ? current.gate : defaultCohortTempo().gate;
    return setStepTempo(draft, index, stepId, { kind: 'cohort', gate });
  }
  if (current.kind === 'async') return draft;
  if (current.kind === 'cohort') {
    return setStepTempo(draft, index, stepId, { kind: 'async', gate: current.gate });
  }
  return setStepTempo(draft, index, stepId, defaultAsyncTempo());
}

/** A change to one async step's gate; `null` clears an optional field. */
export interface GatePatch {
  readonly deadline?: string | null;
  readonly afterMs?: number | null;
  readonly quorum?: Gate['quorum'] | null;
  readonly whenAllDone?: boolean;
  readonly hand?: boolean;
  readonly silence?: Gate['silence'];
  readonly personalTimerMs?: number | null;
}

/** Change fields of an async or cohort step's gate, keeping the rest as they were. */
export function patchStepGate(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  patch: GatePatch,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const current = tempoOfStep(entry, entry.structureId, stepId, draft);
  if (current.kind === 'sync') return draft;
  const deadline = patch.deadline !== undefined ? patch.deadline : (current.gate.deadline ?? null);
  const afterMs = patch.afterMs !== undefined ? patch.afterMs : (current.gate.afterMs ?? null);
  const quorum = patch.quorum !== undefined ? patch.quorum : (current.gate.quorum ?? null);
  const whenAllDone =
    patch.whenAllDone !== undefined ? patch.whenAllDone : current.gate.whenAllDone === true;
  const hand = patch.hand !== undefined ? patch.hand : current.gate.hand === true;
  const silence = patch.silence ?? current.gate.silence ?? 'abstain';
  const gate: Gate = {
    ...(deadline !== null ? { deadline } : {}),
    ...(afterMs !== null ? { afterMs } : {}),
    ...(quorum !== null ? { quorum } : {}),
    ...(whenAllDone ? { whenAllDone: true } : {}),
    ...(hand ? { hand: true } : {}),
    silence,
  };
  if (current.kind === 'cohort') {
    return setStepTempo(draft, index, stepId, { kind: 'cohort', gate });
  }
  const personalTimerMs =
    patch.personalTimerMs !== undefined ? patch.personalTimerMs : (current.personalTimerMs ?? null);
  return setStepTempo(draft, index, stepId, {
    kind: 'async',
    gate,
    ...(personalTimerMs !== null ? { personalTimerMs } : {}),
  });
}

/** A `datetime-local` input value as the ISO instant the schema stores; null when empty or bad. */
export function localInputToIso(value: string): string | null {
  if (value.trim() === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** An ISO instant as the local `datetime-local` input value (YYYY-MM-DDTHH:mm). */
export function isoToLocalInput(iso: string | undefined): string {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** A default deadline input value: a day from now, to the minute. */
export function defaultDeadlineInput(now: number = Date.now()): string {
  const date = new Date(now + 86_400_000);
  date.setSeconds(0, 0);
  return isoToLocalInput(date.toISOString());
}

/** The unit the "after" deadline control edits in. */
export type DeadlineUnit = 'hours' | 'days';

/** An `afterMs` delay as the amount and unit the builder shows ("1.5 days", "36 hours"). */
export function afterParts(ms: number): { readonly amount: number; readonly unit: DeadlineUnit } {
  if (ms >= 86_400_000) {
    return { amount: Math.round((ms / 86_400_000) * 100) / 100, unit: 'days' };
  }
  return { amount: Math.round((ms / 3_600_000) * 100) / 100, unit: 'hours' };
}

/** An amount in hours or days as milliseconds, matching the schema's `afterMs`. */
export function afterFromParts(amount: number, unit: DeadlineUnit): number {
  const ms = unit === 'days' ? amount * 86_400_000 : amount * 3_600_000;
  return Number.isFinite(ms) ? Math.round(ms) : 0;
}

/** The plain-language condition(s) that close a gate, joined with "or". */
function gateConditions(gate: Gate): string[] {
  const conditions: string[] = [];
  if (gate.deadline !== undefined || gate.afterMs !== undefined) {
    conditions.push('the deadline passes');
  }
  if (gate.quorum === 'all') conditions.push('everyone has contributed');
  else if (typeof gate.quorum === 'number') {
    conditions.push(
      `${gate.quorum} ${gate.quorum === 1 ? 'person has' : 'people have'} contributed`,
    );
  } else if (gate.quorum !== undefined) {
    const allBut = gate.quorum.allBut;
    conditions.push(
      allBut === 0 ? 'everyone has contributed' : `everyone but ${allBut} has contributed`,
    );
  }
  if (gate.whenAllDone === true) conditions.push('everyone has marked done');
  if (gate.hand === true) conditions.push('a facilitator moves on');
  return conditions;
}

function joinOr(parts: readonly string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`;
}

/**
 * What a step's tempo means in plain words, for the line under the tempo control. Derived
 * only from what the tempo already holds.
 */
export function tempoConsequence(tempo: Tempo): string {
  if (tempo.kind === 'sync') return 'Next step opens when the step timer runs out.';
  const conditions = gateConditions(tempo.gate);
  const subject = tempo.kind === 'cohort' ? 'Each group moves on' : 'Next step opens';
  if (conditions.length === 0) return `${subject} when a facilitator moves on.`;
  return `${subject} when ${joinOr(conditions)}.`;
}

/** What the selected deadline mode means for the gate, in one line. */
export function deadlineModeConsequence(mode: 'none' | 'after' | 'datetime', gate?: Gate): string {
  if (mode === 'none') return 'No deadline closes this gate.';
  if (mode === 'datetime') return 'This gate closes at the date and time you set.';
  const { amount, unit } = afterParts(gate?.afterMs ?? 86_400_000);
  const name = unit === 'days' ? (amount === 1 ? 'day' : 'days') : amount === 1 ? 'hour' : 'hours';
  return `This gate closes ${amount} ${name} after the step starts.`;
}

/** What the selected quorum means for the gate, in one line. */
export function quorumConsequence(quorum: Gate['quorum']): string {
  if (quorum === undefined) return 'The gate does not wait for contributors.';
  if (quorum === 'all') return 'The gate closes once everyone has contributed.';
  if (typeof quorum === 'number') {
    return `The gate closes once ${quorum} ${quorum === 1 ? 'person has' : 'people have'} contributed.`;
  }
  const allBut = quorum.allBut;
  if (allBut === 0) return 'The gate closes once everyone has contributed.';
  return `The gate closes once everyone but ${allBut} ${allBut === 1 ? 'person has' : 'people have'} contributed.`;
}

/** What silence at the deadline means, in one line. */
export function silenceConsequence(silence: Gate['silence']): string {
  return silence === 'not-yet'
    ? 'The gate keeps waiting for its quorum after the deadline.'
    : 'People who add nothing by the deadline are recorded as abstaining.';
}

/** Change the string's own title, summary or invitation. */
export function setStringField(
  draft: BuilderDraft,
  field: 'title' | 'summary' | 'invitation',
  value: string,
): BuilderDraft {
  return { ...draft, [field]: value };
}

/**
 * Add or remove one side board by id (ADR 0035 §5). Adding keeps the order boards were added
 * in and refuses beyond the schema's three-board maximum; removing keeps the rest in order.
 */
export function setBoard(draft: BuilderDraft, board: SideBoard, present: boolean): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!present) {
    if (!boards.some((candidate) => candidate.id === board.id)) return draft;
    return { ...draft, boards: boards.filter((candidate) => candidate.id !== board.id) };
  }
  if (boards.some((candidate) => candidate.id === board.id) || boards.length >= MAX_BOARDS) {
    return draft;
  }
  return { ...draft, boards: [...boards, copySideBoard(board)] };
}

/** Rename one side board, keeping its id and prompt. */
export function renameBoard(draft: BuilderDraft, boardId: string, label: string): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => (board.id === boardId ? { ...board, label } : board)),
  };
}

/** Set one side board's prompt; an empty string clears it. */
export function setBoardPrompt(draft: BuilderDraft, boardId: string, prompt: string): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => {
      if (board.id !== boardId) return board;
      const { prompt: _cleared, ...rest } = board;
      return prompt === '' ? rest : { ...rest, prompt };
    }),
  };
}

/** Set the repeat interval, or clear the cadence with null. */
export function setCadenceEvery(draft: BuilderDraft, every: Cadence['every'] | null): BuilderDraft {
  if (every === null) {
    if (draft.cadence === undefined) return draft;
    const { cadence: _removed, ...rest } = draft;
    return rest;
  }
  const start = draft.cadence?.start ?? 'hand';
  const asker = draft.cadence?.asker === 'rotate' ? { asker: 'rotate' as const } : {};
  if (draft.cadence?.every === every) return draft;
  return { ...draft, cadence: { every, start, ...asker } };
}

/** Choose whether the next run starts by hand or by itself when due. */
export function setCadenceStart(draft: BuilderDraft, start: Cadence['start']): BuilderDraft {
  if (draft.cadence === undefined || draft.cadence.start === start) return draft;
  return { ...draft, cadence: { ...draft.cadence, start } };
}

/** Turn rotating askers on or off for a cadence. */
export function setCadenceAsker(draft: BuilderDraft, rotate: boolean): BuilderDraft {
  if (draft.cadence === undefined) return draft;
  const currently = draft.cadence.asker === 'rotate';
  if (currently === rotate) return draft;
  if (rotate) return { ...draft, cadence: { ...draft.cadence, asker: 'rotate' } };
  const { asker: _cleared, ...rest } = draft.cadence;
  return { ...draft, cadence: rest };
}

/** Make one side board a ledger board (ADR 0046), or an ordinary board again. */
export function setBoardKeep(draft: BuilderDraft, boardId: string, keep: boolean): BuilderDraft {
  const boards = draft.boards ?? [];
  if (!boards.some((board) => board.id === boardId)) return draft;
  return {
    ...draft,
    boards: boards.map((board) => {
      if (board.id !== boardId) return board;
      const { keep: _cleared, ...rest } = board;
      return keep ? { ...rest, keep: true } : rest;
    }),
  };
}

/** Add, replace (same from/to) or remove a carry-over mapping on one entry. */
export function setCarryOver(
  draft: BuilderDraft,
  index: number,
  carry: CarryOver,
  present: boolean,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const others = entry.carryOver.filter(
    (candidate) =>
      !(candidate.fromArtifact === carry.fromArtifact && candidate.toArtifact === carry.toArtifact),
  );
  const carryOver = present ? [...others, carry] : others;
  return replace(draft, index, { ...entry, carryOver });
}

/** The words a collected artifact's kind reads as on screen. */
const KIND_WORDS: Readonly<Record<string, string>> = {
  notes: 'notes',
  list: 'list',
  commitment: 'commitments',
  position: 'positions',
  links: 'links',
  drawing: 'drawing',
  rating: 'ratings',
  grid: 'grids',
  score: 'scores',
};

/**
 * The artifacts a structure collects, in step order and without repeats: what the carry-over
 * controls offer as sources and targets. `first` reads only the opening step (the step a
 * string carry-over actually lands in) and leaves out what a structure does not consume
 * (`consumedArtifacts`: facilitator framing, non-carried cards, ballots, drawings, ratings);
 * the default reads every step.
 */
export function artifactsOf(
  structureId: string,
  which: 'all' | 'first' = 'all',
  source?: StructureSource | null,
): readonly {
  readonly id: string;
  readonly kind: string;
  /** What it is, in words: "notes from Solo reflection". */
  readonly label: string;
}[] {
  const structure = resolveStructure(structureId, source);
  if (!structure) return [];
  const seen = new Map<string, { kind: string; label: string }>();
  const usedLabels = new Set<string>();
  const steps = which === 'first' ? structure.steps.slice(0, 1) : structure.steps;
  const consumable =
    which === 'first'
      ? new Set(consumedArtifacts(structure).map((artifact) => artifact.id))
      : undefined;
  for (const step of steps) {
    for (const artifact of step.artifacts) {
      if (artifact.kind.kind === 'none' || artifact.kind.kind === 'votes') continue;
      if (consumable !== undefined && !consumable.has(artifact.id)) continue;
      if (seen.has(artifact.id)) continue;
      const word = KIND_WORDS[artifact.kind.kind] ?? artifact.kind.kind;
      // Two artifacts can sit in the same step (1-2-4-All's harvest and held ideas): the
      // declaration's own label keeps their options distinct instead of listing one twice.
      const declared =
        artifact.label !== undefined && artifact.label.trim() !== '' ? ` (${artifact.label})` : '';
      let label = `${word} from ${step.title}${declared}`;
      if (usedLabels.has(label)) label = `${label} (${artifact.id})`;
      usedLabels.add(label);
      seen.set(artifact.id, { kind: artifact.kind.kind, label });
    }
  }
  return [...seen].map(([id, { kind, label }]) => ({ id, kind, label }));
}

/**
 * The mapping a new manual mapping starts from: the opening-step artifact the next structure
 * consumes (facilitator framing is never a target), paired with the previous structure's
 * produced artifact of that kind in `produces` order, else its first collected artifact.
 * Undefined when either side has nothing to carry.
 */
export function newMapping(draft: BuilderDraft, index: number): CarryOver | undefined {
  const previous = draft.entries[index - 1];
  const entry = draft.entries[index];
  if (!previous || !entry) return undefined;
  const sources = artifactsOf(previous.structureId, 'all', draft);
  const targets = artifactsOf(entry.structureId, 'first', draft);
  // Harvest outputs first (in `produces` order), then the rest in step order.
  const harvest = harvestOutputIds(previous.structureId, draft);
  const ordered = [
    ...harvest.flatMap((id) => sources.filter((artifact) => artifact.id === id)),
    ...sources.filter((artifact) => !harvest.includes(artifact.id)),
  ];
  const mapped = (from: string, to: string) =>
    entry.carryOver.some((carry) => carry.fromArtifact === from && carry.toArtifact === to);
  // A pair not mapped yet, same kind first: "Add a mapping" always adds one.
  for (const sameKind of [true, false]) {
    for (const target of targets) {
      const source = ordered.find(
        (artifact) =>
          (!sameKind || artifact.kind === target.kind) && !mapped(artifact.id, target.id),
      );
      if (source) return { fromArtifact: source.id, toArtifact: target.id, scope: 'own' };
    }
  }
  return undefined;
}

/** Why a structure offers no carry-over targets, in words; undefined when it takes cards in. */
export function noCarryTargetsReason(
  structureId: string,
  source?: StructureSource | null,
): string | undefined {
  const structure = resolveStructure(structureId, source);
  if (!structure || consumedArtifacts(structure).length > 0) return undefined;
  const first = structure.steps[0];
  const framing = first?.artifacts.find((artifact) => artifact.writer !== undefined);
  if (framing) {
    return framing.writer === 'role'
      ? `${structure.title} opens with a role holder’s artifact, so nothing from the step before can be passed into it.`
      : `${structure.title} opens with the facilitator’s framing, so nothing from the step before can be passed into it.`;
  }
  return `${structure.title} takes nothing in from the step before, so there is nothing to map.`;
}

/**
 * The mapping the builder suggests for `index` from the entry before it: the previous
 * structure's harvest output into the first participant-writable artifact of this structure.
 * Undefined for the first entry (nothing to carry from) or when no compatible target exists
 * (for example a structure whose first step is facilitator framing).
 */
export function suggestionFor(draft: BuilderDraft, index: number): CarryOver | undefined {
  const entry = draft.entries[index];
  const previous = draft.entries[index - 1];
  if (!entry || !previous) return undefined;
  return defaultCarryOver(previous.structureId, entry.structureId, draft);
}

/** Fill every entry's carry-over with the suggestion when it has none yet. */
export function suggestCarryOvers(draft: BuilderDraft): BuilderDraft {
  const entries = draft.entries.map((entry, index) => {
    if (entry.carryOver.length > 0) return entry;
    const suggestion = suggestionFor(draft, index);
    return suggestion ? { ...entry, carryOver: [suggestion] } : entry;
  });
  return { ...draft, entries };
}

/**
 * Re-derive the mappings a move or a removal made stale: a mapping whose source and target
 * artifacts still both exist stays; one whose structure is no longer the neighbour before the
 * entry is replaced by the suggestion for the new neighbour (or dropped when there is none).
 */
function repairCarryOvers(draft: BuilderDraft): BuilderDraft {
  const entries = draft.entries.map((entry, index) => {
    if (index === 0 || entry.carryOver.length === 0) {
      return index === 0 && entry.carryOver.length > 0 ? { ...entry, carryOver: [] } : entry;
    }
    const valid = entry.carryOver.filter((carry) => isPossible(draft, index, carry));
    if (valid.length > 0) return { ...entry, carryOver: valid };
    const suggestion = suggestionFor(draft, index);
    return { ...entry, carryOver: suggestion ? [suggestion] : [] };
  });
  return { ...draft, entries };
}

/** True when the source exists on the previous structure and the target on the opening step. */
function isPossible(draft: BuilderDraft, index: number, carry: CarryOver): boolean {
  const entry = draft.entries[index];
  const previous = draft.entries[index - 1];
  if (!entry || !previous) return false;
  return (
    artifactsOf(previous.structureId, 'all', draft).some(
      (artifact) => artifact.id === carry.fromArtifact,
    ) &&
    artifactsOf(entry.structureId, 'first', draft).some(
      (artifact) => artifact.id === carry.toArtifact,
    )
  );
}

/** The draft as the published `LsString` shape (before validation), or undefined when empty. */
export function toStringInput(draft: BuilderDraft): unknown {
  if (draft.entries.length === 0) return undefined;
  return {
    id: draft.id,
    title: draft.title,
    summary: draft.summary,
    invitation: draft.invitation,
    ...(draft.cadence !== undefined
      ? {
          cadence: {
            every: draft.cadence.every,
            start: draft.cadence.start,
            ...(draft.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(draft.boards !== undefined && draft.boards.length > 0
      ? { boards: draft.boards.map(copySideBoard) }
      : {}),
    ...(draft.structures !== undefined && draft.structures.length > 0
      ? { structures: draft.structures.map((structure) => ({ ...structure })) }
      : {}),
    steps: draft.entries.map((entry) => ({
      structureId: entry.structureId,
      ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
      ...(entry.prompt !== undefined ? { prompt: entry.prompt } : {}),
      // The schema's `durationMs` is a per-use *scale*; 100 is the identity and is omitted so
      // an untouched entry round-trips exactly as the plain structure.
      ...(entry.durationMs !== FULL_DURATION ? { durationMs: entry.durationMs } : {}),
      ...(entry.tempo !== undefined && Object.keys(entry.tempo).length > 0
        ? { tempo: copyTempoRecord(entry.tempo) }
        : {}),
      run: 'full' as const,
      carryOver: entry.carryOver.map((carry) => ({ ...carry })),
    })),
  };
}

/**
 * Validate the draft against the published schema and the carry-over rules. A string needs at
 * least one structure, a title and an invitation; every problem comes back with the entry it
 * belongs to, so the form can mark it.
 */
export function build(draft: BuilderDraft): BuildResult {
  if (draft.entries.length === 0) {
    return { ok: false, issues: [{ index: -1, message: 'Add at least one structure.' }] };
  }
  const parsed = lsStringSchema.safeParse(stringInputOrNull(draft));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const [field, index] = issue.path as [string | number, number | undefined];
      return {
        index: field === 'steps' && typeof index === 'number' ? index : -1,
        message: issue.message,
      };
    });
    return { ok: false, issues };
  }
  const string = parseLsString(parsed.data);
  const issues: BuilderIssue[] = [];
  for (const step of string.steps) {
    if (!resolveStructure(step.structureId, string)) {
      issues.push({ index: -1, message: `no structure ${step.structureId}` });
    }
  }
  for (const [index, step] of string.steps.entries()) {
    const structure = resolveStructure(step.structureId, string);
    if (!structure || step.tempo === undefined) continue;
    const stepIds = new Set(structure.steps.map((candidate) => candidate.id));
    for (const [stepId, tempo] of Object.entries(step.tempo)) {
      if (!stepIds.has(stepId)) {
        issues.push({
          index,
          message: `There is no step "${stepId}" in ${structure.title}.`,
        });
        continue;
      }
      if (tempo.kind !== 'cohort') continue;
      const stepIssue = cohortUnavailableReason(step.structureId, stepId, string);
      if (stepIssue !== undefined) issues.push({ index, message: `${stepId}: ${stepIssue}` });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  const plans = plansFor(string);
  const carryIssues = checkCarryOvers(string, plans);
  if (carryIssues.length > 0) {
    return {
      ok: false,
      issues: carryIssues.map((issue) => ({ index: issue.index, message: issue.message })),
    };
  }
  // A string that passes the schema and the carry-over rules must still name structures it
  // can resolve (inline custom or library); `plansFor` throws for an unknown one.
  return { ok: true, string };
}

function stringInputOrNull(draft: BuilderDraft): unknown {
  return toStringInput(draft) ?? {};
}

/** The export document: the same file format the app downloads and stores. */
export function exportDraft(draft: BuilderDraft): string {
  const result = build(draft);
  if (!result.ok) {
    throw new Error(
      `the string is not valid yet: ${result.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return JSON.stringify(toStringFile(result.string), null, 2);
}

/** What an import did: the draft, or why the text is not a builder document. */
export type ImportResult =
  | { readonly ok: true; readonly draft: BuilderDraft }
  | {
      readonly ok: false;
      /** A plain sentence for the screen. */
      readonly error: string;
      /** The technical detail behind it, for a disclosure. */
      readonly detail?: string;
    };

/**
 * Read a builder document (the JSON `exportDraft` writes, or a localStorage value) back into
 * a draft. The document is the published string file: its string and its plans are checked,
 * and the draft is rebuilt from the string, so an import never carries anything the export
 * could not have written.
 */
export function importDraft(text: string): ImportResult {
  const read = readStringFile(text);
  if (read.ok) return { ok: true, draft: draftOf(read.file.string) };
  if (read.error === 'That file is not an LS string.') {
    const document = readStringDocument(text);
    if (document !== undefined) return document;
  }
  if (read.error.startsWith('That string does not validate')) {
    return {
      ok: false,
      error: 'The string in that file has a setting this app cannot read.',
      detail: read.error,
    };
  }
  return { ok: false, error: read.error };
}

/**
 * A string document that is not the builder's own file format: an expanded string (a string
 * plus its definitions) or a bare LS string with inline custom definitions (ADR 0040 §1).
 * Custom `x-` definitions are kept; library ids resolve to this app's library.
 */
function readStringDocument(text: string): ImportResult | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const wrapped = typeof record['string'] === 'object' && record['string'] !== null;
  const rawString = (wrapped ? record['string'] : record) as Record<string, unknown>;
  if (!Array.isArray(rawString['steps'])) return undefined;
  const existing = Array.isArray(rawString['structures']) ? rawString['structures'] : [];
  const custom = new Map<string, unknown>();
  const consider = (entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null) continue;
      const id = (entry as Record<string, unknown>)['id'];
      if (typeof id === 'string' && isCustomStructureId(id) && !custom.has(id)) {
        custom.set(id, entry);
      }
    }
  };
  consider(existing);
  if (wrapped && Array.isArray(record['structures'])) consider(record['structures']);
  const stringInput = {
    ...rawString,
    ...(custom.size > 0 ? { structures: [...custom.values()] } : {}),
  };
  const parsed = lsStringSchema.safeParse(stringInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'The string in that file has a setting this app cannot read.',
      detail: `That string does not validate: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }
  return { ok: true, draft: draftOf(parseLsString(parsed.data)) };
}

/** Rebuild a draft from a validated string. */
export function draftOf(input: {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly cadence?: Cadence;
  readonly boards?: readonly SideBoard[];
  readonly structures?: readonly StructureInput[];
  readonly steps: readonly {
    readonly structureId: string;
    readonly invitation?: string;
    readonly prompt?: string;
    readonly durationMs?: number;
    readonly tempo?: Readonly<Record<string, Tempo>>;
    readonly carryOver: readonly CarryOver[];
  }[];
}): BuilderDraft {
  const string = migrateLegacyTempoOverrides(input);
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    ...(string.cadence !== undefined
      ? {
          cadence: {
            every: string.cadence.every,
            start: string.cadence.start,
            ...(string.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(string.boards !== undefined && string.boards.length > 0
      ? { boards: string.boards.map(copySideBoard) }
      : {}),
    ...(string.structures !== undefined && string.structures.length > 0
      ? { structures: string.structures.map((structure) => ({ ...structure })) }
      : {}),
    entries: string.steps.map((step, index) => ({
      key: `${step.structureId}-${index + 1}`,
      structureId: step.structureId,
      ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
      ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
      durationMs: step.durationMs ?? FULL_DURATION,
      ...(step.tempo !== undefined
        ? (() => {
            const tempo = overrideTempoRecord(step.tempo, step.structureId, string);
            return tempo === undefined ? {} : { tempo };
          })()
        : {}),
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
    })),
  };
}

/** The duration scale that reproduces a plan structure's already-scaled step lengths. */
function durationScaleOf(
  definition: StructureDefinition,
  planned: { readonly steps: readonly { readonly durationMs: number }[] },
): number {
  if (definition.steps.length === 0 || definition.steps.length !== planned.steps.length) {
    return FULL_DURATION;
  }
  const matches = (scale: number): boolean =>
    definition.steps.every((step, index) => {
      const wanted = planned.steps[index]?.durationMs;
      if (wanted === undefined) return false;
      const actual = Math.max(5_000, Math.round((step.durationMs * scale) / 1000));
      return actual === wanted;
    });
  for (let scale = DURATION_MIN; scale <= DURATION_MAX; scale += 50) {
    if (matches(scale)) return scale;
  }
  for (let scale = DURATION_MIN; scale <= DURATION_MAX; scale += 1) {
    if (matches(scale)) return scale;
  }
  return FULL_DURATION;
}

/**
 * Rebuild a builder draft from a resolved session plan (the string an accepted proposal
 * carries). A plan's entries no longer hold a duration scale — each planned structure's steps
 * already have it applied — so the scale is recovered from the planned step lengths.
 */
export function draftFromPlan(plan: {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly cadence?: Cadence;
  readonly boards?: readonly SideBoard[];
  readonly steps: readonly {
    readonly structureId: string;
    readonly invitation?: string;
    readonly prompt?: string;
    readonly tempo?: Readonly<Record<string, Tempo>>;
    readonly carryOver: readonly CarryOver[];
  }[];
  readonly structures?: readonly PlanStructureLike[];
}): BuilderDraft {
  const migrated = migrateLegacyTempoOverrides(plan);
  const customDefinitions = (migrated.structures ?? []).flatMap((structure) => {
    const definition = structureDefinitionFromPlan(structure);
    return definition === undefined ? [] : [definition];
  });
  return draftOf({
    id: migrated.id,
    title: migrated.title,
    summary: migrated.summary,
    invitation: migrated.invitation,
    ...(migrated.cadence !== undefined ? { cadence: migrated.cadence } : {}),
    ...(migrated.boards !== undefined ? { boards: migrated.boards } : {}),
    ...(customDefinitions.length > 0 ? { structures: customDefinitions } : {}),
    steps: migrated.steps.map((step, index) => {
      const planned =
        migrated.structures?.[index] ??
        migrated.structures?.find((structure) => structure.id === step.structureId);
      const definition = resolveStructure(step.structureId);
      return {
        structureId: step.structureId,
        ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
        ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
        durationMs: definition && planned ? durationScaleOf(definition, planned) : FULL_DURATION,
        ...(step.tempo !== undefined && Object.keys(step.tempo).length > 0
          ? { tempo: copyTempoRecord(step.tempo) }
          : {}),
        carryOver: step.carryOver.map((carry) => ({ ...carry })),
      };
    }),
  });
}

/**
 * The starter templates as drafts, so the picker opens one in the builder rather than
 * dropping a file on the planner. The templates are built from the shipped definitions
 * (`buildTemplate`), so a picker entry always matches what the library can run.
 */
export function templateDrafts(): readonly {
  readonly id: string;
  readonly title: string;
  /** The one-line situation the recipe is for. */
  readonly summary: string;
  readonly draft: BuilderDraft;
}[] {
  return TEMPLATES.map((template) => ({
    id: template.id,
    title: template.title,
    summary: template.summary,
    draft: draftOf(buildTemplate(template)),
  }));
}

/** One template's draft by id. */
export function draftFromTemplate(templateId: string): BuilderDraft | undefined {
  return templateDrafts().find((template) => template.id === templateId)?.draft;
}

/** True when a field still holds a stock value rather than something the planner typed. */
function isStockTitle(title: string): boolean {
  return (
    title === DEFAULT_TITLE || templateDrafts().some((template) => template.draft.title === title)
  );
}

function isStockInvitation(invitation: string): boolean {
  return (
    invitation === DEFAULT_INVITATION ||
    templateDrafts().some((template) => template.draft.invitation === invitation)
  );
}

/** Keep a title or invitation the planner typed; otherwise take the replacement's. */
function keepTyped(
  replacement: string,
  current: string,
  isStock: (value: string) => boolean,
): string {
  return current.trim() !== '' && !isStock(current) ? current : replacement;
}

/**
 * Apply a template without silently discarding a title or invitation the planner typed:
 * stock values (the new-draft defaults or another template's own) are replaced.
 */
export function applyTemplate(draft: BuilderDraft, template: BuilderDraft): BuilderDraft {
  return {
    ...template,
    title: keepTyped(template.title, draft.title, isStockTitle),
    invitation: keepTyped(template.invitation, draft.invitation, isStockInvitation),
  };
}

/**
 * Start a new string, keeping a non-empty title and invitation the planner typed. The fresh
 * string starts with the three shipped side boards like any other new draft.
 */
export function startFresh(draft: BuilderDraft): BuilderDraft {
  const fresh = newBuilder();
  return {
    ...fresh,
    title: keepTyped(fresh.title, draft.title, isStockTitle),
    invitation: keepTyped(fresh.invitation, draft.invitation, isStockInvitation),
  };
}
