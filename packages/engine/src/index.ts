/**
 * `@libcon/engine` — the isomorphic flow engine (ROADMAP Phase 2).
 *
 * Everything here is pure: no clock, no randomness, no I/O, no ambient state. A caller
 * injects a `Clock` (the state host's) and the structure definitions to interpret. That is
 * what lets the same code run on the state host, in every participant's browser, and in a
 * Node test with a fixed clock.
 *
 * - `model.ts` — the vocabulary: commands, events, state.
 * - `capabilities.ts` — capabilities, and the roles derived from them.
 * - `state.ts` — creating a session and applying one event (pure reducer).
 * - `commands.ts` — validating a command, and the grouping each step imposes.
 * - `host.ts` — the state host: command → validated → sequenced events.
 * - `replica.ts` — a peer's replica, gap detection and snapshots.
 * - `timers.ts` — end-timestamp timers rendered through a clock offset.
 * - `grouping.ts` — the grouping algorithms (pairs, merge, groupsOf, rotations, late joiners).
 */
export {
  CAPABILITIES,
  HOST_CAPABILITIES,
  holds,
  isCapability,
  rolesOf,
  type CapabilityName,
} from './capabilities.js';
export {
  COMMAND_CAPABILITY,
  COMMAND_TYPES,
  carryArtifacts,
  currentStep,
  DELEGABLE,
  groupsForStep,
  validateCommand,
  type StructureLookup,
} from './commands.js';
export {
  all,
  flattenGroups,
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
export { fixedClock, SessionHost, type Clock, type HostResult, type ManualClock } from './host.js';
export type {
  Artifact,
  Capability,
  Command,
  CommandResult,
  Event,
  Group,
  PendingKnock,
  RejectionReason,
  SequencedEvent,
  SessionMember,
  SessionSettings,
  SessionState,
  StepPosition,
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
  applyEvent,
  cloneState,
  createSession,
  groupOf,
  lobbyEntryOf,
  memberOf,
  unique,
} from './state.js';
export {
  formatRemaining,
  isFinished,
  isRunning,
  remainingForClient,
  remainingOnHostClock,
} from './timers.js';
export { capabilityFor, FlowHost, FlowPeer, type FlowInbound, type FlowTransport } from './room.js';
