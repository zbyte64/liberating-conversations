/**
 * The engine's vocabulary: what a session *is* (state), what peers ask for (commands) and
 * what the state host announces (events). See ROADMAP §3 "Core model".
 *
 * Everything here is plain data. Commands are requests — an unprivileged peer may send any
 * of them; the engine decides whether they are permitted and whether they make sense in the
 * current state, then turns them into events. Events are facts: they carry the seq the state
 * host assigned and are applied in order by every peer.
 *
 * The engine is pure: no clock, no randomness, no I/O. A peer id is an opaque string chosen
 * by the caller (the transport's relay id, or any stable id in a test).
 */

/** One person's role in the session, per ROADMAP §3. */
export interface SessionMember {
  /** Opaque, stable id of the peer in this room. */
  readonly peer: string;
  /** Free-text display name, chosen per session. */
  readonly name: string;
  /**
   * The capabilities this member holds. `host:*` capabilities are ordinary capabilities:
   * the host holds them at admission, and the host may grant any of them to someone else.
   */
  readonly capabilities: readonly string[];
  /** Agent peers are flagged so the UI can badge them and so agents can be excluded. */
  readonly agent: boolean;
  /** Admission order, used to pick deterministic tie-breaks (e.g. a new host). */
  readonly joinedAt: number;
}

/** Where the session is in its structure: an index into the structure's steps. */
export interface StepPosition {
  readonly structureId: string;
  /** Index into the structure's `steps`. */
  readonly stepIndex: number;
}

/**
 * One group of participants in the current step.
 *
 * `members` are peer ids. `artifactId` values are the ids the step's artifacts use, so a
 * later step that carries artifacts `own` can find a person's notes.
 */
export interface Group {
  readonly id: string;
  readonly members: readonly string[];
}

/**
 * One artifact value. Notes are free text; the step's artifact declares its kind, scope and
 * carry rule.
 */
export interface Artifact {
  readonly stepId: string;
  readonly artifactId: string;
  /**
   * Who the value belongs to: a peer id for a participant-scoped artifact, a group id for a
   * group-scoped one. This is what makes "my notes" unambiguous — an agent or a neighbour
   * reading the same state sees other people's notes as their own owner's.
   */
  readonly owner: string;
  /** `participant` or `group`, copied from the artifact declaration that collected it. */
  readonly scope: 'participant' | 'group';
  /** The text a note holds, or a compact JSON value for other kinds. */
  readonly text: string;
  /** The last command that wrote it, so a later write can be ordered and audited. */
  readonly updatedAt: number;
}

/**
 * The timer for the current step, as the state host knows it.
 *
 * `endsAt` is a timestamp on the **host's** clock. Clients render the remaining time using
 * their clock offset for the host, so the engine never has to know any peer's clock.
 * A paused timer keeps `remainingMs` and clears `endsAt`; resuming re-anchors `endsAt`.
 */
export interface TimerState {
  /** The round within the step (1-based), and its length. */
  readonly round: number;
  readonly durationMs: number;
  /** Milliseconds left while paused; undefined while running. */
  readonly remainingMs?: number;
  /** Host-clock timestamp when the running timer ends; undefined while paused. */
  readonly endsAt?: number;
}

/** The authoritative session state, held by the state host and rebuilt by every peer. */
export interface SessionState {
  readonly sessionId: string;
  readonly structure: string;
  /** The peer running the engine: a runtime role, independent of who holds `host:settings`. */
  readonly stateHost: string;
  /** Where every admitted peer is. */
  readonly roster: readonly SessionMember[];
  /** Pending knocks, in arrival order (host-only decisions). */
  readonly lobby: readonly PendingKnock[];
  /** The current structure step, or null before the session starts. */
  readonly current: StepPosition | null;
  readonly groups: readonly Group[];
  readonly artifacts: readonly Artifact[];
  readonly timer: TimerState | null;
  /**
   * Peer ids the host kicked, with the seq of the kick. A kick is permanent for the session:
   * the capability to remove somebody would be pointless if they could knock again.
   */
  readonly banned: readonly string[];
  /** Host-clock timestamp of the last applied event. */
  readonly updatedAt: number;
  /** The highest event seq applied. 0 means "no events yet". */
  readonly seq: number;
}

/** A peer waiting in the lobby. Admitted peers never appear here. */
export interface PendingKnock {
  readonly peer: string;
  readonly name: string;
  readonly agent: boolean;
  readonly requested: readonly string[];
  readonly at: number;
}

/** The capability a command needs; `none` means any admitted participant may send it. */
export type Capability = 'host:admit' | 'host:grant' | 'host:kick' | 'host:settings' | 'facilitate';

/** What one command asks for. */
export type Command =
  | { readonly type: 'admit'; readonly peer: string; readonly capabilities?: readonly string[] }
  | { readonly type: 'deny'; readonly peer: string }
  | { readonly type: 'grant'; readonly peer: string; readonly capabilities: readonly string[] }
  | { readonly type: 'revoke'; readonly peer: string; readonly capabilities: readonly string[] }
  | { readonly type: 'kick'; readonly peer: string }
  | { readonly type: 'settings'; readonly settings: SessionSettings }
  | { readonly type: 'start'; readonly structureId: string }
  | { readonly type: 'advanceStep' }
  | { readonly type: 'startTimer' }
  | { readonly type: 'pauseTimer' }
  | { readonly type: 'resumeTimer' }
  | { readonly type: 'extendTimer'; readonly byMs: number }
  | { readonly type: 'skipTimer' }
  | { readonly type: 'postNote'; readonly artifactId: string; readonly text: string };

/** Session-wide settings the host may change (a `host:settings` capability). */
export interface SessionSettings {
  /** Which structure to run (by id), when a session has not started yet. */
  readonly structureId?: string;
}

/** One applyable fact, written by the engine from a permitted, valid command. */
export type Event =
  | { readonly type: 'memberJoined'; readonly member: SessionMember }
  | { readonly type: 'lobbyJoined'; readonly knock: PendingKnock }
  | { readonly type: 'lobbyDenied'; readonly peer: string }
  | { readonly type: 'memberLeft'; readonly peer: string }
  | { readonly type: 'kicked'; readonly peer: string }
  | {
      readonly type: 'capabilitiesGranted';
      readonly peer: string;
      readonly capabilities: readonly string[];
    }
  | {
      readonly type: 'capabilitiesRevoked';
      readonly peer: string;
      readonly capabilities: readonly string[];
    }
  | { readonly type: 'settingsChanged'; readonly settings: SessionSettings }
  | {
      readonly type: 'stepStarted';
      readonly structureId: string;
      readonly stepIndex: number;
      readonly groups: readonly Group[];
      readonly artifacts: readonly Artifact[];
      readonly timer: TimerState | null;
    }
  | {
      readonly type: 'timerChanged';
      readonly timer: TimerState | null;
    }
  | { readonly type: 'groupingChanged'; readonly groups: readonly Group[] }
  | { readonly type: 'artifactPosted'; readonly artifact: Artifact };

/** An event as it travels on the wire: the fact plus the seq and time the host gave it. */
export interface SequencedEvent {
  readonly seq: number;
  /** Host-clock timestamp. */
  readonly at: number;
  /** The command's sender, so a peer can see who caused the change. */
  readonly by: string;
  readonly event: Event;
}

/** Why the engine refused a command. */
export type RejectionReason =
  | 'not-member'
  | 'missing-capability'
  | 'unknown-structure'
  | 'no-session'
  | 'invalid'
  | 'no-timer'
  | 'not-last-step'
  | 'unknown-peer'
  | 'cannot-target-host'
  | 'cannot-grant-unheld'
  | 'cannot-change-own-scope'
  | 'unknown-artifact'
  | 'empty-note';

/** The outcome of asking the engine to apply a command. */
export type CommandResult =
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: RejectionReason; readonly detail: string };
