import type { DegradationView, FlowView, OwnerAwayView } from '@libcon/agent-peer';
import type { SequencedEvent, SessionState } from '@libcon/engine';
import type { Ledger } from '@libcon/structures';

import type { BuilderDraft } from '#lib/builder';
import type { RoomActions } from '#lib/room-actions';
import type { AgentThreadEntry } from '#lib/room/AgentDesk.svelte';

import type { Clock } from './clock.js';
import type { RoomEnvironment, RoomState } from './environment.js';

/** A personal link minted on this host page (shown once, then kept for this visit). */
export interface PersonalLink {
  readonly id: number;
  readonly name: string;
  readonly url: string;
}

/** A guest link minted on this host page, newest first (ADR 0047). */
export interface GuestLink {
  readonly id: number;
  readonly name: string;
  readonly artifactLabel: string;
  readonly url: string;
}

/** A string the room accepted: its draft, ready for the host's builder. */
export interface AdoptedDraft {
  readonly draft: BuilderDraft;
  readonly message: string;
}

/** The display fields of the opt-in restore cache the room screen shows. */
export interface RoomRestoredSession {
  readonly roomId: string;
  readonly savedAt: number;
  readonly state: unknown;
}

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

export interface GuestReadBack {
  readonly stepId: string;
  readonly artifactId: string;
}

/**
 * Everything the room screen renders from: the pure view and room state, the action context,
 * a clock, the browser/in-memory environment, the connection facts its host passes in, and
 * the handlers for the gestures the screen cannot perform itself. No session object crosses it.
 */
export interface RoomScreenProps {
  readonly view: FlowView | null;
  readonly room: RoomState;
  readonly actions: RoomActions;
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
  readonly restoreOn?: boolean;
  readonly restored?: RoomRestoredSession | null;
  readonly exportStatus?: string;
  readonly lobbyNotice?: string;
  readonly builderReady?: boolean;
  readonly isHost?: boolean;
  readonly name?: string;
  readonly nameMissing?: boolean;
  readonly inviteArrival?: boolean;
  readonly personalLinks?: readonly PersonalLink[];
  readonly guestLinks?: readonly GuestLink[];
  readonly adoptedDraft?: AdoptedDraft | null;
  readonly agentThreads?: Readonly<Record<string, readonly AgentThreadEntry[]>>;

  readonly onNameChange?: (name: string) => void;
  readonly onChooseRole?: (isHost: boolean) => void;
  readonly onSubmitStart?: (event: SubmitEvent) => void;
  readonly onAdmit?: (peerId: string, capabilities?: readonly string[]) => void;
  readonly onDeny?: (peerId: string) => void;
  readonly onSendChat?: (text: string) => Promise<void> | void;
  readonly onSendInstruction?: (agentName: string, text: string) => Promise<string | null>;
  readonly onStartSession?: (seed?: Ledger) => void;
  readonly onInviteMember?: (name: string, secret: string) => void;
  readonly onInviteGuest?: (name: string, artifactId: string, readBack?: GuestReadBack) => void;
  readonly onDecideProposal?: (
    decision: 'acceptProposal' | 'rejectProposal',
    proposalId: string,
  ) => void;
  readonly onKeepCopy?: (on: boolean) => void;
  readonly onSaveHistory?: () => void;
  readonly onSavingAllowed?: (allowed: boolean) => void;
}
