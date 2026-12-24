/**
 * The room page's flow state: what the facilitator console, the participant view and the
 * shared All view render, kept independent of Svelte and of the browser.
 *
 * The store wraps an engine `FlowHost` (when this browser is the state host) or a `FlowPeer`
 * (everyone else) and exposes one observable object: the session state plus the derived
 * views. The transport is injected, so the same code is driven by a fake in
 * `apps/web/test/flow-session.test.ts` and by the sealed `app` channel in the page.
 *
 * The tests assert the views a person actually sees: the facilitator's step and timer
 * controls, "my group", "my notes", "time left", and the shared harvest — for every role,
 * before and after the session starts.
 */
import {
  COMMAND_CAPABILITY,
  FlowHost,
  FlowPeer,
  formatRemaining,
  gateDeadlineAt,
  gateEligible,
  holds,
  isCapability,
  positionOf,
  clientOfGroup,
  remainingForClient,
  advanceHold,
  advanceWarning,
  cadenceStatusOf,
  derivedSelectionOf,
  roleHoldersOf,
  roleInGroup,
  SELECTION_RULE,
  ratingOf,
  rolesOf,
  routedTo,
  routingOrder,
  runningRound,
  skippedOnAdvance,
  spotlightOfStep,
  statementReadOnly,
  votesOf,
  choicesOf,
  consentStateOf,
  expansionConsentOf,
  loopPassCountOf,
  activeProcessChangesOf,
  processChangeAnswerNames,
  processChangeCost,
  processChangeLabel,
  processChangeTallyOf,
  parseChoiceValue,
  proposalVersionOf,
  placementsOf,
  cellsOf,
  linesOf,
  chainGroups,
  helpersOf,
  isVisibleTo,
  ownerLabel,
  currentStep,
  currentStructure,
  type RoutedCard,
  type StepRole,
  type Artifact,
  type ArtifactPlan,
  type CadenceStatus,
  type CarryOver,
  type CohortNode,
  type Command,
  type DerivationMethod,
  type FlowTransport,
  type Gate,
  type GateCloseReason,
  type Ledger,
  type LsStringPlan,
  type NoteOrigin,
  type ProcessChangeKind,
  type ProcessChangeOption,
  type PromptAnswer,
  type ScoreValue,
  type SequencedEvent,
  type SessionState,
  type SkippedStep,
  type StepPlan,
  type StepRef,
  type SvgBoardPlan,
  type Tempo,
} from '@libcon/engine';
import {
  MAX_STRING_BOARD_BYTES,
  boardsBytes,
  defaultCarryOver,
  isCustomStructureId,
  lsStringSchema,
  migrateLegacyTempoOverrides,
  plansFor,
  resolveStructure,
  structurePlanSchema,
  type LsString,
  type StructureDefinition,
} from '@libcon/structures';

import { activityOf, type ActivityEntry } from './activity.js';
import {
  boardViews,
  dueForReviewViews,
  openCommitmentViews,
  choiceViews,
  gridViews,
  heldCountsOf,
  openSeatsView,
  placementViews,
  resolvedRevealOf,
  scoreViews,
  sealedViews,
  slotTallies,
  type BoardView,
  type ChoiceView,
  type DueReviewView,
  type OpenCommitmentView,
  type GridView,
  type OpenSeatsView,
  type PlacementView,
  type PrimitiveContext,
  type ScoreView,
  type SealedView,
  type SlotTally,
} from './flow-primitives.js';
import { rankCards, type RatedCard, type RatingView, type ReleasedScore } from './ratings.js';
import { assembleStatement, type StatementCardInput } from './statement.js';
import { verdictOf } from './verdict.js';

export type {
  BoardNoteView,
  BoardView,
  BoardZoneView,
  ChoiceCardView,
  ChoiceOptionTally,
  ChoiceView,
  ConsentOutcome,
  DueReviewView,
  GridCellAuthorView,
  GridColumnView,
  GridRowView,
  GridView,
  OpenCommitmentView,
  OpenSeatsView,
  PlacementCardView,
  PlacementEntry,
  PlacementSpread,
  PlacementView,
  ScoreItemView,
  ScoreSpreadView,
  ScoreView,
  SealedView,
  SlotTally,
} from './flow-primitives.js';

/** The rating artifacts a step declares (25/10 Crowdsourcing): a facilitator releases them. */
function ratedIdsOf(step: {
  readonly artifacts: readonly { readonly id: string; readonly kind: string }[];
}): string[] {
  return step.artifacts
    .filter((artifact) => artifact.kind === 'rating')
    .map((artifact) => artifact.id);
}

/** The topic flow bodies travel on. */
export const FLOW_TOPIC = 'flow';

/** The engine's transport contract, re-exported so a page can type a flow link without it. */
export type { FlowTransport };

/**
 * The structure the Phase 2 UI runs when nothing else is chosen: a string of one entry. A
 * facilitator can pass another string (the builder's, or a template's) to `startString`.
 */
export const DEFAULT_STRUCTURE = '1-2-4-all';

/**
 * The plan the engine runs for an LS string: the string's own text, its entries, and the
 * summary of every structure it names. The engine holds no library, so this is how a session
 * learns them — the app does the lookup, the engine stays structure-agnostic.
 *
 * Two builder fields are applied here rather than in the engine: an entry's `durationMs` is a
 * per-use scale of that structure's step durations (in tenths of a percent: 1000 is the
 * definition unchanged, 1500 is half again as long), and an entry's `prompt`/`invitation`
 * override the structure's own for this use.
 */
export function planForString(string: LsString): LsStringPlan {
  const migrated = migrateLegacyTempoOverrides(string);
  const plans = plansFor(migrated, (id) => resolveStructure(id, migrated));
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  for (const entry of migrated.steps) {
    const plan = byId.get(entry.structureId);
    if (!plan) continue;
    for (const stepId of Object.keys(entry.tempo ?? {})) {
      if (!plan.steps.some((step) => step.id === stepId)) {
        throw new Error(`unknown step ${stepId} in ${entry.structureId}`);
      }
    }
  }
  const structures = plans.map((plan) => {
    const entry = migrated.steps.find((step) => step.structureId === plan.id);
    const scale = entry?.durationMs ?? 1000;
    const overrides = entry?.tempo ?? {};
    const steps = plan.steps.map((step) => {
      const tempo = overrides[step.id] ?? step.tempo;
      const resolved = {
        ...step,
        durationMs: Math.max(5_000, Math.round((step.durationMs * scale) / 1000)),
        ...(tempo !== undefined ? { tempo: copyTempo(tempo) } : {}),
      };
      const hasConsent = resolved.artifacts.some(
        (artifact) => artifact.kind === 'choice' && artifact.consent === true,
      );
      if (
        hasConsent &&
        (resolved.tempo?.kind === 'async' || resolved.tempo?.kind === 'cohort') &&
        resolved.tempo.gate.silence !== 'not-yet'
      ) {
        throw new Error(
          `${plan.id} step ${step.id}: a consent choice step with async or cohort tempo must use gate silence not-yet`,
        );
      }
      return resolved;
    });
    return {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      ...(plan.promise !== undefined ? { promise: plan.promise } : {}),
      ...(plan.tips !== undefined ? { tips: [...plan.tips] } : {}),
      ...(plan.tends !== undefined ? { tends: [...plan.tends] } : {}),
      invitation: entry?.invitation ?? plan.invitation,
      attribution: plan.attribution,
      ...(plan.expands
        ? {
            expands: {
              ...plan.expands,
              routes: { ...plan.expands.routes },
              ...(plan.expands.minMinutes !== undefined
                ? { minMinutes: { ...plan.expands.minMinutes } }
                : {}),
            },
          }
        : {}),
      ...(plan.boards ? { boards: plan.boards.map((board) => copyBoardPlan(board)) } : {}),
      steps,
    };
  });
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    ...(string.cadence
      ? {
          cadence: {
            every: string.cadence.every,
            start: string.cadence.start,
            ...(string.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(string.boards
      ? {
          boards: string.boards.map((board) => ({
            ...board,
            ...(board.zones !== undefined
              ? { zones: board.zones.map((zone) => ({ ...zone })) }
              : {}),
          })),
        }
      : {}),
    steps: migrated.steps.map((step) => ({
      structureId: step.structureId,
      ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
      ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
      ...(step.timeBoxMinutes !== undefined ? { timeBoxMinutes: step.timeBoxMinutes } : {}),
      ...(step.tempo !== undefined
        ? {
            tempo: Object.fromEntries(
              Object.entries(step.tempo).map(([id, tempo]) => [id, copyTempo(tempo)]),
            ),
          }
        : {}),
      run: step.run,
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
    })),
    structures,
  };
}

/**
 * The `changeNext` command that makes `structureId` the structure a summary screen leads into,
 * wired the way the builder wires a string: the finished structure's harvest carries into it
 * when the library suggests a mapping, and the entry after it keeps the carry-overs the new
 * structure can still feed, or takes the library's suggestion when none survive. Undefined
 * when no summary with a structure after it is showing, or the library has no such structure.
 */
export function changeNextCommand(state: SessionState, structureId: string): Command | undefined {
  const summary = state.summary;
  if (!summary || summary.last) return undefined;
  const carried = state.string.structures.find((plan) => plan.id === structureId);
  if (!carried && resolveStructure(structureId) === undefined) return undefined;
  const structure = carried ?? planForStructure(structureId).structures[0];
  if (!structure) return undefined;
  const into = defaultCarryOver(summary.structureId, structureId);
  const after = state.string.steps[summary.stringIndex + 2];
  let following: CarryOver[] | undefined;
  if (after !== undefined) {
    following = after.carryOver.filter((carry) =>
      structure.steps.some((step) =>
        step.artifacts.some((artifact) => artifact.id === carry.fromArtifact),
      ),
    );
    const suggested = defaultCarryOver(structureId, after.structureId);
    if (following.length === 0 && suggested) following = [suggested];
  }
  return {
    type: 'changeNext',
    entry: { structureId, run: 'full', carryOver: into ? [into] : [] },
    ...(carried ? {} : { structure }),
    ...(following ? { following } : {}),
  };
}

/** A board plan with its own axis and slot objects, so a session shares nothing mutable. */
function copyBoardPlan(board: SvgBoardPlan): SvgBoardPlan {
  return {
    id: board.id,
    title: board.title,
    svg: board.svg,
    ...(board.axes ? { axes: board.axes.map((axis) => ({ ...axis })) } : {}),
    ...(board.slots
      ? {
          slots: board.slots.map((slot) =>
            'text' in slot ? { ...slot } : { id: slot.id, from: { ...slot.from } },
          ),
        }
      : {}),
  };
}

/** A tempo with its own gate and quorum objects, so a plan shares nothing with its string. */
function copyTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate: Gate = {
    ...(gate.deadline !== undefined ? { deadline: gate.deadline } : {}),
    ...(gate.afterMs !== undefined ? { afterMs: gate.afterMs } : {}),
    ...(gate.quorum !== undefined
      ? { quorum: typeof gate.quorum === 'object' ? { allBut: gate.quorum.allBut } : gate.quorum }
      : {}),
    ...(gate.whenAllDone !== undefined ? { whenAllDone: gate.whenAllDone } : {}),
    ...(gate.hand !== undefined ? { hand: gate.hand } : {}),
    silence: gate.silence ?? 'abstain',
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

/** The plan for running one structure on its own: a string of one full entry. */
export function planForStructure(id: string): LsStringPlan {
  const definition = resolveStructure(id);
  if (!definition) throw new Error(`no structure ${id}`);
  return planForString(
    lsStringSchema.parse({
      id,
      title: definition.title,
      summary: definition.summary,
      invitation: definition.invitation,
      steps: [{ structureId: id }],
    }),
  );
}

/** The library the app ships, exposed so the UI can list structures without importing twice. */
export { findStructure } from '@libcon/structures';

/** Key-order-independent JSON, so two equal plans compare equal. */
function stablePlanJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stablePlanJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stablePlanJson(record[key])}`).join(',')}}`;
}

/** The duration scale a library plan's step lengths encode, or undefined when none fits. */
function durationScaleOf(
  definition: StructureDefinition,
  steps: ReadonlyArray<{ readonly durationMs: number }>,
): number | undefined {
  if (definition.steps.length === 0 || definition.steps.length !== steps.length) return undefined;
  const candidates = new Set<number>([250, 1000, 3000]);
  for (const [index, step] of definition.steps.entries()) {
    const wanted = steps[index]?.durationMs;
    if (wanted === undefined) return undefined;
    if (wanted === 5_000) {
      const floor = Math.floor((5_000 * 1_000) / step.durationMs);
      for (const scale of [250, floor, floor - 1, floor + 1]) {
        if (scale > 0) candidates.add(scale);
      }
    } else {
      const approximate = Math.round((wanted * 1_000) / step.durationMs);
      for (const delta of [-2, -1, 0, 1, 2]) candidates.add(approximate + delta);
    }
  }
  const matches = (scale: number): boolean =>
    definition.steps.every(
      (step, index) =>
        Math.max(5_000, Math.round((step.durationMs * scale) / 1_000)) === steps[index]?.durationMs,
    );
  for (const scale of candidates) {
    if (scale >= 250 && scale <= 3_600_000 && matches(scale)) return scale;
  }
  return undefined;
}

/** Check one plan: schema-valid, and a library id must match the library up to overrides. */
function checkStructurePlan(
  input: unknown,
  string?: LsStringPlan,
  entry?: LsStringPlan['steps'][number],
): string | undefined {
  const parsed = structurePlanSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return `invalid structure plan: ${where}${issue?.message ?? 'malformed'}`;
  }
  const plan = parsed.data;
  const planBytes = boardsBytes(plan.boards ?? []);
  if (planBytes > MAX_STRING_BOARD_BYTES) {
    return `the plan's boards total ${planBytes} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`;
  }
  const definition = resolveStructure(plan.id);
  if (definition === undefined) {
    if (!isCustomStructureId(plan.id)) return `no structure ${plan.id}`;
    return undefined;
  }
  const used = entry ?? string?.steps.find((step) => step.structureId === plan.id);
  const scale = durationScaleOf(definition, plan.steps);
  if (scale === undefined) {
    return `the plan for ${plan.id} does not match the library structure`;
  }
  const synthetic: LsString = {
    id: 'plan-check',
    title: definition.title,
    summary: definition.summary,
    invitation: definition.invitation,
    steps: [
      {
        structureId: plan.id,
        ...(used?.invitation !== undefined ? { invitation: used.invitation } : {}),
        ...(used?.prompt !== undefined ? { prompt: used.prompt } : {}),
        ...(used?.tempo !== undefined ? { tempo: used.tempo } : {}),
        durationMs: scale,
        run: used?.run ?? 'full',
        carryOver: used?.carryOver.map((carry) => ({ ...carry })) ?? [],
      },
    ],
  };
  let expected: unknown;
  try {
    expected = planForString(synthetic).structures.find((candidate) => candidate.id === plan.id);
  } catch (error) {
    return `the plan for ${plan.id} could not be built: ${(error as Error).message}`;
  }
  if (expected === undefined) return `the library has no plan for ${plan.id}`;
  const expectedParsed = structurePlanSchema.safeParse(expected);
  if (!expectedParsed.success) {
    return `the library plan for ${plan.id} is invalid`;
  }
  if (stablePlanJson(plan) !== stablePlanJson(expectedParsed.data)) {
    return `the plan for ${plan.id} differs from the library structure`;
  }
  return undefined;
}

/** The whole-string board budget (ADR 0040 §8), or undefined when the string fits. */
function boardBudgetIssue(
  structures: readonly {
    readonly id: string;
    readonly boards?: readonly { readonly svg: string }[];
  }[],
): string | undefined {
  const unique = new Map(structures.map((structure) => [structure.id, structure]));
  const total = boardsBytes([...unique.values()].flatMap((structure) => structure.boards ?? []));
  return total > MAX_STRING_BOARD_BYTES
    ? `the string's boards total ${total} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`
    : undefined;
}

/** Validate every plan a command carries (`start`, `proposeString`, `changeNext`). */
export function checkCommandPlans(state: SessionState, command: Command): string | undefined {
  if (command.type === 'start') {
    if (command.string === undefined) return undefined;
    for (const structure of command.string.structures) {
      const issue = checkStructurePlan(structure, command.string);
      if (issue !== undefined) return issue;
    }
    return boardBudgetIssue(command.string.structures);
  }
  if (command.type === 'proposeString') {
    for (const structure of command.string.structures) {
      const issue = checkStructurePlan(structure, command.string);
      if (issue !== undefined) return issue;
    }
    return boardBudgetIssue(command.string.structures);
  }
  if (command.type === 'changeNext') {
    const issue =
      command.structure === undefined
        ? undefined
        : checkStructurePlan(command.structure, undefined, command.entry);
    if (issue !== undefined) return issue;
    const structures = new Map(
      state.string.structures.map((structure) => [structure.id, structure]),
    );
    if (command.structure !== undefined) structures.set(command.structure.id, command.structure);
    return boardBudgetIssue([...structures.values()]);
  }
  if (command.type === 'proposeProcessChange' && command.kind === 'next-structure') {
    const issue =
      command.structure === undefined
        ? undefined
        : checkStructurePlan(command.structure, undefined, command.entry);
    if (issue !== undefined) return issue;
    const structures = new Map(
      state.string.structures.map((structure) => [structure.id, structure]),
    );
    if (command.structure !== undefined) structures.set(command.structure.id, command.structure);
    return boardBudgetIssue([...structures.values()]);
  }
  return undefined;
}

/** How this browser participates in the session. */
export type FlowRole = 'state-host' | 'participant';

/** One person shown in the session. */
export interface RosterView {
  readonly peer: string;
  readonly name: string;
  readonly roles: readonly string[];
  /** True for an agent peer (the badge, and the exclusion rules that follow it). */
  readonly agent: boolean;
  /** The scopes this member holds, as the roster control lists them. */
  readonly capabilities: readonly string[];
  /**
   * The stable seat hash the room keeps across a rejoin (the proof a returning browser claims);
   * absent for a member admitted without a seat.
   */
  readonly seat?: string;
  /** Admission order, kept across a rejoin: the first six people take the first six inks. */
  readonly joinedAt?: number;
  /** True while a personally invited member has not opened their link yet. */
  readonly invited?: boolean;
  /** True for a guest respondent (ADR 0047): outside the room, never counted as a member. */
  readonly guest?: true;
}

/** One group of the current step, by name. */
export interface GroupView {
  readonly id: string;
  readonly names: readonly string[];
  /** The peer ids behind those names, so a surface can say "I am with this person". */
  readonly members: readonly string[];
  /** The group's client this step (a roles step): the peer whose turn it is, if any. */
  readonly client?: string | undefined;
}

/** A round's spotlight (`roles.pick: 'chosen'`): client and consultants by peer id (names: roster). */
export interface SpotlightView {
  readonly round: number;
  /** Absent until the facilitator (or the round's client) names one. */
  readonly client?: string | undefined;
  readonly consultants: readonly string[];
}

/** The active speaking-order round, as the room shows it (ADR 0052). */
export interface TurnView {
  readonly id: number;
  readonly stringIndex: number;
  readonly structureId: string;
  readonly stepId: string;
  /** Human members in speaking order (direction applied), by peer id. */
  readonly order: readonly string[];
  readonly index: number;
  readonly direction: 1 | -1;
  readonly starter: string;
  /** Per-speaker seconds, when this round is timed. */
  readonly seconds?: number;
  /** Client-local milliseconds left on the current speaker's timer, or null without one. */
  readonly remainingMs: number | null;
  readonly noPass: boolean;
  readonly passes: readonly string[];
  readonly startedAt: number;
}

/** A step's declared speaking-round hint (ADR 0052). */
export interface StepSpeakingOrderView {
  readonly noPass?: boolean;
  readonly seconds?: number;
}

/** A widening step the structure went past, as the room sees it. */
export interface SkippedStepView {
  readonly stepId: string;
  readonly title: string;
  /** How many people the step would have seated together (who make the whole room). */
  readonly people: number;
  /** The step the room landed on instead. */
  readonly landedOn: string;
  /** Set when the step was a rotating round no group had a client for: the round's number. */
  readonly round?: number;
  /** Set when the step was a stations round past the stations the walk seats: how many it seats. */
  readonly stations?: number;
}

/** A note in the shared harvest. */
export interface HarvestEntry {
  readonly name: string;
  readonly text: string;
}

/** One note card as a board renders it: identity, author, place and provenance. */
export interface NoteCardView {
  readonly artifactId: string;
  readonly noteId: string;
  readonly owner: string;
  readonly ownerName: string;
  readonly text: string;
  /** The step this copy sits in (the current rung for a carried card). */
  readonly stepId: string;
  /** The step the card was born in; the provenance mark reads it. */
  readonly bornStepId: string;
  /** The structure the card was born in when a carry brought it from an earlier entry. */
  readonly bornStructure?: string;
  readonly pos?: { readonly x: number; readonly y: number };
  /** The zone the card sits in (ADR 0040 §7), an id its notes artifact declares. */
  readonly zone?: string;
  readonly held: boolean;
  /** The card (noteId) of the step's `attachTo` artifact this note hangs on; absent otherwise. */
  readonly attachedTo?: string;
  /** The slot (id) a slotted card fills (ADR 0035 §8); absent on other cards. */
  readonly slot?: string;
  /** The status the card carries (`markNote`); absent when unmarked. */
  readonly status?: string;
  /** The peer who set the status. */
  readonly statusBy?: string;
  /** The reason given with the status, 1 to 140 characters. */
  readonly reason?: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
  readonly replyTo?: string;
  /** A proposal card's review date (`YYYY-MM-DD`, ADR 0049). */
  readonly review?: string;
  /** The peer who set `review` (ADR 0051). */
  readonly reviewBy?: string;
  /** A proposal card's driver line (ADR 0049). */
  readonly driver?: string;
  /** A group-consented rule this card states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A proposal card's version (ADR 0049). */
  readonly version?: number;
  /** The version the proposer confirmed (ADR 0049). */
  readonly confirmedVersion?: number;
  /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
  readonly outcome?: 'report' | 'explore' | 'decide';
  /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
  readonly timeBoxMinutes?: number;
  /**
   * The relayer's display name when this value was written on its author's behalf
   * (`relayFor`); absent when its owner wrote it. The owner stays the author.
   */
  readonly relayedBy?: string;
}

/** One value a step collects, as the view shows it. */
export interface ArtifactView {
  /** The declaration in the current step: `notes`, `list`, `votes`, `commitment`. */
  readonly artifactId: string;
  readonly kind: string;
  readonly scope: 'participant' | 'group';
  /** The label the structure gives it ("My 15%", "What we saw"), or the id when it has none. */
  readonly label: string;
  /** The declaration's own label, before the first-person/third-person adjustment. */
  readonly declarationLabel: string;
  /** True while this value is held: written by its author, not yet released to the room. */
  readonly held: boolean;
  /** The id to send back with `postNote`/`vote`: the same declaration id. */
  readonly owner: string;
  /** A person's or group's value: text for a note, entries for a list, dots for votes. */
  readonly text: string;
  readonly entries: readonly string[];
  /** The writer's display name (a person, or "Group g1-1"). */
  readonly ownerName: string;
  /** The step this value sits in (the current rung for a carried card). */
  readonly stepId: string;
  /** The card's stable identity (`notes` values); the board animates and edits by it. */
  readonly noteId?: string;
  /** The step the card was born in (provenance); absent means born where it sits. */
  readonly bornStepId?: string;
  /** The structure the card was born in when a carry brought it from an earlier entry. */
  readonly bornStructure?: string;
  /** Where the card sits on its board, fractions 0–1; absent means flow order. */
  readonly pos?: { readonly x: number; readonly y: number };
  /** The zone the card sits in (ADR 0040 §7), an id its notes artifact declares. */
  readonly zone?: string;
  /** The zones the notes artifact declares (ADR 0040 §6): id, label, prompt and optional capacity. */
  readonly zones?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prompt?: string;
    readonly capacity?: number;
  }[];
  /** A votes declaration's dot allocation (the plan's jar); absent for other kinds. */
  readonly jar?: number;
  /** The artifact this notes artifact's cards hang on (the declaration's `attachTo`). */
  readonly attachTo?: string;
  /** The card (noteId) of `attachTo` this value hangs on; absent when it hangs on nothing. */
  readonly attachedTo?: string;
  /** The status the card carries (`markNote`); absent when unmarked. */
  readonly status?: string;
  /** The peer who set the status. */
  readonly statusBy?: string;
  /** The reason given with the status, 1 to 140 characters. */
  readonly reason?: string;
  /** The ink the author chose for this card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
  readonly replyTo?: string;
  /** A proposal card's review date (`YYYY-MM-DD`, ADR 0049). */
  readonly review?: string;
  /** The peer who set `review` (ADR 0051). */
  readonly reviewBy?: string;
  /** A proposal card's driver line (ADR 0049). */
  readonly driver?: string;
  /** A group-consented rule this card states (`lazy-consent`, ADR 0049). */
  readonly rule?: 'lazy-consent';
  /** A proposal card's version (ADR 0049). */
  readonly version?: number;
  /** The version the proposer confirmed (ADR 0049). */
  readonly confirmedVersion?: number;
  /** Declaration flags for proposal cards (ADR 0049). */
  readonly versioned?: boolean;
  readonly reviewable?: boolean;
  readonly driverLine?: boolean;
  readonly rules?: readonly string[];
  /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
  readonly outcome?: 'report' | 'explore' | 'decide';
  /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
  readonly timeBoxMinutes?: number;
  /** Topic cards (ADR 0053): authors may set an outcome and a time box on their cards. */
  readonly topic?: true;
  /**
   * The relayer's display name when this value was written on its author's behalf
   * (`relayFor`); absent when its owner wrote it. The owner stays the author.
   */
  readonly relayedBy?: string;
  /** Who may write this artifact: only the facilitator, or only the step's role holders. */
  readonly writer?: 'facilitator' | 'role';
  /** True when the artifact is settled and read-only for everyone (a voted statement, §8). */
  readonly readOnly?: boolean;
  /** The statuses a card of this artifact may carry (the declaration's `statuses`). */
  readonly statuses?: readonly string[];
  /** The statuses a card must carry to travel into this step (the declaration's `carryStatus`). */
  readonly carryStatus?: readonly string[];
  /** Who may mark a card: its author, or its group (the declaration's `marker`). */
  readonly marker?: 'author' | 'group';
  /** A position artifact's axes, in declaration order. */
  readonly axes?: readonly string[];
  /** This person's place on each axis, 0–1; absent until they have placed themself. */
  readonly position?: Readonly<Record<string, number>>;
  /** A links artifact's notes artifact (the declaration's `between`). */
  readonly between?: string;
  /** A links artifact's relations, in declaration order. */
  readonly relations?: readonly string[];
  /** A link card's two ends (noteIds of `between`); absent on other kinds. */
  readonly ends?: readonly [string, string];
  /** A link card's relation; absent on other kinds. */
  readonly relation?: string;
  /** `choice` / `placement`: the target notes artifact of this step (ADR 0035 §2, §12). */
  readonly of?: string;
  /** `choice`: the options a card may take, in declaration order. */
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  /** `choice`: the options are the fixed per-card consent set (ADR 0035 §7). */
  readonly consent?: true;
  /** `notes`: the sentence-composer starter shown before the cursor (ADR 0035 §8). */
  readonly prefix?: string;
  /** `notes`: the columns a slotted card fills (ADR 0035 §8). */
  readonly slots?: readonly {
    readonly id: string;
    readonly label: string;
    readonly prefix?: string;
  }[];
  /** `notes`: the assembled sentence template with `{slotId}` placeholders. */
  readonly sentence?: string;
  /** A self-attaching chain's maximum length, the root counting as 1 (ADR 0035 §4). */
  readonly depth?: number;
  /** `votes`: the points one dot is worth (ADR 0035 §12); absent means 1. */
  readonly step?: number;
  /** `votes`: the points allowed on one entry (ADR 0035 §12). */
  readonly maxPerEntry?: number;
  /** `votes`: the allocation applies to each slot separately (ADR 0035 §8). */
  readonly perSlot?: boolean;
  /** When a held artifact's values open (ADR 0035 §3), resolved for the declaration. */
  readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
  /** A commitment that asks for a by-when date (ADR 0035 §11). */
  readonly due?: boolean;
  /** A commitment others may join as helpers (ADR 0035 §11). */
  readonly joinable?: boolean;
  /** A card's own slot on a slotted notes artifact (ADR 0035 §8). */
  readonly slot?: string;
  /** A notes artifact takes many cards per person (`multiple: true`); absent: one answer. */
  readonly multiple?: boolean;
  /** A commitment's by-when date, when the writer gave one (ADR 0035 §11). */
  readonly dueDate?: string;
  /** A commitment's helpers, by peer id (ADR 0035 §11). */
  readonly helpers?: readonly string[];
  /** True when this person is one of the commitment's helpers. */
  readonly joined?: boolean;
}

/** A dot count on one entry in a voting step; `forNote` names one card of a notes target. */
export interface DotCount {
  readonly forOwner: string;
  readonly forId: string;
  readonly forNote?: string;
  readonly dots: number;
  /** What those dots are worth at the artifact's `step` (dots × step, ADR 0035 §12). */
  readonly points: number;
  /** Who placed the dots (each voter once, in the order they first voted): a claim's names. */
  readonly voters: readonly string[];
}

/** A timer button the step allows (the structure's own policy, enforced by the engine). */
export interface TimerPolicyView {
  readonly pausable: boolean;
  readonly extendable: boolean;
  readonly skippable: boolean;
}

/** One node of a cohort span, as the view lists it (counts only, never content). */
export interface CohortNodeView {
  readonly id: string;
  readonly stepId: string;
  readonly stepTitle: string;
  /** Display names of the node's members. */
  readonly members: readonly string[];
  readonly state: 'waiting' | 'open' | 'closed';
  /** How many members have contributed a live value in this node's step. */
  readonly contributed: number;
  /** How many members have marked themself done with the node's gate. */
  readonly done: number;
}

/** The cohort span as one viewer sees it: their node, what they wait for, every node. */
export interface CohortView {
  readonly myNode: string | null;
  /** Names of people in my next node's other, not-yet-closed inputs (empty unless waiting). */
  readonly waitingFor: readonly string[];
  readonly nodes: readonly CohortNodeView[];
}

/** The current async step's gate, as the view shows it (ADR 0036). */
export interface GateView {
  readonly open: boolean;
  readonly closedReason: GateCloseReason | null;
  /** The deadline on the host clock; clients convert it with the host offset like timers. */
  readonly deadlineAt: number | null;
  readonly remainingMs: number | null;
  readonly quorum: { readonly needed: number; readonly have: number } | null;
  readonly done: { readonly count: number; readonly total: number; readonly mine: boolean };
  readonly whenAllDone: boolean;
  readonly hand: boolean;
  readonly silence: 'abstain' | 'not-yet';
  /** Display names of members who wrote nothing when the gate closed with `abstain`. */
  readonly abstained: readonly string[];
}

/** One card of the summary screen: a structure output and its lines in plain words. */
export interface SummaryArtifactView {
  readonly label: string;
  readonly ownerName: string;
  readonly items: readonly string[];
  /** The card's author (peer id); absent for a group- or room-owned card. */
  readonly owner?: string;
  /** The ink the author chose for the card (0–5); absent means their own roster ink. */
  readonly ink?: number;
  /** The note card's identity, when this summary card is a note card (or a card-based vote). */
  readonly noteId?: string;
  /** The noteId of the summary card this one stacks under; absent on a root. */
  readonly replyTo?: string;
  /** A short meta line (e.g. "4 dots", "Agreed"); absent when the item line carries it. */
  readonly badge?: string;
  /** True for the viewer's own unshared cards: shown to them, marked "Only you see this". */
  readonly onlyYou?: boolean;
}

/** The summary screen between two structures. */
export interface SummaryView {
  readonly title: string;
  readonly prompt: string;
  /** The structure that just finished, by id and title. */
  readonly structureId: string;
  readonly structureTitle: string;
  readonly last: boolean;
  /** The structure the summary leads into, which a facilitator may still change; null when last. */
  readonly next: { readonly structureId: string; readonly title: string } | null;
  /** Why the summary's Next is blocked (an open agenda expansion), when it is. */
  readonly nextBlocked?: string;
  /** The structure's curated harvest outputs, named for the screen, in plain words. */
  readonly artifacts: readonly SummaryArtifactView[];
  /**
   * The raw personal notes behind those outputs, when the structure has any. The screen keeps
   * them behind a disclosure; when there is no curated output, they are promoted into
   * `artifacts` so a structure that only wrote notes never reads "nothing was written down".
   */
  readonly notes: readonly SummaryArtifactView[];
  /** True when anyone in the room wrote something in this structure, even if this viewer sees none. */
  readonly roomHasItems: boolean;
}

/** One person's count in a derived role's tally. */
export interface SelectionEntryView {
  readonly peer: string;
  readonly name: string;
  readonly count: number;
  readonly selfNominee: boolean;
}

/** A derived role's published rule, tally, tie handling and holder (`roles.pick: 'derived'`). */
export interface SelectionView {
  readonly artifact: string;
  readonly column: string;
  readonly fallback?: { readonly artifact: string; readonly column: string };
  /** The published rule, in one sentence. */
  readonly rule: string;
  readonly counts: readonly SelectionEntryView[];
  readonly tied: readonly string[];
  readonly holder: string | null;
  readonly holderName: string | null;
  readonly method: DerivationMethod;
  readonly lot?: { readonly candidates: readonly string[]; readonly index: number };
}

/** One open process change as the room sees it (ADR 0054). */
export interface ProcessChangeView {
  readonly id: string;
  readonly kind: ProcessChangeKind;
  readonly by: string;
  readonly byName: string;
  readonly agent: boolean;
  readonly label: string;
  readonly cost: string;
  readonly text?: string;
  readonly minutes?: number;
  /** Why the room's agreement could not apply yet; the change stays open. */
  readonly blockedReason?: string;
  readonly status: 'open';
  /** Recorded answers so far, by option, as names (no hidden ballots). */
  readonly answers: {
    readonly agree: readonly string[];
    readonly notYet: readonly string[];
    readonly objects: readonly string[];
    readonly noAnswer: readonly string[];
  };
  readonly tally: {
    readonly eligible: number;
    readonly agree: number;
    readonly notYet: number;
    readonly objects: number;
    readonly noAnswer: number;
  };
  readonly mine: ProcessChangeOption | null;
  readonly canAnswer: boolean;
  readonly canWithdraw: boolean;
}

/** What the page binds to. */
export interface FlowView {
  /** True once the state host has started the structure. */
  readonly started: boolean;
  /** True once the whole string is over (the closing summary is up). */
  readonly stopped: boolean;
  /** The current run of the string, 1-based (ADR 0048). */
  readonly run: number;
  /** The string's cadence and current run status, or null when the string has no cadence. */
  readonly cadence: CadenceStatus | null;
  /** The current step's declared speaking round, shown pre-armed; null when none (ADR 0052). */
  readonly speakingOrder: StepSpeakingOrderView | null;
  /** The active speaking-order round, or null when none runs (ADR 0052). */
  readonly turn: TurnView | null;
  /** The current step's published consent loop bound and which pass this is (ADR 0049). */
  readonly consentLoop?: { readonly max: number; readonly passes: number };
  readonly stepId: string;
  readonly stepTitle: string;
  /**
   * The invitation framing this structure use: the entry's invitation, else the string's
   * invitation, else the structure's own. Shown as the headline on the step.
   */
  readonly question: string;
  /** The step's how-to prompt: the entry's prompt override, else the step's own prompt. */
  readonly prompt: string;
  readonly stepIndex: number;
  readonly stepCount: number;
  /** The structure running, and its place in the string. */
  readonly structureId: string;
  readonly structureTitle: string;
  readonly structureIndex: number;
  readonly structureCount: number;
  /** The round of the step (1-based) and how many the step runs. */
  readonly round: number;
  readonly rounds: number;
  /** Widening steps the running structure has skipped so far (so far in this structure). */
  readonly skippedSteps: readonly SkippedStepView[];
  /** Widening steps the next advance would skip: the facilitator is told before it happens. */
  readonly nextSkips: readonly SkippedStepView[];
  /** Why the next advance must wait (a stations step with nobody to seat); absent when it may go. */
  readonly nextHold?: string;
  /**
   * Why the next advance is worth a confirm (missing setup: a chosen client, a facilitator card,
   * a complete statement); absent when everything the step needs is ready. Never refuses.
   */
  readonly nextWarning?: string;
  /**
   * How the running step groups people (`pairs`, `fold`, `all`, …), as declared: a surface
   * reads it instead of guessing from group sizes (a fold step joins the people who faced).
   */
  readonly groupingKind?: string;
  readonly roster: readonly RosterView[];
  /** The room's host (the person the room belongs to), by peer id: names are in the roster. */
  readonly roomHost: string;
  /** The acting host standing in while the room host is away (ADR 0033), or null. */
  readonly acting: string | null;
  readonly groups: readonly GroupView[];
  readonly myGroup: GroupView | null;
  /** My part in the running step when it declares `roles`: client, consultant or waiting. */
  readonly role?: StepRole | undefined;
  /** The peer id of my group's client this step, when the step declares `roles`. */
  readonly clientOf?: string | undefined;
  /** The spotlights chosen so far in this structure run, one per round (`roles.pick: 'chosen'`). */
  readonly spotlights: readonly SpotlightView[];
  /** The step's role holders by peer id (rotate clients, chosen client, seated people, derived holder). */
  readonly roleHolders: readonly string[];
  /** A derived role's rule, tally and holder (`roles.pick: 'derived'`, ADR 0050). */
  readonly selection?: SelectionView;
  readonly myNotes: string;
  /**
   * Every note card this person wrote in the running structure, across all its steps, in the
   * order they were written — the board that follows them (catalog §2.2). A card appears once,
   * at its newest copy, so an edit in a later rung does not duplicate it. Visibility-filtered
   * like the harvest: a held card stays its author's until the release.
   */
  readonly myNotesBoard: readonly NoteCardView[];
  /** The running structure's steps, in order: surfaces name rungs without a library. */
  readonly structureSteps: readonly {
    readonly id: string;
    readonly title: string;
    /** The template zone this step's new cards land in (`template-board` with an active zone). */
    readonly activeZone?: string;
    /** The rating artifacts this step declares (25/10 Crowdsourcing): a facilitator releases them. */
    readonly rated?: readonly string[];
  }[];
  readonly harvest: readonly HarvestEntry[];
  /** What the current step collects, as this person sees it. */
  readonly artifacts: readonly ArtifactView[];
  /** Dot counts for a `votes` artifact of this step. */
  readonly dots: readonly DotCount[];
  /**
   * One-tap answers on the current step instance's prompt cards (ADR 0056): counts per answer
   * and the viewer's own answer, never who gave which. Empty when none.
   */
  readonly promptAnswers: readonly {
    readonly target: string;
    readonly counts: Readonly<Record<PromptAnswer, number>>;
    readonly mine: PromptAnswer | null;
  }[];
  /** The dots this person has cast in the running step, as (target owner, artifact, card). */
  readonly myDots: readonly {
    readonly forOwner: string;
    readonly forId: string;
    readonly forNote?: string;
    /** What this dot is worth at the votes artifact's `step`. */
    readonly points: number;
  }[];
  /** Visible card placements of the current step's `placement` artifacts (ADR 0035 §2). */
  readonly placements: readonly PlacementView[];
  /** Visible card tallies of the current step's `choice` artifacts (ADR 0035 §7, §12). */
  readonly choices: readonly ChoiceView[];
  /** Visible grids of the current step's `grid` artifacts (ADR 0043). */
  readonly grids: readonly GridView[];
  /** Score and survey artifacts of the current step, with aggregate spreads (ADR 0042). */
  readonly scores: readonly ScoreView[];
  /** Held ballots of the current step, with cast counts only (ADR 0035 §3). */
  readonly sealed: readonly SealedView[];
  /** Per-slot dot and point tallies for per-slot votes (ADR 0035 §8). */
  readonly slotTallies: readonly SlotTally[];
  /** The string's side boards and their live notes, visible to everyone (ADR 0035 §5). */
  readonly boards: readonly BoardView[];
  /** Kept entries whose review date has come, as the host last surfaced (ADR 0051). */
  readonly dueForReview: readonly DueReviewView[];
  /** Open commitments carried in from a ledger (ADR 0046), read-only until marked. */
  readonly openCommitments: readonly OpenCommitmentView[];
  /** The open-seat circle of the current step, when it declares `roles.pick: 'open'`. */
  readonly openSeats?: OpenSeatsView;
  /**
   * 25/10 Crowdsourcing. The card the routing hands me this round (never one I wrote), and the
   * score I gave it; `routing` names the round and how many rating rounds the structure runs.
   */
  readonly myCard?: { readonly noteId: string; readonly text: string } | null;
  readonly myScore?: number | null;
  readonly routing?: {
    readonly round: number;
    readonly rounds: number;
    /** The artifact whose cards are routed (the step's `routing.of`). */
    readonly of: string;
    /** Whether routed cards are scored or built on (ADR 0035 §9). */
    readonly action: 'rate' | 'build';
    readonly deal: 'rotate' | 'shuffle';
  } | null;
  /** The cards with released scores, ranked: totals, counts and ties (the countdown). */
  readonly ratings?: readonly RatingView[];
  /** The current step is the countdown: a routing-free step that follows a rated step. */
  readonly countdown?: boolean;
  /** Held rating artifacts of earlier steps, which the countdown releases (facilitator only). */
  readonly releasable?: readonly { readonly stepId: string; readonly artifactId: string }[];
  /** Timer actions the current step allows. */
  readonly timerPolicy: TimerPolicyView;
  /** The running entry's time box, when the entry carries one (ADR 0053); null otherwise. */
  readonly timeBox: {
    readonly minutes: number;
    /** Milliseconds left when this view was built; the page subtracts local elapsed time. */
    readonly remainingMs: number;
    /** True once the entry time box has run out; the room is offered a choice, never forced on. */
    readonly overrun: boolean;
  } | null;
  /** Defaults an untagged topic card takes from the running agenda (ADR 0053), or null. */
  readonly topicDefaults: {
    readonly defaultOutcome: 'report' | 'explore' | 'decide';
    readonly defaultMinutes: number;
    readonly minMinutes?: Readonly<Partial<Record<'report' | 'explore' | 'decide', number>>>;
  } | null;
  /**
   * The current step's tempo: `async` runs a gate instead of the step timer. A cohort span
   * reports `async` too (its gate is the viewer's node gate; the span is in `cohort`).
   */
  readonly tempo: 'sync' | 'async';
  /** The current async step's gate (a cohort node's gate inside a span), or null. */
  readonly gate: GateView | null;
  /** The cohort span around this viewer, or null outside one. */
  readonly cohort: CohortView | null;
  /** A personal timebox the step suggests (ms), or null; no engine state, per person. */
  readonly personalTimerMs: number | null;
  /** The summary screen, when one is showing. */
  readonly summary: SummaryView | null;
  readonly timeLeft: string;
  readonly remainingMs: number;
  readonly timerRunning: boolean;
  readonly timerPaused: boolean;
  readonly canFacilitate: boolean;
  readonly canHost: boolean;
  /** True when the host asked everyone not to keep a local copy of this session. */
  readonly localSavingDisabled: boolean;
  readonly refusal: string;
  /** Moves on with every refusal that arrives, so a page can tell a new refusal from the last. */
  readonly refusalId: number;
  /** The command the latest refusal answered (paired with `refusalId`), with the card it named. */
  readonly refusedCommand: RefusedCommand | null;
  /** True when this peer is an agent. */
  readonly agent: boolean;
  /** This peer's own scopes (empty before admission). */
  readonly capabilities: readonly string[];
  /** Who may see what the current step writes (`group` when no step runs). */
  readonly visibility: 'all' | 'group' | 'agents-excluded';
  /** Strings proposed for this room, waiting for a human's decision. */
  readonly proposals: readonly {
    readonly id: string;
    readonly by: string;
    readonly byName: string;
    readonly title: string;
    /** True when the proposer is an agent (the panel badges it). */
    readonly agent: boolean;
    /** The plan itself, for the diff against the room's current draft. */
    readonly string: LsStringPlan;
    /** `agenda-expansion` proposals are derived mid-session from a consented agenda (ADR 0053). */
    readonly kind?: 'string' | 'agenda-expansion';
    /** The string before an expansion, for the diff. */
    readonly base?: LsStringPlan;
    /** The one-line explanation of what the expansion includes and leaves out. */
    readonly detail?: string;
    /** The agenda entry an expansion follows (its index in the string). */
    readonly entryIndex?: number;
    /** The room's consent to an expansion's order and timing (ADR 0053). */
    readonly consent?: {
      readonly status:
        'agreed' | 'objected' | 'clarify' | 'awaiting' | 'deferred' | 'waiting' | 'unanswered';
      readonly eligible: number;
      readonly agree: number;
      readonly notYet: number;
      readonly objects: number;
      readonly noAnswer: number;
      readonly mine: 'agree' | 'not-yet' | 'object' | null;
    };
  }[];
  /** Open process changes for the running step or summary, newest first (ADR 0054). */
  readonly processChanges: readonly ProcessChangeView[];
  /** The current step's clusters, with member values resolved for display. */
  readonly clusters: readonly {
    readonly artifactId: string;
    readonly clusters: readonly {
      readonly label: string;
      readonly members: readonly { readonly ownerName: string; readonly text: string }[];
    }[];
  }[];
  /** The current step's tags, with owner names. */
  readonly tags: readonly {
    readonly artifactId: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly tags: readonly string[];
  }[];
  /**
   * The purpose-built surface the current step declares (Phase 7). Absent means the step has
   * none: the page draws its generic panels. The component name is data — the page maps it.
   */
  readonly surface?: {
    readonly component: string;
    readonly artifacts?: readonly string[];
    /** The SVG board the step draws, resolved from the structure's `boards` (ADR 0040 §4). */
    readonly board?: SvgBoardPlan;
    /** `template-board`: one journal page per zone rather than a board people fill. */
    readonly pages?: true;
    /** `chain-ladder`: the direction its chain grows (ADR 0040 §8); absent means down. */
    readonly direction?: 'down' | 'up' | 'left';
    /** The board's zone ids to light for this step (e.g. the trap zones). */
    readonly highlight?: readonly string[];
    /** The earlier drawing artifacts a drawing board shows, by id. */
    readonly drawingsFrom?: readonly string[];
    /** The step ids whose drawings this step weaves together (`drawing-board` only). */
    readonly weaveFrom?: string;
    /** The zone new cards of this step land in (`template-board` only). */
    readonly activeZone?: string;
    /** Client-only: draw the surface read-only (a chain's share step). */
    readonly readOnly?: boolean;
  };
  /**
   * The current step's artifacts whose values wait for a facilitator's release (Phase 7), by
   * id. Declaration data, not state: every peer holds the plan, so a facilitator can offer the
   * release before anybody has written — and without learning who has. Author-only artifacts
   * (`reveal: 'never'`), ballots that open at step end (`reveal: 'step-end'`) and gate artifacts
   * (`reveal: 'gate'`) are left out: none is the facilitator's to release by hand.
   */
  readonly heldArtifacts: readonly string[];
  /**
   * Content-free held counts of the current step's held artifacts, by artifact id: how many
   * live held values wait for a release, never who wrote them or what they say. Zero-count
   * artifacts are present so the console can say "No ideas held yet".
   */
  readonly heldCounts: Readonly<Record<string, number>>;
  /** The partners this person has already met in a rotating step, oldest first. */
  readonly trail: readonly {
    readonly partner: string;
    readonly partnerName: string;
  }[];
  /**
   * Earlier steps of this structure, oldest first, as a ladder reads them: what the room has
   * already written there. Visibility-filtered like the harvest, so a held value stays its
   * author's and an agent sees only what it may read.
   */
  readonly priorRungs: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly label: string;
    readonly entries: readonly {
      readonly owner: string;
      readonly ownerName: string;
      readonly text: string;
      /** The note's identity when the rung was a notes board, so a card keeps it on the ladder. */
      readonly noteId?: string;
      /** The dots the rung's own step put on this card, when that step voted (absent: none). */
      readonly dots?: number;
      /** The card's status as of the rung (circled, shared), when it carries one. */
      readonly status?: string;
      /** The zone the card sat in as of the rung (ADR 0040 §7), when it carries one. */
      readonly zone?: string;
      /** The ink the author chose for the card (0–5); absent means their own roster ink. */
      readonly ink?: number;
      /** The card (noteId) this card answers on the same notes artifact; absent on a root. */
      readonly replyTo?: string;
      /** An agenda topic card's outcome tag (ADR 0053); absent when untagged. */
      readonly outcome?: 'report' | 'explore' | 'decide';
      /** An agenda topic card's time box in minutes (ADR 0053); absent when untagged. */
      readonly timeBoxMinutes?: number;
      /** Where the card was brought up from, when a person copied it up a rung. */
      readonly broughtFrom?: {
        /** The author's display name on the card it was copied from. */
        readonly ownerName: string;
        /** The rung the original card sat on, and the artifact it sat in. */
        readonly stepId: string;
        readonly artifactId: string;
      };
    }[];
  }[];
  /**
   * Flags authors put on their own list entries ("control", "share"). Every entry point of
   * the current *structure*, not only of the current step: the 15% surface reads the flags a
   * person set alone, in the step where the room shares what they committed to.
   */
  readonly entryTags: readonly {
    readonly stepId: string;
    readonly artifactId: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly entry: string;
    readonly tags: readonly string[];
  }[];
  /** The room's decisions, newest first (admissions, grants, proposals, step moves). */
  readonly activity: readonly ActivityEntry[];
}

/** Options for one room's flow session. */
export interface FlowSessionOptions {
  readonly role: FlowRole;
  readonly ownPeerId: string;
  readonly sessionId: string;
  readonly transport: FlowTransport;
  /**
   * The state host's socket id (a participant). Without it a replica starts out addressing the
   * symbolic label and may never accept the host's stream: the room's flow bodies arrive from
   * the host's own socket, which is the id its events and snapshot answers carry.
   */
  readonly hostPeerId?: string;
  /** This browser's clock (default `Date.now`). */
  readonly now?: () => number;
  /**
   * The state host's clock, when this browser runs the engine (default: the same as `now`).
   * Timer end timestamps are stamped with it, so a test can pin time by setting both.
   */
  readonly hostNow?: () => number;
  /** This browser's estimate of (host clock − my clock); default 0. */
  readonly hostOffset?: () => number;
  /** The display name of the state host, when this browser is the state host. */
  readonly ownName?: string;
  /** True when this browser is an agent state host (an agent-run room). */
  readonly stateHostAgent?: boolean;
  /** The person the room belongs to, when a participant knows the elected host's socket. */
  readonly roomHostPeer?: string;
  /**
   * Continue a saved state as the state host (a restarted agent bridge, or the same host on a
   * new relay socket): adopt the snapshot with the owner's host duties and, when the socket
   * changed, move the previous member identity to this one.
   */
  readonly resume?: {
    readonly state: SessionState;
    readonly log?: readonly SequencedEvent[];
    readonly previousPeerId?: string;
  };
}

/** One command a host refused, with the card ids it named (for a surface's rollback). */
export interface RefusedCommand {
  readonly type: string;
  readonly artifactId?: string;
  readonly noteId?: string;
}

/** The card ids a command named, when it named any. */
function refusedCommandOf(command: Command | RefusedCommand): RefusedCommand {
  const artifactId =
    'artifactId' in command && typeof command.artifactId === 'string'
      ? command.artifactId
      : undefined;
  const noteId =
    'noteId' in command && typeof command.noteId === 'string' ? command.noteId : undefined;
  return {
    type: command.type,
    ...(artifactId !== undefined ? { artifactId } : {}),
    ...(noteId !== undefined ? { noteId } : {}),
  };
}

/** Which step a peer sits on: a refusal clears when that peer moves to another step. */
function stepIdentityOf(state: SessionState, peer: string): string {
  const at = positionOf(state, peer);
  return `${state.stringIndex ?? ''}\u0000${at?.structureId ?? ''}\u0000${at?.stepIndex ?? ''}`;
}

/** True when a value carries a submission (a cleared ballot is not one). */
function artifactContributes(declared: ArtifactPlan, value: Artifact): boolean {
  switch (declared.kind) {
    case 'votes':
      return votesOf(value).length > 0;
    case 'choice':
      return Object.keys(choicesOf(value)).length > 0;
    case 'placement':
      return Object.keys(placementsOf(value)).length > 0;
    case 'grid':
      return Object.keys(cellsOf(value)).length > 0;
    default:
      return value.text.trim() !== '';
  }
}

/** The peers who contributed at least one live value to a step's artifacts. */
function gateContributorsOf(state: SessionState, step: StepPlan): Set<string> {
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const peers = new Set<string>();
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !artifactContributes(artifact, value)) continue;
    if (value.scope === 'group') {
      const group = state.groups.find((candidate) => candidate.id === value.owner);
      if (group) {
        for (const member of group.members) peers.add(member);
        continue;
      }
    }
    peers.add(value.owner);
  }
  return peers;
}

/** How many contributors a quorum asks for among the eligible members. */
function gateQuorumNeeded(quorum: NonNullable<Gate['quorum']>, eligible: number): number {
  if (quorum === 'all') return eligible;
  if (typeof quorum === 'number') return quorum;
  return Math.max(0, eligible - quorum.allBut);
}

/** The members of a cohort node who count toward its gate (the engine's own rule). */
function nodeEligiblePeers(state: SessionState, node: CohortNode): string[] {
  return node.members.filter((peer) => {
    const member = state.roster.find((candidate) => candidate.peer === peer);
    if (member === undefined) return true;
    return !state.banned.includes(peer) && holds(member, 'contribute');
  });
}

/** The members of a cohort node who contributed a live value in the node's step. */
function nodeContributorsOf(state: SessionState, step: StepPlan, node: CohortNode): Set<string> {
  const declared = new Map(step.artifacts.map((artifact) => [artifact.id, artifact]));
  const members = new Set(node.members);
  const peers = new Set<string>();
  for (const value of state.artifacts) {
    if (value.stepId !== step.id || value.deleted === true) continue;
    const artifact = declared.get(value.artifactId);
    if (!artifact || !artifactContributes(artifact, value)) continue;
    if (value.scope === 'group') {
      if (value.owner === node.id) {
        for (const peer of members) peers.add(peer);
      }
      continue;
    }
    if (members.has(value.owner)) peers.add(value.owner);
  }
  return peers;
}

/** The flow session behind one room page. */
export class FlowSession {
  readonly #ownPeerId: string;
  /** The engine host, when this browser is the state host (Phase 4 may make it one). */
  #host: FlowHost | null;
  /** The replica, for participants (Phase 4 may hand over the role from it). */
  #peer: FlowPeer | null;
  readonly #transport: FlowTransport;
  readonly #sessionId: string;
  readonly #ownName: string;
  readonly #now: () => number;
  readonly #hostOffset: () => number;
  readonly #listeners = new Set<(view: FlowView) => void>();
  #refusal = '';
  /** Counts refusals as they arrive; the view's `refusalId` tells a new refusal from an old one. */
  #refusalId = 0;
  /** The command the latest refusal answered, kept with `refusalId` for surfaces to match. */
  #refusedCommand: RefusedCommand | null = null;
  /** The step the latest refusal belongs to: a step change clears the refusal. */
  #refusalStep = '';
  /** The last refusal object the peer handed over, so one refusal is counted once. */
  #seenRefusal: object | null = null;
  #unsubscribe: (() => void) | null = null;
  /** Where a host's commands go when the resilience layer owns the command path. */
  #commandHost: ((command: Command) => void) | null = null;
  /** The ink new notes take (0–5), or null to leave them in the author's own ink. */
  #preferredInk: number | null = null;
  /**
   * The events this participant applied, for the activity view. The host reads its own log;
   * a participant has no log of its own, so it keeps the applied stream bounded here (the
   * activity view only ever shows the newest handful). A promoted deputy keeps what it
   * replicated, and the host log takes over.
   */
  #log: SequencedEvent[] = [];

  constructor(options: FlowSessionOptions) {
    this.#ownPeerId = options.ownPeerId;
    this.#now = options.now ?? Date.now;
    this.#hostOffset = options.hostOffset ?? (() => 0);
    this.#transport = options.transport;
    this.#sessionId = options.sessionId;
    this.#ownName = options.ownName ?? options.ownPeerId;
    if (options.role === 'state-host') {
      this.#host = new FlowHost({
        sessionId: options.sessionId,
        stateHost: options.ownPeerId,
        transport: options.transport,
        clock: { now: options.hostNow ?? options.now ?? Date.now },
        stateHostName: options.ownName ?? options.ownPeerId,
        // The state host is the room's host unless the page names the person the duties were
        // delegated from (a guest running the engine on the elected host's behalf).
        roomHost: options.roomHostPeer ?? options.ownPeerId,
        stateHostAgent: options.stateHostAgent ?? false,
        // The socket this host speaks from, and how it addresses peers: by their own socket
        // id. A host that left these at their symbolic defaults would send every reply to
        // `'host'`, an address the app channel cannot resolve — the election, the snapshot
        // answers and every refusal would be dropped after the first round.
        selfPeerId: options.ownPeerId,
        addressTo: (peer) => peer,
        checkCommand: checkCommandPlans,
      });
      this.#peer = null;
      if (options.resume !== undefined) {
        this.#host.adopt(options.resume.state, options.resume.log ?? [], {
          name: this.#ownName,
          ownerReclaim: true,
        });
        const previous = options.resume.previousPeerId ?? '';
        if (previous !== '' && previous !== this.#ownPeerId) {
          this.#host.rekey(previous, this.#ownPeerId, this.#ownName);
        }
      }
    } else {
      this.#host = null;
      this.#peer = new FlowPeer({
        sessionId: options.sessionId,
        // The host's own socket when the page knows it; the label is only a placeholder for a
        // replica that has not heard a heartbeat yet (a heartbeat or snapshot names the host).
        stateHost: options.hostPeerId ?? 'host',
        transport: options.transport,
        // A participant addresses its own socket id and sends to whoever is the host now
        // (`followHost`), which the resilience layer keeps current across a migration.
        selfPeerId: options.ownPeerId,
        addressHost: () => this.#peer?.peerId ?? 'host',
      });
      this.#unsubscribe = this.#peer.onChange(() => this.#announce());
    }
  }

  /** Every view change, including those caused by inbound events. */
  onChange(listener: (view: FlowView) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #state(): SessionState {
    return this.#host ? this.#host.state : (this.#peer?.state as SessionState);
  }

  #announce(): void {
    const view = this.view();
    for (const listener of this.#listeners) listener(view);
  }

  /** Handle a raw flow body from the transport. */
  receive(from: string, body: Record<string, unknown>): void {
    if (this.#host) {
      this.#host.receive({ from, body });
    } else if (this.#peer) {
      this.#peer.receive({ from, body });
      // A refusal the host sent back (a capability this browser did not know it lacked, an
      // excluded step) is the sender's own business: show it like a local one.
      const refusal = this.#peer.lastRefusal;
      if (refusal && refusal !== this.#seenRefusal) {
        this.#seenRefusal = refusal;
        this.#refuse(refusal.reason, {
          type: refusal.command,
          ...(refusal.artifactId !== undefined ? { artifactId: refusal.artifactId } : {}),
          ...(refusal.noteId !== undefined ? { noteId: refusal.noteId } : {}),
        });
      }
    }
    const applied = this.#peer?.lastApplied ?? [];
    if (applied.length > 0) {
      this.#log.push(...applied);
      if (this.#log.length > 500) this.#log = this.#log.slice(-500);
    }
    this.#announce();
  }

  /** The events this session holds, for the activity view and for tests. */
  get log(): readonly SequencedEvent[] {
    return this.#host ? this.#host.log : this.#log;
  }

  /** Tell the host this person is waiting, with a scope request (participants only). */
  knock(
    requested: readonly string[] = [],
    options: {
      readonly kind?: string;
      readonly agent?: boolean;
      readonly name?: string;
      readonly seat?: string;
    } = {},
  ): void {
    this.#peer?.knock(
      requested,
      options.kind,
      options.agent ?? false,
      options.name ?? this.#ownName,
      options.seat,
    );
  }

  /**
   * Ask the state host for its state now. A participant calls this after admission (its
   * replica missed everything that happened before it joined) and whenever it detects a gap.
   */
  resync(): void {
    this.#peer?.resync();
  }

  /** The state host admits a peer (the room's own admission; state host only). */
  admitPeer(
    peer: string,
    name: string,
    capabilities?: readonly string[],
    options: { readonly agent?: boolean; readonly seat?: string } = {},
  ): void {
    // `capabilities` undefined lets the engine apply the knock-based defaults (an agent's
    // scopes differ from a person's); an explicit list, even empty, is used verbatim.
    this.#host?.admitPeer(peer, name, {
      ...(capabilities !== undefined ? { capabilities: [...capabilities] } : {}),
      ...(options.agent !== undefined ? { agent: options.agent } : {}),
      ...(options.seat !== undefined ? { seat: options.seat } : {}),
    });
    this.#announce();
  }

  /** The state host drops a knock its door already answered (state host only). */
  dropKnock(peer: string): void {
    this.#host?.dropKnock(peer);
    this.#announce();
  }

  /**
   * Every peer reads the events the host broadcasts, once the host's local commit rule has
   * let them through (ADR 0026). A page — or a resilience layer standing in for one — calls
   * this after the replicated events were committed, so the room's view moves at the same
   * moment the events reach the wire.
   */
  applyBroadcast(from: string, events: readonly unknown[]): void {
    this.receive(from, { type: 'flow-event', events: [...events] });
  }

  /** Send a command; a refusal is remembered for the view. */
  command(command: Command): void {
    this.#refusal = '';
    if (this.#host) {
      // The resilience layer owns the host's command path (a promoted deputy, the commit
      // rule, the election): it runs the command on exactly this host through
      // `ResilientFlow.command`. A second `FlowHost.run` here would number events the
      // resilience layer never saw.
      if (this.#commandHost) {
        this.#commandHost(command);
        return;
      }
      const result = this.#host.run(this.#ownPeerId, command);
      if (!result.accepted) this.#refuse(result.reason ?? 'invalid', command);
    } else {
      if (!this.#peer) return;
      // A participant knows what its own capabilities allow: it can refuse locally, before
      // asking the host. The host still checks (a peer can lie about its own capabilities).
      const me = this.#state().roster.find((member) => member.peer === this.#ownPeerId);
      // A relayed write is evaluated by the engine as the target author: the sender needs
      // `relay`, not the command's own capability (which the target must hold).
      const relayFor = 'relayFor' in command ? command.relayFor : undefined;
      const needed = relayFor !== undefined ? 'relay' : COMMAND_CAPABILITY[command.type];
      if (needed && !(me?.capabilities.includes(needed) ?? false)) {
        this.#refuse('missing-capability', command);
      } else {
        this.#peer.command(command);
      }
    }
    this.#announce();
  }

  /**
   * Run this host's commands through the resilience layer instead of the engine directly.
   * `ResilientFlow` installs it before it wraps the session, so there is one command path for
   * every host — the page's own browser and a browser that promoted itself alike.
   */
  setCommandHost(run: ((command: Command) => void) | null): void {
    this.#commandHost = run;
  }

  /** Show a refusal in the view; each one is a new arrival, so `refusalId` moves on. */
  #refuse(reason: string, command?: Command | RefusedCommand): void {
    this.#refusal = reason;
    this.#refusalId += 1;
    this.#refusedCommand = command === undefined ? null : refusedCommandOf(command);
    this.#refusalStep = stepIdentityOf(this.#state(), this.#ownPeerId);
  }

  /** Record a refusal the resilience path received (it owns the host's command path). */
  noteRefusal(reason: string, command?: Command | RefusedCommand): void {
    this.#refuse(reason, command);
    this.#announce();
  }

  /** Forget the previous refusal: the resilience path resets before each host command. */
  resetRefusal(): void {
    this.#refusal = '';
  }

  // ------------------------------------------------------------ commands

  /** Start a session on one structure (a string of one entry), optionally seeded from a ledger. */
  start(structureId: string, ledger?: Ledger): void {
    this.startString(planForStructure(structureId), ledger);
  }

  /**
   * Start a session on an LS string: the builder's plan, or a template's. The host sends the
   * plans with the command, so every peer can run a structure it has never heard of. A ledger
   * may seed the run with kept entries and open commitments.
   */
  startString(plan: LsStringPlan, ledger?: Ledger): void {
    this.command({ type: 'start', string: plan, ...(ledger !== undefined ? { ledger } : {}) });
  }

  /** Finish the running structure: its summary screen appears (facilitator, `finishStructure`). */
  finishStructure(): void {
    this.command({ type: 'finishStructure' });
  }

  /** Start the next run of a string with cadence (facilitator, `startNextRun`, ADR 0048). */
  startNextRun(): void {
    this.command({ type: 'startNextRun' });
  }

  /** Name this run's asker (facilitator, `setAsker`, ADR 0048). */
  setAsker(peer: string): void {
    this.command({ type: 'setAsker', peer });
  }

  /** Leave a summary screen: start the next structure, or the next step of this one. */
  nextStructure(): void {
    this.command({ type: 'nextStructure' });
  }

  /** On a summary screen, run `structureId` next instead (facilitator, `changeNext`). */
  changeNext(structureId: string): void {
    const command = changeNextCommand(this.#state(), structureId);
    if (command) this.command(command);
  }

  /** Ask the room to change the process by consent (ADR 0054). */
  proposeProcessChange(options: {
    readonly kind: ProcessChangeKind;
    readonly minutes?: number;
    readonly text?: string;
    /** `next-structure`: the structure to run next instead (on a summary screen). */
    readonly structureId?: string;
  }): void {
    if (options.kind === 'next-structure') {
      const next =
        options.structureId === undefined
          ? undefined
          : changeNextCommand(this.#state(), options.structureId);
      if (next === undefined || next.type !== 'changeNext') {
        this.#refuse('invalid', {
          type: 'proposeProcessChange',
          kind: 'next-structure',
        });
        this.#announce();
        return;
      }
      this.command({
        type: 'proposeProcessChange',
        kind: 'next-structure',
        entry: next.entry,
        ...(next.structure !== undefined ? { structure: next.structure } : {}),
        ...(next.following !== undefined ? { following: next.following } : {}),
      });
      return;
    }
    this.command({
      type: 'proposeProcessChange',
      kind: options.kind,
      ...(options.minutes !== undefined ? { minutes: options.minutes } : {}),
      ...(options.text !== undefined ? { text: options.text } : {}),
    });
  }

  /** Answer agree, not yet or object to an open process change; null clears this person's answer. */
  answerProcessChange(changeId: string, option: ProcessChangeOption | null): void {
    this.command({ type: 'answerProcessChange', changeId, option });
  }

  /** Withdraw one's own open process change. */
  withdrawProcessChange(changeId: string): void {
    this.command({ type: 'withdrawProcessChange', changeId });
  }

  /**
   * Give, change or withdraw this person's one-tap answer on the running step's prompt card
   * (ADR 0056): `target` is `'step'` or `'zone:<zoneId>'`; `null` withdraws.
   */
  answerPrompt(target: string, answer: PromptAnswer | null): void {
    this.command({ type: 'answerPrompt', target, answer });
  }

  /** One dot for somebody's entry or note card (`vote`), or the same command to take it back. */
  vote(options: {
    readonly artifactId: string;
    readonly forOwner: string;
    readonly forId: string;
    readonly noteFor?: string;
    readonly side?: 'yes' | 'no';
    readonly allocation?: number;
    readonly remove?: boolean;
    readonly relayFor?: string;
  }): void {
    this.command({ type: 'vote', side: 'yes', ...options });
  }

  /** One score for a routed card (`rate`), 1 to 5. A later score in the same round replaces it. */
  rate(options: {
    readonly artifactId: string;
    readonly noteId: string;
    readonly score: number;
  }): void {
    this.command({ type: 'rate', ...options });
  }

  /**
   * Score one card on one criterion, or answer one survey question (ADR 0042). A second
   * call for the same card/criterion or question replaces the earlier value.
   */
  score(options: {
    readonly artifactId: string;
    readonly noteId?: string;
    readonly criterion?: string;
    readonly question?: string;
    readonly value: ScoreValue;
    readonly relayFor?: string;
  }): void {
    this.command({
      type: 'score',
      artifactId: options.artifactId,
      ...(options.noteId !== undefined ? { noteId: options.noteId } : {}),
      ...(options.criterion !== undefined ? { criterion: options.criterion } : {}),
      ...(options.question !== undefined ? { question: options.question } : {}),
      value: options.value,
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
    });
  }

  /** Choose an option for one card of a `choice` artifact, or clear it with `null`. */
  choose(artifactId: string, noteId: string, option: string | null, relayFor?: string): void {
    this.command({
      type: 'choose',
      artifactId,
      noteId,
      option,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
  placeCard(
    artifactId: string,
    noteId: string,
    values: Readonly<Record<string, number>> | null,
    relayFor?: string,
  ): void {
    this.command({
      type: 'placeCard',
      artifactId,
      noteId,
      values: values === null ? null : { ...values },
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Set or clear one cell of a `grid` artifact (`setCell`), or relay a member's cell. */
  setCell(
    artifactId: string,
    row: string,
    column: string,
    value: boolean | number | string | null,
    relayFor?: string,
  ): void {
    this.command({
      type: 'setCell',
      artifactId,
      row,
      column,
      value,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Join or leave a joinable commitment as a helper; `owner` names whose promise it is. */
  joinCommitment(options: {
    readonly artifactId: string;
    readonly owner: string;
    readonly join: boolean;
    readonly stepId?: string;
    readonly relayFor?: string;
  }): void {
    this.command({ type: 'joinCommitment', ...options });
  }

  /** Take a free seat in an open-seat step (`roles.pick: 'open'`). */
  takeSeat(): void {
    this.command({ type: 'takeSeat' });
  }

  /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
  leaveSeat(peer?: string): void {
    this.command(peer === undefined ? { type: 'leaveSeat' } : { type: 'leaveSeat', peer });
  }

  /** Write a note on one string-level side board, optionally with a review date (ADR 0051). */
  postBoardNote(boardId: string, text: string, review?: string): void {
    this.command({
      type: 'postBoardNote',
      boardId,
      text,
      ...(review !== undefined ? { review } : {}),
    });
  }

  /** Edit one of this person's own notes on a side board. */
  editBoardNote(boardId: string, noteId: string, text: string): void {
    this.command({ type: 'editBoardNote', boardId, noteId, text });
  }

  /** Tear off one of this person's own notes on a side board. */
  deleteBoardNote(boardId: string, noteId: string): void {
    this.command({ type: 'deleteBoardNote', boardId, noteId });
  }

  /**
   * Mark a side-board note `addressed` or `retired`, or clear the mark with `null` (anyone
   * admitted; ADR 0035 §5, ADR 0051).
   */
  markBoardNote(boardId: string, noteId: string, status: 'addressed' | 'retired' | null): void {
    this.command({ type: 'markBoardNote', boardId, noteId, status });
  }

  /** Set or clear a side-board note's review date (ADR 0051). */
  setBoardReview(boardId: string, noteId: string, review: string | null): void {
    this.command({ type: 'setBoardReview', boardId, noteId, review });
  }

  /** Place a side-board note in one of its board's zones, or clear it with null (ADR 0051). */
  moveBoardNote(boardId: string, noteId: string, zone: string | null): void {
    this.command({ type: 'moveBoardNote', boardId, noteId, zone });
  }

  /** Keep or unkeep this person's own entry on a ledger board (ADR 0046). */
  keepBoardNote(boardId: string, noteId: string, keep: boolean): void {
    this.command({ type: 'keepBoardNote', boardId, noteId, keep });
  }

  /** Mark a commitment done or dropped, or clear it back to open (ADR 0046). */
  markCommitment(stepId: string, artifactId: string, status: 'done' | 'dropped' | null): void {
    this.command({ type: 'markCommitment', stepId, artifactId, status });
  }

  /** This person's place on one axis of a position artifact (`setPosition`), 0–1. */
  setPosition(artifactId: string, axis: string, value: number): void {
    this.command({ type: 'setPosition', artifactId, axis, value });
  }

  /** Join two cards of a links artifact with one of its relations (`link`). */
  link(artifactId: string, from: string, to: string, relation: string): void {
    this.command({ type: 'link', artifactId, from, to, relation });
  }

  /** Add one stroke or stamp (a drawing mark, contract §2.4) to this person's drawing. */
  draw(artifactId: string, mark: string): void {
    this.command({ type: 'draw', artifactId, mark });
  }

  /** Remove this person's last mark from their drawing (`undoMark`). */
  undoMark(artifactId: string): void {
    this.command({ type: 'undoMark', artifactId });
  }

  /** Move on one step. `from` is the step the caller saw: a step that has moved on is refused. */
  advance(from?: StepRef): void {
    this.command(from ? { type: 'advanceStep', from } : { type: 'advanceStep' });
  }

  startTimer(): void {
    this.command({ type: 'startTimer' });
  }

  pauseTimer(): void {
    this.command({ type: 'pauseTimer' });
  }

  resumeTimer(): void {
    this.command({ type: 'resumeTimer' });
  }

  extendTimer(byMs = 60_000): void {
    this.command({ type: 'extendTimer', byMs });
  }

  skipTimer(): void {
    this.command({ type: 'skipTimer' });
  }

  /** Start a spoken round (facilitate, ADR 0052): the order follows the published rule. */
  startTurnRound(
    options: { readonly seconds?: number | null; readonly noPass?: boolean } = {},
  ): void {
    this.command({
      type: 'startTurnRound',
      ...(options.seconds !== undefined ? { seconds: options.seconds } : {}),
      ...(options.noPass !== undefined ? { noPass: options.noPass } : {}),
    });
  }

  /** End this person's turn (`endTurn`), or a facilitator's advance past a silent speaker. */
  endTurn(): void {
    this.command({ type: 'endTurn' });
  }

  /** Pass this person's own turn (`passTurn`); refused in a no-pass round. */
  passTurn(): void {
    this.command({ type: 'passTurn' });
  }

  /** Stop the running spoken round (facilitate, ADR 0052). */
  stopTurnRound(): void {
    this.command({ type: 'stopTurnRound' });
  }

  /** Set or clear the running round's per-speaker seconds (facilitate, ADR 0052). */
  setTurnSeconds(seconds: number | null): void {
    this.command({ type: 'setTurnSeconds', seconds });
  }

  /** The ink new notes take (0–5), or null when new notes keep their author's own ink. */
  get preferredInk(): number | null {
    return this.#preferredInk;
  }

  /** Choose the ink new notes take (0–5), or clear the choice with null. */
  setPreferredInk(ink: number | null): void {
    if (ink !== null && (!Number.isInteger(ink) || ink < 0 || ink > 5)) {
      throw new RangeError('preferred ink is a whole number from 0 to 5');
    }
    this.#preferredInk = ink;
  }

  /** The kind of a current-step artifact, so `preferredInk` applies only to notes artifacts. */
  #artifactKind(artifactId: string): string | undefined {
    const state = this.#state();
    const here = currentStep(state)?.artifacts.find((artifact) => artifact.id === artifactId);
    if (here !== undefined) return here.kind;
    return currentStructure(state)
      ?.steps.flatMap((step) => step.artifacts)
      .find((artifact) => artifact.id === artifactId)?.kind;
  }

  /**
   * Add one note card to the current step's board; `attachedTo` hangs it on an `attachTo` card.
   * The optional trailing options carry a slotted card's `slot` (ADR 0035 §8), a commitment's
   * `due` date (ADR 0035 §11), a reply target `replyTo` and an explicit `ink` (ADR 0041),
   * leaving existing call sites unchanged. Without an explicit `ink`, a notes artifact takes
   * this person's `preferredInk` when one is set.
   */
  saveNote(
    artifactId: string,
    text: string,
    attachedTo?: string,
    broughtFrom?: NoteOrigin,
    options: {
      readonly slot?: string;
      readonly due?: string;
      readonly review?: string;
      readonly driver?: string;
      readonly rule?: 'lazy-consent';
      readonly relayFor?: string;
      readonly ink?: number;
      readonly replyTo?: string;
    } = {},
  ): void {
    const ink =
      options.ink ??
      (this.#preferredInk !== null && this.#artifactKind(artifactId) === 'notes'
        ? this.#preferredInk
        : undefined);
    this.command({
      type: 'postNote',
      artifactId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(broughtFrom !== undefined ? { broughtFrom } : {}),
      ...(options.slot !== undefined ? { slot: options.slot } : {}),
      ...(options.due !== undefined && options.due !== '' ? { due: options.due } : {}),
      ...(options.review !== undefined && options.review !== '' ? { review: options.review } : {}),
      ...(options.driver !== undefined && options.driver !== '' ? { driver: options.driver } : {}),
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
      ...(options.relayFor !== undefined ? { relayFor: options.relayFor } : {}),
      ...(options.replyTo !== undefined ? { replyTo: options.replyTo } : {}),
      ...(ink !== undefined ? { ink } : {}),
    });
  }

  /** Edit one of this person's own cards in place; its identity and place stay. */
  editNote(
    artifactId: string,
    noteId: string,
    text: string,
    attachedTo?: string,
    options: {
      readonly review?: string | null;
      readonly driver?: string | null;
      readonly rule?: 'lazy-consent' | null;
    } = {},
  ): void {
    this.command({
      type: 'editNote',
      artifactId,
      noteId,
      text,
      ...(attachedTo !== undefined ? { attachedTo } : {}),
      ...(options.review !== undefined ? { review: options.review } : {}),
      ...(options.driver !== undefined ? { driver: options.driver } : {}),
      ...(options.rule !== undefined ? { rule: options.rule } : {}),
    });
  }

  /** Confirm an amended proposal's current text (the proposer's side of the two-sided check). */
  confirmProposal(artifactId: string, noteId: string, relayFor?: string): void {
    this.command({
      type: 'confirmProposal',
      artifactId,
      noteId,
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /** Record the agreed proposals as decisions (facilitate; idempotent). */
  recordDecisions(proposals: string, boardId?: string): void {
    this.command({
      type: 'recordDecisions',
      proposals,
      ...(boardId !== undefined ? { boardId } : {}),
    });
  }

  /**
   * Set a note card to an ink (0–5): one's own card, or any card as a facilitator; `null`
   * returns it to its author's own ink.
   */
  colorNote(artifactId: string, noteId: string, ink: number | null): void {
    this.command({ type: 'colorNote', artifactId, noteId, ink });
  }

  /** Move one of this person's own cards on its board: a position (0–1), a zone, or both. */
  moveNote(artifactId: string, noteId: string, x?: number, y?: number, zone?: string): void {
    this.command({
      type: 'moveNote',
      artifactId,
      noteId,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(zone !== undefined ? { zone } : {}),
    });
  }

  /** Tear one of this person's own cards off the board. */
  deleteNote(artifactId: string, noteId: string): void {
    this.command({ type: 'deleteNote', artifactId, noteId });
  }

  /** Take one presenter's station card down so they listen (facilitators, before the walk). */
  makeListener(artifactId: string, noteId: string): void {
    this.command({ type: 'makeListener', artifactId, noteId });
  }

  /** Set one card's status (`markNote`), or clear it with `null`; a reason goes with a status. */
  markNote(artifactId: string, noteId: string, status: string | null, reason?: string): void {
    this.command({
      type: 'markNote',
      artifactId,
      noteId,
      status,
      ...(reason !== undefined ? { reason } : {}),
    });
  }
  /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
  spotlight(
    round: number,
    change: { readonly client?: string | null; readonly consultants?: readonly string[] },
  ): void {
    this.command({
      type: 'spotlight',
      round,
      ...(change.client !== undefined ? { client: change.client } : {}),
      ...(change.consultants !== undefined ? { consultants: [...change.consultants] } : {}),
    });
  }

  /** Reveal a held artifact's values to the room (a facilitator's action). */
  release(artifactId: string, stepId?: string): void {
    this.command({ type: 'release', artifactId, ...(stepId !== undefined ? { stepId } : {}) });
  }

  /** Mark this person done with their open cohort node's or current async step's gate. */
  markDone(done: boolean, stepId?: string, relayFor?: string): void {
    this.command({
      type: 'markDone',
      done,
      ...(stepId !== undefined ? { stepId } : {}),
      ...(relayFor !== undefined ? { relayFor } : {}),
    });
  }

  /**
   * Close an async step's gate by hand, or one cohort node inside a span (`facilitate`).
   * The step stays until advanced.
   */
  closeGate(nodeId?: string, stepId?: string): void {
    this.command({
      type: 'closeGate',
      ...(nodeId !== undefined ? { nodeId } : {}),
      ...(stepId !== undefined ? { stepId } : {}),
    });
  }

  /** Flag one entry of this person's own list ("control", "share"). */
  flagEntry(artifactId: string, entry: string, tags: readonly string[]): void {
    this.command({ type: 'flagEntry', artifactId, entry, tags: [...tags] });
  }

  // -------------------------------------------------------------- view

  /** Everything the page renders, derived from the current state. */
  view(): FlowView {
    const state = this.#state();
    if (this.#refusal !== '' && stepIdentityOf(state, this.#ownPeerId) !== this.#refusalStep) {
      this.#refusal = '';
      this.#refusedCommand = null;
      this.#refusalStep = '';
    }
    const me = state.roster.find((member) => member.peer === this.#ownPeerId);
    // An agent's view is filtered; a person's is not. The event stream itself stays whole
    // (the room key is the trust boundary, see ADR 0028): this is where an agent's reading
    // of the room is bounded, together with the snapshot it is served and the MCP resources.
    // A peer with no roster entry (removed, kicked, or a removed agent's bridge) is treated as
    // an agent: losing membership must never widen what it can read.
    const meAgent = me === undefined || me.agent === true;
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
    const visibilityOf = (
      stepId: string,
      artifactId: string,
    ): 'all' | 'group' | 'agents-excluded' =>
      declaringStep(stepId, artifactId)?.visibility ?? 'group';
    // A cohort span gives each person their own node and step; an agent, a late joiner or
    // anyone outside every node sees the span overview instead.
    const span = state.cohorts;
    const structure = state.current
      ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
      : undefined;
    const mySpanNodes =
      span === null ? [] : span.nodes.filter((node) => node.members.includes(this.#ownPeerId));
    const myOpenNode = mySpanNodes.find(
      (node) => node.gate.opened !== null && node.gate.closed === null,
    );
    let myLatestNode: CohortNode | undefined;
    for (const node of mySpanNodes) {
      if (node.gate.opened === null) continue;
      if (myLatestNode === undefined || node.stepIndex >= myLatestNode.stepIndex) {
        myLatestNode = node;
      }
    }
    const viewerNode = span !== null && !meAgent ? (myOpenNode ?? myLatestNode) : undefined;
    const overview = span !== null && viewerNode === undefined;
    const viewStepIndex =
      span !== null
        ? viewerNode !== undefined
          ? viewerNode.stepIndex
          : span.firstStep
        : (state.current?.stepIndex ?? 0);
    const step = structure?.steps[viewStepIndex];
    const promptAnswers: FlowView['promptAnswers'] = (() => {
      if (overview || step === undefined || state.summary !== null) return [];
      const entry = state.stringIndex ?? 0;
      const round = runningRound(state);
      const nodeId = span !== null ? viewerNode?.id : undefined;
      if (span !== null && viewerNode === undefined) return [];
      return (state.promptAnswers ?? [])
        .filter(
          (card) =>
            card.entry === entry &&
            card.stepId === step.id &&
            card.round === round &&
            card.nodeId === nodeId,
        )
        .map((card) => ({
          target: card.target,
          counts: {
            agree: card.counts.agree ?? 0,
            unsure: card.counts.unsure ?? 0,
            disagree: card.counts.disagree ?? 0,
            heart: card.counts.heart ?? 0,
          },
          mine: card.answers[this.#ownPeerId] ?? null,
        }));
    })();
    const roleHolders = step === undefined ? [] : roleHoldersOf(state, step);
    const derivedSelection = step === undefined ? null : derivedSelectionOf(state, step);
    // A derived tally names people and counts; an agent on an agents-excluded step sees neither
    // the grid's values nor the holder the tally would expose.
    const hideSelectionFromAgent =
      meAgent &&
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
        : state.groups.find((group) => group.members.includes(this.#ownPeerId));
    const myMembers = ownGroup?.members ?? [];
    // A group-visible step (`visibility: 'group'`) keeps its material to the group: a person
    // who is not facilitating sees a value only when its owner is them, one of their group's
    // members, or their group itself (group-scoped values). Facilitators oversee every group,
    // and what only a facilitator may write (`writer: 'facilitator'`, a pinned purpose) is
    // addressed to everyone, not group material.
    const canOversee = me?.capabilities.includes('facilitate') ?? false;
    // The cards I wrote: a value attached to one of them (feedback on my station card, Shift &
    // Share) stays visible to me in every round, though its author may now sit elsewhere.
    const myCardIds = new Set(
      state.outputs
        .filter(
          (value) =>
            inEntry(value) &&
            value.owner === this.#ownPeerId &&
            value.noteId !== undefined &&
            value.deleted !== true,
        )
        .map((value) => value.noteId),
    );
    const outsideMyGroup = (value: Artifact): boolean =>
      !meAgent &&
      !canOversee &&
      value.stepId === step?.id &&
      !(value.attachedTo !== undefined && myCardIds.has(value.attachedTo)) &&
      value.owner !== this.#ownPeerId &&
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
      value.owner !== this.#ownPeerId &&
      leftBehind().has(`${value.artifactId}\u0000${value.owner}\u0000${value.noteId}`);
    // A value hidden from the client (`hiddenFrom`) is not shown to the client of the running
    // step: the consultants' pad is shut until they turn back (catalog §2.4). `hiddenFrom:
    // 'role'` likewise keeps it from the step's role holders (the nominee steps aside for the
    // room's consent, ADR 0050).
    const visible = (value: Artifact): boolean =>
      (value.held !== true || value.owner === this.#ownPeerId) &&
      !outsideMyGroup(value) &&
      !keptBack(value) &&
      !(
        step !== undefined &&
        value.stepId === step.id &&
        ((step.artifacts.find((artifact) => artifact.id === value.artifactId)?.hiddenFrom ===
          'client' &&
          roleInGroup(step, myMembers, this.#ownPeerId, spotlight) === 'client') ||
          (step.artifacts.find((artifact) => artifact.id === value.artifactId)?.hiddenFrom ===
            'role' &&
            roleHolders.includes(this.#ownPeerId)))
      ) &&
      (!meAgent ||
        visibilityOf(value.stepId, value.artifactId) === 'all' ||
        value.owner === this.#ownPeerId);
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

    /** The span as this viewer sees it: every node with counts only, and my own wait. */
    const cohort: CohortView | null = (() => {
      if (span === null) return null;
      const nodes: CohortNodeView[] = span.nodes.map((node) => {
        const members = node.members.filter((peer) =>
          state.roster.some((member) => member.peer === peer),
        );
        const nodeStep = structure?.steps[node.stepIndex];
        const contributors =
          nodeStep === undefined ? new Set<string>() : nodeContributorsOf(state, nodeStep, node);
        return {
          id: node.id,
          stepId: nodeStep?.id ?? '',
          stepTitle: nodeStep?.title ?? '',
          members: members.map(nameOf),
          state:
            node.gate.closed !== null ? 'closed' : node.gate.opened !== null ? 'open' : 'waiting',
          contributed: node.members.filter((peer) => contributors.has(peer)).length,
          done: node.gate.done.length,
        };
      });
      let waitingFor: string[] = [];
      if (viewerNode !== undefined && viewerNode.gate.closed !== null) {
        let nextNode: CohortNode | undefined;
        for (const node of span.nodes) {
          if (node.stepIndex <= viewerNode.stepIndex) continue;
          if (!node.members.includes(this.#ownPeerId)) continue;
          if (nextNode === undefined || node.stepIndex < nextNode.stepIndex) nextNode = node;
        }
        const names: string[] = [];
        const addPeers = (node: CohortNode): void => {
          for (const peer of node.members) {
            if (peer === this.#ownPeerId) continue;
            if (!state.roster.some((member) => member.peer === peer)) continue;
            const name = nameOf(peer);
            if (!names.includes(name)) names.push(name);
          }
        };
        if (nextNode !== undefined) {
          if (nextNode.gate.opened === null && nextNode.gate.closed === null) {
            for (const inputId of nextNode.inputs) {
              const input = span.nodes.find((candidate) => candidate.id === inputId);
              if (
                input === undefined ||
                input.gate.closed !== null ||
                input.members.includes(this.#ownPeerId)
              ) {
                continue;
              }
              addPeers(input);
            }
          }
        } else {
          // Last level of the span: the room waits for every last-level node to close.
          const lastStep = span.nodes.reduce(
            (last, node) => Math.max(last, node.stepIndex),
            span.firstStep,
          );
          for (const node of span.nodes) {
            if (node.stepIndex !== lastStep || node.id === viewerNode.id) continue;
            if (node.gate.closed !== null) continue;
            if (node.gate.opened !== null) {
              addPeers(node);
              continue;
            }
            for (const inputId of node.inputs) {
              const input = span.nodes.find((candidate) => candidate.id === inputId);
              if (input === undefined || input.gate.closed !== null) continue;
              addPeers(input);
            }
          }
        }
        waitingFor = names;
      }
      return { myNode: viewerNode?.id ?? null, waitingFor, nodes };
    })();

    // A group keeps a removed or departed person's id (they may be placed back on return), but
    // the people a page names are the ones in the room: never "With p5".
    const groupViewOf = (group: { readonly id: string; readonly members: readonly string[] }) => {
      const members = group.members.filter((peer) =>
        state.roster.some((member) => member.peer === peer),
      );
      return {
        id: group.id,
        names: members.map(nameOf),
        members,
        client: step === undefined ? undefined : clientOfGroup(step, group.members),
      };
    };
    // Inside a span a person sees only their own node's group; the overview sees none.
    const groups: GroupView[] =
      span !== null
        ? viewerNode !== undefined
          ? [groupViewOf(viewerNode)]
          : []
        : state.groups.map(groupViewOf);
    const myGroup =
      ownGroup === undefined || overview
        ? undefined
        : groups.find((group) => group.id === ownGroup.id);

    // A note's owner is a peer for participant-scoped artifacts and a group id for
    // group-scoped ones; the view resolves both to a display name.
    const nameOfOwner = (owner: string): string => ownerLabel(state, owner);

    // A note's owner is a peer for participant-scoped artifacts and a group id for
    // group-scoped ones; the view resolves both to a display name.
    const ownNotes = state.artifacts
      .filter(
        (artifact) =>
          artifact.owner === this.#ownPeerId &&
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
        value.owner !== this.#ownPeerId ||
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
    const cardView = (value: Artifact): NoteCardView => {
      const bornStructure = bornStructureOf(value);
      return {
        artifactId: value.artifactId,
        noteId: value.noteId as string,
        owner: value.owner,
        ownerName: nameOfOwner(value.owner),
        text: value.text,
        stepId: value.stepId,
        bornStepId: value.bornStepId ?? value.stepId,
        ...(bornStructure !== undefined ? { bornStructure } : {}),
        ...(value.pos ? { pos: { ...value.pos } } : {}),
        ...(value.zone !== undefined ? { zone: value.zone } : {}),
        held: value.held === true,
        ...(value.attachedTo !== undefined ? { attachedTo: value.attachedTo } : {}),
        ...(value.slot !== undefined ? { slot: value.slot } : {}),
        ...(value.status !== undefined ? { status: value.status } : {}),
        ...(value.statusBy !== undefined ? { statusBy: value.statusBy } : {}),
        ...(value.reason !== undefined ? { reason: value.reason } : {}),
        ...(value.ink !== undefined ? { ink: value.ink } : {}),
        ...(value.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
        ...(value.review !== undefined ? { review: value.review } : {}),
        ...(value.reviewBy !== undefined ? { reviewBy: value.reviewBy } : {}),
        ...(value.driver !== undefined ? { driver: value.driver } : {}),
        ...(value.rule !== undefined ? { rule: value.rule } : {}),
        ...(value.version !== undefined ? { version: value.version } : {}),
        ...(value.confirmedVersion !== undefined
          ? { confirmedVersion: value.confirmedVersion }
          : {}),
        ...(value.outcome !== undefined ? { outcome: value.outcome } : {}),
        ...(value.timeBoxMinutes !== undefined ? { timeBoxMinutes: value.timeBoxMinutes } : {}),
        ...(value.relayedBy !== undefined ? { relayedBy: nameOfOwner(value.relayedBy) } : {}),
      };
    };
    const myNotesBoard = [...myCards.values()].map(cardView);
    // 25/10 Crowdsourcing: a rating is a score for one card, not a harvest entry. The routing
    // hands each card to a stranger in a rating round; the countdown totals the released scores.
    const ratingsOf = new Map(
      (structure?.steps ?? []).map((candidate) => [candidate.id, new Set(ratedIdsOf(candidate))]),
    );
    const ratingIds =
      step === undefined ? new Set<string>() : (ratingsOf.get(step.id) ?? new Set());
    const routing = step?.routing;
    const routedCards: RoutedCard[] = [];
    const cardText = new Map<string, string>();
    for (const value of state.artifacts) {
      if (
        routing === undefined ||
        value.stepId !== step?.id ||
        value.artifactId !== routing.of ||
        value.noteId === undefined ||
        value.deleted === true
      ) {
        continue;
      }
      routedCards.push({ noteId: value.noteId, owner: value.owner });
      cardText.set(value.noteId, value.text);
    }
    const dealt =
      routing === undefined
        ? null
        : routedTo(
            routingOrder(routedCards),
            routing.round,
            this.#ownPeerId,
            routing.deal ?? 'rotate',
          );
    const myCard =
      dealt === null ? null : { noteId: dealt.noteId, text: cardText.get(dealt.noteId) ?? '' };
    const myRating = state.artifacts.find(
      (value) =>
        value.stepId === step?.id &&
        value.owner === this.#ownPeerId &&
        ratingIds.has(value.artifactId),
    );
    const myScore = dealt === null || myRating === undefined ? null : ratingOf(myRating).score;
    const routingView =
      routing === undefined || structure === undefined
        ? null
        : {
            round: routing.round,
            rounds: structure.steps.filter((candidate) => candidate.routing?.of === routing.of)
              .length,
            of: routing.of,
            action: routing.action ?? 'rate',
            deal: routing.deal ?? 'rotate',
          };
    const noteIds = new Set(
      step?.artifacts
        .filter((artifact) => artifact.kind === 'notes')
        .map((artifact) => artifact.id),
    );
    const cards: RatedCard[] = state.artifacts.flatMap((value) =>
      noteIds.has(value.artifactId) && value.noteId !== undefined && value.deleted !== true
        ? [
            {
              noteId: value.noteId,
              text: value.text,
              ownerName: nameOfOwner(value.owner),
              mine: value.owner === this.#ownPeerId,
            },
          ]
        : [],
    );
    const released = state.outputs.flatMap((value) =>
      inEntry(value) &&
      ratingsOf.get(value.stepId)?.has(value.artifactId) === true &&
      value.held !== true &&
      value.deleted !== true
        ? [
            {
              ...ratingOf(value),
              rater: value.owner,
              round: (structure?.steps ?? []).findIndex(
                (candidate) => candidate.id === value.stepId,
              ),
            },
          ]
        : [],
    );
    const ratings = rankCards(cards, released);
    const stepPos = (structure?.steps ?? []).findIndex((candidate) => candidate.id === step?.id);
    const countdown =
      routing === undefined &&
      stepPos > 0 &&
      (structure?.steps ?? [])
        .slice(0, stepPos)
        .some((candidate) => ratedIdsOf(candidate).length > 0);
    const releasable = (structure?.steps ?? []).flatMap((candidate) =>
      ratedIdsOf(candidate).flatMap((artifactId) =>
        state.outputs.some(
          (value) =>
            inEntry(value) &&
            value.stepId === candidate.id &&
            value.artifactId === artifactId &&
            value.held === true &&
            value.deleted !== true,
        )
          ? [{ stepId: candidate.id, artifactId }]
          : [],
      ),
    );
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
          visible(artifact),
      )
      .map((artifact) => ({ name: nameOfOwner(artifact.owner), text: artifact.text }));

    // What the structure that just ended produced, read from this structure instance's own
    // outputs through its own declarations. Step ids repeat across structures of a string, so
    // values match by entry; a card carried in is recorded in this entry when the structure
    // starts. The room's harvest is shared: every viewer sees the same public items, plus
    // their own unshared items marked "Only you see this".
    const summaryOutputs = (): Pick<SummaryView, 'artifacts' | 'notes' | 'roomHasItems'> => {
      const summaryState = state.summary;
      const empty = {
        artifacts: [] as SummaryArtifactView[],
        notes: [] as SummaryArtifactView[],
        roomHasItems: false,
      };
      if (!summaryState) return empty;
      const block = state.string.structures.find(
        (candidate) => candidate.id === summaryState.structureId,
      );
      if (!block) return empty;
      const entryIndex = summaryState.stringIndex;
      const reachedIndex =
        state.reached?.find((entry) => entry.stringIndex === entryIndex)?.stepIndex ??
        block.steps.length - 1;
      const reachedSteps = block.steps.slice(0, reachedIndex + 1);
      const stepOrder = new Map(block.steps.map((candidate, index) => [candidate.id, index]));
      const finalIndex = reachedIndex;

      interface DeclInfo {
        readonly id: string;
        firstIndex: number;
        lastIndex: number;
        first: ArtifactPlan;
        last: ArtifactPlan;
        lastStepId: string;
      }
      const declarations = new Map<string, DeclInfo>();
      for (const [index, candidateStep] of reachedSteps.entries()) {
        for (const artifact of candidateStep.artifacts) {
          const seen = declarations.get(artifact.id);
          if (seen === undefined) {
            declarations.set(artifact.id, {
              id: artifact.id,
              firstIndex: index,
              lastIndex: index,
              first: artifact,
              last: artifact,
              lastStepId: candidateStep.id,
            });
          } else {
            seen.lastIndex = index;
            seen.last = artifact;
            seen.lastStepId = candidateStep.id;
          }
        }
      }
      const stepById = (stepId: string) => block.steps.find((step) => step.id === stepId);
      const declarationAt = (stepId: string, artifactId: string): ArtifactPlan | undefined =>
        stepById(stepId)?.artifacts.find((artifact) => artifact.id === artifactId);
      const visibilityAt = (stepId: string): 'all' | 'group' | 'agents-excluded' =>
        stepById(stepId)?.visibility ?? 'group';

      // Every live copy of this structure's own values: written or carried into this entry,
      // not torn off. Visibility is judged at the structure's end below, so a note that was
      // private and later shared still appears.
      const instanceValues = state.outputs.filter((value) => {
        if (value.deleted === true) return false;
        if (!stepOrder.has(value.stepId)) return false;
        if (value.entry !== undefined && value.entry !== entryIndex) return false;
        return true;
      });

      const kindOfValue = (value: Artifact): string =>
        declarationAt(value.stepId, value.artifactId)?.kind ??
        declarations.get(value.artifactId)?.last.kind ??
        'notes';
      const identityOf = (value: Artifact): string => {
        const kind = kindOfValue(value);
        if (kind === 'notes' || kind === 'links') {
          // A copy made by holding a card keeps its source card's id: de-duplicate by that
          // source, so a note held several times appears once.
          const source = value.broughtFrom?.noteId ?? value.noteId;
          if (source !== undefined) return `${kind}\u0000${source}`;
          return `${kind}\u0000${value.artifactId}\u0000${value.owner}`;
        }
        if (kind === 'rating' || kind === 'votes' || kind === 'drawing' || kind === 'score') {
          return `${kind}\u0000${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`;
        }
        return `${kind}\u0000${value.artifactId}\u0000${value.owner}`;
      };
      // The newest copy of each value inside this structure: an edit or a status mark made
      // after a carry supersedes the earlier copy.
      const latest = new Map<string, Artifact>();
      const valueOrder: string[] = [];
      for (const value of instanceValues) {
        const key = identityOf(value);
        const previous = latest.get(key);
        if (previous === undefined) {
          valueOrder.push(key);
          latest.set(key, value);
          continue;
        }
        const at = stepOrder.get(value.stepId) ?? -1;
        const previousAt = stepOrder.get(previous.stepId) ?? -1;
        if (at > previousAt || (at === previousAt && value.updatedAt >= previous.updatedAt)) {
          latest.set(key, value);
        }
      }
      const values = valueOrder
        .map((key) => latest.get(key))
        .filter((value): value is Artifact => value !== undefined);

      const droppedByDeclaration = (value: Artifact): boolean => {
        const declared = declarations.get(value.artifactId)?.last;
        if (declared === undefined || declared.kind !== 'notes') return false;
        return value.status !== undefined && declared.dropStatus?.includes(value.status) === true;
      };
      // A card written in a solo group-visible step belongs to its author alone until a
      // reached later step carries it to the group or the room.
      const privateToAuthor = (value: Artifact): boolean => {
        const home = stepById(value.stepId);
        if (home?.visibility !== 'group' || home.grouping.kind !== 'solo') return false;
        const homeAt = stepOrder.get(value.stepId) ?? -1;
        return !reachedSteps.some((candidate, index) => {
          if (index <= homeAt) return false;
          return candidate.artifacts.some((declared) => {
            if (
              declared.id !== value.artifactId ||
              declared.carry === 'none' ||
              (declared.kind !== 'notes' && declared.kind !== 'links')
            ) {
              return false;
            }
            if (
              declared.carryStatus !== undefined &&
              (value.status === undefined || !declared.carryStatus.includes(value.status))
            ) {
              return false;
            }
            return !(
              value.status !== undefined && declared.dropStatus?.includes(value.status) === true
            );
          });
        });
      };
      // Whether a value is shared with the room at the end of the structure: the engine's
      // privacy predicate, the solo step's privacy and the declaration's dropped statuses
      // agree. Viewer-independent, so every viewer gets the same public harvest.
      const sharedValue = (value: Artifact): boolean =>
        isVisibleTo(state, value, null) && !privateToAuthor(value) && !droppedByDeclaration(value);
      const visibleToViewer = (value: Artifact): boolean =>
        isVisibleTo(state, value, this.#ownPeerId);
      const agentAllows = (value: Artifact, info: DeclInfo): boolean =>
        !meAgent ||
        visibilityAt(info.lastStepId) === 'all' ||
        visibilityAt(value.stepId) === 'all' ||
        value.owner === this.#ownPeerId;
      const ownPrivate = (value: Artifact, info: DeclInfo): boolean =>
        !sharedValue(value) &&
        value.owner === this.#ownPeerId &&
        visibleToViewer(value) &&
        agentAllows(value, info);

      // The artifact's last declaration labels its cards, never whichever copy is newest; a
      // card owned by someone else loses the first person ("My challenges" -> "Challenges").
      const declarationLabelOf = (info: DeclInfo): string => info.last.label ?? info.last.id;
      const labelFor = (label: string, owner: string): string => {
        if (owner === this.#ownPeerId) return label;
        const rest = label.startsWith('My ')
          ? label.slice(3)
          : label.startsWith('Our ')
            ? label.slice(4)
            : '';
        if (rest === '') return label;
        return `${rest[0]?.toUpperCase()}${rest.slice(1)}`;
      };
      const lookupFor = (onlyYou: boolean): Artifact[] =>
        state.outputs.filter(
          (value) =>
            value.deleted !== true &&
            (onlyYou ? visibleToViewer(value) : sharedValue(value)) &&
            (!meAgent ||
              visibilityOf(value.stepId, value.artifactId) === 'all' ||
              visibilityAt(value.stepId) === 'all' ||
              value.owner === this.#ownPeerId),
        );

      const ratedNotes = new Set<string>();
      for (const candidate of reachedSteps) {
        if (candidate.routing !== undefined) ratedNotes.add(candidate.routing.of);
      }
      const ratingIds = new Set(
        [...declarations.values()]
          .filter((info) => info.last.kind === 'rating')
          .map((info) => info.id),
      );

      const roomHasItems = values.some((value) => {
        const info = declarations.get(value.artifactId);
        if (info === undefined || info.last.writer === 'facilitator') return false;
        if (info.last.kind === 'notes') return value.text.trim() !== '';
        return true;
      });

      const scoresFor = (onlyYou: boolean): ReleasedScore[] =>
        values
          .filter(
            (value) =>
              ratingIds.has(value.artifactId) &&
              value.deleted !== true &&
              (onlyYou
                ? !sharedValue(value) && value.owner === this.#ownPeerId
                : sharedValue(value)),
          )
          .map((value) => ({
            ...ratingOf(value),
            rater: value.owner,
            round: stepOrder.get(value.stepId) ?? 0,
          }));

      const curated: SummaryArtifactView[] = [];
      const raw: SummaryArtifactView[] = [];
      for (const info of declarations.values()) {
        // A facilitator's framing statement (purpose, worst result, challenge) is pinned
        // above the board, not a harvest output.
        if (info.last.writer === 'facilitator') continue;
        if (info.last.kind === 'none') continue;
        const allValues = values.filter((value) => value.artifactId === info.id);
        const publicValues = allValues.filter(
          (value) => sharedValue(value) && agentAllows(value, info),
        );
        const privateValues = allValues.filter((value) => ownPrivate(value, info));

        const emit = (artifactValues: readonly Artifact[], onlyYou: boolean): void => {
          if (artifactValues.length === 0) return;
          const scopeValues = values.filter((value) =>
            onlyYou
              ? sharedValue(value) || (value.owner === this.#ownPeerId && visibleToViewer(value))
              : sharedValue(value) && agentAllows(value, info),
          );
          const lookup = lookupFor(onlyYou);
          const allowText = (value: Artifact): boolean =>
            (onlyYou ? visibleToViewer(value) : sharedValue(value)) &&
            (!meAgent ||
              visibilityOf(value.stepId, value.artifactId) === 'all' ||
              visibilityAt(value.stepId) === 'all' ||
              value.owner === this.#ownPeerId);
          const linesFor = (valuesOfArtifact: readonly Artifact[]): string[] => {
            const step = stepById(info.lastStepId);
            const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
            return valuesOfArtifact
              .flatMap((value) =>
                linesOf(state, declared, [value], scopeValues, step?.artifacts ?? [], lookup),
              )
              .filter((line) => line !== '');
          };
          const visibleCardOf = (noteId: string): Artifact | undefined => {
            let best: Artifact | undefined;
            const consider = (value: Artifact): void => {
              if (value.deleted === true || value.noteId !== noteId || !allowText(value)) return;
              if (best === undefined || value.updatedAt >= best.updatedAt) best = value;
            };
            for (const value of scopeValues) consider(value);
            for (const value of lookup) consider(value);
            for (const value of state.artifacts) consider(value);
            return best;
          };
          const fieldsOf = (
            value: Artifact,
          ): Pick<SummaryArtifactView, 'owner' | 'ink' | 'noteId' | 'replyTo'> => ({
            ...(value.scope === 'participant' ? { owner: value.owner } : {}),
            ...(value.ink !== undefined ? { ink: value.ink } : {}),
            ...(value.noteId !== undefined ? { noteId: value.noteId } : {}),
            ...(value.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
          });
          /**
           * The label a summary card carries. Normally the artifact's last declaration names the
           * harvest; a card that a later declaration's `carryStatus`/`dropStatus` left behind is
           * named by the declaration it actually reached (a way never marked to stop stays
           * "Ways to fail", not "What we stop").
           */
          const summaryLabel = (value: Artifact): string => {
            const last = info.last;
            const excluded =
              (last.carryStatus !== undefined &&
                (value.status === undefined || !last.carryStatus.includes(value.status))) ||
              (last.dropStatus !== undefined &&
                value.status !== undefined &&
                last.dropStatus.includes(value.status));
            if (value.stepId !== info.lastStepId && excluded) {
              return declarationAt(value.stepId, info.id)?.label ?? declarationLabelOf(info);
            }
            return declarationLabelOf(info);
          };
          const addCards = (
            target: SummaryArtifactView[],
            declaredValues: readonly Artifact[],
          ): void => {
            // A self-attaching notes artifact is a set of why-chains; each card is its own view
            // stacked under its parent (ADR 0041).
            if (info.last.kind === 'notes' && info.last.attachTo === info.id) {
              for (const chain of chainGroups(declaredValues)) {
                for (const node of chain.nodes) {
                  const value = node.value;
                  const items = linesFor([value]);
                  if (items.length === 0) continue;
                  const parent = value.attachedTo;
                  target.push({
                    label: labelFor(summaryLabel(value), value.owner),
                    ownerName: nameOfOwner(value.owner),
                    items,
                    ...fieldsOf(value),
                    ...(parent !== undefined ? { replyTo: parent } : {}),
                    ...(onlyYou ? { onlyYou: true } : {}),
                  });
                }
              }
              return;
            }
            for (const value of declaredValues) {
              const label = labelFor(summaryLabel(value), value.owner);
              const ownerName = nameOfOwner(value.owner);
              if (info.last.kind === 'list') {
                for (const line of linesFor([value])) {
                  target.push({
                    label,
                    ownerName,
                    items: [line],
                    ...fieldsOf(value),
                    ...(onlyYou ? { onlyYou: true } : {}),
                  });
                }
                continue;
              }
              const items = linesFor([value]);
              if (items.length === 0) continue;
              target.push({
                label,
                ownerName,
                items,
                ...fieldsOf(value),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
          };
          const kind = info.last.kind;
          if (kind === 'score') {
            const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
            if (declared.kind !== 'score' || declared.scale === undefined) return;
            // An anonymous survey reads as totals only: never a per-answer card.
            if (declared.anonymous === true && onlyYou) return;
            const newest = new Map<string, Artifact>();
            for (const value of artifactValues) {
              const previous = newest.get(value.owner);
              if (previous === undefined || value.updatedAt >= previous.updatedAt) {
                newest.set(value.owner, value);
              }
            }
            const step = stepById(info.lastStepId);
            const lines = linesOf(
              state,
              declared,
              [...newest.values()],
              scopeValues,
              step?.artifacts ?? [],
              lookup,
            ).filter((line) => line !== '');
            if (lines.length === 0) return;
            curated.push({
              label: declarationLabelOf(info),
              ownerName: '',
              items: lines,
              ...(onlyYou ? { onlyYou: true } : {}),
            });
            return;
          }
          if (kind === 'choice' && info.last.consent === true) {
            const optionDefs = info.last.options?.length
              ? info.last.options
              : [
                  { id: 'agree', label: 'Agree' },
                  { id: 'not-yet', label: 'Not yet' },
                  { id: 'object', label: 'Object' },
                ];
            const targetCards = scopeValues.filter(
              (value) =>
                value.artifactId === info.last.of &&
                value.noteId !== undefined &&
                value.deleted !== true,
            );
            const consents =
              info.last.of !== undefined
                ? consentStateOf(state, block, entryIndex, info.last.of)
                : undefined;
            const cardStateById = new Map(
              (consents?.cards ?? []).map((card) => [card.noteId, card]),
            );
            for (const card of targetCards) {
              const noteId = card.noteId as string;
              const version = proposalVersionOf(card);
              const tallies = optionDefs.map((option) => {
                const voters = artifactValues
                  .filter((value) => {
                    const records = parseChoiceValue(value.text).history.filter(
                      (record) => record.noteId === noteId && record.version === version,
                    );
                    const last = records[records.length - 1];
                    return last?.option === option.id;
                  })
                  .map((value) => value.owner);
                return {
                  option: option.id,
                  label: option.label,
                  count: voters.length,
                  voters,
                };
              });
              const cardState = cardStateById.get(noteId);
              const verdict = verdictOf(
                {
                  outcome: cardState?.status as never,
                  tallies,
                  version,
                  ...(cardState !== undefined
                    ? {
                        noAnswer: cardState.noAnswer,
                        lazyConsent: cardState.lazyConsent,
                        confirmed: cardState.confirmed,
                      }
                    : {}),
                },
                true,
              );
              curated.push({
                label: labelFor(declarationLabelOf(info), card.owner),
                ownerName: nameOfOwner(card.owner),
                items: [visibleCardOf(noteId)?.text ?? 'a card'],
                badge: verdict.label,
                ...fieldsOf(card),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            return;
          }
          if (ratedNotes.has(info.id) && ratingIds.size > 0) {
            // 25/10 Crowdsourcing: ideas ranked by their released score totals.
            const cards: RatedCard[] = artifactValues
              .filter((value) => value.noteId !== undefined)
              .map((value) => ({
                noteId: value.noteId as string,
                text: value.text,
                ownerName: nameOfOwner(value.owner),
                mine: value.owner === this.#ownPeerId,
              }));
            const scores = scoresFor(onlyYou);
            const ranked = rankCards(cards, scores);
            const rankedById = new Map(ranked.map((card) => [card.noteId, card]));
            const valueByNote = new Map(
              artifactValues.flatMap((value) =>
                value.noteId !== undefined ? [[value.noteId, value] as const] : [],
              ),
            );
            const ordered = [...ranked, ...cards.filter((card) => !rankedById.has(card.noteId))];
            for (const card of ordered) {
              const value = valueByNote.get(card.noteId);
              if (value === undefined) continue;
              const score = rankedById.get(card.noteId);
              const item =
                score === undefined
                  ? card.text
                  : `${card.text} — ${score.total} ${score.total === 1 ? 'point' : 'points'} (${score.count} ${score.count === 1 ? 'score' : 'scores'})`;
              curated.push({
                label: labelFor(declarationLabelOf(info), value.owner),
                ownerName: nameOfOwner(value.owner),
                items: [item],
                ...fieldsOf(value),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            return;
          }
          if (kind === 'votes') {
            const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
            const pointsPerDot = declared.step ?? 1;
            const candidates = new Map<
              string,
              {
                readonly forOwner: string;
                readonly entry: string;
                readonly note: string | undefined;
                count: number;
              }
            >();
            for (const record of artifactValues) {
              for (const dot of votesOf(record)) {
                if (dot.side !== 'yes') continue;
                const key = `${dot.for}\u0000${dot.entry}\u0000${dot.note ?? ''}`;
                const existing = candidates.get(key);
                if (existing !== undefined) existing.count += pointsPerDot;
                else {
                  candidates.set(key, {
                    forOwner: dot.for,
                    entry: dot.entry,
                    note: dot.note,
                    count: pointsPerDot,
                  });
                }
              }
            }
            for (const candidate of [...candidates.values()].sort(
              (first, second) => second.count - first.count,
            )) {
              let item: string;
              let ownerName: string;
              let labelOwner: string;
              let fields: Pick<SummaryArtifactView, 'owner' | 'ink' | 'noteId' | 'replyTo'>;
              if (candidate.note !== undefined) {
                const card = visibleCardOf(candidate.note);
                const owner = card?.owner ?? candidate.forOwner;
                item = card?.text ?? 'a card';
                ownerName = nameOfOwner(owner);
                labelOwner = owner;
                fields = card !== undefined ? fieldsOf(card) : {};
              } else {
                const target =
                  stepById(info.lastStepId)?.artifacts.find(
                    (artifact) => artifact.id === candidate.entry,
                  ) ?? declarations.get(candidate.entry)?.last;
                ownerName = nameOfOwner(candidate.forOwner);
                labelOwner = candidate.forOwner;
                item = `${ownerName}’s ${target?.label ?? candidate.entry}`;
                fields = target?.scope === 'group' ? {} : { owner: candidate.forOwner };
              }
              const badge =
                pointsPerDot === 1
                  ? `${candidate.count} ${candidate.count === 1 ? 'dot' : 'dots'}`
                  : `${candidate.count} ${candidate.count === 1 ? 'point' : 'points'}`;
              curated.push({
                label: labelFor(declarationLabelOf(info), labelOwner),
                ownerName,
                items: [item],
                badge,
                ...fields,
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            return;
          }
          if (kind === 'placement') {
            const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
            const step = stepById(info.lastStepId);
            const board =
              step?.surface?.board === undefined
                ? undefined
                : block.boards?.find((candidate) => candidate.id === step.surface?.board);
            const placements = new Map<
              string,
              Array<{ readonly owner: string; readonly values: Readonly<Record<string, number>> }>
            >();
            const cardOrder: string[] = [];
            for (const value of artifactValues) {
              for (const [noteId, axes] of Object.entries(placementsOf(value))) {
                if (!placements.has(noteId)) cardOrder.push(noteId);
                const entries = placements.get(noteId) ?? [];
                entries.push({ owner: value.owner, values: axes });
                placements.set(noteId, entries);
              }
            }
            const items: string[] = [];
            const pct = (value: number): string => `${Math.round(value * 100)}%`;
            for (const noteId of cardOrder) {
              const entries = placements.get(noteId) ?? [];
              for (const axis of declared.axes ?? []) {
                const points = entries
                  .map((entry) => entry.values[axis])
                  .filter((value): value is number => typeof value === 'number');
                if (points.length === 0) continue;
                const name =
                  board?.axes?.find((candidate) => candidate.id === axis)?.label ??
                  step?.artifacts.find((candidate) => candidate.id === axis)?.label ??
                  axis;
                const low = Math.min(...points);
                const high = Math.max(...points);
                const spread =
                  points.length === 1
                    ? `${name}: one placement at ${pct(low)}`
                    : low === high
                      ? `${name}: everyone at ${pct(low)} (${points.length})`
                      : `${name}: range ${pct(low)}–${pct(high)} across ${points.length} people`;
                items.push(`“${visibleCardOf(noteId)?.text ?? 'a card'}” — ${spread}`);
              }
            }
            if (items.length > 0) {
              curated.push({
                label: labelFor(declarationLabelOf(info), ''),
                ownerName: '',
                items,
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            return;
          }
          if (
            kind === 'notes' &&
            info.last.slots !== undefined &&
            info.last.slots.length > 0 &&
            info.last.sentence !== undefined
          ) {
            const declared = declarationAt(info.lastStepId, info.id) ?? info.last;
            const dotsByNote = new Map<string, number>();
            for (const value of lookup) {
              for (const dot of votesOf(value)) {
                if (dot.side !== 'yes' || dot.note === undefined || dot.entry !== info.id) continue;
                dotsByNote.set(dot.note, (dotsByNote.get(dot.note) ?? 0) + 1);
              }
            }
            const cards: StatementCardInput[] = artifactValues.flatMap((value) =>
              value.noteId === undefined || value.slot === undefined || value.text.trim() === ''
                ? []
                : [
                    {
                      artifactId: value.artifactId,
                      noteId: value.noteId,
                      owner: value.owner,
                      ownerName: nameOfOwner(value.owner),
                      text: value.text,
                      slot: value.slot,
                      dots: dotsByNote.get(value.noteId) ?? 0,
                    },
                  ],
            );
            const assembled = assembleStatement(declared.sentence, declared.slots ?? [], cards);
            // A complete sentence reads as one line; an unassembled one omits the template
            // tokens and lists each slot's part instead (contract #14).
            if (assembled.complete) {
              curated.push({
                label: 'Assembled statement',
                ownerName: '',
                items: [assembled.sentence],
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            } else {
              curated.push({
                label: 'Statement parts',
                ownerName: '',
                items: assembled.slots.map((pick) =>
                  pick.winner !== null
                    ? `${pick.label}: ${pick.winner.text}`
                    : `${pick.label}: not chosen yet`,
                ),
                ...(onlyYou ? { onlyYou: true } : {}),
              });
            }
            addCards(raw, artifactValues);
            return;
          }
          let isCurated: boolean;
          if (kind === 'commitment' || kind === 'position' || kind === 'links' || kind === 'grid') {
            isCurated = true;
          } else if (kind === 'list') {
            isCurated = info.lastIndex === finalIndex || info.last.carry === 'none';
          } else if (kind === 'notes') {
            isCurated =
              info.last.held === true ||
              info.last.carryStatus !== undefined ||
              info.last.dropStatus !== undefined ||
              info.last.carry === 'group' ||
              (info.lastIndex === finalIndex && info.firstIndex !== 0);
          } else {
            isCurated = false;
          }
          if (isCurated) addCards(curated, artifactValues);
          else if (kind === 'notes') addCards(raw, artifactValues);
        };
        emit(publicValues, false);
        emit(privateValues, true);
      }

      return curated.length > 0
        ? { artifacts: curated, notes: raw, roomHasItems }
        : { artifacts: raw, notes: [], roomHasItems };
    };
    const remainingMs = remainingForClient(state.timer, this.#hostOffset(), this.#now());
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
            ...(activeTurnRecord.seconds !== undefined
              ? { seconds: activeTurnRecord.seconds }
              : {}),
            remainingMs:
              activeTurnRecord.seconds !== undefined && activeTurnRecord.turnEndsAt !== undefined
                ? Math.max(0, activeTurnRecord.turnEndsAt - this.#hostOffset() - this.#now())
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
        };
      });
    const summaryContent = summaryOutputs();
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
    for (const artifact of declared) {
      if (artifact.kind === 'none' || artifact.kind === 'score') continue;
      const mine = state.artifacts
        .filter((value) => value.artifactId === artifact.id && value.stepId === step?.id)
        .filter(visible);
      const shown = mine.length > 0 ? mine : [undefined];
      for (const value of shown) {
        const owner = value?.owner ?? (artifact.scope === 'group' ? '' : this.#ownPeerId);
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
          owner === this.#ownPeerId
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
        const bornStructure = value !== undefined ? bornStructureOf(value) : undefined;
        artifacts.push({
          artifactId: artifact.id,
          kind: artifact.kind,
          scope: artifact.scope,
          // The definition's own wording ("My 15%"), falling back to the id for a plan that
          // declares no label.
          label,
          declarationLabel: rawLabel,
          held: value?.held === true,
          owner,
          text: value?.text ?? '',
          entries: kindIsList(artifact.kind) ? listOf(value) : [],
          ownerName: owner === '' ? '' : nameOfOwner(owner),
          stepId: value?.stepId ?? step?.id ?? '',
          ...(value?.noteId !== undefined ? { noteId: value.noteId } : {}),
          ...(value !== undefined ? { bornStepId: value.bornStepId ?? value.stepId } : {}),
          ...(bornStructure !== undefined ? { bornStructure } : {}),
          ...(value?.pos ? { pos: { ...value.pos } } : {}),
          ...(value?.zone !== undefined ? { zone: value.zone } : {}),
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
            ? { reveal: resolvedRevealOf(artifact) }
            : artifact.reveal !== undefined
              ? { reveal: artifact.reveal }
              : {}),
          ...(artifact.due === true ? { due: true } : {}),
          ...(artifact.joinable === true ? { joinable: true } : {}),
          ...(artifact.attachTo !== undefined ? { attachTo: artifact.attachTo } : {}),
          ...(value?.attachedTo !== undefined ? { attachedTo: value.attachedTo } : {}),
          ...(value?.slot !== undefined ? { slot: value.slot } : {}),
          ...(artifact.multiple === true ? { multiple: true } : {}),
          ...(value?.due !== undefined ? { dueDate: value.due } : {}),
          ...(helpers !== undefined
            ? { helpers: [...helpers], joined: helpers.includes(this.#ownPeerId) }
            : {}),
          ...(value?.status !== undefined ? { status: value.status } : {}),
          ...(value?.statusBy !== undefined ? { statusBy: value.statusBy } : {}),
          ...(value?.reason !== undefined ? { reason: value.reason } : {}),
          ...(value?.ink !== undefined ? { ink: value.ink } : {}),
          ...(value?.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
          ...(value?.review !== undefined ? { review: value.review } : {}),
          ...(value?.reviewBy !== undefined ? { reviewBy: value.reviewBy } : {}),
          ...(value?.driver !== undefined ? { driver: value.driver } : {}),
          ...(value?.rule !== undefined ? { rule: value.rule } : {}),
          ...(value?.version !== undefined ? { version: value.version } : {}),
          ...(value?.confirmedVersion !== undefined
            ? { confirmedVersion: value.confirmedVersion }
            : {}),
          ...(value?.outcome !== undefined ? { outcome: value.outcome } : {}),
          ...(value?.timeBoxMinutes !== undefined ? { timeBoxMinutes: value.timeBoxMinutes } : {}),
          ...(artifact.topic === true ? { topic: true as const } : {}),
          ...(artifact.versioned === true ? { versioned: true } : {}),
          ...(artifact.review === true ? { reviewable: true } : {}),
          ...(artifact.driver === true ? { driverLine: true } : {}),
          ...(artifact.rules !== undefined ? { rules: [...artifact.rules] } : {}),
          ...(value?.relayedBy !== undefined ? { relayedBy: nameOfOwner(value.relayedBy) } : {}),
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
          ...(artifact.kind === 'links' && value !== undefined ? linkView(value.text) : {}),
          ...(artifact.kind === 'position' && value !== undefined
            ? { position: positionOfText(value.text) }
            : {}),
        });
      }
    }
    const votes = declared.find((artifact) => artifact.kind === 'votes');
    const votesStep = votes?.step ?? 1;
    const dots: DotCount[] = votes
      ? countDots(
          state.artifacts.filter(
            (value) => value.artifactId === votes.id && value.stepId === step?.id,
          ),
          votesStep,
        )
      : [];
    // The dots this person cast in the running step: their own votes value, read as targets.
    const myDots = (
      votes
        ? state.artifacts.filter(
            (value) =>
              value.artifactId === votes.id &&
              value.stepId === step?.id &&
              value.owner === this.#ownPeerId,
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
            ownPeerId: this.#ownPeerId,
            ownGroupId: ownGroup?.id,
            nameOfOwner,
            visible,
            agent: meAgent,
            visibilityOf,
          };
    const placements = primitiveContext === null ? [] : placementViews(primitiveContext);
    const choices = primitiveContext === null ? [] : choiceViews(primitiveContext);
    const grids = primitiveContext === null ? [] : gridViews(primitiveContext);
    const scores = primitiveContext === null ? [] : scoreViews(primitiveContext);
    const sealed = primitiveContext === null ? [] : sealedViews(primitiveContext);
    const slotTallyViews = primitiveContext === null ? [] : slotTallies(primitiveContext);
    const heldCounts = primitiveContext === null ? {} : heldCountsOf(primitiveContext);
    const boards = boardViews(state, nameOfOwner);
    const dueForReview = dueForReviewViews(state);
    const openCommitments = openCommitmentViews(state);
    const openSeats = step === undefined ? undefined : openSeatsView(state, step, this.#ownPeerId);
    const timer = step?.timer;
    const gateConfig =
      span !== null
        ? viewerNode !== undefined && step?.tempo?.kind === 'cohort'
          ? step.tempo.gate
          : undefined
        : step?.tempo?.kind === 'async'
          ? step.tempo.gate
          : undefined;
    const gate: GateView | null = (() => {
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
        remainingMs:
          deadlineAt === null ? null : Math.max(0, deadlineAt - this.#hostOffset() - this.#now()),
        quorum:
          gateConfig.quorum === undefined
            ? null
            : { needed: gateQuorumNeeded(gateConfig.quorum, eligiblePeers.length), have },
        done: {
          count: done.length,
          total: eligiblePeers.length,
          mine: done.includes(this.#ownPeerId),
        },
        whenAllDone: gateConfig.whenAllDone === true,
        hand: gateConfig.hand === true,
        silence: gateConfig.silence,
        abstained: abstained.map(nameOf),
      };
    })();
    const tempo: 'sync' | 'async' =
      span !== null || step?.tempo?.kind === 'async' ? 'async' : 'sync';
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
            return { ownerName: nameOfOwner(member.owner), text: value?.text ?? '' };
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
      .filter(([first, second]) => first === this.#ownPeerId || second === this.#ownPeerId)
      .map(([first, second]) => (first === this.#ownPeerId ? second : first))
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
                    value.artifactId === priorVotes.id,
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
              return {
                owner: value.owner,
                ownerName: nameOfOwner(value.owner),
                text,
                ...(value.noteId !== undefined ? { noteId: value.noteId } : {}),
                ...(dots !== undefined ? { dots } : {}),
                ...(value.status !== undefined ? { status: value.status } : {}),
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
    const warning = advanceWarning(state);
    return {
      started: state.current !== null,
      stopped: state.stopped,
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
      prompt: entry?.prompt ?? step?.prompt ?? '',
      stepIndex: viewStepIndex,
      stepCount: structure?.steps.length ?? 0,
      structureId: structure?.id ?? '',
      structureTitle: structure?.title ?? '',
      structureIndex,
      structureCount: state.string.steps.length,
      round: runningRound(state),
      rounds: state.timer?.rounds ?? step?.rounds ?? 1,
      skippedSteps: skipViews(state.skipped),
      nextSkips: skipViews(skippedOnAdvance(state)),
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
        joinedAt: member.joinedAt,
        ...(member.invited === true ? { invited: true } : {}),
        ...(member.kind === 'guest' && member.guest !== undefined ? { guest: true } : {}),
      })),
      roomHost: state.roomHost,
      acting: state.acting?.peer ?? null,
      groups,
      myGroup: myGroup ?? null,
      role:
        step === undefined ? undefined : roleInGroup(step, myMembers, this.#ownPeerId, spotlight),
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
      myCard: overview ? null : myCard,
      myScore: overview ? null : myScore,
      routing: overview ? null : routingView,
      ratings: overview ? [] : ratings,
      countdown: overview ? false : countdown,
      releasable: overview ? [] : releasable,
      structureSteps: (structure?.steps ?? []).map((candidate) => ({
        id: candidate.id,
        title: candidate.title,
        ...(ratedIdsOf(candidate).length > 0 ? { rated: ratedIdsOf(candidate) } : {}),
        ...(candidate.surface?.activeZone !== undefined
          ? { activeZone: candidate.surface.activeZone }
          : {}),
      })),
      harvest: overview ? [] : harvest,
      artifacts: overview ? [] : artifacts,
      promptAnswers,
      dots: overview ? [] : dots,
      myDots: overview ? [] : myDots,
      placements: overview ? [] : placements,
      choices: overview ? [] : choices,
      grids: overview ? [] : grids,
      scores: overview ? [] : scores,
      sealed: overview ? [] : sealed,
      slotTallies: overview ? [] : slotTallyViews,
      boards,
      dueForReview,
      openCommitments,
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
              const hostNow = this.#now() + this.#hostOffset();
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
      refusal: this.#refusal,
      refusalId: this.#refusalId,
      refusedCommand: this.#refusedCommand,
      agent: meAgent,
      capabilities: me ? [...me.capabilities] : [],
      visibility: step?.visibility ?? 'group',
      processChanges: activeProcessChangesOf(state).map((change) => {
        const tally = processChangeTallyOf(state, change);
        const answers = processChangeAnswerNames(state, change);
        const proposer = state.roster.find((member) => member.peer === change.by);
        const mine =
          [...change.answers].reverse().find((answer) => answer.peer === this.#ownPeerId)?.option ??
          null;
        const mineMember = state.roster.find((member) => member.peer === this.#ownPeerId);
        const eligible =
          !meAgent &&
          mineMember !== undefined &&
          tally.eligible.includes(this.#ownPeerId) &&
          holds(mineMember, 'contribute');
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
          canWithdraw: change.by === this.#ownPeerId,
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
            ? expansionConsentOf(state, proposal, this.#now() + this.#hostOffset())
            : undefined;
        const mine =
          proposal.kind === 'agenda-expansion'
            ? ([...(state.expansionAnswers ?? [])]
                .filter(
                  (answer) => answer.proposalId === proposal.id && answer.peer === this.#ownPeerId,
                )
                .at(-1)?.option ?? null)
            : null;
        return {
          id: proposal.id,
          by: proposal.by,
          byName: proposal.kind === 'agenda-expansion' ? 'the expansion rule' : nameOf(proposal.by),
          title:
            proposal.kind === 'agenda-expansion' ? 'Expansion proposal' : proposal.string.title,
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
              ...(step.surface.direction !== undefined
                ? { direction: step.surface.direction }
                : {}),
              ...(step.surface.highlight ? { highlight: [...step.surface.highlight] } : {}),
              ...(step.surface.drawingsFrom !== undefined
                ? { drawingsFrom: [...step.surface.drawingsFrom] }
                : {}),
              ...(step.surface.weaveFrom !== undefined
                ? { weaveFrom: step.surface.weaveFrom }
                : {}),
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
              (artifact) => artifact.held === true && resolvedRevealOf(artifact) === 'release',
            )
            .map((artifact) => artifact.id),
      heldCounts: overview ? {} : heldCounts,
      trail: overview ? [] : trail,
      priorRungs: overview ? [] : priorRungs,
      entryTags: overview ? [] : entryTags,
      activity: activityOf(state, this.log),
    };
  }

  /** Release the peer's listeners (page teardown). */
  close(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#listeners.clear();
  }

  // ------------------------------------------------- host handover (Phase 4)

  /**
   * The `FlowHost` this session runs, when it is the state host. The resilience layer
   * attaches its commit rule and its replication to exactly this object: one engine host, so
   * a command is numbered once.
   */
  get hostForShare(): FlowHost | null {
    return this.#host;
  }

  /** The state this browser holds (for the replication stream's seed). */
  get state(): SessionState {
    return this.#state();
  }

  /** The replica this participant keeps (null for the state host). */
  get peerForShare(): FlowPeer | null {
    return this.#peer;
  }

  /**
   * Address another host from now on (a participant). The replica's own sends — a command, a
   * knock, a snapshot request — go to whoever is the host, so a migration must move this
   * address as well as the view's.
   */
  followHost(peer: string): void {
    if (this.#peer) this.#peer.setHost(peer);
  }

  /**
   * Take the state host role over: a promoted deputy becomes the host on its own socket with
   * the state it replicated, seq and all (ADR 0026). The views this session renders do not
   * change shape — only who they are computed from.
   */
  promoteToHost(
    peer: string,
    state: SessionState,
    term: number,
    log?: readonly SequencedEvent[],
    options: { readonly ownerReclaim?: boolean } = {},
  ): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    void term;
    const host = new FlowHost({
      sessionId: this.#sessionId,
      stateHost: peer,
      transport: this.#transport,
      clock: { now: this.#now },
      stateHostName: this.#ownName,
      selfPeerId: peer,
      addressTo: (candidate) => candidate,
      checkCommand: checkCommandPlans,
    });
    // The events this node replicated are its history: handing them over lets the promoted
    // host keep replicating it to its own deputy (ADR 0026), rather than starting a log that
    // skips everything the room already saw.
    // A state at seq 0 is nothing the room said (a returning owner that reclaims a room nobody
    // had run yet): the new host's own bootstrap — itself, named, as the room's host — is the
    // room. Anything else is adopted, and a node with no roster entry of its own yet is
    // admitted under its display name, never its socket id.
    if (state.seq > 0) {
      host.adopt(state, log, {
        name: this.#ownName,
        ...(options.ownerReclaim === true ? { ownerReclaim: true } : {}),
      });
    }
    this.#log = [...(log ?? this.#log)].slice(-500);
    this.#host = host;
    this.#peer = null;
    this.#announce();
  }
}

/** True when an artifact kind holds a list of entries. */
function kindIsList(kind: string): boolean {
  return kind === 'list';
}

/** The entries of a list artifact ("a short list"), or none for an empty value. */
function listOf(value: { readonly text: string } | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value.text) as unknown;
    if (Array.isArray(parsed))
      return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    // Not JSON: the text is its own single entry.
  }
  return value.text === '' ? [] : [value.text];
}

/** A link card's ends and relation, read from the text the `link` command wrote. */
function linkView(text: string): { ends: [string, string]; relation: string } {
  const value = JSON.parse(text) as { from: string; to: string; relation: string };
  return { ends: [value.from, value.to], relation: value.relation };
}

/** A position value's per-axis numbers, from its JSON text; empty when the text is not one. */
function positionOfText(text: string): Record<string, number> {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

/** How many dots each entry of a voting step has drawn. */
function countDots(
  artifacts: readonly { readonly text: string; readonly owner: string }[],
  step = 1,
): DotCount[] {
  const counts = new Map<string, DotCount>();
  for (const artifact of artifacts) {
    let dots: unknown;
    try {
      dots = JSON.parse(artifact.text) as unknown;
    } catch {
      continue;
    }
    if (!Array.isArray(dots)) continue;
    for (const dot of dots) {
      if (typeof dot !== 'object' || dot === null) continue;
      const record = dot as Record<string, unknown>;
      if (typeof record['entry'] !== 'string' || typeof record['for'] !== 'string') continue;
      const note = typeof record['note'] === 'string' ? record['note'] : undefined;
      const key = `${record['for']}\u0000${record['entry']}\u0000${note ?? ''}`;
      const current = counts.get(key);
      const voters = current?.voters ?? [];
      const dots = (current?.dots ?? 0) + 1;
      counts.set(key, {
        forOwner: record['for'],
        forId: record['entry'],
        ...(note !== undefined ? { forNote: note } : {}),
        dots,
        points: dots * step,
        voters: voters.includes(artifact.owner) ? voters : [...voters, artifact.owner],
      });
    }
  }
  return [...counts.values()];
}

/** The capability a command needs, exposed for the UI's disabled states. */
export function capabilityFor(type: Command['type']): string | null {
  return COMMAND_CAPABILITY[type] ?? null;
}

/** True when `value` is a capability the engine knows (for knock requests). */
export { isCapability };
