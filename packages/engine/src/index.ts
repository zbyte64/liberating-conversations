/**
 * `@libcon/engine` — the isomorphic flow engine (ROADMAP Phase 2; LS strings in Phase 3).
 *
 * Everything here is pure: no clock, no randomness, no I/O, no ambient state. A caller
 * injects a `Clock` (the state host's) and, with the `start` command, the plans of the string
 * it runs. That is what lets the same code run on the state host, in every participant's
 * browser, and in a Node test with a fixed clock — and what lets a host run a structure the
 * engine has never heard of.
 *
 * - `model.ts` — the vocabulary: commands, events, state, plans, string entries.
 * - `capabilities.ts` — capabilities, and the roles derived from them.
 * - `state.ts` — creating a session and applying one event (pure reducer).
 * - `commands.ts` — validating a command, the grouping each step imposes, carry-overs, votes.
 * - `host.ts` — the state host: command → validated → sequenced events.
 * - `replica.ts` — a peer's replica, gap detection and snapshots.
 * - `timers.ts` — end-timestamp timers rendered through a clock offset.
 * - `grouping.ts` — the grouping algorithms (pairs, merge, groupsOf, rotations, exact, callout).
 * - `room.ts` — the flow session over an injected transport (host side and peer side).
 * - `drawing.ts` — the drawing mark codec, page capacity and the ink allowance (contract §2.4).
 */
export {
  DRAWING_COLOURS,
  INK_BUDGET,
  MAX_INK,
  MAX_MARK_CHARS,
  MAX_POINTS,
  MAX_STAMPS,
  MAX_STROKES,
  PAGE,
  SYMBOLS,
  capacityRefusal,
  decodeMark,
  decodeMarks,
  encodeMark,
  fitPoints,
  inkAllowance,
  simplify,
  type DrawingSymbol,
  type Mark,
  type Point,
  type Stamp,
  type Stroke,
} from './drawing.js';
export {
  AGENT_CAPABILITIES,
  CAPABILITIES,
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  holds,
  isCapability,
  rolesOf,
  type CapabilityName,
} from './capabilities.js';
export { clientOfGroup, roleInGroup, spotlightOfStep, type StepRole } from './roles.js';
export { positionOf } from './cohort.js';
export {
  COMMAND_CAPABILITY,
  COMMAND_TYPES,
  beginRotation,
  carryArtifacts,
  choicesOf,
  currentEntry,
  currentStep,
  currentStructure,
  DELEGABLE,
  evaluateGate,
  extendedRotation,
  fillSummary,
  finishStructure,
  gateDeadlineAt,
  groupsForStep,
  listOf,
  advanceHold,
  advanceWarning,
  nextStructure,
  ownerOf,
  partnershipsOf,
  recordRound,
  rotationRound,
  placementsOf,
  runningRound,
  skippedOnAdvance,
  seatRotation,
  statementReadOnly,
  stringFor,
  tickGate,
  validateCommand,
  votePointsOf,
  votesOf,
  type CommandContext,
  type Placements,
  type RotationOptions,
  type VoteDot,
  type VotePoint,
} from './commands.js';
export {
  all,
  callers,
  core,
  exactGroups,
  flattenGroups,
  fold,
  groupsOf,
  hashSeed,
  merge,
  pairingsOfCircle,
  pairKey,
  pairs,
  placeLateJoiners,
  rotatePairs,
  roundRobinRounds,
  solo,
  type PlacementRule,
  type Unit,
} from './grouping.js';
export {
  actingCandidateOf,
  DEFAULT_RATE_LIMIT,
  fixedClock,
  SessionHost,
  type Clock,
  type HostResult,
  type ManualClock,
  type RateLimit,
} from './host.js';
export type {
  Artifact,
  ArtifactPlan,
  BoardPlan,
  SvgBoardAxis,
  SvgBoardPlan,
  SvgBoardSlot,
  Capability,
  CarryOver,
  Cluster,
  CohortNode,
  CohortSpan,
  CommitmentJoin,
  Command,
  CommandResult,
  Event,
  Gate,
  GateCloseReason,
  GateState,
  Group,
  GroupingPlan,
  LsStringPlan,
  NoteOrigin,
  OpenSeats,
  PendingKnock,
  RejectionReason,
  RoleRound,
  RotationState,
  SequencedEvent,
  SessionMember,
  SessionSettings,
  SessionState,
  SkippedStep,
  Spotlight,
  Station,
  StationWalk,
  StepPlan,
  StepPosition,
  StepRef,
  StringEntry,
  StringProposal,
  StructurePlan,
  SummaryState,
  Tempo,
  TimerState,
} from './model.js';
export {
  applyOrRequestSnapshot,
  Replica,
  replay,
  restore,
  snapshotOf,
  type ApplyOutcome,
  type Snapshot,
} from './replica.js';
export {
  BOARD_STEP_ID,
  applyEvent,
  boardNotesOf,
  cloneState,
  createSession,
  emptyString,
  gateEligible,
  groupOf,
  helpersOf,
  lobbyEntryOf,
  memberOf,
  redactForAgent,
  releasedAt,
  seatsOf,
  unique,
} from './state.js';
export {
  ratingOf,
  routedTo,
  routeRound,
  routingOrder,
  shuffleMapping,
  type Rating,
  type RoutedCard,
  type RoutingDeal,
} from './routing.js';
export {
  isVisibleTo,
  redactEventForViewer,
  redactStateForViewer,
  visibleOutputs,
} from './privacy.js';
export {
  chainGroups,
  commitmentLine,
  linesOf,
  ownerLabel,
  stepArtifacts,
  structureOf,
  valuesAt,
  type ChainCard,
  type ChainGroup,
  type ChainNode,
} from './readable.js';
export {
  formatRemaining,
  isFinished,
  isRunning,
  remainingForClient,
  remainingOnHostClock,
} from './timers.js';
export {
  capabilityFor,
  FlowHost,
  FlowPeer,
  planString,
  type FlowInbound,
  type FlowTransport,
} from './room.js';
export {
  DeputyReplica,
  HostResilience,
  missingRange,
  pickDeputy,
  rankDeputies,
  reconcile,
  ResilientSession,
  RESILIENCE_TIMING,
  type PeerLivenessView,
  type PromotionInfo,
  type ResilienceLink,
  type ResilienceTiming,
} from './resilience.js';
export { invitedPeerId, isSeatValue, seatHash, seatSecretFromBytes } from './seat.js';
