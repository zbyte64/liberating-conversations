/**
 * What each structure produces for the room to carry forward (or read on the transition
 * screen), in priority order, and what it consumes when it opens. The definitions themselves
 * declare `produces` and `accepts`; what a structure consumes is derived from its first step,
 * so there is no second table to keep in step with the definitions.
 */
import { STRUCTURES } from './library.js';
import { resolveStructure, type StructureSource } from './resolve.js';
import type { ArtifactKindName, StepArtifact, StructureDefinition } from './schema.js';
import type { CarryOver } from './string.js';

/** The artifact kinds a structure never opens by taking in from the structure before it. */
const UNCONSUMABLE_KINDS: Readonly<Partial<Record<ArtifactKindName, true>>> = {
  none: true,
  votes: true,
  drawing: true,
  rating: true,
  score: true,
};

/** The first artifact with this id that `definition` declares in any step. */
function artifactOf(definition: StructureDefinition, id: string): StepArtifact | undefined {
  for (const step of definition.steps) {
    const artifact = step.artifacts.find((candidate) => candidate.id === id);
    if (artifact) return artifact;
  }
  return undefined;
}

/** The artifact ids a structure produces, most important first. */
export function harvestOutputIds(
  structureId: string,
  source?: StructureSource | null,
): readonly string[] {
  return resolveStructure(structureId, source)?.produces ?? [];
}

/**
 * What a structure takes in when it opens: the participant-writable, carried artifacts of its
 * first step. Facilitator framing, votes, drawings and ratings are not consumed material, and
 * neither is anything that does not carry into later steps.
 */
export function consumedArtifacts(definition: StructureDefinition): readonly StepArtifact[] {
  const first = definition.steps[0];
  if (!first) return [];
  return first.artifacts.filter(
    (artifact) =>
      artifact.writer !== 'facilitator' &&
      artifact.carry !== 'none' &&
      UNCONSUMABLE_KINDS[artifact.kind.kind] !== true,
  );
}

/**
 * Structures that go well after `fromId`: a structure whose first step consumes a kind that
 * `fromId` produces. Ordered by the priority of the produced artifact that matched, then by
 * the library's own order; the same structure is never suggested as its own next step.
 */
export function suggestNext(fromId: string, source?: StructureSource | null): readonly string[] {
  const previous = resolveStructure(fromId, source);
  if (!previous) return [];
  const kindPriority = new Map<ArtifactKindName, number>();
  for (const [index, id] of harvestOutputIds(fromId, source).entries()) {
    const artifact = artifactOf(previous, id);
    if (artifact !== undefined && !kindPriority.has(artifact.kind.kind)) {
      kindPriority.set(artifact.kind.kind, index);
    }
  }
  const ranked: { id: string; priority: number; order: number }[] = [];
  STRUCTURES.forEach((structure, order) => {
    if (structure.id === fromId) return;
    const priorities = consumedArtifacts(structure)
      .map((artifact) => kindPriority.get(artifact.kind.kind))
      .filter((priority): priority is number => priority !== undefined);
    if (priorities.length === 0) return;
    ranked.push({ id: structure.id, priority: Math.min(...priorities), order });
  });
  return ranked
    .sort((left, right) => left.priority - right.priority || left.order - right.order)
    .map((entry) => entry.id);
}

/** True when a slotted target can receive a card from `source` (slots must match, ADR 0035 §8). */
function compatibleSlots(target: StepArtifact, source: StepArtifact): boolean {
  if (target.kind.kind !== 'notes' || target.kind.slots === undefined) return true;
  if (source.kind.kind !== 'notes' || source.kind.slots === undefined) return false;
  const slots = new Set(target.kind.slots.map((slot) => slot.id));
  return source.kind.slots.some((slot) => slots.has(slot.id));
}

/**
 * The default carry-over from one structure into the next: the previous structure's harvest
 * output (in priority order) into the next structure's first step, only when the next
 * structure's recipe declares it accepts that output (`accepts`), the artifact kinds match and
 * the target is a participant-writable artifact. Framing artifacts (a facilitator's purpose or
 * worst result) and artifacts that do not carry are never chosen; an unaccepted pair carries
 * nothing by default.
 */
export function defaultCarryOver(
  fromId: string,
  toId: string,
  source?: StructureSource | null,
): CarryOver | undefined {
  const previous = resolveStructure(fromId, source);
  const next = resolveStructure(toId, source);
  if (!previous || !next) return undefined;
  const accepted = new Set(next.accepts ?? []);
  if (accepted.size === 0) return undefined;
  const targets = consumedArtifacts(next);
  for (const id of harvestOutputIds(fromId, source)) {
    if (!accepted.has(id)) continue;
    const sourceArtifact = artifactOf(previous, id);
    if (!sourceArtifact) continue;
    const target = targets.find(
      (artifact) =>
        artifact.kind.kind === sourceArtifact.kind.kind &&
        compatibleSlots(artifact, sourceArtifact),
    );
    if (!target) continue;
    const scope: 'own' | 'group' =
      target.kind.kind === 'commitment'
        ? 'own'
        : sourceArtifact.scope === 'group' || target.scope === 'group'
          ? 'group'
          : 'own';
    return { fromArtifact: sourceArtifact.id, toArtifact: target.id, scope };
  }
  return undefined;
}
