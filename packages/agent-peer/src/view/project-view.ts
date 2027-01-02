/**
 * The pure view projection: one `SessionState` plus the viewer's clock, identity, refusal and
 * event log become the `FlowView` the room page renders. No session object, no mutation.
 */
import { earlierVotesOf, type EarlierVote } from './earlier-votes.js';
import {
  activeCharterFieldsOf,
  activeRepliesMode,
  advanceHold,
  charterOf,
  advanceWarning,
  artifactHeldIn,
  BOARD_STEP_ID,
  consentStateOf,
  memberNoun,
  activeProcessChangesOf,
  heatOf,
  cadenceStatusOf,
  clientOfGroup,
  derivedSelectionOf,
  expansionConsentOf,
  FOLLOW_UP_NONE_YET,
  formatRemaining,
  FRAME_STEP_ID,
  frameAnswerNames,
  frameTallyOf,
  gateDeadlineAt,
  gateEligible,
  helpersOf,
  helperPartsOf,
  holds,
  isAssemblyMember,
  isGuestMember,
  isProtectedRecordCard,
  isVisibleTo,
  isWatcher,
  lazyConsentOfferOf,
  loopPassCountOf,
  ownerLabel,
  valueOwnerLabel,
  parsePromptTarget,
  processChangeAnswerNames,
  processChangeCost,
  processChangeLabel,
  processChangeTallyOf,
  removalChangeNeedsHearing,
  removalHearingEndsAt,
  removalTargetOf,
  remainingForClient,
  roleHoldersOf,
  roomRulesOf,
  roleInGroup,
  rolesOf,
  runningRound,
  SELECTION_RULE,
  reworkOnAdvance,
  detourOnAdvance,
  skippedOnAdvance,
  spotlightOfStep,
  statementReadOnly,
  viewFieldsOf,
  votesOf,
  withheldPlaceholder,
  type Artifact,
  type FlagNeed,
  type GateCloseReason,
  type SessionState,
  type SkippedStep,
  type StepPlan,
  type StructurePlan,
  type ViewField,
} from '@libcon/engine';

import { activityOf } from '../activity.js';
import { statementChanges } from '../statement.js';
import { openBecauseOf } from '../verdict.js';
import {
  boardViews,
  choiceViews,
  dueForReviewViews,
  gridViews,
  heldCountsOf,
  openCommitmentViews,
  openSeatsView,
  placementViews,
  resolvedRevealOf,
  scoreViews,
  sealedViews,
  slotTallies,
  isWithheldPlaceholder,
  withheldViewFor,
  type PrimitiveContext,
} from '../flow-primitives.js';
import { copyBoardPlan } from './boards.js';
import { cohortPositionOf, projectCohort, projectGroups } from './cohort.js';
import {
  countDots,
  gateContributorsOf,
  gateQuorumNeeded,
  kindIsList,
  linkView,
  listOf,
  nodeContributorsOf,
  nodeEligiblePeers,
  positionOfText,
  ratedIdsOf,
} from './helpers.js';
import { projectScores } from './scores.js';
import { projectDecided, projectSummaryOutputs } from './summary.js';
import type {
  ArtifactView,
  CohortView,
  DotCount,
  FlowView,
  FrameView,
  GateView,
  NoteCardView,
  OpenBecauseView,
  SkippedStepView,
  TurnView,
  ViewInput,
} from './types.js';

/**
 * An artifact as this viewer may see it: a withheld card loses its words and marks, by each
 * field's `withheld` rule in CARD_FIELDS (ADR 0085).
 */
/**
 * How many of the people who write alone in this step have written something, for a watcher who
 * may not read it yet. A card carried in unchanged from an earlier step is not new writing.
 */
function writingAloneOf(
  state: SessionState,
  stepId: string,
): { readonly written: number; readonly of: number } {
  // The groups of one seat everybody in the room; only those who may write are asked to, so an
  // agent that only facilitates is never waited for.
  const seated = new Set(
    state.roster.flatMap((member) =>
      isAssemblyMember(state, member) &&
      holds(member, 'contribute') &&
      state.groups.some((group) => group.members.includes(member.peer))
        ? [member.peer]
        : [],
    ),
  );
  const carriedIn = (value: Artifact): boolean =>
    value.noteId !== undefined &&
    state.outputs.some(
      (earlier) =>
        earlier.stepId !== stepId &&
        earlier.artifactId === value.artifactId &&
        earlier.owner === value.owner &&
        earlier.noteId === value.noteId &&
        earlier.text === value.text,
    );
  const writers = new Set(
    state.artifacts.flatMap((value) =>
      value.stepId === stepId &&
      value.deleted !== true &&
      value.text.trim() !== '' &&
      seated.has(value.owner) &&
      !carriedIn(value)
        ? [value.owner]
        : [],
    ),
  );
  return { written: writers.size, of: seated.size };
}

/**
 * The decisions this round recorded that nobody has taken on, for the step that records them
 * (ADR 0079): said there because it is the last moment the whole room reads them together. The
 * board's entry counts when there is one, since that is where somebody takes a decision on.
 */
function openFollowUpsOf(
  state: SessionState,
  proposals: ReadonlySet<string>,
): FlowView['openFollowUps'] {
  const recorded = new Map<string, Artifact>();
  for (const value of state.artifacts) {
    if (
      value.decision === undefined ||
      value.noteId === undefined ||
      value.deleted === true ||
      value.status === 'retired' ||
      !proposals.has(value.decision.proposal)
    ) {
      continue;
    }
    if (value.stepId === BOARD_STEP_ID || !recorded.has(value.noteId)) {
      recorded.set(value.noteId, value);
    }
  }
  const open = [...recorded.values()].filter(
    (value) => value.followUp === undefined || value.followUp === FOLLOW_UP_NONE_YET,
  );
  if (open.length === 0) return undefined;
  return {
    decisions: recorded.size,
    open: open.map((value) => ({
      noteId: value.noteId as string,
      proposal: value.decision?.proposal ?? '',
      ...(value.stepId === BOARD_STEP_ID ? { boardId: value.artifactId } : {}),
    })),
  };
}

/**
 * What earlier steps of this structure hung on each card of `proposals`, gathered into `into` by
 * card: the questions with their answers, and the reactions once open. The running step's own
 * cards are on its board already, and what a viewer may not read is left out.
 */
function heardOn(
  state: SessionState,
  structure: StructurePlan,
  proposals: string,
  currentStepId: string | undefined,
  ownPeer: string,
  /** An agent in a people room reads only what a whole-room step showed. */
  agentBounded: boolean,
  nameOf: (owner: string) => string,
  into: Map<string, NonNullable<ArtifactView['heard']>>,
): void {
  const closed = new Set(
    agentBounded
      ? structure.steps.flatMap((plan) => (plan.visibility === 'all' ? [] : [plan.id]))
      : [],
  );
  const labels = new Map(
    structure.steps.flatMap((plan) =>
      plan.artifacts.flatMap((artifact) =>
        artifact.kind === 'notes' && artifact.attachTo === proposals && artifact.id !== proposals
          ? [[artifact.id, artifact.label ?? artifact.id] as const]
          : [],
      ),
    ),
  );
  if (labels.size === 0) return;
  const here = new Set(
    state.artifacts.flatMap((value) =>
      value.stepId === currentStepId && value.noteId !== undefined ? [value.noteId] : [],
    ),
  );
  const said = new Map<string, Artifact>();
  for (const value of state.outputs) {
    if (
      value.noteId === undefined ||
      value.attachedTo === undefined ||
      !labels.has(value.artifactId) ||
      (value.entry !== undefined && value.entry !== (state.stringIndex ?? 0)) ||
      value.deleted === true ||
      value.withheld !== undefined ||
      here.has(value.noteId) ||
      closed.has(value.stepId) ||
      value.text.trim() === '' ||
      !isVisibleTo(state, value, ownPeer)
    ) {
      continue;
    }
    said.set(value.noteId, value);
  }
  const all = [...said.values()];
  const entryOf = (
    value: Artifact,
    reply: boolean,
  ): NonNullable<ArtifactView['heard']>[number] => ({
    noteId: value.noteId as string,
    label: reply ? 'Answer' : (labels.get(value.artifactId) ?? value.artifactId),
    ownerName: nameOf(value.owner),
    text: value.text,
    ...(reply ? { reply: true as const } : {}),
  });
  for (const value of all) {
    const target = value.attachedTo as string;
    if (value.replyTo !== undefined && said.has(value.replyTo)) continue;
    into.set(target, [
      ...(into.get(target) ?? []),
      entryOf(value, false),
      ...all
        .filter((answer) => answer.replyTo === value.noteId)
        .map((answer) => entryOf(answer, true)),
    ]);
  }
}

function visibleArtifact(value: Artifact, ownPeer: string): Artifact {
  if (value.withheld === undefined || value.owner === ownPeer) return value;
  return withheldPlaceholder(value);
}

/**
 * Every field CARD_FIELDS shows in card views is declared on both views (ADR 0085): a field
 * marked `view: 'copy'` that a view type lacks fails here.
 */
export type CardViewFieldsDeclared = [Pick<NoteCardView, ViewField>, Pick<ArtifactView, ViewField>];

function stateForViewer(state: SessionState, ownPeer: string): SessionState {
  const withheld = [...state.outputs, ...state.artifacts].some(
    (value) => value.withheld !== undefined && value.owner !== ownPeer,
  );
  if (!withheld) return state;
  return {
    ...state,
    artifacts: state.artifacts.map((value) => visibleArtifact(value, ownPeer)),
    outputs: state.outputs.map((value) => visibleArtifact(value, ownPeer)),
    summary: state.summary
      ? {
          ...state.summary,
          artifacts: state.summary.artifacts.map((value) => visibleArtifact(value, ownPeer)),
        }
      : null,
  };
}

/** Everything the page renders, derived from the current state. */
export function projectView(sourceState: SessionState, viewer: ViewInput): FlowView {
  const { peer: ownPeer, now, hostOffset, log } = viewer;
  const refusal = viewer.refusal ?? { reason: '', id: 0, command: null };
  const me = sourceState.roster.find((member) => member.peer === ownPeer);
  const isAssembly = sourceState.assembly === 'agents';
  // An agent's view is filtered in a people room; a person's is not. The event stream itself
  // stays whole (the room key is the trust boundary, see ADR 0028): this is where an agent's
  // reading of the room is bounded, together with the snapshot it is served and the MCP
  // resources. In an agent assembly the agents are the members (ADR 0073 §2), so the agent
  // exclusion boundary does not apply; a peer with no roster entry is still treated as bounded
  // so losing membership never widens what it can read.
  const meAgent = me === undefined || me.agent === true;
  const agentBounded = !isAssembly && meAgent;
  const state = stateForViewer(sourceState, ownPeer);
  const roomRules = roomRulesOf(sourceState);
  const charter = charterOf(sourceState);
  const charterFields = activeCharterFieldsOf(sourceState);
  const iAmDeciding = me !== undefined && isAssemblyMember(state, me);
  /** Each member's last command time (never content), for an assembly's frame (ADR 0073 §5). */
  const lastActiveAt = new Map<string, number>();
  for (const entry of log) {
    const prior = lastActiveAt.get(entry.by);
    if (prior === undefined || entry.at > prior) lastActiveAt.set(entry.by, entry.at);
  }
  // Step ids repeat across structures of a string (seven structures open with `solo`), so a
  // value is read only for the running entry. Values written in this very run before entries
  // were recorded (and step-local copies) carry no entry and stay readable.
  const entryIndex = state.stringIndex;
  const inEntry = (value: Artifact): boolean =>
    entryIndex === null || value.entry === undefined || value.entry === entryIndex;
  /** The step that declares `artifactId` under `stepId`, preferring the current structure. */
  const declaringStep = (stepId: string, artifactId: string): StepPlan | undefined => {
    const structures = state.string.structures;
    const ordered =
      structure === undefined
        ? structures
        : [structure, ...structures.filter((candidate) => candidate !== structure)];
    for (const candidate of ordered) {
      const declared = candidate.steps.find((stepOption) => stepOption.id === stepId);
      if (declared?.artifacts.some((artifact) => artifact.id === artifactId)) return declared;
    }
    return undefined;
  };
  const visibilityOf = (stepId: string, artifactId: string): 'all' | 'group' | 'agents-excluded' =>
    declaringStep(stepId, artifactId)?.visibility ?? 'group';
  // A cohort span gives each person their own node and step; an agent, a late joiner or
  // anyone outside every node sees the span overview instead.
  const { span, viewerNode, overview } = cohortPositionOf(state, ownPeer, agentBounded);
  const structure = state.current
    ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
    : undefined;
  const viewStepIndex =
    span !== null
      ? viewerNode !== undefined
        ? viewerNode.stepIndex
        : span.firstStep
      : (state.current?.stepIndex ?? 0);
  const step = structure?.steps[viewStepIndex];
  const promptAnswers: FlowView['promptAnswers'] = (() => {
    // The step card shows only on the viewer's running step instance; a board card's answers
    // follow the card into every later step and the summary.
    const stepShown =
      !overview &&
      step !== undefined &&
      state.summary === null &&
      (span === null || viewerNode !== undefined);
    const entry = state.stringIndex ?? 0;
    const round = runningRound(state);
    const nodeId = span !== null ? viewerNode?.id : undefined;
    return (state.promptAnswers ?? [])
      .filter((card) => {
        const target = parsePromptTarget(card.target);
        if (target === null) return false;
        if (target.kind !== 'step') return true;
        return (
          stepShown &&
          card.entry === entry &&
          card.stepId === step?.id &&
          card.round === round &&
          card.nodeId === nodeId
        );
      })
      .map((card) => ({
        target: card.target,
        counts: {
          agree: card.counts.agree ?? 0,
          unsure: card.counts.unsure ?? 0,
          disagree: card.counts.disagree ?? 0,
          heart: card.counts.heart ?? 0,
        },
        ...(card.watcherCounts !== undefined
          ? {
              watcherCounts: {
                agree: card.watcherCounts.agree ?? 0,
                unsure: card.watcherCounts.unsure ?? 0,
                disagree: card.watcherCounts.disagree ?? 0,
                heart: card.watcherCounts.heart ?? 0,
              },
            }
          : {}),
        mine: card.answers[ownPeer] ?? null,
      }));
  })();
  const roleHolders = step === undefined ? [] : roleHoldersOf(state, step);
  const derivedSelection = step === undefined ? null : derivedSelectionOf(state, step);
  // A derived tally names people and counts; an agent on an agents-excluded step sees neither
  // the grid's values nor the holder the tally would expose.
  const hideSelectionFromAgent =
    agentBounded &&
    step !== undefined &&
    derivedSelection !== null &&
    visibilityOf(step.id, derivedSelection.artifact) === 'agents-excluded';
  const visibleRoleHolders = hideSelectionFromAgent ? [] : roleHolders;
  // Two boundaries, both view contracts (the room key is the trust boundary, ADR 0028):
  // a held value is its author's until a facilitator releases it, and an agent reads only
  // what the step shares with agents (plus its own values).
  // My group's members, for the role a client-hidden artifact is judged against.
  const ownGroup =
    span !== null
      ? viewerNode !== undefined
        ? { id: viewerNode.id, members: viewerNode.members }
        : undefined
      : state.groups.find((group) => group.members.includes(ownPeer));
  const myMembers = ownGroup?.members ?? [];
  // A group-visible step (`visibility: 'group'`) keeps its material to the group: a person
  // who is not facilitating sees a value only when its owner is them, one of their group's
  // members, or their group itself (group-scoped values). Facilitators oversee every group,
  // and what only a facilitator may write (`writer: 'facilitator'`, a pinned purpose) is
  // addressed to everyone, not group material.
  const canOversee = me?.capabilities.includes('facilitate') ?? false;
  // A watcher of an agent assembly (ADR 0073 §3) sits in no group and is there to read the
  // agents' work, so they read every group's open cards. Held values, and cards their author
  // kept back, stay sealed to them as to everyone. So does what an agent writes alone: it is its
  // author's until a later step shares it, and a watcher reads it then.
  const watching = me !== undefined && isWatcher(state, me) && !isGuestMember(me);
  const readsEveryGroup = watching && step?.grouping.kind !== 'solo';
  // The cards I wrote: a value attached to one of them (feedback on my station card, Shift &
  // Share) stays visible to me in every round, though its author may now sit elsewhere.
  const myCardIds = new Set(
    state.outputs
      .filter(
        (value) =>
          inEntry(value) &&
          value.owner === ownPeer &&
          value.noteId !== undefined &&
          value.deleted !== true,
      )
      .map((value) => value.noteId),
  );
  const outsideMyGroup = (value: Artifact): boolean =>
    !agentBounded &&
    !canOversee &&
    !readsEveryGroup &&
    value.stepId === step?.id &&
    !(value.attachedTo !== undefined && myCardIds.has(value.attachedTo)) &&
    value.owner !== ownPeer &&
    value.owner !== ownGroup?.id &&
    !myMembers.includes(value.owner) &&
    step?.artifacts.find((artifact) => artifact.id === value.artifactId)?.writer === undefined &&
    visibilityOf(value.stepId, value.artifactId) === 'group';
  // A card a carry filter left behind (`carryStatus`: the uncircled journal entry, the 15% card
  // not brought to the group) stays its author's: the step that filtered it never received
  // it, so no later step may show it to anyone else (facilitators oversee, as everywhere).
  const keptBack = (value: Artifact): boolean =>
    !canOversee &&
    value.noteId !== undefined &&
    value.owner !== ownPeer &&
    leftBehind().has(`${value.artifactId}\u0000${value.owner}\u0000${value.noteId}`);
  // A value hidden from the client (`hiddenFrom`) is not shown to the client of the running
  // step: the consultants' pad is shut until they turn back (catalog §2.4). `hiddenFrom:
  // 'role'` likewise keeps it from the step's role holders (the nominee steps aside for the
  // room's consent, ADR 0050).
  const visible = (value: Artifact): boolean =>
    // Agents never read a withheld card, even the placeholder (ADR 0064 §1).
    !(value.withheld !== undefined && meAgent) &&
    (value.held !== true || value.owner === ownPeer || value.withheld !== undefined) &&
    !outsideMyGroup(value) &&
    !keptBack(value) &&
    !(
      step !== undefined &&
      value.stepId === step.id &&
      ((step.artifacts.find((artifact) => artifact.id === value.artifactId)?.hiddenFrom ===
        'client' &&
        roleInGroup(step, myMembers, ownPeer, spotlight) === 'client') ||
        (step.artifacts.find((artifact) => artifact.id === value.artifactId)?.hiddenFrom ===
          'role' &&
          roleHolders.includes(ownPeer)))
    ) &&
    (!agentBounded ||
      visibilityOf(value.stepId, value.artifactId) === 'all' ||
      value.owner === ownPeer);
  // The entry a note card was first written in, from its unique id: the structure that
  // carried it in is named on the board's provenance chip when it is not the running one.
  const originEntries = new Map<string, number>();
  for (const value of state.outputs) {
    if (value.noteId === undefined || value.entry === undefined) continue;
    const key = `${value.owner}\u0000${value.noteId}`;
    const current = originEntries.get(key);
    if (current === undefined || value.entry < current) originEntries.set(key, value.entry);
  }
  const structureTitles = new Map(
    state.string.structures.map((candidate) => [candidate.id, candidate.title]),
  );
  const bornStructureOf = (value: Artifact): string | undefined => {
    if (value.noteId === undefined) return undefined;
    const origin = originEntries.get(`${value.owner}\u0000${value.noteId}`);
    if (origin === undefined || origin === entryIndex) return undefined;
    const originEntry = state.string.steps[origin];
    return originEntry === undefined ? undefined : structureTitles.get(originEntry.structureId);
  };
  // The cards a carry filter of the running structure (up to the running step) left behind:
  // the card existed before the filtering step and no copy up to here carries a status the
  // filter lets through (a card brought in during the filtering step is not left behind).
  let leftBehindCards: Set<string> | undefined;
  const leftBehind = (): Set<string> => {
    if (leftBehindCards !== undefined) return leftBehindCards;
    leftBehindCards = new Set();
    const steps = structure?.steps.slice(0, viewStepIndex + 1) ?? [];
    const order = new Map(steps.map((candidate, index) => [candidate.id, index]));
    for (const [index, filtering] of steps.entries()) {
      for (const declared of filtering.artifacts) {
        if (declared.carryStatus === undefined) continue;
        const before = new Map<string, { value: Artifact; at: number }>();
        const sharedAtFilter = new Set<string>();
        for (const value of state.outputs) {
          if (!inEntry(value)) continue;
          if (value.artifactId !== declared.id || value.noteId === undefined) continue;
          const at = order.get(value.stepId);
          if (at === undefined) continue;
          const key = `${value.artifactId}\u0000${value.owner}\u0000${value.noteId}`;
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
          if (!passed) leftBehindCards.add(key);
        }
      }
    }
    return leftBehindCards;
  };
  const spotlight =
    step === undefined
      ? undefined
      : spotlightOfStep(step, state.spotlights, state.stringIndex ?? 0);
  const nameOf = (peer: string): string =>
    state.roster.find((member) => member.peer === peer)?.name ?? peer;

  const cohort: CohortView | null =
    span === null
      ? null
      : projectCohort(state, { peer: ownPeer, span, structure, viewerNode, nameOf });
  const { groups, myGroup } = projectGroups(state, {
    step,
    span,
    viewerNode,
    ownGroup,
    overview,
    nameOf,
  });
  // A note's owner is a peer for participant-scoped artifacts and a group id for
  // group-scoped ones; the view resolves both to a display name.
  const nameOfOwner = (owner: string): string => ownerLabel(state, owner);

  // A note's owner is a peer for participant-scoped artifacts and a group id for
  // group-scoped ones; the view resolves both to a display name.
  const ownNotes = state.artifacts
    .filter(
      (artifact) =>
        artifact.owner === ownPeer &&
        artifact.scope === 'participant' &&
        artifact.noteId === undefined &&
        (step ? artifact.stepId === step.id : true),
    )
    .map((artifact) => artifact.text);
  // Every card this person wrote in the running structure, newest copy of each, in the
  // order the session produced them: the board that follows them across rungs.
  const structureStepIds = new Set(structure?.steps.map((candidate) => candidate.id) ?? []);
  const myCards = new Map<string, Artifact>();
  // The running step's copies last: a card carried in from another structure exists only
  // there, and a carried copy is the one this step's gestures act on.
  for (const value of [...state.outputs, ...state.artifacts]) {
    if (
      !inEntry(value) ||
      value.owner !== ownPeer ||
      value.noteId === undefined ||
      value.deleted === true ||
      !structureStepIds.has(value.stepId) ||
      !visible(value)
    ) {
      continue;
    }
    const key = `${value.artifactId}\u0000${value.noteId}`;
    const current = myCards.get(key);
    if (!current || value.updatedAt >= current.updatedAt) myCards.set(key, value);
  }
  const ownFlagOf = (value: Artifact | undefined): { readonly myFlag?: FlagNeed } => {
    if (value === undefined || value.noteId === undefined) return {};
    const own = (state.flags ?? []).find(
      (flag) =>
        flag.artifactId === value.artifactId &&
        flag.noteId === value.noteId &&
        flag.peer === ownPeer,
    );
    return own === undefined ? {} : { myFlag: own.need };
  };
  /** The reply a card in a stack answers, with its author: only while this viewer may read it. */
  const answersOf = (
    value: Artifact,
  ): { readonly answers?: { readonly noteId: string; readonly ownerName: string } } => {
    if (value.answers === undefined) return {};
    const target = state.artifacts.find(
      (candidate) =>
        candidate.artifactId === value.artifactId &&
        candidate.stepId === value.stepId &&
        candidate.noteId === value.answers &&
        candidate.deleted !== true,
    );
    if (target === undefined || !visible(target) || isWithheldPlaceholder(target, ownPeer)) {
      return {};
    }
    return { answers: { noteId: value.answers, ownerName: nameOfOwner(target.owner) } };
  };
  const cardView = (value: Artifact): NoteCardView => {
    const bornStructure = bornStructureOf(value);
    const ownFlag = ownFlagOf(value);
    return {
      artifactId: value.artifactId,
      noteId: value.noteId as string,
      owner: value.owner,
      ownerName: nameOfOwner(value.owner),
      text: value.text,
      stepId: value.stepId,
      bornStepId: value.bornStepId ?? value.stepId,
      ...(bornStructure !== undefined ? { bornStructure } : {}),
      held: value.held === true,
      // Fields shown under their own name, by their `view` rule (ADR 0085).
      ...viewFieldsOf(value),
      ...answersOf(value),
      ...(value.folded !== undefined
        ? {
            folded: value.folded.map((entry) => ({
              owner: entry.owner,
              ownerName: nameOfOwner(entry.owner),
              noteId: entry.noteId,
              text: entry.text,
            })),
          }
        : {}),
      ...(value.withheld !== undefined ? { withheld: withheldViewFor(state, value, ownPeer) } : {}),
      ...ownFlag,
      ...(isProtectedRecordCard(value) ? { canFlag: false as const } : {}),
      ...(value.reflection === true ? { reflection: true as const } : {}),
      ...(value.relayedBy !== undefined ? { relayedBy: nameOfOwner(value.relayedBy) } : {}),
    };
  };
  const myNotesBoard = [...myCards.values()].map(cardView);
  // 25/10 Crowdsourcing: a rating is a score for one card, not a harvest entry. The routing
  // hands each card to a stranger in a rating round; the countdown totals the released scores.
  const {
    ratingIds,
    myCard,
    myScore,
    routing: routingView,
    ratings,
    countdown,
    releasable,
  } = projectScores(state, { peer: ownPeer, step, structure, inEntry, nameOfOwner });
  const scoreIds = new Set(
    (step?.artifacts ?? [])
      .filter((artifact) => artifact.kind === 'score')
      .map((artifact) => artifact.id),
  );
  const harvest = state.artifacts
    .filter(
      (artifact) =>
        artifact.scope === 'participant' &&
        !ratingIds.has(artifact.artifactId) &&
        !scoreIds.has(artifact.artifactId) &&
        artifact.stepId === step?.id &&
        visible(artifact) &&
        !isWithheldPlaceholder(artifact, ownPeer),
    )
    .map((artifact) => ({
      name: nameOfOwner(artifact.owner),
      text: artifact.text,
      ...(artifact.source !== undefined ? { source: { ...artifact.source } } : {}),
    }));

  const remainingMs = remainingForClient(state.timer, hostOffset, now);
  const activeTurnRecord = state.turn ?? null;
  const activeTurn: TurnView | null =
    activeTurnRecord === null
      ? null
      : {
          id: activeTurnRecord.id,
          stringIndex: activeTurnRecord.stringIndex,
          structureId: activeTurnRecord.structureId,
          stepId: activeTurnRecord.stepId,
          order: [...activeTurnRecord.order],
          index: activeTurnRecord.index,
          direction: activeTurnRecord.direction,
          starter: activeTurnRecord.starter,
          ...(activeTurnRecord.seconds !== undefined ? { seconds: activeTurnRecord.seconds } : {}),
          remainingMs:
            activeTurnRecord.seconds !== undefined && activeTurnRecord.turnEndsAt !== undefined
              ? Math.max(0, activeTurnRecord.turnEndsAt - hostOffset - now)
              : null,
          noPass: activeTurnRecord.noPass,
          passes: [...activeTurnRecord.passes],
          startedAt: activeTurnRecord.startedAt,
        };
  const entry = state.stringIndex === null ? undefined : state.string.steps[state.stringIndex];
  const structureIndex = state.stringIndex ?? 0;
  const runStructure = entry
    ? state.string.structures.find((candidate) => candidate.id === entry.structureId)
    : undefined;
  const skipViews = (skips: readonly SkippedStep[]): SkippedStepView[] =>
    skips.map((skip) => {
      const skipped = runStructure?.steps[skip.stepIndex];
      return {
        stepId: skipped?.id ?? '',
        title: skipped?.title ?? '',
        people: skip.people,
        landedOn: runStructure?.steps[skip.landedOn]?.id ?? '',
        round: skip.round,
        stations: skip.stations,
        ...(skip.settled !== undefined ? { settled: true as const } : {}),
        ...(skipped !== undefined &&
        runStructure?.steps.some(
          (later, index) => index > skip.stepIndex && later.reworkLoop?.back === skipped.id,
        ) === true
          ? { onRequest: true as const }
          : {}),
      };
    });
  // A step the room came back to has run after all: it is no longer one it went past.
  const ranSince = (skip: SkippedStep): boolean =>
    (state.stepVisits ?? []).some(
      (visit) =>
        visit.stringIndex === structureIndex &&
        visit.structureId === runStructure?.id &&
        visit.stepId === runStructure.steps[skip.stepIndex]?.id,
    );
  const summaryContent = projectSummaryOutputs(state, {
    peer: ownPeer,
    meAgent: agentBounded,
    visibilityOf,
    nameOfOwner,
  });
  // The closing screen says what was decided, unless the structure it closes just said so.
  const decided = state.summary?.last === true ? projectDecided(state, ownPeer, nameOfOwner) : [];
  const decidedHere = summaryContent.artifacts.some(
    (card) =>
      card.headline === true && decided.some((decision) => decision.items[0] === card.items[0]),
  );
  const nextEntry = state.summary ? state.string.steps[state.summary.stringIndex + 1] : undefined;
  const summary = state.summary
    ? {
        title: state.summary.title,
        prompt: state.summary.prompt,
        structureId: state.summary.structureId,
        structureTitle:
          state.string.structures.find((candidate) => candidate.id === state.summary?.structureId)
            ?.title ?? state.summary.structureId,
        last: state.summary.last,
        next:
          nextEntry === undefined || state.summary.last
            ? null
            : {
                structureId: nextEntry.structureId,
                title:
                  state.string.structures.find(
                    (candidate) => candidate.id === nextEntry.structureId,
                  )?.title ?? nextEntry.structureId,
              },
        ...(decided.length > 0 && !decidedHere ? { decided } : {}),
        artifacts: summaryContent.artifacts,
        notes: summaryContent.notes,
        roomHasItems: summaryContent.roomHasItems,
        ...(state.proposals.some(
          (proposal) =>
            proposal.kind === 'agenda-expansion' &&
            proposal.entryIndex === state.summary?.stringIndex,
        )
          ? {
              nextBlocked:
                'The expansion proposal is open: consent to it or return to the topics first.',
            }
          : {}),
      }
    : null;
  // What this step collects, as this person sees it: the whole step's values when the step
  // is shared, otherwise their own (and their group's) values.
  const declared = step?.artifacts ?? [];
  const artifacts: ArtifactView[] = [];
  // The decide step's proposals that were not recorded, keyed by card (noteId), with why.
  const openByNote = new Map<string, OpenBecauseView>();
  let openFollowUps: FlowView['openFollowUps'];
  if (step?.recordDecisions !== undefined && structure !== undefined) {
    const decided = consentStateOf(state, structure, state.stringIndex ?? 0, step.recordDecisions);
    openFollowUps = openFollowUpsOf(state, new Set(decided.cards.map((card) => card.noteId)));
    for (const card of decided.cards) {
      const open = openBecauseOf(card, (count) => memberNoun(state, count));
      if (open !== undefined) openByNote.set(card.noteId, open);
    }
  }
  // The reasons given with the open consent answers, keyed by proposal card: shown on every
  // step of the round once the ballot is open, never while this step's consent ballot is held.
  const reasonsByNote = new Map<string, NonNullable<ArtifactView['consentReasons']>>();
  const heardByNote = new Map<string, NonNullable<ArtifactView['heard']>>();
  const ballotHeldHere = declared.some(
    (artifact) =>
      artifact.kind === 'choice' && artifact.consent === true && artifactHeldIn(state, artifact),
  );
  if (structure !== undefined) {
    const proposalIds = new Set(
      structure.steps.flatMap((plan) =>
        plan.artifacts.flatMap((artifact) =>
          artifact.kind === 'choice' && artifact.consent === true && artifact.of !== undefined
            ? [artifact.of]
            : [],
        ),
      ),
    );
    // Read on every step of the round, the sealed ballot's above all: it is what people weigh.
    if (step?.recordDecisions === undefined) {
      for (const proposals of declared) {
        if (!proposalIds.has(proposals.id)) continue;
        heardOn(
          state,
          structure,
          proposals.id,
          step?.id,
          ownPeer,
          agentBounded,
          nameOfOwner,
          heardByNote,
        );
      }
    }
    for (const proposals of ballotHeldHere ? [] : declared) {
      if (!proposalIds.has(proposals.id)) continue;
      const round = consentStateOf(state, structure, state.stringIndex ?? 0, proposals.id);
      for (const card of round.cards) {
        const given = Object.entries(card.reasons).map(([peer, reason]) => ({
          name: nameOfOwner(peer),
          option: card.objects.includes(peer) ? ('object' as const) : ('not-yet' as const),
          reason,
        }));
        if (given.length > 0) reasonsByNote.set(card.noteId, given);
      }
    }
  }
  const earlierVotes =
    step !== undefined && !declared.some((artifact) => artifact.kind === 'votes')
      ? earlierVotesOf(state, { entry: state.stringIndex ?? 0, stepId: step.id })
      : new Map<string, EarlierVote>();
  for (const artifact of declared) {
    if (artifact.kind === 'none' || artifact.kind === 'score') continue;
    const between = artifact.between ?? '';
    const liveEnds =
      artifact.kind === 'links'
        ? new Set(
            state.artifacts
              .filter(
                (value) =>
                  value.stepId === step?.id &&
                  value.artifactId === between &&
                  value.noteId !== undefined &&
                  value.deleted !== true,
              )
              .map((value) => value.noteId as string),
          )
        : undefined;
    const liveLink = (value: Artifact): boolean => {
      if (liveEnds === undefined) return true;
      try {
        return linkView(value.text).ends.every((end) => liveEnds.has(end));
      } catch {
        return false;
      }
    };
    const mine = state.artifacts
      .filter((value) => value.artifactId === artifact.id && value.stepId === step?.id)
      .filter(visible)
      .filter(liveLink);
    const shown = mine.length > 0 ? mine : [undefined];
    for (const value of shown) {
      const owner = value?.owner ?? (artifact.scope === 'group' ? '' : ownPeer);
      // A carried card is labelled by the step that declared it when it was born, not by the
      // step it currently sits in; another person's "My..." label loses its first person.
      const bornStepId = value !== undefined ? (value.bornStepId ?? value.stepId) : step?.id;
      const source = bornStepId
        ? structure?.steps
            .find((candidate) => candidate.id === bornStepId)
            ?.artifacts.find((candidate) => candidate.id === artifact.id)
        : undefined;
      const rawLabel = (source ?? artifact).label ?? artifact.id;
      const rest =
        owner === ownPeer
          ? ''
          : rawLabel.startsWith('My ')
            ? rawLabel.slice(3)
            : rawLabel.startsWith('Our ')
              ? rawLabel.slice(4)
              : '';
      const label = rest === '' ? rawLabel : `${rest[0]?.toUpperCase()}${rest.slice(1)}`;
      const helpers =
        artifact.kind === 'commitment' && step !== undefined
          ? helpersOf(state, step.id, artifact.id, owner)
          : undefined;
      const helperParts =
        helpers !== undefined && step !== undefined
          ? helperPartsOf(state, step.id, artifact.id, owner)
          : undefined;
      const bornStructure = value !== undefined ? bornStructureOf(value) : undefined;
      const placeholder = value !== undefined && isWithheldPlaceholder(value, ownPeer);
      const withheld = value !== undefined ? withheldViewFor(state, value, ownPeer) : undefined;
      const open =
        value?.noteId !== undefined && step?.recordDecisions === artifact.id
          ? openByNote.get(value.noteId)
          : undefined;
      const consentReasons =
        value?.noteId !== undefined && !placeholder ? reasonsByNote.get(value.noteId) : undefined;
      const heard =
        value?.noteId !== undefined && !placeholder ? heardByNote.get(value.noteId) : undefined;
      const earlierVote =
        artifact.readOnly === true && value?.noteId !== undefined && !placeholder
          ? earlierVotes.get(value.noteId)
          : undefined;
      artifacts.push({
        artifactId: artifact.id,
        kind: artifact.kind,
        scope: artifact.scope,
        // The definition's own wording ("My 15%"), falling back to the id for a plan that
        // declares no label.
        label,
        declarationLabel: rawLabel,
        held: value?.held === true,
        owner: placeholder ? '' : owner,
        text: placeholder ? '' : (value?.text ?? ''),
        entries: kindIsList(artifact.kind) ? (placeholder ? [] : listOf(value)) : [],
        ownerName:
          placeholder || owner === ''
            ? ''
            : value === undefined
              ? nameOfOwner(owner)
              : valueOwnerLabel(state, value),
        stepId: value?.stepId ?? step?.id ?? '',
        ...(value?.noteId !== undefined ? { noteId: value.noteId } : {}),
        ...(value !== undefined ? { bornStepId: value.bornStepId ?? value.stepId } : {}),
        ...(bornStructure !== undefined ? { bornStructure } : {}),
        // Fields shown under their own name, by their `view` rule (ADR 0085). A withheld
        // placeholder's value is already stripped by `visibleArtifact`.
        ...(value !== undefined && !placeholder ? answersOf(value) : {}),
        ...(value !== undefined ? viewFieldsOf(value) : {}),
        ...(artifact.zones !== undefined
          ? {
              zones: artifact.zones.map((zone) => ({
                id: zone.id,
                label: zone.label ?? zone.id,
                ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
                ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
              })),
            }
          : {}),
        ...(artifact.jar !== undefined ? { jar: artifact.jar } : {}),
        ...(artifact.step !== undefined ? { step: artifact.step } : {}),
        ...(artifact.maxPerEntry !== undefined ? { maxPerEntry: artifact.maxPerEntry } : {}),
        ...(artifact.perSlot === true ? { perSlot: true } : {}),
        ...(artifact.othersOnly === true ? { othersOnly: true } : {}),
        ...(artifact.ofZone !== undefined ? { ofZone: artifact.ofZone } : {}),
        ...(artifact.of !== undefined ? { of: artifact.of } : {}),
        ...(artifact.options !== undefined
          ? { options: artifact.options.map((option) => ({ ...option })) }
          : {}),
        ...(artifact.consent === true ? { consent: true as const } : {}),
        ...(artifact.prefix !== undefined ? { prefix: artifact.prefix } : {}),
        ...(artifact.slots !== undefined
          ? { slots: artifact.slots.map((slot) => ({ ...slot })) }
          : {}),
        ...(artifact.sentence !== undefined ? { sentence: artifact.sentence } : {}),
        ...(artifact.depth !== undefined ? { depth: artifact.depth } : {}),
        ...(artifact.held === true
          ? { reveal: resolvedRevealOf(artifact, state.assembly) }
          : artifact.reveal !== undefined
            ? { reveal: artifact.reveal }
            : {}),
        ...(artifact.due === true ? { due: true } : {}),
        ...(artifact.joinable === true ? { joinable: true } : {}),
        ...(artifact.attachTo !== undefined ? { attachTo: artifact.attachTo } : {}),
        ...(artifact.multiple === true ? { multiple: true } : {}),
        ...(value?.due !== undefined ? { dueDate: value.due } : {}),
        ...(helperParts !== undefined && Object.keys(helperParts).length > 0
          ? { helperParts: { ...helperParts } }
          : {}),
        ...(helpers !== undefined
          ? { helpers: [...helpers], joined: helpers.includes(ownPeer) }
          : {}),
        ...(value?.folded !== undefined && !placeholder
          ? {
              folded: value.folded.map((entry) => ({
                owner: entry.owner,
                ownerName: nameOfOwner(entry.owner),
                noteId: entry.noteId,
                text: entry.text,
              })),
            }
          : {}),
        ...(withheld !== undefined ? { withheld } : {}),
        ...(placeholder ? {} : ownFlagOf(value)),
        ...(value !== undefined && isProtectedRecordCard(value) ? { canFlag: false as const } : {}),
        ...(value?.reflection === true && !placeholder ? { reflection: true as const } : {}),
        ...(open !== undefined ? { openBecause: open } : {}),
        ...(consentReasons !== undefined ? { consentReasons } : {}),
        ...(heard !== undefined ? { heard } : {}),
        ...(earlierVote !== undefined ? { earlierVote } : {}),
        ...(artifact.topic === true ? { topic: true as const } : {}),
        ...(artifact.versioned === true ? { versioned: true } : {}),
        ...(artifact.review === true ? { reviewable: true } : {}),
        ...(artifact.driver === true ? { driverLine: true } : {}),
        ...(artifact.followUp !== undefined ? { followUpLine: artifact.followUp } : {}),
        ...(artifact.sources !== undefined ? { sources: artifact.sources } : {}),
        ...(artifact.rules !== undefined ? { rules: [...artifact.rules] } : {}),
        ...(artifact.roomRules === true ? { roomRules: true as const } : {}),
        ...(artifact.charter === true ? { charterProposals: true as const } : {}),
        ...(!placeholder && value?.relayedBy !== undefined
          ? { relayedBy: nameOfOwner(value.relayedBy) }
          : {}),
        ...(artifact.statuses !== undefined ? { statuses: [...artifact.statuses] } : {}),
        ...(artifact.carryStatus !== undefined ? { carryStatus: [...artifact.carryStatus] } : {}),
        ...(artifact.marker !== undefined ? { marker: artifact.marker } : {}),
        ...(artifact.writer !== undefined ? { writer: artifact.writer } : {}),
        ...(statementReadOnly(state, artifact) || artifact.readOnly === true
          ? { readOnly: true }
          : {}),
        ...(artifact.axes !== undefined ? { axes: [...artifact.axes] } : {}),
        ...(artifact.between !== undefined ? { between: artifact.between } : {}),
        ...(artifact.relations !== undefined ? { relations: [...artifact.relations] } : {}),
        ...(artifact.wholes !== undefined ? { wholes: artifact.wholes } : {}),
        ...(artifact.kind === 'links' && value !== undefined ? linkView(value.text) : {}),
        ...(artifact.kind === 'position' && value !== undefined
          ? { position: positionOfText(value.text) }
          : {}),
      });
    }
  }
  const votes = declared.find((artifact) => artifact.kind === 'votes');
  const votesStep = votes?.step ?? 1;
  // A held vote opens for everybody at once: until then the counts hold this person's own dots.
  const dots: DotCount[] = votes
    ? countDots(
        state.artifacts.filter(
          (value) =>
            value.artifactId === votes.id &&
            value.stepId === step?.id &&
            (value.held !== true || value.owner === ownPeer),
        ),
        votesStep,
      )
    : [];
  // The dots this person cast in the running step: their own votes value, read as targets.
  const myDots = (
    votes
      ? state.artifacts.filter(
          (value) =>
            value.artifactId === votes.id && value.stepId === step?.id && value.owner === ownPeer,
        )
      : []
  )
    .flatMap((value) => votesOf(value))
    .filter((dot) => dot.side === 'yes')
    .map((dot) => ({
      forOwner: dot.for,
      forId: dot.entry,
      ...(dot.note !== undefined ? { forNote: dot.note } : {}),
      points: votesStep,
    }));
  const primitiveContext: PrimitiveContext | null =
    step === undefined
      ? null
      : {
          state,
          step,
          ...(runStructure !== undefined ? { structure: runStructure } : {}),
          entryIndex: state.stringIndex ?? 0,
          ownPeerId: ownPeer,
          ownGroupId: ownGroup?.id,
          nameOfOwner,
          visible,
          agent: agentBounded,
          visibilityOf,
        };
  const placements = primitiveContext === null ? [] : placementViews(primitiveContext);
  const choices = primitiveContext === null ? [] : choiceViews(primitiveContext);
  const grids = primitiveContext === null ? [] : gridViews(primitiveContext);
  const scores = primitiveContext === null ? [] : scoreViews(primitiveContext);
  /** A step that only runs because a later one sent the room back to it. */
  const onRequest = (stepId: string): boolean => {
    const at = structure?.steps.findIndex((candidate) => candidate.id === stepId) ?? -1;
    return (
      structure?.steps[at]?.skipWhenSettled !== undefined &&
      structure.steps.some((later, index) => index > at && later.reworkLoop?.back === stepId)
    );
  };
  const changes = statementChanges(state);
  const revisit =
    (state.stepVisits ?? []).find(
      (visit) =>
        visit.stringIndex === structureIndex &&
        visit.structureId === structure?.id &&
        visit.stepId === step?.id,
    )?.count ?? 1;
  const writingAlone =
    watching && !canOversee && step?.grouping.kind === 'solo' && step.visibility === 'group'
      ? writingAloneOf(state, step.id)
      : undefined;
  const sealed = primitiveContext === null ? [] : sealedViews(primitiveContext);
  const slotTallyViews = primitiveContext === null ? [] : slotTallies(primitiveContext);
  const heldCounts = primitiveContext === null ? {} : heldCountsOf(primitiveContext);
  const boards = boardViews(state, nameOfOwner, { ownPeerId: ownPeer, agent: meAgent });
  const dueForReview = dueForReviewViews(state, { ownPeerId: ownPeer, agent: meAgent });
  const openCommitments = openCommitmentViews(state);
  const openSeats = step === undefined ? undefined : openSeatsView(state, step, ownPeer);
  const timer = step?.timer;
  const frameState = state.frame ?? null;
  const frameOpen = frameState !== null && frameState.status === 'open';
  const frameGateConfig =
    frameOpen && frameState.tempo === 'async' ? ({ silence: 'not-yet' } as const) : undefined;
  const gateConfig =
    span !== null
      ? viewerNode !== undefined && step?.tempo?.kind === 'cohort'
        ? step.tempo.gate
        : undefined
      : step?.tempo?.kind === 'async'
        ? step.tempo.gate
        : undefined;
  const gate: GateView | null = (() => {
    if (frameOpen && frameGateConfig !== undefined) {
      if (state.gate === null || state.gate.stepId !== FRAME_STEP_ID) return null;
      const eligiblePeers = gateEligible(state).map((member) => member.peer);
      const done = state.gate.done;
      const closed = state.gate.closed;
      return {
        open: closed === null,
        closedReason: closed?.reason ?? null,
        deadlineAt: state.gate.deadlineAt,
        remainingMs:
          state.gate.deadlineAt === null
            ? null
            : Math.max(0, state.gate.deadlineAt - hostOffset - now),
        quorum: null,
        done: {
          count: done.length,
          total: eligiblePeers.length,
          mine: done.includes(ownPeer),
        },
        whenAllDone: false,
        hand: false,
        silence: 'not-yet',
        abstained: state.gate.abstained.map(nameOf),
      };
    }
    if (overview || step === undefined || gateConfig === undefined) return null;
    let closed: { readonly at: number; readonly reason: GateCloseReason } | null;
    let deadlineAt: number | null;
    let done: readonly string[];
    let abstained: readonly string[];
    let eligiblePeers: readonly string[];
    let contributors: Set<string>;
    if (span !== null && viewerNode !== undefined) {
      if (viewerNode.gate.opened === null) return null;
      closed = viewerNode.gate.closed;
      deadlineAt = gateDeadlineAt(gateConfig, viewerNode.gate.opened);
      done = viewerNode.gate.done;
      abstained = viewerNode.gate.abstained;
      eligiblePeers = nodeEligiblePeers(state, viewerNode);
      contributors = nodeContributorsOf(state, step, viewerNode);
    } else {
      if (state.gate === null || state.gate.stepId !== step.id) return null;
      closed = state.gate.closed;
      deadlineAt = state.gate.deadlineAt;
      done = state.gate.done;
      abstained = state.gate.abstained;
      eligiblePeers = gateEligible(state).map((member) => member.peer);
      contributors = gateContributorsOf(state, step);
    }
    const have = eligiblePeers.filter((peer) => contributors.has(peer)).length;
    return {
      open: closed === null,
      closedReason: closed?.reason ?? null,
      deadlineAt,
      remainingMs: deadlineAt === null ? null : Math.max(0, deadlineAt - hostOffset - now),
      quorum:
        gateConfig.quorum === undefined
          ? null
          : { needed: gateQuorumNeeded(gateConfig.quorum, eligiblePeers.length), have },
      done: {
        count: done.length,
        total: eligiblePeers.length,
        mine: done.includes(ownPeer),
      },
      whenAllDone: gateConfig.whenAllDone === true,
      hand: gateConfig.hand === true,
      silence: gateConfig.silence,
      abstained: abstained.map(nameOf),
    };
  })();
  const tempo: 'sync' | 'async' =
    frameOpen && frameState.tempo === 'async'
      ? 'async'
      : span !== null || step?.tempo?.kind === 'async'
        ? 'async'
        : 'sync';
  const personalTimerMs =
    step?.tempo?.kind === 'async' ? (step.tempo.personalTimerMs ?? null) : null;
  const clusters = state.clusters
    .filter((entry) => step !== undefined && entry.stepId === step.id)
    .map((entry) => ({
      artifactId: entry.artifactId,
      clusters: entry.clusters.map((cluster) => ({
        label: cluster.label,
        members: cluster.members.map((member) => {
          const value = state.outputs.find(
            (candidate) =>
              inEntry(candidate) &&
              candidate.stepId === entry.stepId &&
              candidate.artifactId === member.artifactId &&
              candidate.owner === member.owner,
          );
          const placeholder = value?.withheld !== undefined && value.owner !== ownPeer;
          return {
            ownerName: placeholder ? '' : nameOfOwner(member.owner),
            text: placeholder ? '' : (value?.text ?? ''),
            ...(!placeholder && value?.source !== undefined ? { source: { ...value.source } } : {}),
          };
        }),
      })),
    }));
  const tags = state.tags
    .filter((entry) => step !== undefined && entry.stepId === step.id)
    .map((entry) => ({
      artifactId: entry.artifactId,
      owner: entry.owner,
      ownerName: nameOfOwner(entry.owner),
      tags: entry.tags,
    }));
  // The flags of an entry travel with the value they belong to: a value its reader may not
  // see takes its flags with it, so a held line's tags cannot leak before its release. The
  // flags span the structure's steps, so the values to match them against come from
  // `outputs` (every value the session produced), not from the current step's `artifacts`.
  // A note card's flags follow the card, not the step they were set in: a card written alone
  // and carried into the group shows its flags wherever a copy of it is visible.
  const visibleValues = new Set<string>();
  for (const value of [...state.outputs, ...state.artifacts]) {
    if (!inEntry(value) || !visible(value)) continue;
    visibleValues.add(`${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`);
    if (value.noteId !== undefined) {
      visibleValues.add(`card\u0000${value.artifactId}\u0000${value.owner}\u0000${value.noteId}`);
    }
  }
  const structureSteps = new Set(structure?.steps.map((candidate) => candidate.id) ?? []);
  const entryTags = state.entryTags
    .filter(
      (entry) =>
        structureSteps.has(entry.stepId) &&
        (visibleValues.has(`${entry.stepId}\u0000${entry.artifactId}\u0000${entry.owner}`) ||
          visibleValues.has(
            `card\u0000${entry.artifactId}\u0000${entry.owner}\u0000${entry.entry}`,
          )),
    )
    .map((entry) => ({
      stepId: entry.stepId,
      artifactId: entry.artifactId,
      owner: entry.owner,
      ownerName: nameOfOwner(entry.owner),
      entry: entry.entry,
      tags: [...entry.tags],
    }));
  const trail = (state.rotation?.seen ?? [])
    .filter(([first, second]) => first === ownPeer || second === ownPeer)
    .map(([first, second]) => (first === ownPeer ? second : first))
    .filter((partner, index, all) => all.indexOf(partner) === index)
    .map((partner) => ({ partner, partnerName: nameOf(partner) }));
  const priorRungs: Array<FlowView['priorRungs'][number]> = [];
  const earlier = structure?.steps.slice(0, viewStepIndex) ?? [];
  // A board's slots read an earlier artifact (the scenario matrix's axes are the cards an
  // earlier step dotted most): keep that step's votes, and every rung of the artifacts it
  // declares, since a carried card's text sits in the record at the step it was last written.
  const board =
    step?.surface?.board === undefined
      ? undefined
      : structure?.boards?.find((candidate) => candidate.id === step.surface?.board);
  const slotArtifacts = new Set(
    (board?.slots ?? []).flatMap((slot) => ('from' in slot ? [slot.from.artifact] : [])),
  );
  const slotIds = new Set(
    earlier
      .filter((prior) => prior.artifacts.some((artifact) => slotArtifacts.has(artifact.id)))
      .flatMap((prior) => prior.artifacts.map((artifact) => artifact.id)),
  );
  const stepOrder = new Map(earlier.map((candidate, index) => [candidate.id, index]));
  for (const [priorIndex, prior] of earlier.entries()) {
    for (const artifact of prior.artifacts) {
      if (artifact.kind === 'none' || artifact.kind === 'score') continue;
      // A surface names the artifact ids it stacks; a step that declares none shows every
      // artifact the earlier steps wrote.
      if (step?.surface?.drawingsFrom !== undefined) {
        if (!step.surface.drawingsFrom.includes(artifact.id)) continue;
      } else if (
        step?.surface?.artifacts &&
        !step.surface.artifacts.includes(artifact.id) &&
        !slotIds.has(artifact.id)
      ) {
        continue;
      }
      let values: Artifact[];
      if (artifact.kind === 'notes' && artifact.carry !== 'none') {
        // A carried board is every card the structure wrote under the id up to this rung (the
        // engine carries them; the record only holds a copy where a card was written or
        // edited), each at its newest copy as of the rung. A copy from an earlier step stands
        // for the one the rung's step carried: it passes that step's carry filter, and the
        // rung's own visibility decides who reads it.
        const cards = new Map<string, Artifact>();
        for (const value of state.outputs) {
          if (!inEntry(value)) continue;
          const at = stepOrder.get(value.stepId);
          if (value.artifactId !== artifact.id || value.noteId === undefined) continue;
          if (at === undefined || at > priorIndex) continue;
          const key = `${value.owner}\u0000${value.noteId}`;
          const held = cards.get(key);
          if (held === undefined || (stepOrder.get(held.stepId) ?? 0) <= at) {
            cards.set(key, value);
          }
        }
        values = [...cards.values()].flatMap((value) => {
          if (value.deleted === true) return [];
          if (value.stepId === prior.id) return visible(value) ? [value] : [];
          const status = value.status;
          if (
            artifact.carryStatus !== undefined &&
            (status === undefined || !artifact.carryStatus.includes(status))
          ) {
            return [];
          }
          if (status !== undefined && artifact.dropStatus?.includes(status) === true) return [];
          const carried = { ...value, stepId: prior.id };
          return visible(carried) ? [carried] : [];
        });
      } else {
        values = state.outputs.filter(
          (value) =>
            inEntry(value) &&
            value.stepId === prior.id &&
            value.artifactId === artifact.id &&
            value.deleted !== true &&
            visible(value),
        );
      }
      // The order the rung's step voted for its cards travels with them up the ladder.
      const priorVotes = prior.artifacts.find((candidate) => candidate.kind === 'votes');
      const priorDots =
        priorVotes === undefined
          ? []
          : countDots(
              state.outputs.filter(
                (value) =>
                  inEntry(value) &&
                  value.stepId === prior.id &&
                  value.artifactId === priorVotes.id &&
                  (value.held !== true || value.owner === ownPeer),
              ),
              priorVotes.step ?? 1,
            );
      const entries = values.flatMap((value) =>
        (kindIsList(artifact.kind) ? listOf(value) : [value.text])
          .filter((text) => text !== '')
          .map((text) => {
            const dots = priorDots.find(
              (count) =>
                count.forOwner === value.owner &&
                count.forId === artifact.id &&
                count.forNote === value.noteId,
            )?.dots;
            const placeholder = value.withheld !== undefined && value.owner !== ownPeer;
            return {
              owner: placeholder ? '' : value.owner,
              ownerName: placeholder ? '' : valueOwnerLabel(state, value),
              text,
              ...(value.noteId !== undefined ? { noteId: value.noteId } : {}),
              ...(dots !== undefined ? { dots } : {}),
              ...(value.status !== undefined ? { status: value.status } : {}),
              ...(value.source !== undefined ? { source: { ...value.source } } : {}),
              ...(value.zone !== undefined ? { zone: value.zone } : {}),
              ...(value.ink !== undefined ? { ink: value.ink } : {}),
              ...(value.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
              ...(value.outcome !== undefined ? { outcome: value.outcome } : {}),
              ...(value.timeBoxMinutes !== undefined
                ? { timeBoxMinutes: value.timeBoxMinutes }
                : {}),
              ...(value.broughtFrom !== undefined
                ? {
                    broughtFrom: {
                      ownerName: nameOfOwner(value.broughtFrom.owner),
                      stepId: value.broughtFrom.stepId,
                      artifactId: value.broughtFrom.artifactId,
                    },
                  }
                : {}),
            };
          }),
      );
      if (entries.length === 0) continue;
      priorRungs.push({
        stepId: prior.id,
        artifactId: artifact.id,
        label: artifact.label ?? artifact.id,
        entries,
      });
    }
  }
  const hold = advanceHold(state);
  const detour = detourOnAdvance(state);
  const warning = advanceWarning(state);
  const frameView: FrameView | null = (() => {
    if (frameState === null) return null;
    const tally = frameTallyOf(state);
    const answers = frameAnswerNames(state);
    const offer = lazyConsentOfferOf(state);
    const mine = frameState.answers.find((answer) => answer.peer === ownPeer)?.option ?? null;
    const eligible = iAmDeciding && tally.eligible.includes(ownPeer) && holds(me, 'contribute');
    const previous =
      frameState.previous === undefined
        ? null
        : {
            string: frameState.previous.string,
            lazyConsent: frameState.previous.lazyConsent ?? null,
          };
    const previousClauseKey =
      frameState.previous?.lazyConsent === undefined
        ? ''
        : `${frameState.previous.lazyConsent.text.trim().toLowerCase()}\u0000${(frameState.previous.lazyConsent.scope ?? '').trim().toLowerCase()}`;
    const currentClauseKey =
      frameState.lazyConsent === undefined
        ? ''
        : `${frameState.lazyConsent.text.trim().toLowerCase()}\u0000${(frameState.lazyConsent.scope ?? '').trim().toLowerCase()}`;
    const sameAsLastTime =
      previous !== null &&
      JSON.stringify(previous.string) === JSON.stringify(state.string) &&
      previousClauseKey === currentClauseKey;
    return {
      status: frameState.status,
      version: frameState.version,
      tempo: frameState.tempo,
      decisionRule: frameState.decisionRule,
      lazyConsent: frameState.lazyConsent ?? null,
      offer:
        offer === undefined
          ? null
          : { text: offer.text, ...(offer.by !== undefined ? { by: offer.by } : {}) },
      mine,
      canAnswer: frameState.status === 'open' && eligible,
      answers,
      tally: {
        eligible: tally.eligible.length,
        agree: tally.agree.length,
        notYet: tally.notYet.length,
        objects: tally.objects.length,
        noAnswer: tally.noAnswer.length,
      },
      previous,
      sameAsLastTime,
      agreedBy: frameState.agreedBy ?? [],
      charter: charterFields,
      adoptedCharter: frameState.adoptedCharter ?? [],
      members: state.roster.map((member) => ({
        peer: member.peer,
        name: member.name,
        agent: member.agent,
        // Participation (ADR 0073 §2): a person in an assembly is a watcher.
        watcher: isAssembly && member.agent !== true && member.kind !== 'guest',
        lastActiveAt: lastActiveAt.get(member.peer) ?? null,
      })),
    };
  })();
  const viewerIsAgent = state.roster.find((member) => member.peer === ownPeer)?.agent === true;
  return {
    started: state.current !== null || frameOpen,
    knockEpoch: state.knockEpoch ?? 0,
    assembly: state.assembly ?? null,
    stopped: state.stopped,
    stringPlan: state.string,
    run: state.run ?? 1,
    cadence: cadenceStatusOf(state),
    speakingOrder:
      step?.speakingOrder === undefined
        ? null
        : {
            ...(step.speakingOrder.noPass !== undefined
              ? { noPass: step.speakingOrder.noPass }
              : {}),
            ...(step.speakingOrder.seconds !== undefined
              ? { seconds: step.speakingOrder.seconds }
              : {}),
          },
    ...(step?.loop !== undefined && structure !== undefined
      ? {
          consentLoop: {
            max: step.loop.max ?? 3,
            passes: loopPassCountOf(state, structureIndex, structure.id, step.id),
          },
        }
      : {}),
    turn: activeTurn,
    stepId: step?.id ?? '',
    stepTitle: step?.title ?? '',
    question: entry?.invitation ?? state.string.invitation ?? structure?.invitation ?? '',
    // An agent assembly reads a step's written wording where the step has one (ADR 0073).
    prompt: (state.assembly === 'agents' ? step?.assemblyPrompt : undefined) ?? step?.prompt ?? '',
    ...(entry?.prompt !== undefined ? { entryPrompt: entry.prompt } : {}),
    stepIndex: viewStepIndex,
    stepCount: structure?.steps.length ?? 0,
    ...(revisit > 1 ? { revisit } : {}),
    structureId: structure?.id ?? '',
    structureTitle: structure?.title ?? '',
    structureIndex,
    structureCount: state.string.steps.length,
    round: runningRound(state),
    rounds: state.timer?.rounds ?? step?.rounds ?? 1,
    skippedSteps: skipViews(state.skipped.filter((skip) => !ranSince(skip))),
    nextSkips: skipViews(skippedOnAdvance(state)),
    ...(detour !== undefined ? { nextDetour: detour } : {}),
    ...(() => {
      const back = reworkOnAdvance(state);
      const target = back === undefined ? undefined : runStructure?.steps[back];
      return target === undefined ? {} : { nextLoop: { stepId: target.id, title: target.title } };
    })(),
    ...(hold === undefined ? {} : { nextHold: hold }),
    ...(warning === undefined ? {} : { nextWarning: warning }),
    ...(step ? { groupingKind: step.grouping.kind } : {}),
    roster: state.roster.map((member) => ({
      peer: member.peer,
      name: member.name,
      roles: rolesOf(member),
      agent: member.agent,
      capabilities: [...member.capabilities],
      ...(member.seat !== undefined ? { seat: member.seat } : {}),
      ...(member.key !== undefined && !viewerIsAgent ? { key: member.key } : {}),
      joinedAt: member.joinedAt,
      ...(member.invited === true ? { invited: true } : {}),
      ...(member.kind === 'guest' && member.guest !== undefined ? { guest: true } : {}),
      ...(isAssembly && member.agent !== true && member.kind !== 'guest'
        ? { watcher: true as const }
        : {}),
      ...(member.model !== undefined ? { model: member.model } : {}),
      ...(member.operator !== undefined ? { operator: member.operator } : {}),
    })),
    roomHost: state.roomHost,
    acting: state.acting?.peer ?? null,
    groups,
    myGroup: myGroup ?? null,
    role: step === undefined ? undefined : roleInGroup(step, myMembers, ownPeer, spotlight),
    clientOf: step === undefined ? undefined : clientOfGroup(step, myMembers),
    spotlights: state.spotlights
      .filter((spotlight) => spotlight.stringIndex === (state.stringIndex ?? 0))
      .map((spotlight) => ({
        round: spotlight.round,
        ...(spotlight.client !== undefined ? { client: spotlight.client } : {}),
        consultants: [...spotlight.consultants],
      })),
    roleHolders: visibleRoleHolders,
    ...(derivedSelection === null || hideSelectionFromAgent
      ? {}
      : {
          selection: {
            artifact: derivedSelection.artifact,
            column: derivedSelection.column,
            ...(derivedSelection.fallback !== undefined
              ? { fallback: derivedSelection.fallback }
              : {}),
            rule: SELECTION_RULE,
            counts: derivedSelection.counts.map((entry) => ({
              ...entry,
              name: nameOfOwner(entry.peer),
            })),
            tied: derivedSelection.tied,
            holder: derivedSelection.holder,
            holderName:
              derivedSelection.holder === null ? null : nameOfOwner(derivedSelection.holder),
            method: derivedSelection.method,
            ...(derivedSelection.lot !== undefined ? { lot: derivedSelection.lot } : {}),
          },
        }),
    myNotes: overview ? '' : ownNotes.join('\n\n'),
    myNotesBoard: overview ? [] : myNotesBoard,
    roomRules,
    charter,
    charterFields,
    ...(activeRepliesMode(state) !== undefined ? { replyMode: activeRepliesMode(state) } : {}),
    myCard: overview ? null : myCard,
    myScore: overview ? null : myScore,
    routing: overview ? null : routingView,
    ratings: overview ? [] : ratings,
    countdown: overview ? false : countdown,
    releasable: overview ? [] : releasable,
    structureSteps: (structure?.steps ?? []).map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      ...(onRequest(candidate.id) ? { onRequest: true as const } : {}),
      ...(ratedIdsOf(candidate).length > 0 ? { rated: ratedIdsOf(candidate) } : {}),
      ...(candidate.surface?.activeZone !== undefined
        ? { activeZone: candidate.surface.activeZone }
        : {}),
    })),
    harvest: overview ? [] : harvest,
    artifacts: overview ? [] : artifacts,
    heat: heatOf(state, now + hostOffset),
    promptAnswers,
    dots: overview ? [] : dots,
    myDots: overview ? [] : myDots,
    placements: overview ? [] : placements,
    choices: overview ? [] : choices,
    grids: overview ? [] : grids,
    scores: overview ? [] : scores,
    sealed: overview ? [] : sealed,
    ...(changes !== undefined && !overview ? { statementChanges: changes } : {}),
    ...(writingAlone !== undefined ? { writingAlone } : {}),
    slotTallies: overview ? [] : slotTallyViews,
    boards,
    dueForReview,
    openCommitments,
    ...(openFollowUps !== undefined ? { openFollowUps } : {}),
    ...(openSeats !== undefined ? { openSeats } : {}),
    timerPolicy: {
      pausable: timer?.pausable ?? true,
      extendable: timer?.extendable ?? true,
      skippable: timer?.skippable ?? true,
    },
    summary,
    timeLeft: formatRemaining(remainingMs),
    remainingMs,
    timeBox:
      entry?.timeBoxMinutes === undefined
        ? null
        : (() => {
            const hostNow = now + hostOffset;
            const boxRemaining =
              state.entryStartedAt === undefined
                ? entry.timeBoxMinutes * 60_000
                : Math.max(0, entry.timeBoxMinutes * 60_000 - (hostNow - state.entryStartedAt));
            return {
              minutes: entry.timeBoxMinutes,
              remainingMs: boxRemaining,
              overrun: state.entryStartedAt !== undefined && boxRemaining <= 0,
            };
          })(),
    topicDefaults:
      runStructure?.expands === undefined
        ? null
        : {
            defaultOutcome: runStructure.expands.defaultOutcome ?? 'explore',
            defaultMinutes: runStructure.expands.defaultMinutes ?? 5,
            ...(runStructure.expands.minMinutes !== undefined
              ? { minMinutes: { ...runStructure.expands.minMinutes } }
              : {}),
          },
    tempo,
    gate,
    cohort,
    personalTimerMs,
    timerRunning: state.timer?.endsAt !== undefined,
    timerPaused: state.timer !== null && state.timer.remainingMs !== undefined,
    canFacilitate: me?.capabilities.includes('facilitate') ?? false,
    canHost: me?.capabilities.includes('host:settings') ?? false,
    localSavingDisabled: state.settings.disableLocalSaving === true,
    refusal: refusal.reason,
    refusalDetail: refusal.detail ?? '',
    refusalId: refusal.id,
    refusedCommand: refusal.command,
    // Label (ADR 0073 §2): the peer's own agent flag stays a badge/identity fact.
    agent: meAgent,
    capabilities: me ? [...me.capabilities] : [],
    visibility: step?.visibility ?? 'group',
    frame: frameView,
    processChanges: activeProcessChangesOf(state).map((change) => {
      const tally = processChangeTallyOf(state, change);
      const answers = processChangeAnswerNames(state, change);
      const proposer = state.roster.find((member) => member.peer === change.by);
      const mine =
        [...change.answers].reverse().find((answer) => answer.peer === ownPeer)?.option ?? null;
      const mineMember = state.roster.find((member) => member.peer === ownPeer);
      const eligible =
        mineMember !== undefined &&
        isAssemblyMember(state, mineMember) &&
        tally.eligible.includes(ownPeer) &&
        holds(mineMember, 'contribute');
      const target = removalTargetOf(state, change);
      const needsHearing = removalChangeNeedsHearing(change);
      const hearingEndsAt = needsHearing ? removalHearingEndsAt(change) : undefined;
      const hostNow = now + hostOffset;
      const waitingForHearing =
        needsHearing &&
        change.response === undefined &&
        tally.status === 'agreed' &&
        hearingEndsAt !== undefined &&
        hostNow < hearingEndsAt
          ? { name: target?.name ?? 'the person concerned', until: hearingEndsAt }
          : undefined;
      return {
        id: change.id,
        kind: change.kind,
        by: change.by,
        byName: proposer?.name ?? 'someone',
        agent: proposer?.agent === true,
        label: processChangeLabel(state, change),
        cost: processChangeCost(change),
        ...(change.text !== undefined ? { text: change.text } : {}),
        ...(change.minutes !== undefined ? { minutes: change.minutes } : {}),
        ...(change.noteId !== undefined ? { noteId: change.noteId } : {}),
        ...(change.member !== undefined ? { member: change.member } : {}),
        ...(target !== undefined ? { memberName: target.name } : {}),
        ...(change.repair !== undefined ? { repair: change.repair } : {}),
        ...(change.review !== undefined ? { review: change.review } : {}),
        ...(change.key !== undefined ? { key: change.key } : {}),
        ...(change.response !== undefined ? { response: { ...change.response } } : {}),
        ...(hearingEndsAt !== undefined ? { hearingEndsAt } : {}),
        ...(waitingForHearing !== undefined ? { waitingForHearing } : {}),
        canRespond: change.member === ownPeer && needsHearing && iAmDeciding,
        ...(change.blocked !== undefined ? { blockedReason: change.blocked.detail } : {}),
        status: 'open' as const,
        answers,
        tally: {
          eligible: tally.eligible.length,
          agree: tally.agree.length,
          notYet: tally.notYet.length,
          objects: tally.objects.length,
          noAnswer: tally.noAnswer.length,
        },
        mine,
        canAnswer: eligible,
        canWithdraw: change.by === ownPeer,
      };
    }),
    proposals: (state.summary === null
      ? state.proposals
      : state.proposals.filter(
          (proposal) =>
            proposal.kind === 'agenda-expansion' &&
            proposal.entryIndex === state.summary?.stringIndex,
        )
    ).map((proposal) => {
      const consent =
        proposal.kind === 'agenda-expansion'
          ? expansionConsentOf(state, proposal, now + hostOffset)
          : undefined;
      const mine =
        proposal.kind === 'agenda-expansion'
          ? ([...(state.expansionAnswers ?? [])]
              .filter((answer) => answer.proposalId === proposal.id && answer.peer === ownPeer)
              .at(-1)?.option ?? null)
          : null;
      return {
        id: proposal.id,
        by: proposal.by,
        byName: proposal.kind === 'agenda-expansion' ? 'the expansion rule' : nameOf(proposal.by),
        title: proposal.kind === 'agenda-expansion' ? 'Expansion proposal' : proposal.string.title,
        agent: state.roster.find((member) => member.peer === proposal.by)?.agent === true,
        string: proposal.string,
        ...(proposal.kind !== undefined ? { kind: proposal.kind } : {}),
        ...(proposal.base !== undefined ? { base: proposal.base } : {}),
        ...(proposal.detail !== undefined ? { detail: proposal.detail } : {}),
        ...(proposal.entryIndex !== undefined ? { entryIndex: proposal.entryIndex } : {}),
        ...(consent !== undefined
          ? {
              consent: {
                status: consent.status,
                eligible: consent.eligible.length,
                agree: consent.agree.length,
                notYet: consent.notYet.length,
                objects: consent.objects.length,
                noAnswer: consent.noAnswer.length,
                mine,
              },
            }
          : {}),
      };
    }),
    clusters: overview ? [] : clusters,
    tags: overview ? [] : tags,
    ...(step?.surface && !overview
      ? {
          surface: {
            component: step.surface.component,
            ...(step.surface.artifacts ? { artifacts: [...step.surface.artifacts] } : {}),
            ...(step.surface.board !== undefined
              ? (() => {
                  const board = structure?.boards?.find(
                    (candidate) => candidate.id === step.surface?.board,
                  );
                  return board === undefined ? {} : { board: copyBoardPlan(board) };
                })()
              : {}),
            ...(step.surface.pages === true ? { pages: true as const } : {}),
            ...(step.surface.direction !== undefined ? { direction: step.surface.direction } : {}),
            ...(step.surface.highlight ? { highlight: [...step.surface.highlight] } : {}),
            ...(step.surface.drawingsFrom !== undefined
              ? { drawingsFrom: [...step.surface.drawingsFrom] }
              : {}),
            ...(step.surface.weaveFrom !== undefined ? { weaveFrom: step.surface.weaveFrom } : {}),
            ...(step.surface.activeZone !== undefined
              ? { activeZone: step.surface.activeZone }
              : {}),
            ...(step.surface.readOnly === true ? { readOnly: true } : {}),
          },
        }
      : {}),
    heldArtifacts: overview
      ? []
      : declared
          .filter(
            (artifact) =>
              artifact.held === true && resolvedRevealOf(artifact, state.assembly) === 'release',
          )
          .map((artifact) => artifact.id),
    heldCounts: overview ? {} : heldCounts,
    trail: overview ? [] : trail,
    priorRungs: overview ? [] : priorRungs,
    entryTags: overview ? [] : entryTags,
    activity: activityOf(state, log),
  };
}
