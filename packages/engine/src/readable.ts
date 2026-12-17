/**
 * What a recorded value says, in plain words: the readable lines a summary screen and an
 * export both show. The engine keeps values as ids and JSON; nothing here shows those.
 *
 * A value belongs to one structure instance of the string: step and artifact ids repeat
 * across structures, so a value is matched to its instance by the string entry it was written
 * in (`Artifact.entry`). A value without an entry (written before entries were recorded) is
 * matched by its step id alone.
 */
import { choicesOf, listOf, placementsOf, votesOf } from './commands.js';
import type {
  Artifact,
  ArtifactPlan,
  SessionMember,
  SessionState,
  StructurePlan,
} from './model.js';
import { ratingOf } from './routing.js';

/** The structure a recorded value was written in, or undefined when the string has none. */
export function structureOf(state: SessionState, artifact: Artifact): StructurePlan | undefined {
  if (artifact.entry !== undefined) {
    const entry = state.string.steps[artifact.entry];
    return state.string.structures.find((plan) => plan.id === entry?.structureId);
  }
  return state.string.structures.find((plan) =>
    plan.steps.some((step) => step.id === artifact.stepId),
  );
}

/** The artifacts a structure declares in one step; none when the step is not in it. */
export function stepArtifacts(
  structure: StructurePlan | undefined,
  stepId: string,
): readonly ArtifactPlan[] {
  return structure?.steps.find((step) => step.id === stepId)?.artifacts ?? [];
}

/** The values of one declared artifact in one structure instance (`entry`, or unstamped). */
export function valuesAt(
  outputs: readonly Artifact[],
  entry: number | null,
  stepId: string,
  artifactId: string,
): Artifact[] {
  return outputs.filter(
    (artifact) =>
      artifact.stepId === stepId &&
      artifact.artifactId === artifactId &&
      (artifact.entry === undefined || artifact.entry === entry),
  );
}

/** The name a reader sees for an owner: a member's name, a group's members, or `Group N`. */
export function ownerLabel(state: SessionState, owner: string): string {
  const member = state.roster.find((candidate) => candidate.peer === owner);
  if (member) return member.name;
  const group = state.groups.find((candidate) => candidate.id === owner);
  if (group) {
    return joinNames(group.members.map((peer) => nameOf(state.roster, peer)));
  }
  // A group from an earlier step: its id ends in its number within that step.
  const number = /(\d+)$/.exec(owner)?.[1];
  return number === undefined ? 'A group' : `Group ${number}`;
}

function nameOf(roster: readonly SessionMember[], peer: string): string {
  return roster.find((member) => member.peer === peer)?.name ?? 'Someone';
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? 'A group';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The text of a live card: `noteId` among the instance's values (of `artifactId`, if given). */
function cardText(
  instance: readonly Artifact[],
  artifactId: string | undefined,
  noteId: string,
): string {
  const card = instance.find(
    (artifact) =>
      artifact.deleted !== true &&
      artifact.noteId === noteId &&
      (artifactId === undefined || artifact.artifactId === artifactId),
  );
  return card?.text ?? 'a card';
}

function labelOf(artifacts: readonly ArtifactPlan[], id: string): string {
  return artifacts.find((artifact) => artifact.id === id)?.label ?? id;
}

interface LinkValue {
  readonly from: string;
  readonly to: string;
  readonly relation: string;
}

/**
 * The readable lines for the values of one declared artifact in one step.
 *
 * `values` are the records to read (one per person, or one per card); `instance` holds all of
 * the structure instance's values, so a card can be found by its id; `artifacts` are the
 * step's own declarations (an axis, a dot target's artifact).
 */
export function linesOf(
  state: SessionState,
  declared: ArtifactPlan,
  values: readonly Artifact[],
  instance: readonly Artifact[],
  artifacts: readonly ArtifactPlan[],
): string[] {
  const live = values.filter((artifact) => artifact.deleted !== true);
  switch (declared.kind) {
    case 'notes':
    case 'commitment':
      return live.map((artifact) => artifact.text);
    case 'list':
      return live.flatMap((artifact) => listOf(artifact));
    case 'votes':
      return voteLines(state, live, instance, artifacts, declared.step ?? 1);
    case 'choice':
      return live.flatMap((artifact) =>
        Object.entries(choicesOf(artifact)).map(([noteId, option]) => {
          const label =
            (declared.options ?? []).find((candidate) => candidate.id === option)?.label ?? option;
          return `“${cardText(instance, declared.of, noteId)}”: ${label}`;
        }),
      );
    case 'placement':
      return live.flatMap((artifact) =>
        Object.entries(placementsOf(artifact)).flatMap(([noteId, values]) =>
          Object.entries(values).map(
            ([axis, value]) =>
              `“${cardText(instance, declared.of, noteId)}” — ${labelOf(artifacts, axis)}: ${Math.round(value * 100)}%`,
          ),
        ),
      );
    case 'links':
      return live.map((artifact) => {
        const link = JSON.parse(artifact.text) as LinkValue;
        const from = cardText(instance, declared.between, link.from);
        const to = cardText(instance, declared.between, link.to);
        return `“${from}” ${link.relation} “${to}”`;
      });
    case 'rating':
      return live.map((artifact) => {
        const rating = ratingOf(artifact);
        return `“${cardText(instance, undefined, rating.noteId)}”: score ${rating.score}`;
      });
    case 'position':
      return live.flatMap((artifact) => {
        const placed = JSON.parse(artifact.text) as Record<string, number>;
        return Object.entries(placed).map(
          ([axis, value]) => `${labelOf(artifacts, axis)}: ${Math.round(value * 100)}%`,
        );
      });
    case 'drawing':
      return live.map(() => 'A drawing');
    default:
      return [];
  }
}

/** Dot totals per target, most-voted first. A card target names the card; a whole artifact
 * names the artifact and whose it is. */
function voteLines(
  state: SessionState,
  records: readonly Artifact[],
  instance: readonly Artifact[],
  artifacts: readonly ArtifactPlan[],
  step: number,
): string[] {
  const totals = new Map<string, number>();
  for (const record of records) {
    for (const dot of votesOf(record)) {
      if (dot.side !== 'yes') continue;
      const who = ownerLabel(state, dot.for);
      const target =
        dot.note === undefined
          ? `${who}’s ${labelOf(artifacts, dot.entry)}`
          : `“${cardText(instance, dot.entry, dot.note)}” (${who})`;
      totals.set(target, (totals.get(target) ?? 0) + step);
    }
  }
  return [...totals]
    .sort((first, second) => second[1] - first[1])
    .map(([target, count]) =>
      step === 1
        ? `${target}: ${count} ${count === 1 ? 'dot' : 'dots'}`
        : `${target}: ${count} ${count === 1 ? 'point' : 'points'}`,
    );
}
