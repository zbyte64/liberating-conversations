/**
 * Walking the string: landing on runnable steps, advancing, and summing each structure up before the next.
 */
import { remapGroupOwners, stepIdsOf } from './artifacts.js';
import { closeAllCohortNodesEvents, spanLastStep, spanStartFor } from './cohort.js';
import { decisionEventsFor } from './decisions.js';
import { applyEvents, gateClosedEvents, gateOpenEvents } from './gates.js';
import { foldPositions, groupsForStep, seatStep, stationsHold, stationsOf } from './groups.js';
import { recordRound, rotationAtStart } from './rotation.js';
import {
  type CommandContext,
  currentStep,
  currentStructure,
  reject,
  structureOfPlan,
} from './shared.js';
import { entryStepDurationMs, runningTimer } from './timers.js';
import { carryArtifacts } from '../carry.js';
import {
  consentLoopTarget,
  consentStateOf,
  nothingLeftToSettle,
  reworkLoopTarget,
  unresolvedProposalIdsOf,
} from '../consent.js';
import { deriveExpansionProposal } from '../expansion.js';
import type {
  Artifact,
  ArtifactPlan,
  CarryOver,
  Command,
  CommandResult,
  Event,
  Group,
  LsStringPlan,
  SessionMember,
  SessionState,
  SkippedStep,
  StepPlan,
  StringEntry,
  StringProposal,
  StructurePlan,
  SummaryState,
} from '../model.js';
import { clientOfGroup, roleHoldersOf, spotlightOfStep } from '../roles.js';
import {
  artifactHeldIn,
  artifactRevealIn,
  assemblyStringIssue,
  isAssemblyMember,
} from '../assembly.js';
import type { AssemblyKind } from '../assembly.js';
import { BOARD_STEP_ID, isGuestMember, seatsOf } from '../state/index.js';

// ------------------------------------------------------------------ the string

/**
 * Start entry 0 after the room agrees its frame (ADR 0058): a `stepStarted` from `start`,
 * plus the gates/cohort span that opening the step produces.
 */
export function firstEntryEvents(state: SessionState, context: CommandContext): CommandResult {
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  if (!entry) return reject('invalid', 'the string has no structure');
  const structure = structureOfPlan(state, entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const landing = firstStep(entry, structure, state.roster, state.assembly);
  const stepIndex = landing.index;
  const step = structure.steps[stepIndex] as StepPlan;
  const rotation = rotationAtStart(step, state, index, structure.id, stepIndex);
  const seats = seatStep({
    state,
    step,
    stepIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: [],
    rotation,
  });
  const spanStart = spanStartFor(state, structure, index, stepIndex, [], context.now);
  const groups = spanStart?.groups ?? seats.groups;
  return {
    ok: true,
    events: [
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'start',
        skipped: landing.skipped,
        groups,
        artifacts: boardNotes(state),
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...starterCardEvents(state, entry, index, step, context),
      ...(spanStart ? spanStart.opens : gateOpenEvents(step, index, context.now)),
    ],
  };
}

/**
 * The note cards an entry opens with (ADR 0071 §3), posted by the state host as owned cards
 * on the opening step's declared notes artifact. Deterministic ids keep replay exact.
 */
export function starterCardEvents(
  state: SessionState,
  entry: StringEntry,
  entryIndex: number,
  step: StepPlan,
  context: CommandContext,
): Event[] {
  const cards = entry.starterCards ?? [];
  if (cards.length === 0) return [];
  const events: Event[] = [];
  for (const [index, card] of cards.entries()) {
    const declared = step.artifacts.find((artifact) => artifact.id === card.artifactId);
    if (declared === undefined || declared.kind !== 'notes') continue;
    const noteId = `starter-${entryIndex + 1}-${index + 1}`;
    if (state.outputs.some((artifact) => artifact.noteId === noteId)) continue;
    events.push({
      type: 'artifactPosted',
      artifact: {
        stepId: step.id,
        artifactId: declared.id,
        owner: state.stateHost,
        scope: declared.scope,
        text: card.text,
        noteId,
        ...(card.driver !== undefined ? { driver: card.driver } : {}),
        ...(card.review !== undefined ? { review: card.review, reviewBy: state.stateHost } : {}),
        ...(card.roomRule !== undefined ? { roomRule: card.roomRule } : {}),
        ...(card.charter !== undefined ? { charter: card.charter } : {}),
        ...(declared.versioned === true ? { version: 1 } : {}),
        updatedAt: context.now,
      },
    });
  }
  return events;
}

/** A string of one structure, built from the plan the caller supplied. */
export function stringFor(structure: StructurePlan): LsStringPlan {
  return {
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    invitation: structure.invitation,
    steps: [{ structureId: structure.id, run: 'full', carryOver: [] }],
    structures: [structure],
  };
}

/**
 * The first step an entry runs: step 0 (or the first step after it worth running for this
 * roster, see {@link runnableFrom}), or the last step for a `next-step` entry.
 */
export function firstStep(
  entry: StringEntry,
  structure: StructurePlan,
  roster: readonly SessionMember[],
  assembly?: AssemblyKind,
): Landing {
  return entry.run === 'next-step'
    ? { index: structure.steps.length - 1, skipped: [] }
    : runnableFrom(structure, 0, roster, [], 0, assembly);
}

/**
 * Whether `groups` seat every deciding member present together, in one group (ADR 0073 §2:
 * agents in an assembly, people otherwise; the others sit apart).
 */
export function wholeRoom(
  groups: readonly Group[],
  roster: readonly SessionMember[],
  assembly?: AssemblyKind,
): boolean {
  // Participation (ADR 0073 §2): "the whole room" is the deciding members.
  const members = roster
    .filter((member) => isAssemblyMember({ assembly }, member) && !isGuestMember(member))
    .map((member) => member.peer);
  if (members.length === 0) return false;
  // An `all` step seats the others with the members; only the members decide "the whole room".
  return groups.some((group) => members.every((peer) => group.members.includes(peer)));
}

/** Where a transition lands, and the widening steps it went past to get there. */
export interface Landing {
  readonly index: number;
  readonly skipped: readonly SkippedStep[];
}

/**
 * The first step from `index` on that is worth running for this roster. A widening step (the
 * definition marks it `skipWhenWhole`: the next step's conversation in smaller groups) whose
 * groups would seat the whole room together is skipped when the step after it seats the whole
 * room too: the conversation would be the same people twice. A room of two never gets a
 * "pairs" step and then an identical "all" step; it goes straight to the room step, which
 * carries the same artifacts (notes boards span the structure). Steps with roles, routing or
 * rounds are never skipped: their shape is the point. The exception is a rotating step (a
 * Troika round) that no group has a client for: a round nobody can play is skipped and named.
 * A stations round past the `seats` the walk holds is skipped the same way: there is no station
 * left to visit, and the round would seat the audience at nothing. A `skipWhenSettled` step is
 * skipped when `settled` says its artifact has nothing left to settle.
 */
function runnableFrom(
  structure: StructurePlan,
  index: number,
  roster: readonly SessionMember[],
  previous: readonly Group[],
  seats: number,
  assembly?: AssemblyKind,
  settled?: (artifactId: string) => boolean,
): Landing {
  const passed: { stepIndex: number; round?: number; stations?: number; settled?: string }[] = [];
  let at = index;
  let before = previous;
  while (at + 1 < structure.steps.length) {
    const step = structure.steps[at] as StepPlan;
    if (step.skipWhenSettled !== undefined && settled?.(step.skipWhenSettled) === true) {
      passed.push({ stepIndex: at, settled: step.skipWhenSettled });
      at += 1;
      continue;
    }
    const stationRound = step.grouping.kind === 'stations' ? step.grouping.round : undefined;
    if (stationRound !== undefined && stationRound > seats) {
      passed.push({ stepIndex: at, round: stationRound, stations: seats });
      at += 1;
      continue;
    }
    if (step.roles?.pick === 'rotate') {
      const groups = groupsForStep(
        step,
        roster,
        before,
        at,
        null,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        assembly,
      );
      if (!groups.some((group) => clientOfGroup(step, group.members) !== undefined)) {
        passed.push({ stepIndex: at, round: step.roles.round });
        before = groups;
        at += 1;
        continue;
      }
    }
    if (
      step.skipWhenWhole !== true ||
      step.rounds !== 1 ||
      step.roles !== undefined ||
      step.routing !== undefined
    ) {
      break;
    }
    const groups = groupsForStep(
      step,
      roster,
      before,
      at,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      assembly,
    );
    if (!wholeRoom(groups, roster, assembly)) break;
    const following = structure.steps[at + 1] as StepPlan;
    if (following.roles !== undefined || following.grouping.kind === 'stations') break;
    if (
      !wholeRoom(
        groupsForStep(
          following,
          roster,
          groups,
          at + 1,
          null,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          assembly,
        ),
        roster,
        assembly,
      )
    ) {
      break;
    }
    before = groups;
    passed.push({ stepIndex: at });
    at += 1;
  }
  // Participation (ADR 0073 §2): the skipped-step note counts the deciding members.
  const people = roster.filter(
    (member) => isAssemblyMember({ assembly }, member) && !isGuestMember(member),
  ).length;
  return {
    index: at,
    skipped: passed.map((skip) => ({ ...skip, people, landedOn: at })),
  };
}

/**
 * The proposals artifact of the consent loop pass the room is entering `nextIndex` on, or
 * undefined outside a pass. A pass runs from a loop's return step (questions or resolve) up to
 * the step that loops; it has begun once the loop returned there in this entry (`loopSeen`
 * now, or on an earlier visit of the return step).
 */
function loopPassProposals(
  state: SessionState,
  structure: StructurePlan,
  entryIndex: number,
  nextIndex: number,
  loopSeen: string | undefined,
  leaving: StepPlan,
): string | undefined {
  for (const [loopIndex, looping] of structure.steps.entries()) {
    const loop = looping.loop;
    if (loop?.while !== 'consent-unresolved' || nextIndex > loopIndex) continue;
    for (const returnId of [loop.questions, loop.resolve]) {
      if (returnId === undefined) continue;
      const returnIndex = structure.steps.findIndex((candidate) => candidate.id === returnId);
      if (returnIndex < 0 || returnIndex >= loopIndex || nextIndex < returnIndex) continue;
      const jumpingNow =
        loopSeen !== undefined && leaving.loop === loop && nextIndex === returnIndex;
      const returnedBefore = (state.stepVisits ?? []).some(
        (visit) =>
          visit.stringIndex === entryIndex &&
          visit.structureId === structure.id &&
          visit.stepId === returnId &&
          visit.loopSeen !== undefined,
      );
      if (jumpingNow || returnedBefore) return loop.proposals;
    }
  }
  return undefined;
}

/**
 * Where an advance out of the running step lands: `runnableFrom` from `following`, seating the
 * stations the running step holds, so a stations round past them is skipped.
 */
function landingFrom(state: SessionState, structure: StructurePlan, following: number): Landing {
  const step = currentStep(state);
  const next = structure.steps[following];
  // Once the setup step has ended, the walk's station list is its snapshot: a card created
  // after setup never seats anyone, so it cannot add a round either.
  const seats =
    step && next
      ? step.grouping.kind === 'stations' && state.stationWalk !== null
        ? state.stationWalk.stations.length
        : (stationsOf(state, next, step)?.length ?? 0)
      : 0;
  const entryIndex = state.stringIndex ?? 0;
  return runnableFrom(
    structure,
    following,
    state.roster,
    state.groups,
    seats,
    state.assembly,
    (artifactId) => nothingLeftToSettle(state, structure, entryIndex, artifactId),
  );
}

/** The round the running step is on (1-based), from the state that keeps it across the clock. */
export function runningRound(state: SessionState): number {
  // `skipTimer` ends the round's clock (the timer becomes null) without ending the round, so
  // the timer alone cannot say it: `stepRound` is the durable answer. A snapshot from before
  // it existed falls back to the rotation's count or the timer (a step without rounds is 1).
  if (state.stepRound !== undefined) return state.stepRound;
  return state.rotation?.round !== undefined ? state.rotation.round + 1 : (state.timer?.round ?? 1);
}

/**
 * The widening steps an advance would skip right now: those an `advanceStep` would go past to
 * reach the next step. Empty when the advance repeats the step (a round) or cannot advance.
 * A step skipped because nothing is left to settle is never previewed: whether it is skipped
 * can turn on answers still held in the running step, so it is named only once it happened.
 */
export function skippedOnAdvance(state: SessionState): readonly SkippedStep[] {
  if (state.cohorts) return [];
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || state.summary) return [];
  if (entry.run !== 'next-step' && runningRound(state) < step.rounds) return [];
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || following >= structure.steps.length) return [];
  return landingFrom(state, structure, following).skipped.filter(
    (skip) => skip.settled === undefined,
  );
}

/**
 * The earlier step an advance would return to under the running step's rework rule, or
 * undefined. Only the rework rule is previewed: its survey is never held, while a consent
 * loop turns on ballots held until the step ends.
 */
export function reworkOnAdvance(state: SessionState): number | undefined {
  if (state.cohorts || state.summary) return undefined;
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || entry.run === 'next-step') return undefined;
  if (runningRound(state) < step.rounds) return undefined;
  return reworkLoopTarget(state, structure, step, state.stringIndex ?? 0)?.index;
}

/**
 * The step an advance reaches by going past one with nothing left to settle (a rework before
 * anybody answered the fit check), named only when no sealed answer can change it: never while
 * the running step is collecting the answers that decide it. Undefined otherwise.
 */
export function detourOnAdvance(state: SessionState): string | undefined {
  const structure = currentStructure(state);
  const step = currentStep(state);
  const entry = state.string.steps[state.stringIndex ?? 0];
  if (!structure || !step || !entry || state.cohorts || state.summary) return undefined;
  if (entry.run === 'next-step' || runningRound(state) < step.rounds) return undefined;
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (following >= structure.steps.length) return undefined;
  const landing = landingFrom(state, structure, following);
  const settled = landing.skipped.flatMap((skip) => skip.settled ?? []);
  if (settled.length === 0) return undefined;
  const collecting = (id: string): boolean =>
    step.artifacts.some((artifact) => artifact.id === id) ||
    state.artifacts.some((value) => value.artifactId === id && value.held === true);
  return settled.some(collecting) ? undefined : structure.steps[landing.index]?.id;
}

/**
 * Why the advance the room would make next must wait: the stations step it lands on cannot seat
 * its stations yet (see {@link stationsHold}). Undefined when the advance goes ahead, or when it
 * is a round repeat or cannot advance at all.
 */
export function advanceHold(state: SessionState): string | undefined {
  if (state.cohorts) return undefined;
  const entry = state.string.steps[state.stringIndex ?? 0];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step || state.summary) return undefined;
  if (entry.run !== 'next-step' && runningRound(state) < step.rounds) return undefined;
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null && !seatRefusal.ok) return seatRefusal.detail;
  const following = (state.current?.stepIndex ?? 0) + 1;
  if (entry.run === 'next-step' || following >= structure.steps.length) return undefined;
  const next = structure.steps[following];
  return next === undefined ? undefined : stationsHold(state, structure, next, step);
}

/** Whether a non-empty live value for `artifactId` exists in the running string entry. */
function hasLiveSetup(state: SessionState, artifactId: string): boolean {
  const index = state.stringIndex ?? 0;
  const live = (value: Artifact): boolean =>
    value.artifactId === artifactId &&
    value.deleted !== true &&
    value.text.trim() !== '' &&
    (value.entry === undefined || value.entry === index);
  return state.artifacts.some(live) || state.outputs.some(live);
}

/** The label of a facilitator-written setup artifact, as a plain noun for a sentence. */
function setupNoun(artifact: ArtifactPlan): string {
  const label = (artifact.label ?? artifact.id).replace(/^the\s+/i, '');
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** Why the round's chosen client is missing, or undefined when it is set or not chosen. */
function missingClient(state: SessionState, step: StepPlan): string | undefined {
  if (step.roles?.pick !== 'chosen' || step.roles.round === 0) return undefined;
  const index = state.stringIndex ?? 0;
  const round = step.roles.round;
  const spotlight = state.spotlights.find(
    (entry) => entry.stringIndex === index && entry.round === round,
  );
  if (spotlight?.client !== undefined) return undefined;
  return round === 1
    ? 'No client chosen — participants are waiting.'
    : `No client chosen for round ${round} — participants are waiting.`;
}

/** The first facilitator-written card a step declares that has no live value yet. */
function missingFacilitatorSetup(state: SessionState, step: StepPlan): string | undefined {
  for (const artifact of step.artifacts) {
    // A frozen grid is a collection that may legitimately be empty (a change round with no
    // changes); it is never a facilitator card participants are waiting for.
    if (artifact.writer !== 'facilitator' || artifact.kind === 'none' || artifact.kind === 'grid') {
      continue;
    }
    // A read-only copy carried into this step cannot be written here; warn only about setup the
    // facilitator can still fix in the step being left.
    if (artifact.readOnly === true) continue;
    if (hasLiveSetup(state, artifact.id)) continue;
    return `No ${setupNoun(artifact)} set yet — participants are waiting.`;
  }
  return undefined;
}

/** The labels of a slotted notes artifact's slots that no live card fills yet. */
function missingSlotLabels(state: SessionState, declared: ArtifactPlan): string[] {
  const index = state.stringIndex ?? 0;
  const filled = new Set(
    [...state.artifacts, ...state.outputs]
      .filter(
        (value) =>
          value.artifactId === declared.id &&
          value.deleted !== true &&
          value.noteId !== undefined &&
          value.slot !== undefined &&
          value.text.trim() !== '' &&
          (value.entry === undefined || value.entry === index),
      )
      .map((value) => value.slot as string),
  );
  return (declared.slots ?? []).filter((slot) => !filled.has(slot.id)).map((slot) => slot.label);
}

/** Why a slotted statement is incomplete, or undefined when every slot has a card. */
function missingStatement(state: SessionState, step: StepPlan): string | undefined {
  for (const artifact of step.artifacts) {
    if (
      artifact.kind !== 'notes' ||
      (artifact.slots?.length ?? 0) === 0 ||
      artifact.sentence === undefined
    ) {
      continue;
    }
    const missing = missingSlotLabels(state, artifact);
    if (missing.length > 0) {
      return `The statement is missing ${missing.join(', ')} — participants are waiting.`;
    }
  }
  return undefined;
}

/**
 * A soft warning about setup the running step is missing or the advance out of it needs: a
 * chosen round's client, a facilitator-written card (worst result, purpose, question), or a
 * complete assembled statement. It checks only the step being left: a next step's own setup is
 * written once the room arrives there, so warning about it now would be inaccurate and would
 * ask for an extra confirm press for nothing. Unlike {@link advanceHold}, this never refuses
 * the advance: the console asks for a confirm on the first press so the facilitator can fix
 * the step or deliberately move on.
 */
export function advanceWarning(state: SessionState): string | undefined {
  if (state.cohorts) return undefined;
  const entry = state.string.steps[state.stringIndex ?? 0];
  const step = currentStep(state);
  if (!entry || !step || state.summary) return undefined;
  const votesHere = step.artifacts.some(
    (artifact) => artifact.kind === 'votes' && artifact.perSlot === true,
  );
  return (
    missingClient(state, step) ??
    missingFacilitatorSetup(state, step) ??
    (votesHere ? missingStatement(state, step) : undefined)
  );
}

/**
 * The live string-level side-board notes (ADR 0035 §5). They sit in `state.artifacts` beside
 * the current step's values and are never swept by a step transition or the summary.
 */
export function boardNotes(state: SessionState): Artifact[] {
  return state.artifacts.filter(
    (artifact) => artifact.stepId === BOARD_STEP_ID && artifact.deleted !== true,
  );
}

/**
 * The `released` events a step's end emits (ADR 0035 §3): one per held artifact that reveals
 * at step end (or a gate artifact on a sync step, where it behaves as step-end) and still
 * holds a value in the step being left.
 */
function stepEndReleases(
  state: SessionState,
  step: StepPlan,
): Array<Extract<Event, { readonly type: 'released' }>> {
  if (step.tempo?.kind === 'cohort') return [];
  const async = step.tempo?.kind === 'async';
  return step.artifacts
    .filter((artifact) => {
      // ADR 0073 §5: an assembly's choice steps default to held answers revealed at the gate.
      const reveal = artifactRevealIn(state, artifact);
      return (
        artifactHeldIn(state, artifact) && (reveal === 'step-end' || (reveal === 'gate' && !async))
      );
    })
    .filter((artifact) =>
      state.artifacts.some(
        (value) =>
          value.stepId === step.id && value.artifactId === artifact.id && value.held === true,
      ),
    )
    .map((artifact) => ({
      type: 'released' as const,
      stepId: step.id,
      artifactId: artifact.id,
    }));
}

/** The seatsClosed event for an open-seat step that is being left (ADR 0055). */
function seatEndEvents(state: SessionState, step: StepPlan): readonly Event[] {
  if (step.roles?.pick !== 'open') return [];
  const stringIndex = state.stringIndex ?? 0;
  return [
    {
      type: 'seatsClosed',
      stringIndex,
      stepId: step.id,
      seated: [...seatsOf(state, stringIndex, step.id)],
    },
  ];
}

/**
 * Why an open-seat step cannot be left: a later step in the same structure binds its seat to
 * this step with `roles.sameAs`, and nobody is seated here, so the bound seat would be
 * impossible to fill (ADR 0055). Returns null when the step may be left.
 */
export function sameAsSeatLeaveRefusal(state: SessionState, step: StepPlan): CommandResult | null {
  if (step.roles?.pick !== 'open') return null;
  const structure = currentStructure(state);
  if (structure === undefined) return null;
  const currentIndex = state.current?.stepIndex ?? -1;
  const boundLater = structure.steps.some(
    (candidate, index) =>
      index > currentIndex &&
      candidate.roles?.pick === 'open' &&
      candidate.roles.sameAs === step.id,
  );
  if (!boundLater) return null;
  if (roleHoldersOf(state, step).length > 0) return null;
  return reject(
    'invalid',
    `a later seat is reserved for whoever holds the ${step.id} seat when it ends; someone must take the seat before leaving this step`,
  );
}

/**
 * The normal transition out of the current step, without gate or stale-step checks.
 * `skipWholeStep` leaves the step itself: no next round and no consent-loop return, just the
 * following step (or a `not-last-step` answer the skip handler turns into finishing).
 */
export function transitionFromStep(
  state: SessionState,
  context: CommandContext,
  skipWholeStep = false,
): CommandResult {
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!state.current || !entry || !structure || !step) {
    return reject('invalid', 'the current step is gone');
  }
  const round = runningRound(state);
  if (!skipWholeStep && entry.run !== 'next-step' && round < step.rounds) {
    // The next round of the same step: nothing carried, and for a rotation the next turn of
    // the circle over the seats the step fixed at its start.
    const currentIndex = state.current.stepIndex;
    const current = state.rotation ?? null;
    const rotation =
      current && step.grouping.kind === 'rotatePairs'
        ? recordRound(current, state.groups)
        : current;
    const seats = seatStep({
      state,
      step,
      stepIndex: currentIndex,
      stringIndex: index,
      structureId: structure.id,
      previousGroups: state.groups,
      previousStep: step,
      rotation,
      spotlight: spotlightOfStep(step, state.spotlights, index),
    });
    return {
      ok: true,
      events: [
        {
          type: 'stepStarted',
          structureId: structure.id,
          stepIndex: currentIndex,
          stringIndex: index,
          from: 'round',
          skipped: [],
          groups: seats.groups,
          // A round is the same step again: its artifacts stay (with the same ids the step
          // declares, so a running list keeps growing) rather than starting over.
          artifacts: [
            ...carryArtifacts(
              step,
              state.artifacts,
              [],
              index,
              state.outputs,
              stepIdsOf(structure),
              true,
              remapGroupOwners(state.groups, seats.groups),
              structure.steps,
              state.assembly,
            ),
            ...boardNotes(state),
          ],
          timer: runningTimer(
            step,
            round + 1,
            context,
            entryStepDurationMs(entry, structure, step),
          ),
          rotation,
          roleRound: seats.roleRound,
          stationWalk: seats.stationWalk,
        },
        ...gateOpenEvents(step, index, context.now),
      ],
    };
  }
  const seatRefusal = sameAsSeatLeaveRefusal(state, step);
  if (seatRefusal !== null) return seatRefusal;
  const following = state.current.stepIndex + 1;
  const loopTarget =
    skipWholeStep || entry.run === 'next-step'
      ? undefined
      : (consentLoopTarget(state, structure, step, index) ??
        reworkLoopTarget(state, structure, step, index));
  if (
    loopTarget === undefined &&
    (entry.run === 'next-step' || following >= structure.steps.length)
  ) {
    return reject('not-last-step', 'the structure is finished; use finishStructure');
  }
  let nextIndex: number;
  let skipped: readonly SkippedStep[];
  let loopSeen: string | undefined;
  if (loopTarget !== undefined && loopTarget.index !== state.current.stepIndex) {
    // The published re-consent loop rule (ADR 0049): back to questions or resolve while any
    // proposal still needs the loop, never on a facilitator's judgement.
    // A rework rule returns the same way while its survey has a red or amber answer.
    nextIndex = loopTarget.index;
    skipped = [];
    loopSeen = loopTarget.seen;
  } else {
    const hold = stationsHold(state, structure, structure.steps[following] as StepPlan, step);
    if (hold !== undefined) return reject('stations-unseated', hold);
    const landing = landingFrom(state, structure, following);
    nextIndex = landing.index;
    skipped = landing.skipped;
  }
  const next = structure.steps[nextIndex] as StepPlan;
  const rotation = rotationAtStart(next, state, index, structure.id, nextIndex);
  // Leaving the step reveals the ballots that open at step end (ADR 0035 §3), before the
  // next step's own values are carried in.
  const releases = stepEndReleases(state, step);
  const closedSeats = seatEndEvents(state, step);
  // The step just finished supplies the units an `exact`/`merge` rule folds (a pair step's
  // pairs into foursomes); every other rule ignores them and works from the roster.
  const seats = seatStep({
    state,
    step: next,
    stepIndex: nextIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: state.groups,
    previousStep: step,
    rotation,
    positions: foldPositions(state, next, step),
    spotlight: spotlightOfStep(next, state.spotlights, index),
  });
  const spanStart = spanStartFor(state, structure, index, nextIndex, state.groups, context.now);
  const groups = spanStart?.groups ?? seats.groups;
  const carried = carryArtifacts(
    next,
    state.artifacts,
    [],
    index,
    state.outputs,
    stepIdsOf(structure),
    true,
    remapGroupOwners(state.groups, groups),
    structure.steps,
    state.assembly,
  );
  // Entering an `onlyUnresolved` step carries only the proposals that still need the loop.
  // A loop pass (from the jump back to questions or resolve up to the looping step) carries
  // every proposal not yet agreed or deferred: an agreed proposal stays agreed and is not
  // asked again on the pass, while one still waiting on an answer stays answerable.
  const passProposals = loopPassProposals(state, structure, index, nextIndex, loopSeen, step);
  const keepOnly: { readonly artifactId: string; readonly ids: ReadonlySet<string> } | undefined =
    next.loop?.onlyUnresolved === true
      ? {
          artifactId: next.loop.proposals,
          ids: unresolvedProposalIdsOf(state, structure, index, next.loop.proposals),
        }
      : passProposals !== undefined
        ? {
            artifactId: passProposals,
            ids: new Set(
              consentStateOf(state, structure, index, passProposals)
                .cards.filter((card) => card.status !== 'agreed' && card.status !== 'deferred')
                .map((card) => card.noteId),
            ),
          }
        : undefined;
  const filtered =
    keepOnly !== undefined
      ? carried.filter(
          (value) =>
            value.artifactId !== keepOnly.artifactId ||
            (value.noteId !== undefined && keepOnly.ids.has(value.noteId)),
        )
      : carried;
  const recorded =
    next.recordDecisions !== undefined && entry.run !== 'next-step'
      ? decisionEventsFor(state, structure, index, next.recordDecisions, next, context)
      : { ok: true as const, events: [] as readonly Event[] };
  return {
    ok: true,
    events: [
      ...releases,
      ...closedSeats,
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex: nextIndex,
        stringIndex: index,
        from: 'step',
        skipped,
        groups,
        artifacts: [...filtered, ...boardNotes(state)],
        timer: runningTimer(next, 1, context, entryStepDurationMs(entry, structure, next)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        ...(loopSeen !== undefined ? { loopSeen } : {}),
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...(spanStart ? spanStart.opens : gateOpenEvents(next, index, context.now)),
      ...(recorded.ok ? recorded.events : []),
    ],
  };
}

export function advanceStep(
  state: SessionState,
  command: Extract<Command, { type: 'advanceStep' }>,
  context: CommandContext,
): CommandResult {
  if (!state.current) {
    if (state.frame?.status === 'open') {
      return reject('invalid', 'the room has not agreed its frame yet');
    }
    return reject('no-session', 'the session has not started');
  }
  if (state.summary) return reject('invalid', 'the structure is finished; leave the summary first');
  const index = state.stringIndex ?? 0;
  const entry = state.string.steps[index];
  const structure = currentStructure(state);
  const step = currentStep(state);
  if (!entry || !structure || !step) return reject('invalid', 'the current step is gone');
  const round = runningRound(state);
  const seen = command.from;
  if (
    seen &&
    (seen.stringIndex !== index ||
      seen.structureId !== structure.id ||
      seen.stepIndex !== state.current.stepIndex ||
      seen.round !== round)
  ) {
    return reject('stale-step', 'the session has moved on; the step is not the one you saw');
  }
  if (state.cohorts) {
    const last = spanLastStep(state.cohorts);
    if (entry.run === 'next-step' || last + 1 >= structure.steps.length) {
      return reject('not-last-step', 'the structure is finished; use finishStructure');
    }
    return { ok: true, events: closeAllCohortNodesEvents(state, context, true) };
  }
  // An open gate closes by hand before the advance, in one command.
  const close =
    state.gate && state.gate.closed === null ? gateClosedEvents(state, 'hand', context) : [];
  const effective = close.length > 0 ? applyEvents(state, close, context.now) : state;
  const transition = transitionFromStep(effective, context);
  if (!transition.ok) return transition;
  return { ok: true, events: [...close, ...transition.events] };
}

/**
 * End the structure: the summary screen between it and the next entry appears. After the last
 * entry the string is finished, and the same event records the closing summary (the session's
 * own export belongs to Phase 5).
 */
export function finishStructure(
  state: SessionState,
  context: CommandContext = { now: state.updatedAt },
): CommandResult {
  if (!state.current) {
    if (state.frame?.status === 'open') {
      return reject('invalid', 'the room has not agreed its frame yet');
    }
    return reject('no-session', 'the session has not started');
  }
  if (state.summary) return reject('invalid', 'the summary is already showing');
  const index = state.stringIndex ?? 0;
  const structure = currentStructure(state);
  const step = currentStep(state);
  const next = state.string.steps[index + 1];
  const nextStructure = next ? structureOfPlan(state, next.structureId) : undefined;
  const written = structure?.summaryScreen ?? DEFAULT_SUMMARY;
  // After the last structure there is no next one to build on: the closing prompt says so.
  const prompt = next === undefined ? CLOSING_SUMMARY_PROMPT : written.prompt;
  const cohortEvents = state.cohorts ? closeAllCohortNodesEvents(state, context, false) : [];
  const finishing = cohortEvents.length > 0 ? applyEvents(state, cohortEvents, context.now) : state;
  // Finishing closes an open gate and leaves the running step, so its gate and step-end
  // ballots reveal here too (ADR 0035 §3).
  const gateClose =
    finishing.gate && finishing.gate.closed === null
      ? gateClosedEvents(finishing, 'hand', context)
      : [];
  const releases = step ? stepEndReleases(finishing, step) : [];
  const released = new Set(
    [...gateClose, ...releases]
      .filter(
        (event): event is Extract<Event, { readonly type: 'released' }> =>
          event.type === 'released',
      )
      .map((event) => `${event.stepId}\u0000${event.artifactId}`),
  );
  const summary: SummaryState = {
    stringIndex: index,
    structureId: structure?.id ?? state.current?.structureId ?? '',
    title: written.title,
    prompt: fillSummary(
      prompt,
      structure?.title ?? structure?.id ?? '',
      nextStructure?.title ?? 'the end of the string',
    ),
    artifacts: finishing.artifacts
      .filter((artifact) => artifact.stepId !== BOARD_STEP_ID)
      .map((artifact) => ({
        ...artifact,
        ...(released.has(`${artifact.stepId}\u0000${artifact.artifactId}`) && artifact.held === true
          ? { held: false }
          : {}),
      })),
    last: next === undefined,
  };
  const revealed = applyEvents(state, [...cohortEvents, ...gateClose, ...releases], context.now);
  // Finishing early still records the proposals that reached consent (ADR 0049): the
  // structure's declared recording step supplies the wording and target, mechanically.
  const recordStep = structure?.steps.find((candidate) => candidate.recordDecisions !== undefined);
  const recorded =
    structure !== undefined && recordStep?.recordDecisions !== undefined
      ? decisionEventsFor(
          revealed,
          structure,
          index,
          recordStep.recordDecisions,
          recordStep,
          context,
        )
      : { ok: true as const, events: [] as readonly Event[] };
  if (!recorded.ok) return reject(recorded.reason, recorded.detail);
  const events: Event[] = [
    ...cohortEvents,
    ...gateClose,
    ...releases,
    ...(step ? seatEndEvents(finishing, step) : []),
    ...recorded.events,
    { type: 'summarized', summary },
  ];
  const expansion =
    next === undefined
      ? null
      : deriveExpansionProposal(
          revealed,
          index,
          context.now,
          `prop-${state.seq + events.length + 1}`,
        );
  if (expansion !== null) events.push({ type: 'stringProposed', proposal: expansion });
  return { ok: true, events };
}

/** The expansion proposal open on the current summary (ADR 0053), if any. */
function pendingExpansion(state: SessionState): StringProposal | undefined {
  const summary = state.summary;
  if (summary === null) return undefined;
  return state.proposals.find(
    (proposal) =>
      proposal.kind === 'agenda-expansion' && proposal.entryIndex === summary.stringIndex,
  );
}

/** Carry on after a summary: the next entry starts, with the string's carry-overs applied. */
export function nextStructure(state: SessionState, context: CommandContext): CommandResult {
  if (!state.summary) return reject('invalid', 'there is no summary to leave');
  if (pendingExpansion(state) !== undefined) {
    return reject(
      'invalid',
      'the expansion proposal is open: consent to it or return to the topics first',
    );
  }
  const index = state.summary.stringIndex + 1;
  const entry = state.string.steps[index];
  if (!entry) return reject('invalid', 'the string has no structure after this one');
  const structure = structureOfPlan(state, entry.structureId);
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  const landing = firstStep(entry, structure, state.roster, state.assembly);
  const stepIndex = landing.index;
  const step = structure.steps[stepIndex] as StepPlan;
  const rotation = rotationAtStart(step, state, index, structure.id, stepIndex);
  const seats = seatStep({
    state,
    step,
    stepIndex,
    stringIndex: index,
    structureId: structure.id,
    previousGroups: [],
    rotation,
  });
  const spanStart = spanStartFor(state, structure, index, stepIndex, [], context.now);
  const groups = spanStart?.groups ?? seats.groups;
  return {
    ok: true,
    events: [
      {
        type: 'stepStarted',
        structureId: structure.id,
        stepIndex,
        stringIndex: index,
        from: 'next',
        skipped: landing.skipped,
        groups,
        artifacts: [
          ...carryArtifacts(
            step,
            state.artifacts,
            entry.carryOver,
            index,
            state.outputs,
            stepIdsOf(structure),
            false,
            remapGroupOwners(state.groups, groups),
            undefined,
            state.assembly,
          ),
          ...boardNotes(state),
        ],
        timer: runningTimer(step, 1, context, entryStepDurationMs(entry, structure, step)),
        rotation,
        roleRound: seats.roleRound,
        stationWalk: seats.stationWalk,
        ...(spanStart ? { cohorts: spanStart.span } : {}),
      },
      ...starterCardEvents(state, entry, index, step, context),
      ...(spanStart ? spanStart.opens : gateOpenEvents(step, index, context.now)),
    ],
  };
}

/**
 * Change the structure a summary screen leads into. Only the entry right after the summary
 * changes, plus the carry-overs of the entry after it (they were wired to the replaced
 * structure); the entries already run, and their record, stay exactly as they were.
 */
export function changeNext(
  state: SessionState,
  command: Extract<Command, { type: 'changeNext' }>,
): CommandResult {
  const summary = state.summary;
  if (!summary) return reject('invalid', 'the next structure changes on the summary screen');
  if (pendingExpansion(state) !== undefined) {
    return reject(
      'invalid',
      'the expansion proposal is open: consent to it or return to the topics first',
    );
  }
  const index = summary.stringIndex + 1;
  const replaced = state.string.steps[index];
  if (summary.last || !replaced) {
    return reject('invalid', 'the string has no structure after this one');
  }
  const { entry } = command;
  const carried = structureOfPlan(state, entry.structureId);
  const sent = command.structure;
  if (!carried && sent !== undefined && sent.id !== entry.structureId) {
    return reject('invalid', 'the structure plan names another structure than the entry');
  }
  const structure = carried ?? sent;
  if (!structure) return reject('unknown-structure', `no structure ${entry.structureId}`);
  if (structure.steps.length === 0) return reject('invalid', 'a structure needs one step');
  const assemblyIssue = assemblyStringIssue(state, [structure]);
  if (assemblyIssue !== undefined) return reject('assembly-excluded-step', assemblyIssue);
  const unknownTempo = Object.keys(entry.tempo ?? {}).find(
    (stepId) => !structure.steps.some((step) => step.id === stepId),
  );
  if (unknownTempo !== undefined) {
    return reject('invalid', `${structure.id} has no step ${unknownTempo}`);
  }
  const finished = structureOfPlan(state, summary.structureId);
  if (!carriesBetween(entry.carryOver, finished, structure)) {
    return reject('invalid', 'a carry-over names an artifact the structures do not declare');
  }
  const after = state.string.steps[index + 1];
  if (after === undefined && command.following !== undefined) {
    return reject('invalid', 'no structure follows the next one');
  }
  let following: readonly CarryOver[] | undefined;
  if (after !== undefined) {
    if (command.following === undefined) {
      following = after.carryOver.filter((carry) => declares(structure, carry.fromArtifact));
    } else if (
      carriesBetween(command.following, structure, structureOfPlan(state, after.structureId))
    ) {
      following = command.following;
    } else {
      return reject('invalid', 'a carry-over names an artifact the structures do not declare');
    }
  }
  const steps = state.string.steps.map((candidate, position) =>
    position === index
      ? entry
      : position === index + 1 && following !== undefined
        ? { ...candidate, carryOver: following }
        : candidate,
  );
  // The replaced structure's plan goes once no entry or expansion route names it; every other
  // plan stays, including route targets of a kept expansion rule (ADR 0053).
  const allStructures = [...state.string.structures, ...(carried ? [] : [structure])];
  const byId = new Map(allStructures.map((plan) => [plan.id, plan]));
  const needed = new Set(steps.map((step) => step.structureId));
  let added = true;
  while (added) {
    added = false;
    for (const id of [...needed]) {
      const plan = byId.get(id);
      if (plan?.expands === undefined) continue;
      for (const route of Object.values(plan.expands.routes)) {
        if (byId.has(route) && !needed.has(route)) {
          needed.add(route);
          added = true;
        }
      }
    }
  }
  const structures = allStructures.filter(
    (plan) => needed.has(plan.id) || plan.id !== replaced.structureId,
  );
  const written = finished?.summaryScreen ?? DEFAULT_SUMMARY;
  return {
    ok: true,
    events: [
      {
        type: 'nextChanged',
        stringIndex: index,
        string: { ...state.string, steps, structures },
        prompt: fillSummary(
          written.prompt,
          finished?.title ?? summary.structureId,
          structure.title,
        ),
      },
    ],
  };
}

/** True when `plan` declares an artifact with this id in any of its steps. */
function declares(plan: StructurePlan | undefined, artifactId: string): boolean {
  return (
    plan?.steps.some((step) => step.artifacts.some((artifact) => artifact.id === artifactId)) ??
    false
  );
}

/** True when every carry-over moves an artifact `from` declares into one `to` declares. */
function carriesBetween(
  carryOver: readonly CarryOver[],
  from: StructurePlan | undefined,
  to: StructurePlan | undefined,
): boolean {
  return carryOver.every(
    (carry) => declares(from, carry.fromArtifact) && declares(to, carry.toArtifact),
  );
}

/** The engine's default summary text, when a structure declares none. */
export const DEFAULT_SUMMARY = {
  title: 'Looking back, looking ahead',
  prompt: 'Before we move on: what came out of {structure} that {next} should build on?',
};

const CLOSING_SUMMARY_PROMPT =
  'Before we close: what came out of {structure} that should stay with everyone?';

/** Substitute `{structure}` and `{next}` in a summary prompt. */
export function fillSummary(prompt: string, structure: string, next: string): string {
  return prompt.split('{structure}').join(structure).split('{next}').join(next);
}
