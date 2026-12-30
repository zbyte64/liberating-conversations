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
import type {
  Artifact,
  ArtifactPlan,
  Event,
  NoteFlag,
  PromptAnswer,
  PromptAnswerCard,
  SessionState,
} from './model.js';
import { stepArtifacts, structureOf } from './readable.js';
import { aggregateScoreText, parseScoreText } from './score.js';
import { cloneState } from './state/index.js';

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
  // A withheld card belongs to its author alone until it returns (ADR 0064 §1).
  if (value.withheld !== undefined) return false;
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

/**
 * Whether the room's carried string declares an anonymous score artifact (ADR 0042, amended).
 * The host switches the flow fan-out to per-peer redaction as soon as this is true.
 */
export function hasAnonymousScore(state: SessionState): boolean {
  return state.string.structures.some((structure) =>
    structure.steps.some((step) =>
      step.artifacts.some((artifact) => artifact.kind === 'score' && artifact.anonymous === true),
    ),
  );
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
 * Need flags as `viewer` may see them (ADR 0064 §2): counts by need survive for the heat
 * readings, while a flagger's name (and relayer) stays only in their own copy. Views never
 * name flaggers.
 */
export function redactFlags(
  flags: readonly NoteFlag[] | undefined,
  viewer: string | null,
): NoteFlag[] | undefined {
  if (flags === undefined) return undefined;
  return flags.map((flag) => {
    if (viewer !== null && flag.peer === viewer) return { ...flag };
    const { relayedBy: _relayedBy, ...rest } = flag;
    return { ...rest, peer: '' };
  });
}

/**
 * Prompt-card answers as `viewer` may see them (ADR 0056): the room's counts survive, while
 * only the viewer's own answer keeps its name. Anonymous readers and agents keep counts and
 * no names.
 */
export function redactPromptAnswers(
  cards: readonly PromptAnswerCard[],
  viewer: string | null,
): PromptAnswerCard[] {
  return cards.map((card) => {
    const own: PromptAnswer | undefined = viewer === null ? undefined : card.answers[viewer];
    return {
      ...card,
      counts: { ...card.counts },
      ...(card.watcherCounts !== undefined ? { watcherCounts: { ...card.watcherCounts } } : {}),
      answers: own === undefined ? {} : { [viewer as string]: own },
    };
  });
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
  // A member keeps their own anonymous answers beside one aggregate of everybody else's,
  // even while the ballot is held (the aggregate carries the held flag, so the UI still hides
  // it until release and a release flips it in place). A never-shown answer and an anonymous
  // reader (null viewer, exports) only see what the normal visibility predicate allows.
  const redactValues = (values: readonly Artifact[]): Artifact[] => {
    const passed = values.filter((value) => {
      const declared = anonymousScore(state, value);
      if (declared === undefined) return keep(value);
      if (viewer === null) return keep(value);
      if (value.owner === viewer) return true;
      return declared.reveal !== 'never';
    });
    return anonymizeScoreValues(state, passed, { keepOwnFor: viewer });
  };
  const outputs = redactValues(next.outputs);
  const artifacts = redactValues(next.artifacts);
  const summaryArtifacts = next.summary ? redactValues(next.summary.artifacts) : null;
  const kept = new Set(
    outputs.map((value) => `${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`),
  );
  return {
    ...next,
    artifacts,
    outputs,
    ...(next.promptAnswers !== undefined
      ? { promptAnswers: redactPromptAnswers(next.promptAnswers, viewer) }
      : {}),
    ...(next.flags !== undefined ? { flags: redactFlags(next.flags, viewer) ?? [] } : {}),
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
  // An anonymous survey's per-person values never leave in a generic event payload; the
  // scored/list paths replace them with the viewer's own answer and the aggregate.
  if (anonymousScore(state, resolved) !== undefined) return false;
  // A card that was withheld and later returned still hides its earlier versions from
  // everybody but its author (ADR 0064 §1). The returning edit matches the live text and
  // stays readable; an older version differs from it and is blanked.
  if (viewer !== artifact.owner) {
    const wasWithheld =
      artifact.noteId !== undefined &&
      (state.withheldHistory ?? []).some(
        (entry) => entry.artifactId === artifact.artifactId && entry.noteId === artifact.noteId,
      );
    if (
      wasWithheld &&
      (current === undefined || current.withheld !== undefined || current.text !== artifact.text)
    ) {
      return false;
    }
  }
  return isVisibleTo(state, resolved, viewer);
}

/**
 * A value `viewer` may not read, kept only for its identity: the words go, and so does
 * everything the author wrote beside them (ink, reply and hang targets, slot, status marks,
 * proposal fields, source, ADR 0074 §1) and the relay stamp that names who carried it. Its
 * place on the board (`pos`, `zone`), its held/withheld/deleted flags and its key stay, so the
 * reducer folds it and a placeholder can stand where the card is.
 */
function hiddenArtifact(artifact: Artifact): Artifact {
  const {
    ink: _ink,
    attachedTo: _attachedTo,
    replyTo: _replyTo,
    slot: _slot,
    status: _status,
    statusBy: _statusBy,
    reason: _reason,
    outcome: _outcome,
    timeBoxMinutes: _timeBoxMinutes,
    due: _due,
    review: _review,
    reviewBy: _reviewBy,
    rule: _rule,
    roomRule: _roomRule,
    charter: _charter,
    driver: _driver,
    followUp: _followUp,
    followUpBy: _followUpBy,
    source: _source,
    folded: _folded,
    presence: _presence,
    retires: _retires,
    decision: _decision,
    agreedBy: _agreedBy,
    provenance: _provenance,
    ledger: _ledger,
    relayedBy: _relayedBy,
    ...rest
  } = artifact;
  return { ...rest, text: '' };
}

/** The declaration of an anonymous score artifact, or undefined for every other value. */
function anonymousScore(state: SessionState, value: Artifact): ArtifactPlan | undefined {
  const declared = declarationFor(state, value);
  return declared?.kind === 'score' && declared.anonymous === true ? declared : undefined;
}

/** The group key of one artifact value: an entry's copies never fold into another's. */
function anonymousGroupKey(value: Artifact): string {
  return `${value.entry ?? ''}\u0000${value.stepId}\u0000${value.artifactId}`;
}

/** One record's answer counts per survey question, for the floor when its record stays own. */
function ownAnswerCounts(values: readonly Artifact[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) {
    const parsed = parseScoreText(value.text);
    if (parsed === null || parsed.aggregate !== null) continue;
    for (const question of Object.keys(parsed.answers)) {
      counts[question] = (counts[question] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * One anonymous group as a viewer may hold it: the viewer's own per-person values (when
 * `keepOwnFor` names them), beside one aggregate of the other values with the floor applied.
 */
function redactedAnonymousGroup(
  declared: ArtifactPlan,
  sample: Artifact,
  values: readonly Artifact[],
  keepOwnFor: string | null,
): Artifact[] {
  const own = keepOwnFor === null ? [] : values.filter((value) => value.owner === keepOwnFor);
  const others =
    keepOwnFor === null ? values : values.filter((value) => value.owner !== keepOwnFor);
  const kept: Artifact[] = [...own];
  if (others.length === 0) return kept;
  const scale = declared.scale;
  if (scale === undefined) return kept;
  const text = aggregateScoreText(
    {
      ...(declared.of !== undefined ? { of: declared.of } : {}),
      ...(declared.criteria !== undefined ? { criteria: declared.criteria } : {}),
      ...(declared.questions !== undefined ? { questions: declared.questions } : {}),
      scale,
      ...(declared.total !== undefined ? { total: declared.total } : {}),
      anonymous: true,
    },
    others,
    { extraAnswerCounts: ownAnswerCounts(own) },
  );
  kept.push({
    stepId: sample.stepId,
    artifactId: sample.artifactId,
    owner: 'anonymous',
    scope: sample.scope,
    text,
    ...(sample.entry !== undefined ? { entry: sample.entry } : {}),
    ...(values.every((value) => value.held === true) ? { held: true } : {}),
    updatedAt: Math.max(...values.map((value) => value.updatedAt)),
  });
  return kept;
}

/**
 * Replace anonymous survey answers with one aggregate record per artifact, so a redacted
 * snapshot or export carries the totals but never who gave which answer (ADR 0042). When
 * `keepOwnFor` is given, that viewer's own records stay beside an aggregate of everyone else's.
 */
export function anonymizeScoreValues(
  state: SessionState,
  values: readonly Artifact[],
  options: { readonly keepOwnFor?: string | null } = {},
): Artifact[] {
  const keepOwnFor = options.keepOwnFor ?? null;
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
    const key = anonymousGroupKey(value);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { declared, sample: value, values: [value] });
    else group.values.push(value);
  }
  for (const { declared, sample, values: group } of groups.values()) {
    kept.push(...redactedAnonymousGroup(declared, sample, group, keepOwnFor));
  }
  return kept;
}

/** Every live record of the anonymous artifact an event refers to, from host state. */
function stateAnonymousGroup(state: SessionState, artifact: Artifact): Artifact[] {
  const entry = artifact.entry ?? state.stringIndex ?? null;
  const byKey = new Map<string, Artifact>();
  const consider = (value: Artifact): void => {
    if (value.stepId !== artifact.stepId || value.artifactId !== artifact.artifactId) return;
    if ((value.entry ?? entry) !== entry) return;
    const key = `${value.owner}\u0000${value.noteId ?? ''}`;
    const existing = byKey.get(key);
    if (existing === undefined || value.updatedAt > existing.updatedAt) byKey.set(key, value);
  };
  for (const value of state.artifacts) consider(value);
  for (const value of state.outputs) consider(value);
  return [...byKey.values()];
}

/**
 * An event's artifact list with anonymous groups redacted to own + aggregate for `viewer`.
 * A hidden non-anonymous value is kept blanked in a started event's list (its identity still
 * matters to the reducer) and dropped from a summary's list, as before.
 */
function redactEventArtifacts(
  state: SessionState,
  artifacts: readonly Artifact[],
  viewer: string | null,
  hidden: 'blank' | 'drop',
): Artifact[] {
  const kept: Artifact[] = [];
  const anonymous: Artifact[] = [];
  for (const artifact of artifacts) {
    const declared = anonymousScore(state, artifact);
    if (declared === undefined) {
      if (eventArtifactVisible(state, artifact, viewer)) kept.push(artifact);
      else if (hidden === 'blank') kept.push(hiddenArtifact(artifact));
      continue;
    }
    if (viewer === null) {
      if (isVisibleTo(state, artifact, viewer)) anonymous.push(artifact);
      continue;
    }
    if (artifact.owner === viewer || declared.reveal !== 'never') anonymous.push(artifact);
  }
  kept.push(...anonymizeScoreValues(state, anonymous, { keepOwnFor: viewer }));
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
    case 'noteFolded': {
      const artifact = eventArtifactVisible(state, event.artifact, viewer)
        ? event.artifact
        : hiddenArtifact(event.artifact);
      const into = eventArtifactVisible(state, event.into, viewer)
        ? event.into
        : hiddenArtifact(event.into);
      return { ...event, artifact, into };
    }
    case 'artifactPosted':
    case 'proposalConfirmed':
    case 'noteEdited':
    case 'noteColored':
    case 'noteMoved':
    case 'noteDeleted':
    case 'noteMarked':
    case 'topicUpdated':
    case 'noteReviewed':
    case 'noteKept':
    case 'commitmentMarked':
    case 'voted':
    case 'rated':
    case 'chose':
    case 'placed':
    case 'cellSet': {
      const artifact = eventArtifactVisible(state, event.artifact, viewer)
        ? event.artifact
        : hiddenArtifact(event.artifact);
      return { ...event, artifact };
    }
    case 'promptAnswered': {
      // Counts are the room's; who gave which answer stays private to that person, so an
      // exported or fanned-out copy keeps the tally and only the viewer's own answer.
      // A relay stamp beside a count change would name the person too, so it goes as well.
      if (viewer !== null && event.peer === viewer) return event;
      const { relayedBy: _relayedBy, ...rest } = event;
      return { ...rest, peer: '', answer: null };
    }
    case 'noteFlagged': {
      // The flagger's own copy keeps their name; everybody else sees the count change only.
      if (viewer !== null && event.peer === viewer) return event;
      const { relayedBy: _relayedBy, ...rest } = event;
      return { ...rest, peer: '' };
    }
    case 'scored': {
      const declared = anonymousScore(state, event.artifact);
      if (declared === undefined) {
        const artifact = eventArtifactVisible(state, event.artifact, viewer)
          ? event.artifact
          : hiddenArtifact(event.artifact);
        return { ...event, artifact };
      }
      // The author keeps their own answer; everybody else gets the aggregate of the others.
      if (viewer !== null && event.artifact.owner === viewer) return event;
      const group = stateAnonymousGroup(state, event.artifact);
      const aggregate = anonymizeScoreValues(state, group, { keepOwnFor: viewer }).find(
        (artifact) => artifact.owner === 'anonymous',
      );
      return { ...event, artifact: aggregate ?? hiddenArtifact(event.artifact) };
    }
    case 'sessionStarted':
    case 'stepStarted':
      return {
        ...event,
        artifacts: redactEventArtifacts(state, event.artifacts, viewer, 'blank'),
      };
    case 'summarized':
      return {
        ...event,
        summary: {
          ...event.summary,
          artifacts: redactEventArtifacts(state, event.summary.artifacts, viewer, 'drop'),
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
