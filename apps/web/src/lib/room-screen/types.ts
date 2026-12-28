import type { DegradationView, FlowView, OwnerAwayView } from '@libcon/agent-peer';
import type { SequencedEvent, SessionState } from '@libcon/engine';

import type { AgentKnockForm, RoomControls } from '#lib/room-controls';
import type { RoomActions } from '#lib/room-actions';
import type { AgentThreadEntry } from '#lib/room/AgentDesk.svelte';

import type { Clock } from './clock.js';
import type { RoomEnvironment, RoomState } from './environment.js';

/** The role facts the identity disclosure reads (the controller's RoleView satisfies it). */
export interface RoomRoleEntry {
  readonly peer: string;
  readonly agent: boolean;
}

export interface RoomRoles {
  readonly stateHost: boolean;
  readonly roomHost: boolean;
  readonly hostPeer: string;
  readonly hostName: string;
  readonly entries: readonly RoomRoleEntry[];
}

/**
 * Everything the room screen renders from: the pure view and room state, the action and control
 * contexts, a clock, the browser/in-memory environment, the connection facts its host passes in,
 * and the flags that decide which screen shows. No session object crosses it.
 */
export interface RoomScreenProps {
  readonly view: FlowView | null;
  readonly room: RoomState;
  readonly actions: RoomActions;
  readonly controls: RoomControls;
  readonly clock: Clock;
  readonly environment: RoomEnvironment;

  /** The full engine state behind the view (for the export panel); absent in a preview. */
  readonly sessionState?: SessionState | null;
  /** The sequenced event log, read when a JSON export is built; absent in a preview. */
  readonly exportEvents?: () => readonly SequencedEvent[];
  readonly roles?: RoomRoles | null;
  readonly degradation?: DegradationView | null;
  readonly ownerAway?: OwnerAwayView | null;
  readonly displaced?: boolean;
  readonly removed?: boolean;
  readonly rejoinClaimed?: boolean;
  readonly isHost?: boolean;
  readonly name?: string;
  readonly nameMissing?: boolean;
  /** The knock form's agent declaration (ADR 0073 §4). */
  readonly agentKnock?: AgentKnockForm;
  /** True when an assembly knock declares an agent without a model. */
  readonly modelMissing?: boolean;
  readonly inviteArrival?: boolean;
  readonly agentThreads?: Readonly<Record<string, readonly AgentThreadEntry[]>>;
}
