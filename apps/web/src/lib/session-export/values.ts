/**
 * Step-value derivation for exports: which entries exist, which values a step shows (including
 * carried values), zone labels, vote-derived axes, chains and slotted cards.
 */
import {
  chainGroups,
  ownerLabel,
  votesOf,
  type Artifact,
  type ArtifactPlan,
  type LsStringPlan,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';
import { stepBoard } from '@libcon/structures';

import { sourceMarkdownLine } from '../notes/card-source.js';

/** Entries of a string, with the plan each one runs (an unresolvable entry is skipped). */
export function entriesOf(
  string: LsStringPlan,
): Array<{ index: number; structure: StructurePlan }> {
  const resolved: Array<{ index: number; structure: StructurePlan }> = [];
  string.steps.forEach((entry, index) => {
    const structure = string.structures.find((candidate) => candidate.id === entry.structureId);
    if (structure) resolved.push({ index, structure });
  });
  return resolved;
}

/**
 * The values a step shows for one artifact: what was written during the step, plus for a
 * position, placement or placed note carried in from an earlier step of the same entry, each
 * person's latest earlier value, so a step nobody rewrote still reads what the room decided.
 */
export function valuesForStep(
  instance: readonly Artifact[],
  structure: StructurePlan,
  stepIndex: number,
  step: StepPlan,
  declared: ArtifactPlan,
  current: readonly Artifact[],
): Artifact[] {
  const order = new Map(structure.steps.map((candidate, index) => [candidate.id, index]));
  const seenOwners = new Set(current.map((value) => value.owner));
  const seenCards = new Set(
    current.flatMap((value) =>
      value.noteId !== undefined ? [`${value.owner}\u0000${value.noteId}`] : [],
    ),
  );
  const earlier = new Map<string, Artifact>();
  for (const output of instance) {
    if (output.deleted === true || output.artifactId !== declared.id) continue;
    const at = order.get(output.stepId);
    if (at === undefined || at >= stepIndex) continue;
    const earlierKind = structure.steps[at]?.artifacts.find(
      (candidate) => candidate.id === declared.id,
    )?.kind;
    if (earlierKind !== declared.kind) continue;
    const key =
      declared.kind === 'notes' && output.noteId !== undefined
        ? `${output.owner}\u0000${output.noteId}`
        : output.owner;
    const previous = earlier.get(key);
    if (
      previous === undefined ||
      at > (order.get(previous.stepId) ?? -1) ||
      (at === (order.get(previous.stepId) ?? -1) && output.updatedAt >= previous.updatedAt)
    ) {
      earlier.set(key, output);
    }
  }
  const result = [...current];
  if (declared.kind === 'position' || declared.kind === 'placement') {
    for (const [owner, value] of earlier) {
      if (!seenOwners.has(owner)) result.push(value);
    }
  } else if (declared.kind === 'notes' && step.surface?.board !== undefined) {
    for (const [key, value] of earlier) {
      if ((value.pos !== undefined || value.zone !== undefined) && !seenCards.has(key)) {
        result.push(value);
      }
    }
  }
  return result;
}

/**
 * The zone names a card sits in: its stored zone and the declaration's label on a board step
 * (ADR 0040 §7). A card saved before zones were stored has none, so its export names no zone.
 */
export function zoneLabelsFor(step: StepPlan, declared: ArtifactPlan, value: Artifact): string[] {
  if (step.surface?.board === undefined || value.zone === undefined) return [];
  const label = declared.zones?.find((zone) => zone.id === value.zone)?.label;
  return [(label ?? value.zone).replace(/\n/g, ' ')];
}

/** The cards of a votes artifact ranked by their "yes" dots, most-dotted first. */
function votedTitles(instance: readonly Artifact[], dotsArtifactId: string): string[] {
  const counts = new Map<string, number>();
  for (const output of instance) {
    if (output.artifactId !== dotsArtifactId || output.deleted === true) continue;
    for (const dot of votesOf(output)) {
      if (dot.side !== 'yes' || dot.note === undefined) continue;
      counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
    }
  }
  const texts = new Map<string, string>();
  for (const output of instance) {
    if (output.noteId !== undefined && output.deleted !== true)
      texts.set(output.noteId, output.text);
  }
  return [...counts.entries()]
    .sort((first, second) => second[1] - first[1])
    .map(([note]) => texts.get(note))
    .filter((text): text is string => text !== undefined);
}

/** The axis titles a step shows: a board's vote-derived slots. */
export function stepAxes(
  instance: readonly Artifact[],
  structure: StructurePlan,
  step: StepPlan,
): string[] {
  const board = stepBoard(structure, step);
  if (board?.slots === undefined) return [];
  const ranked = new Map<string, string[]>();
  const titles: string[] = [];
  for (const slot of board.slots) {
    if (!('from' in slot)) continue;
    let list = ranked.get(slot.from.artifact);
    if (list === undefined) {
      list = votedTitles(instance, slot.from.artifact);
      ranked.set(slot.from.artifact, list);
    }
    const title = list[slot.from.rank - 1];
    if (title !== undefined) titles.push(title);
  }
  return titles;
}

/** The nested bullets of every chain rooted in this step's values, for a self-attaching board. */
export function chainBullets(
  state: SessionState,
  structure: StructurePlan,
  stepIndex: number,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
  values: readonly Artifact[],
): string[] {
  const order = new Map(structure.steps.map((candidate, index) => [candidate.id, index]));
  const latest = new Map<string, Artifact>();
  const versions: Artifact[] = [];
  for (const value of instance) {
    if (value.artifactId !== declared.id || value.deleted === true || value.noteId === undefined) {
      continue;
    }
    const at = order.get(value.stepId);
    if (at !== undefined && at > stepIndex) continue;
    versions.push(value);
  }
  for (const value of versions) {
    const at = order.get(value.stepId) ?? -1;
    const previous = latest.get(value.noteId as string);
    const previousAt = previous === undefined ? -2 : (order.get(previous.stepId) ?? -1);
    if (
      previous === undefined ||
      at > previousAt ||
      (at === previousAt && value.updatedAt >= previous.updatedAt)
    ) {
      latest.set(value.noteId as string, value);
    }
  }
  const currentIds = new Set(
    values.flatMap((value) => (value.noteId !== undefined ? [value.noteId] : [])),
  );
  const bullets: string[] = [];
  for (const chain of chainGroups([...latest.values()])) {
    if (
      !chain.nodes.some(
        (node) => node.value.noteId !== undefined && currentIds.has(node.value.noteId),
      )
    ) {
      continue;
    }
    const relayed = (value: Artifact): string =>
      value.relayedBy === undefined ? '' : ` (relayed by ${ownerLabel(state, value.relayedBy)})`;
    bullets.push(`- ${ownerLabel(state, chain.root.owner)}${relayed(chain.root)}:`);
    for (const node of chain.nodes) {
      const tag =
        node.value.owner === chain.root.owner ? '' : ` (${ownerLabel(state, node.value.owner)})`;
      bullets.push(
        `${'  '.repeat(node.depth + 1)}- ${node.value.text}${tag}${relayed(node.value)}`,
      );
      const sourceLine = sourceMarkdownLine(node.value.source, '  '.repeat(node.depth + 2));
      if (sourceLine !== null) bullets.push(sourceLine);
    }
  }
  return bullets;
}

/** Whether this step is the last one in the structure that declares `artifactId`. */
export function lastDeclaration(
  structure: StructurePlan,
  stepIndex: number,
  artifactId: string,
): boolean {
  return !structure.steps
    .slice(stepIndex + 1)
    .some((step) => step.artifacts.some((artifact) => artifact.id === artifactId));
}

/** Whether the structure's entry has reached `stepIndex` (an export may be taken mid-session). */
export function reachedStep(
  state: SessionState,
  entryIndex: number,
  structure: StructurePlan,
  stepIndex: number,
): boolean {
  const reached = state.reached?.find((entry) => entry.stringIndex === entryIndex);
  if (reached !== undefined) return stepIndex <= reached.stepIndex;
  if (state.stringIndex === null || state.stopped) return true;
  if (state.stringIndex !== entryIndex) return state.stringIndex > entryIndex;
  if (state.summary?.stringIndex === entryIndex && state.summary.structureId === structure.id) {
    return true;
  }
  return state.current?.structureId === structure.id && stepIndex <= state.current.stepIndex;
}

/** The live cards of a slotted notes artifact, newest copy of each card, in write order. */
export function slottedCards(
  structure: StructurePlan,
  declared: ArtifactPlan,
  instance: readonly Artifact[],
): Artifact[] {
  const order = new Map(structure.steps.map((step, index) => [step.id, index]));
  const keys: string[] = [];
  const latest = new Map<string, Artifact>();
  for (const value of instance) {
    if (value.artifactId !== declared.id || value.noteId === undefined) continue;
    const key = `${value.owner}\u0000${value.noteId}`;
    if (!latest.has(key)) keys.push(key);
    const previous = latest.get(key);
    const at = order.get(value.stepId) ?? -1;
    const previousAt = previous === undefined ? -2 : (order.get(previous.stepId) ?? -1);
    if (
      previous === undefined ||
      at > previousAt ||
      (at === previousAt && value.updatedAt >= previous.updatedAt)
    ) {
      latest.set(key, value);
    }
  }
  const slots = new Set((declared.slots ?? []).map((slot) => slot.id));
  return keys.flatMap((key) => {
    const value = latest.get(key);
    if (
      value === undefined ||
      value.deleted === true ||
      value.slot === undefined ||
      !slots.has(value.slot) ||
      value.text.trim() === ''
    ) {
      return [];
    }
    return [value];
  });
}

/** The dots the instance's per-slot vote put on each card of `notesId`. */
export function slotDots(
  structure: StructurePlan,
  notesId: string,
  instance: readonly Artifact[],
): Map<string, number> {
  const perSlot = new Set<string>();
  for (const step of structure.steps) {
    for (const artifact of step.artifacts) {
      if (artifact.kind === 'votes' && artifact.perSlot === true) perSlot.add(artifact.id);
    }
  }
  const counts = new Map<string, number>();
  for (const value of instance) {
    if (!perSlot.has(value.artifactId) || value.deleted === true) continue;
    for (const dot of votesOf(value)) {
      if (dot.side !== 'yes' || dot.note === undefined || dot.entry !== notesId) continue;
      counts.set(dot.note, (counts.get(dot.note) ?? 0) + 1);
    }
  }
  return counts;
}
