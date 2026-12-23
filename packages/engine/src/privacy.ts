/**
 * Who may read a recorded value (ADR 0035 D6: private writing stays private until its author
 * shares it). One predicate governs the live summary, the Markdown/JSON export and saved
 * history: a held value, an author-only (`reveal: 'never'`) value, or a card a `carryStatus`
 * filter left behind is visible only to its owner.
 *
 * Holding and carrying are view contracts, not encryption (ADR 0028): the room key remains the
 * trust boundary. This helper is the one place the read-side rules agree, so no export can
 * drift from the summary.
 */
import type { Artifact, ArtifactPlan, Event, SessionState } from './model.js';
import { stepArtifacts, structureOf } from './readable.js';
import { aggregateScoreText } from './score.js';
import { cloneState } from './state.js';

/** Per structure instance, the cards a `carryStatus` filter left behind, by identity key. */
const leftBehindCache = new WeakMap<SessionState, Map<string, Set<string>>>();

function cardKey(value: Artifact): string {
  return `${value.artifactId}\u0000${value.owner}\u0000${value.noteId ?? ''}`;
}

function leftBehindFor(state: SessionState): Map<string, Set<string>> {
  const cached = leftBehindCache.get(state);
  if (cached !== undefined) return cached;
  const index = new Map<string, Set<string>>();
  for (const [entryIndex, entry] of state.string.steps.entries()) {
    const structure = state.string.structures.find(
      (candidate) => candidate.id === entry.structureId,
    );
    if (structure === undefined) continue;
    const reached =
      state.reached?.find((candidate) => candidate.stringIndex === entryIndex)?.stepIndex ??
      structure.steps.length - 1;
    const stepIds = new Set(structure.steps.map((step) => step.id));
    const order = new Map(structure.steps.map((step, position) => [step.id, position]));
    const instance = state.outputs.filter(
      (value) =>
        (value.entry === undefined || value.entry === entryIndex) &&
        stepIds.has(value.stepId) &&
        (order.get(value.stepId) ?? Infinity) <= reached,
    );
    const keys = new Set<string>();
    for (const [index, filtering] of structure.steps.entries()) {
      if (index > reached) continue;
      for (const declared of filtering.artifacts) {
        if (declared.carryStatus === undefined) continue;
        const before = new Map<string, { value: Artifact; at: number }>();
        const sharedAtFilter = new Set<string>();
        for (const value of instance) {
          if (value.artifactId !== declared.id || value.noteId === undefined) continue;
          const at = order.get(value.stepId);
          if (at === undefined) continue;
          const key = cardKey(value);
          if (at < index) {
            const held = before.get(key);
            if (
              held === undefined ||
              at > held.at ||
              (at === held.at && value.updatedAt >= held.value.updatedAt)
            ) {
              before.set(key, { value, at });
            }
          } else if (
            at === index &&
            value.status !== undefined &&
            declared.carryStatus.includes(value.status)
          ) {
            sharedAtFilter.add(key);
          }
        }
        for (const [key, prior] of before) {
          const passed =
            (prior.value.status !== undefined &&
              declared.carryStatus.includes(prior.value.status)) ||
            sharedAtFilter.has(key);
          if (!passed) keys.add(key);
        }
      }
    }
    index.set(`${structure.id}\u0000${entryIndex}`, keys);
  }
  leftBehindCache.set(state, index);
  return index;
}

function declarationFor(state: SessionState, value: Artifact): ArtifactPlan | undefined {
  if (value.stepId === '@board') return undefined;
  return stepArtifacts(structureOf(state, value), value.stepId).find(
    (declared) => declared.id === value.artifactId,
  );
}

function entryIndexOf(state: SessionState, artifact: Artifact, structureId: string): number {
  if (artifact.entry !== undefined) return artifact.entry;
  return state.string.steps.findIndex((entry) => entry.structureId === structureId);
}

/**
 * Whether `viewer` (a peer id, or null for an anonymous reader) may see `value`.
 * A held value and an author-only (`reveal: 'never'`) value always belong to their author;
 * a card a `carryStatus` filter left behind stays its author's in later steps and exports.
 */
export function isVisibleTo(
  state: SessionState,
  value: Artifact,
  viewer: string | null = null,
): boolean {
  const mine = viewer !== null && value.owner === viewer;
  if (mine) return true;
  const declared = declarationFor(state, value);
  if (value.held === true || declared?.reveal === 'never') return false;
  if (value.noteId !== undefined) {
    const structure = structureOf(state, value);
    if (structure !== undefined) {
      const entry = entryIndexOf(state, value, structure.id);
      const keys = leftBehindFor(state).get(`${structure.id}\u0000${entry}`);
      if (keys?.has(cardKey(value)) === true) return false;
    }
  }
  return true;
}

/** The values in `state.outputs` a viewer may read. */
export function visibleOutputs(
  state: SessionState,
  viewer: string | null = null,
): readonly Artifact[] {
  return state.outputs.filter((value) => isVisibleTo(state, value, viewer));
}

/** Whether `viewer` may see any value of one (step, artifact, owner) in the state. */
function ownerVisible(
  state: SessionState,
  stepId: string,
  artifactId: string,
  owner: string,
  viewer: string | null,
): boolean {
  const values = [...state.outputs, ...state.artifacts].filter(
    (value) => value.stepId === stepId && value.artifactId === artifactId && value.owner === owner,
  );
  return values.length > 0 && values.some((value) => isVisibleTo(state, value, viewer));
}

/**
 * A copy of `state` whose private values have left every content list (snapshot, events'
 * payloads, clusters, tags and summary). This is what the JSON export stores for `viewer`.
 */
export function redactStateForViewer(
  state: SessionState,
  viewer: string | null = null,
): SessionState {
  const next = cloneState(state);
  const keep = (value: Artifact): boolean => isVisibleTo(state, value, viewer);
  const outputs = anonymizeScoreValues(state, next.outputs.filter(keep));
  const artifacts = anonymizeScoreValues(state, next.artifacts.filter(keep));
  const summaryArtifacts = next.summary
    ? anonymizeScoreValues(state, next.summary.artifacts.filter(keep))
    : null;
  const kept = new Set(
    outputs.map((value) => `${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`),
  );
  return {
    ...next,
    artifacts,
    outputs,
    summary: next.summary ? { ...next.summary, artifacts: summaryArtifacts ?? [] } : null,
    clusters: next.clusters
      .map((entry) => ({
        stepId: entry.stepId,
        artifactId: entry.artifactId,
        clusters: entry.clusters
          .map((cluster) => ({
            label: cluster.label,
            members: cluster.members.filter((member) =>
              kept.has(`${entry.stepId}\u0000${member.artifactId}\u0000${member.owner}`),
            ),
          }))
          .filter((cluster) => cluster.members.length > 0),
      }))
      .filter((entry) => entry.clusters.length > 0),
    tags: next.tags.filter((entry) =>
      kept.has(`${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}`),
    ),
    entryTags: next.entryTags.filter((entry) =>
      kept.has(`${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}`),
    ),
  };
}

function sameIdentity(first: Artifact, second: Artifact): boolean {
  return (
    first.stepId === second.stepId &&
    first.artifactId === second.artifactId &&
    first.owner === second.owner &&
    first.noteId === second.noteId
  );
}

function eventArtifactVisible(
  state: SessionState,
  artifact: Artifact,
  viewer: string | null,
): boolean {
  const current =
    state.outputs.find((value) => sameIdentity(value, artifact)) ??
    state.artifacts.find((value) => sameIdentity(value, artifact));
  const resolved = current ?? artifact;
  // An anonymous survey never exports per-person values, not even as an event payload.
  if (anonymousScore(state, resolved) !== undefined) return false;
  return isVisibleTo(state, resolved, viewer);
}

function hiddenArtifact(artifact: Artifact): Artifact {
  return { ...artifact, text: '' };
}

/** The declaration of an anonymous score artifact, or undefined for every other value. */
function anonymousScore(state: SessionState, value: Artifact): ArtifactPlan | undefined {
  const declared = declarationFor(state, value);
  return declared?.kind === 'score' && declared.anonymous === true ? declared : undefined;
}

/**
 * Replace anonymous survey answers with one aggregate record per artifact, so a redacted
 * snapshot or export carries the totals but never who gave which answer (ADR 0042).
 */
export function anonymizeScoreValues(state: SessionState, values: readonly Artifact[]): Artifact[] {
  const kept: Artifact[] = [];
  const groups = new Map<
    string,
    { readonly declared: ArtifactPlan; readonly sample: Artifact; readonly values: Artifact[] }
  >();
  for (const value of values) {
    const declared = declarationFor(state, value);
    if (declared?.kind !== 'score' || declared.anonymous !== true) {
      kept.push(value);
      continue;
    }
    if (declared.scale === undefined) continue;
    const key = `${value.entry ?? ''}\u0000${value.stepId}\u0000${value.artifactId}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { declared, sample: value, values: [value] });
    else group.values.push(value);
  }
  for (const { declared, sample, values: group } of groups.values()) {
    const scale = declared.scale;
    if (scale === undefined) continue;
    const text = aggregateScoreText(
      {
        ...(declared.of !== undefined ? { of: declared.of } : {}),
        ...(declared.criteria !== undefined ? { criteria: declared.criteria } : {}),
        ...(declared.questions !== undefined ? { questions: declared.questions } : {}),
        scale,
        ...(declared.total !== undefined ? { total: declared.total } : {}),
        anonymous: true,
      },
      group,
    );
    kept.push({
      stepId: sample.stepId,
      artifactId: sample.artifactId,
      owner: 'anonymous',
      scope: sample.scope,
      text,
      ...(sample.entry !== undefined ? { entry: sample.entry } : {}),
      ...(group.every((value) => value.held === true) ? { held: true } : {}),
      updatedAt: Math.max(...group.map((value) => value.updatedAt)),
    });
  }
  return kept;
}

/**
 * One event with the text of values `viewer` may not read blanked. The event's shape and seq
 * stay intact, so an exported JSON file still imports and reviews, but a held or author-only
 * value's writing never appears in the log either.
 */
export function redactEventForViewer(
  state: SessionState,
  event: Event,
  viewer: string | null = null,
): Event {
  switch (event.type) {
    case 'artifactPosted':
    case 'noteEdited':
    case 'noteColored':
    case 'noteMoved':
    case 'noteDeleted':
    case 'noteMarked':
    case 'voted':
    case 'rated':
    case 'chose':
    case 'placed':
    case 'cellSet':
    case 'scored': {
      const artifact = eventArtifactVisible(state, event.artifact, viewer)
        ? event.artifact
        : hiddenArtifact(event.artifact);
      return { ...event, artifact };
    }
    case 'sessionStarted':
    case 'stepStarted':
      return {
        ...event,
        artifacts: event.artifacts.map((artifact) =>
          eventArtifactVisible(state, artifact, viewer) ? artifact : hiddenArtifact(artifact),
        ),
      };
    case 'summarized':
      return {
        ...event,
        summary: {
          ...event.summary,
          artifacts: event.summary.artifacts.filter((artifact) =>
            eventArtifactVisible(state, artifact, viewer),
          ),
        },
      };
    case 'entryTagged':
      return ownerVisible(state, event.stepId, event.artifactId, event.owner, viewer)
        ? event
        : { ...event, entry: '', tags: [] };
    case 'artifactTagged':
      return ownerVisible(state, event.stepId, event.artifactId, event.owner, viewer)
        ? event
        : { ...event, tags: [] };
    case 'artifactsClustered':
      return {
        ...event,
        clusters: event.clusters
          .map((cluster) => ({
            label: cluster.label,
            members: cluster.members.filter((member) =>
              ownerVisible(state, event.stepId, member.artifactId, member.owner, viewer),
            ),
          }))
          .filter((cluster) => cluster.members.length > 0),
      };
    default:
      return event;
  }
}
