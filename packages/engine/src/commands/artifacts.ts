/**
 * Artifact values and write guards: reading lists, votes, choices and placements, and checking who may write where.
 */
import { currentStep, currentStructure } from './shared.js';
import { holds } from '../capabilities.js';
import { nodeAt, openNodeOf, spanStructure } from '../cohort.js';
import { parseChoiceValue } from '../consent.js';
import type {
  Artifact,
  ArtifactPlan,
  CohortNode,
  Group,
  RejectionReason,
  SessionMember,
  SessionState,
  StepPlan,
  StructurePlan,
} from '../model.js';
import { roleHoldersOf, roleInGroup, spotlightOfStep } from '../roles.js';
import { groupOf } from '../state/index.js';

/** The step ids of one structure: the boundary a notes board carries within. */
export function stepIdsOf(structure: StructurePlan): ReadonlySet<string> {
  return new Set(structure.steps.map((step) => step.id));
}

/**
 * The old group id -> the new step's group with the exact same members, when there is one.
 * A group id is named by step (`g2-1`), so without this a group-scoped value carried to the
 * next step would stop being its group's (and be hidden from everyone but facilitators).
 */
export function remapGroupOwners(
  previous: readonly Group[],
  next: readonly Group[],
): ReadonlyMap<string, string> {
  const nextByKey = new Map(
    next.map((group) => [[...group.members].sort().join('\u0000'), group.id] as const),
  );
  const remap = new Map<string, string>();
  for (const group of previous) {
    const target = nextByKey.get([...group.members].sort().join('\u0000'));
    if (target !== undefined && target !== group.id) remap.set(group.id, target);
  }
  return remap;
}

/** Read the entries a list (or note) artifact holds. */
export function listOf(artifact: Artifact): string[] {
  if (artifact.text.trimStart().startsWith('[')) {
    try {
      const parsed = JSON.parse(artifact.text) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((entry): entry is string => typeof entry === 'string');
      }
    } catch {
      // Not a list after all: the text is its own single entry.
    }
  }
  return artifact.text === '' ? [] : [artifact.text];
}

/**
 * Whether a slotted notes artifact is settled and read-only in the running step: true after an
 * earlier step of the same structure voted per slot on it (ADR 0035 §8). Once the room voted,
 * rewriting a card would change the sentence it chose while its dots stayed on the card, so no
 * one, facilitator included, may add, edit, move or tear one off (D4/D5). A later step that
 * votes per slot again (a rework round) opens them: its own vote decides the sentence anew.
 */
export function statementReadOnly(
  state: SessionState,
  declared: ArtifactPlan,
  stepIndex?: number,
): boolean {
  if (declared.kind !== 'notes' || declared.slots === undefined || declared.slots.length === 0) {
    return false;
  }
  const structure = currentStructure(state);
  const current = state.current;
  if (structure === undefined || !current) return false;
  const at = stepIndex ?? current.stepIndex;
  const votesAgain = structure.steps[at]?.artifacts.some(
    (artifact) => artifact.kind === 'votes' && artifact.perSlot === true,
  );
  if (votesAgain === true) return false;
  return structure.steps
    .slice(0, at)
    .some(
      (step) =>
        step.artifacts.some(
          (artifact) =>
            artifact.id === declared.id &&
            artifact.kind === 'notes' &&
            artifact.slots !== undefined,
        ) &&
        step.artifacts.some((artifact) => artifact.kind === 'votes' && artifact.perSlot === true),
    );
}

/**
 * The step a peer's write targets. Outside a cohort span it is the current step. Inside a
 * span it is the writer's open node's step; if the step does not declare the artifact, a
 * waiting node's step (which refuses with `not-yet-open`) or a closed node's step
 * (`gate-closed`) answers, so a member past their pair cannot write into their foursome early.
 */
export function writeStep(
  state: SessionState,
  from: string,
  artifactId?: string,
): StepPlan | undefined {
  if (!state.cohorts) return currentStep(state);
  const span = state.cohorts;
  const structure = spanStructure(state, span) ?? currentStructure(state);
  if (!structure) return currentStep(state);
  const nodes = span.nodes.filter((node) => node.members.includes(from));
  const declares = (node: CohortNode, id: string): boolean =>
    structure.steps[node.stepIndex]?.artifacts.some((artifact) => artifact.id === id) === true;
  const open = nodes.find((node) => node.gate.opened !== null && node.gate.closed === null);
  if (open && (artifactId === undefined || declares(open, artifactId))) {
    return structure.steps[open.stepIndex];
  }
  if (artifactId !== undefined) {
    const waiting = nodes
      .filter(
        (node) =>
          node.gate.opened === null && node.gate.closed === null && declares(node, artifactId),
      )
      .sort((first, second) => first.stepIndex - second.stepIndex)[0];
    if (waiting) return structure.steps[waiting.stepIndex];
    const closed = nodes
      .filter((node) => node.gate.closed !== null && declares(node, artifactId))
      .sort((first, second) => second.stepIndex - first.stepIndex)[0];
    if (closed) return structure.steps[closed.stepIndex];
    if (open) return structure.steps[open.stepIndex];
    const spanSteps = [...new Set(span.nodes.map((node) => node.stepIndex))].sort(
      (first, second) => first - second,
    );
    const declaring = spanSteps.find((stepIndex) =>
      structure.steps[stepIndex]?.artifacts.some((artifact) => artifact.id === artifactId),
    );
    if (declaring !== undefined) return structure.steps[declaring];
  }
  if (open) return structure.steps[open.stepIndex];
  const latest = [...nodes].sort((first, second) => second.stepIndex - first.stepIndex)[0];
  return latest ? structure.steps[latest.stepIndex] : currentStep(state);
}

/** Refuse a write when the writer's node at the target step is waiting or closed. */
function nodeRefusal(
  state: SessionState,
  peer: string,
  step: StepPlan,
): {
  readonly ok: false;
  readonly reason: 'gate-closed' | 'not-yet-open';
  readonly detail: string;
} | null {
  const span = state.cohorts;
  if (!span) return null;
  const structure = spanStructure(state, span);
  const stepIndex = structure?.steps.findIndex((candidate) => candidate.id === step.id) ?? -1;
  if (stepIndex < 0 || stepIndex < span.firstStep || stepIndex > span.lastStep) return null;
  const node = nodeAt(span, peer, stepIndex);
  if (!node) {
    return { ok: false, reason: 'not-yet-open', detail: 'this step is not open for you yet' };
  }
  if (node.gate.closed !== null) {
    return { ok: false, reason: 'gate-closed', detail: 'this step is closed for submissions' };
  }
  if (node.gate.opened === null) {
    return { ok: false, reason: 'not-yet-open', detail: 'this step is not open for you yet' };
  }
  return null;
}

/**
 * A `writer: 'facilitator'` artifact takes writes from a facilitator only: the refusal every
 * write to such an artifact (notes, moves, tear-offs, positions) answers with. A settled
 * statement (see {@link statementReadOnly}) is read-only for everyone.
 */
export function writerRefusal(
  state: SessionState,
  step: StepPlan | undefined,
  declared: ArtifactPlan,
  sender: SessionMember,
  from: string,
): {
  readonly ok: false;
  readonly reason: RejectionReason;
  readonly detail: string;
} | null {
  const closed = gateClosedRefusal(state, step?.id, from);
  if (closed) return closed;
  const structure = currentStructure(state);
  const stepIndex =
    step === undefined
      ? undefined
      : structure?.steps.findIndex((candidate) => candidate.id === step.id);
  if (statementReadOnly(state, declared, stepIndex)) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `${declared.id} is read-only after the vote`,
    };
  }
  if (declared.readOnly === true) {
    return {
      ok: false,
      reason: 'invalid',
      detail: `${declared.id} is read-only in this step`,
    };
  }
  if (declared.writer === 'facilitator' && !holds(sender, 'facilitate')) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `only a facilitator may write ${declared.id}`,
    };
  }
  if (
    declared.writer === 'role' &&
    (step === undefined || !roleHoldersOf(state, step).includes(from))
  ) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `only the role holder may write ${declared.id}`,
    };
  }
  if (
    declared.hiddenFrom === 'role' &&
    step !== undefined &&
    roleHoldersOf(state, step).includes(from)
  ) {
    return {
      ok: false,
      reason: 'missing-capability',
      detail: `${declared.id} is hidden from the role holder this step`,
    };
  }
  if (declared.hiddenFrom === 'client' && step !== undefined) {
    const members = groupOf(state, from)?.members ?? [];
    if (
      roleInGroup(
        step,
        members,
        from,
        spotlightOfStep(step, state.spotlights, state.stringIndex ?? 0),
      ) === 'client'
    ) {
      return {
        ok: false,
        reason: 'missing-capability',
        detail: `${declared.id} is hidden from the client this step`,
      };
    }
  }
  return null;
}

/** A refusal for writes to a step whose gate or cohort node has closed; null while open. */
export function gateClosedRefusal(
  state: SessionState,
  stepId?: string,
  peer?: string,
): {
  readonly ok: false;
  readonly reason: 'gate-closed' | 'not-yet-open';
  readonly detail: string;
} | null {
  if (state.cohorts) {
    if (peer === undefined || stepId === undefined) return null;
    const structure = spanStructure(state, state.cohorts);
    const step = structure?.steps.find((candidate) => candidate.id === stepId);
    return step ? nodeRefusal(state, peer, step) : null;
  }
  const gate = state.gate;
  if (!gate || gate.closed === null) return null;
  if (stepId !== undefined && gate.stepId !== stepId) return null;
  return { ok: false, reason: 'gate-closed', detail: 'this step is closed for submissions' };
}

/**
 * The live note cards of one notes artifact in one step: the nodes of a self-attaching chain.
 */
export function liveNotes(state: SessionState, stepId: string, artifactId: string): Artifact[] {
  return state.artifacts.filter(
    (value) =>
      value.stepId === stepId &&
      value.artifactId === artifactId &&
      value.noteId !== undefined &&
      value.deleted !== true,
  );
}

/**
 * Who a value belongs to. A participant-scoped artifact is the person's; a group-scoped one is
 * the id of the group that contains them — and when the step has one-person groups (a callout)
 * the caller's own value stays personal. A person outside every group (the core of a callout)
 * has no group value to write, which is what `no-core-group` reports.
 */
export function ownerOf(
  state: SessionState,
  peer: string,
  groupScoped: boolean,
): string | undefined {
  if (!groupScoped) return peer;
  if (state.cohorts) {
    const node = openNodeOf(state.cohorts, peer);
    return node?.id;
  }
  const group = state.groups.find((candidate) => candidate.members.includes(peer));
  if (!group) return undefined;
  return group.members.length === 1 ? peer : group.id;
}

// ------------------------------------------------------------------ voting

/** One dot a voter cast. `note` names one card of a `notes` target, when the dot is on a card. */
export interface VoteDot {
  readonly for: string;
  readonly entry: string;
  readonly note?: string;
  readonly side: 'yes' | 'no';
}

/** The dots a voter has cast, in the order they were cast (one array entry per dot). */
export function votesOf(artifact: Artifact): VoteDot[] {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (dot): dot is VoteDot =>
        typeof dot === 'object' &&
        dot !== null &&
        typeof (dot as Record<string, unknown>)['for'] === 'string' &&
        typeof (dot as Record<string, unknown>)['entry'] === 'string',
    );
  } catch {
    return [];
  }
}

/** One dot and the points it is worth at the votes artifact's `step` (ADR 0035 §12). */
export interface VotePoint extends VoteDot {
  readonly points: number;
}

/**
 * The sender's dots with their point values, so a client or the bridge can aggregate a budget
 * vote without re-parsing (each dot is worth the declaration's `step`, 1 when absent).
 */
export function votePointsOf(artifact: Artifact, step = 1): VotePoint[] {
  return votesOf(artifact).map((dot) => ({ ...dot, points: step }));
}

/** One owner's choices for a `choice` artifact: `{ [noteId]: optionId }` (ADR 0035 §12). */
export function choicesOf(artifact: Artifact): Readonly<Record<string, string>> {
  const parsed = parseChoiceValue(artifact.text);
  return Object.fromEntries(
    Object.entries(parsed.current).map(([noteId, choice]) => [noteId, choice.option]),
  );
}

/** One owner's card placements: `{ [noteId]: { [axis]: number } }` (ADR 0035 §2). */
export type Placements = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** The placements a value carries, parsed (absent or malformed: none). */
export function placementsOf(artifact: Artifact): Placements {
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const placements: Record<string, Record<string, number>> = {};
    for (const [noteId, value] of Object.entries(parsed)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const axes: Record<string, number> = {};
      for (const [axis, fraction] of Object.entries(value)) {
        if (typeof fraction === 'number' && Number.isFinite(fraction)) {
          axes[axis] = fraction;
        }
      }
      placements[noteId] = axes;
    }
    return placements;
  } catch {
    return {};
  }
}
