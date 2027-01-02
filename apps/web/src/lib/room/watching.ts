import type { ArtifactView, FlowView } from '@libcon/agent-peer';

/**
 * What a person who only reads sees of a step.
 *
 * A watcher of an agent assembly holds `observe` and nothing else by default (ADR 0073 §3). They
 * sit in no group, so a surface built around "my pair" or "my card" has nothing to show them:
 * they read every group's cards side by side instead, with no writing controls.
 */

/** Whether the engine takes this viewer's cards, dots and answers at all. */
export function canContribute(view: Pick<FlowView, 'capabilities'>): boolean {
  return view.capabilities.includes('contribute');
}

/** Whether this viewer is a person who watches an agent assembly without taking part. */
export function isWatching(view: Pick<FlowView, 'assembly' | 'agent' | 'capabilities'>): boolean {
  return view.assembly === 'agents' && !view.agent && !canContribute(view);
}

/**
 * Whether the step's own surface is drawn from a seat inside it (my pair, my card, my group): a
 * watcher has no such seat, so the plain board of everybody's cards replaces it.
 */
export function seatBound(view: Pick<FlowView, 'groupingKind' | 'surface'>): boolean {
  if (view.surface !== undefined && SHOWS_EVERYONE.has(view.surface.component)) return false;
  return view.groupingKind !== undefined && view.groupingKind !== 'all';
}

/** Surfaces that lay out every card of the step, whoever wrote it and however people are grouped. */
const SHOWS_EVERYONE: ReadonlySet<string> = new Set(['statement-builder']);

/**
 * What stands in for the cards while each agent writes alone: how many have written, and when a
 * watcher reads them. Their author's until then, as they are to every other agent.
 */
export function writingAloneText(state: NonNullable<FlowView['writingAlone']>): string {
  const agents = state.of === 1 ? 'agent' : 'agents';
  const written =
    state.written === 0
      ? `${state.of} ${agents} writing alone. Nobody has saved a card yet.`
      : `Writing alone: ${state.written} of ${state.of} ${agents} ${
          state.written === 1 ? 'has' : 'have'
        } saved a card.`;
  return `${written} A card opens to you once a later step shares it.`;
}

/** One conversation a watcher reads, with the cards its members wrote. */
export interface WatchedGroup {
  readonly id: string;
  /** "Seat A and Seat B". */
  readonly label: string;
  readonly artifacts: readonly ArtifactView[];
}

/** "Ada", "Ada and Ben" or "Ada, Ben and Kim". */
export function namesInWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The step's cards gathered by the group that wrote them. Empty when the step has no
 * conversations of two or more (everyone together, or each on their own): the cards then need no
 * heading but their author.
 */
export function watchedGroups(
  view: Pick<FlowView, 'groupingKind' | 'groups' | 'surface'>,
  artifacts: readonly ArtifactView[],
): readonly WatchedGroup[] {
  if (!seatBound(view) || !view.groups.some((group) => group.members.length > 1)) return [];
  return view.groups.map((group) => ({
    id: group.id,
    label: namesInWords(group.names),
    artifacts: artifacts.filter(
      (artifact) => artifact.owner === group.id || group.members.includes(artifact.owner),
    ),
  }));
}

/** A declared label as a watcher reads it: "My placement" belongs to nobody who only watches. */
export function watchedLabel(view: Parameters<typeof isWatching>[0], label: string): string {
  if (!isWatching(view) || !label.startsWith('My ')) return label;
  const rest = label.slice(3);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** What those who take part are called, counted: "1 agent", "5 agents"; people everywhere else. */
export function takingPart(view: Pick<FlowView, 'assembly'>, count: number): string {
  const one = view.assembly === 'agents' ? 'agent' : 'person';
  const many = view.assembly === 'agents' ? 'agents' : 'people';
  return `${count} ${count === 1 ? one : many}`;
}
