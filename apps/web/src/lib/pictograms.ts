/**
 * Pictograms for a step: who you are with, what you do, who sees it and how long you have, read
 * from facts every structure (shipped or custom) already declares. There is no per-structure
 * authoring, so a custom structure gets the same support as a built-in one.
 *
 * The order is who → what → private → how long, capped at four pictograms. Names are data, not
 * components, so the rules can be unit-tested without compiling Svelte; `PictogramStrip.svelte`
 * maps each id to its lucide icon.
 */
import type { FlowView } from '@libcon/agent-peer';

import type { IconRole } from './icon-roles';
import { isWatching } from './room/watching';
import { stepIsPrivate } from './surfaces/audience';

export type PictogramId =
  | 'alone'
  | 'pair'
  | 'group'
  | 'room'
  | 'write'
  | 'talk'
  | 'listen'
  | 'vote'
  | 'place'
  | 'draw'
  | 'read'
  | 'score'
  | 'choose'
  | 'private'
  | 'time';

export interface Pictogram {
  readonly id: PictogramId;
  /** A 1–2 word caption under the icon, in plain adult words. */
  readonly label: string;
  /** Extra information shown under the caption (e.g. `5 min`). */
  readonly detail?: string;
  /** The glyph's word class in the modified Fitzgerald Key (`iconography.css`). */
  readonly role: IconRole;
}

/** One artifact declaration, as far as the pictograms read it. */
export interface PictogramArtifact {
  readonly id?: string;
  readonly kind: string;
  readonly readOnly?: boolean;
  readonly writer?: string;
  readonly held?: boolean;
  readonly reveal?: string;
}

/**
 * The slice of a structure plan step (`StructureStepSummary`) the pictograms read. Fields are
 * optional so an older plan or a custom structure still resolves a sensible set.
 */
export interface PictogramPlanStep {
  readonly grouping?: {
    readonly kind: string;
    readonly min?: number;
    readonly max?: number;
    readonly size?: number;
  };
  readonly durationMs?: number;
  readonly visibility?: string;
  readonly artifacts?: readonly PictogramArtifact[];
  readonly surface?: { readonly component?: string; readonly readOnly?: boolean };
  /** Set on the step that records what the room agreed: the app writes there, nobody else. */
  readonly recordDecisions?: string;
}

const LABELS: Readonly<Record<PictogramId, string>> = {
  alone: 'On your own',
  pair: 'With 1',
  group: 'Your group',
  room: 'Everyone',
  write: 'Write',
  talk: 'Talk',
  listen: 'Listen',
  vote: 'Vote',
  place: 'Place',
  draw: 'Draw',
  read: 'Read',
  score: 'Score',
  choose: 'Choose',
  private: 'Only you',
  time: 'Time',
};

/** The order actions are kept when the four-pictogram cap drops one (the distinct act first). */
const ACTION_PRIORITY: readonly PictogramId[] = [
  'vote',
  'choose',
  'place',
  'score',
  'draw',
  'listen',
  'talk',
  'read',
  'write',
];

/** Artifact kinds that ask the person to do one visible thing. */
const ACTION_OF_KIND: Readonly<Record<string, PictogramId>> = {
  notes: 'write',
  list: 'write',
  commitment: 'write',
  grid: 'write',
  votes: 'vote',
  placement: 'place',
  position: 'place',
  choice: 'choose',
  score: 'score',
  rating: 'score',
  drawing: 'draw',
};

/** The Fitzgerald word class of each pictogram: who (people), doing (action), time/audience (describe). */
const ROLES: Readonly<Record<PictogramId, IconRole>> = {
  alone: 'people',
  pair: 'people',
  group: 'people',
  room: 'people',
  write: 'action',
  talk: 'action',
  listen: 'action',
  vote: 'action',
  place: 'action',
  draw: 'action',
  read: 'action',
  score: 'action',
  choose: 'action',
  private: 'describe',
  time: 'describe',
};

function pic(id: PictogramId, label: string = LABELS[id], detail?: string): Pictogram {
  return detail === undefined
    ? { id, label, role: ROLES[id] }
    : { id, label, detail, role: ROLES[id] };
}

/** A plan summary records `kind` as a string; tolerate the definition's `{ kind }` too. */
function kindOf(artifact: PictogramArtifact): string {
  const raw: unknown = artifact.kind;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object' && raw !== null && 'kind' in raw) {
    const inner = raw.kind;
    return typeof inner === 'string' ? inner : '';
  }
  return '';
}

function whoFor(
  groupingKind: string | undefined,
  grouping: PictogramPlanStep['grouping'],
  groupSize: number | undefined,
): Pictogram | undefined {
  if (groupingKind === 'solo') return pic('alone');
  if (groupingKind === 'all') return pic('room');
  if (groupingKind === 'pairs' || groupingKind === 'rotatePairs') {
    if (groupSize !== undefined && groupSize > 2) {
      return pic('group', `With ${groupSize - 1}`);
    }
    return pic('pair');
  }
  // Live groups win over the plan: an odd room makes a trio where the plan says pairs.
  if (groupSize !== undefined) {
    if (groupSize <= 1) return pic('alone');
    if (groupSize === 2) return pic('pair');
    if (groupSize <= 4) return pic('group', `With ${groupSize - 1}`);
    return pic('group');
  }
  const planned = grouping?.size;
  if (planned !== undefined) {
    if (planned <= 2) return pic('pair');
    if (planned <= 4) return pic('group', `With ${planned - 1}`);
    return pic('group');
  }
  const upper = grouping?.max;
  if (upper !== undefined) {
    if (upper <= 2) return pic('pair');
    if (upper <= 4) return pic('group', `With ${upper - 1}`);
  }
  if (
    groupingKind === 'groupsOf' ||
    groupingKind === 'merge' ||
    groupingKind === 'fold' ||
    groupingKind === 'stations'
  ) {
    return pic('group');
  }
  return undefined;
}

function isPrivate(
  groupingKind: string | undefined,
  visibility: string | undefined,
  artifacts: readonly PictogramArtifact[],
): boolean {
  return stepIsPrivate({
    visibility: (visibility ?? 'group') as FlowView['visibility'],
    groupingKind,
    artifacts,
  });
}

function durationPictogram(ms: number | undefined): Pictogram | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
  if (ms < 60_000) {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return pic('time', LABELS.time, `${seconds} s`);
  }
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return pic('time', LABELS.time, `${minutes} min`);
}

interface Facts {
  readonly groupingKind: string | undefined;
  readonly grouping: PictogramPlanStep['grouping'] | undefined;
  readonly groupSize: number | undefined;
  readonly artifacts: readonly PictogramArtifact[];
  readonly surface: string | undefined;
  readonly readOnlySurface: boolean;
  readonly visibility: string | undefined;
  readonly listening: boolean;
  readonly recording: boolean;
  readonly durationMs: number | undefined;
}

function build(facts: Facts): Pictogram[] {
  const who = whoFor(facts.groupingKind, facts.grouping, facts.groupSize);

  const actions: Pictogram[] = [];
  for (const artifact of facts.artifacts) {
    // A read-only record or a facilitator's own artifact asks nothing of this person.
    if (facts.recording || artifact.readOnly === true || artifact.writer === 'facilitator')
      continue;
    const id = ACTION_OF_KIND[kindOf(artifact)];
    if (id !== undefined && !actions.some((pictogram) => pictogram.id === id)) {
      actions.push(pic(id));
    }
  }
  if (
    facts.surface === 'drawing-board' &&
    !facts.readOnlySurface &&
    !actions.some((pictogram) => pictogram.id === 'draw')
  ) {
    actions.push(pic('draw'));
  }
  if (facts.listening && !actions.some((pictogram) => pictogram.id === 'listen')) {
    actions.push(pic('listen'));
  }

  const solo = facts.groupingKind === 'solo' || facts.groupSize === 1;
  const readOnly =
    facts.readOnlySurface ||
    facts.artifacts.some(
      (artifact) => artifact.readOnly === true || artifact.writer === 'facilitator',
    );
  if (actions.length === 0) {
    if (facts.recording) actions.push(pic('read'));
    else if (!solo) actions.push(pic('talk'));
    else if (readOnly) actions.push(pic('read'));
  }
  // A step that both writes and votes should never lose "Vote" to the cap.
  actions.sort(
    (first, second) => ACTION_PRIORITY.indexOf(first.id) - ACTION_PRIORITY.indexOf(second.id),
  );

  const tail: Pictogram[] = [];
  if (isPrivate(facts.groupingKind, facts.visibility, facts.artifacts)) {
    tail.push(pic('private'));
  }
  const duration = durationPictogram(facts.durationMs);
  if (duration !== undefined) tail.push(duration);

  const out: Pictogram[] = [];
  if (who !== undefined) out.push(who);
  const roomLeft = 4 - out.length - tail.length;
  if (roomLeft > 0) out.push(...actions.slice(0, roomLeft));
  out.push(...tail);
  return out.slice(0, 4);
}

/** The pictograms for the running step (optionally with its plan step for duration and grouping). */
export function pictogramsOf(view: FlowView, planStep?: PictogramPlanStep): Pictogram[] {
  const groupingKind = view.groupingKind ?? planStep?.grouping?.kind;
  const watching = isWatching(view);
  const groupSize = watching ? undefined : view.myGroup?.members.length;
  // What the room has settled by now (the pieces after the vote) asks nothing more of anyone,
  // whatever the plan said when it was written.
  const settled = new Set(
    view.artifacts.flatMap((artifact) => (artifact.readOnly === true ? [artifact.artifactId] : [])),
  );
  const artifacts =
    planStep?.artifacts !== undefined && planStep.artifacts.length > 0
      ? planStep.artifacts.map((artifact) =>
          artifact.id !== undefined && settled.has(artifact.id)
            ? { ...artifact, readOnly: true }
            : artifact,
        )
      : view.artifacts;
  const surface = planStep?.surface?.component ?? view.surface?.component;
  const readOnlySurface = planStep?.surface?.readOnly === true || view.surface?.readOnly === true;
  const visibility = planStep?.visibility ?? view.visibility;
  const timerDuration =
    (view.timerRunning || view.timerPaused) && view.remainingMs > 0 ? view.remainingMs : undefined;
  const listening =
    view.role === 'observer' || (view.openSeats !== undefined && !view.openSeats.mine);
  const pictograms = build({
    groupingKind,
    grouping: planStep?.grouping,
    groupSize,
    artifacts,
    surface,
    readOnlySurface,
    visibility,
    listening,
    recording: planStep?.recordDecisions !== undefined,
    durationMs: planStep?.durationMs ?? timerDuration,
  });
  return watching ? asWatched(pictograms) : pictograms;
}

/** Who works with whom, said about the agents rather than to the person watching them. */
const WATCHED_LABELS: Partial<Record<PictogramId, string>> = {
  alone: 'Each alone',
  pair: 'In pairs',
  group: 'In groups',
};

/**
 * The same facts for a watcher of an agent assembly. They are in none of the groups, and a step
 * is never "only you" to somebody who takes no part in it.
 */
function asWatched(pictograms: readonly Pictogram[]): Pictogram[] {
  return pictograms
    .filter((pictogram) => pictogram.id !== 'private')
    .map((pictogram) => {
      const label = WATCHED_LABELS[pictogram.id];
      return label === undefined ? pictogram : { ...pictogram, label };
    });
}

/** The pictograms for a planned step (the prompt card's "Next:" line). */
export function pictogramsOfPlanStep(
  planStep: PictogramPlanStep | undefined,
  watching = false,
): Pictogram[] {
  if (planStep === undefined) return [];
  const pictograms = build({
    groupingKind: planStep.grouping?.kind,
    grouping: planStep.grouping,
    groupSize: undefined,
    artifacts: planStep.artifacts ?? [],
    surface: planStep.surface?.component,
    readOnlySurface: planStep.surface?.readOnly === true,
    visibility: planStep.visibility,
    listening: false,
    recording: planStep.recordDecisions !== undefined,
    durationMs: planStep.durationMs,
  });
  return watching ? asWatched(pictograms) : pictograms;
}
