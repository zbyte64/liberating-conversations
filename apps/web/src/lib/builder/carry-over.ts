/**
 * Carry-overs between neighbouring entries: which artifacts a structure collects, how a new
 * mapping or an automatic suggestion is chosen, and how a move or removal repairs stale
 * mappings so every carry-over names the structure before it.
 */
import {
  consumedArtifacts,
  defaultCarryOver,
  harvestOutputIds,
  resolveStructure,
  type CarryOver,
  type StructureSource,
} from '@libcon/structures';

import type { BuilderDraft } from './model.js';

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
export function repairCarryOvers(draft: BuilderDraft): BuilderDraft {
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
