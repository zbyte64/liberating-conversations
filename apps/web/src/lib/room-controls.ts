/**
 * What the room's components may ask of the room itself, provided once by the room screen and
 * read from context. Flow-level board gestures live beside this in `room-actions.ts`; these are
 * the room's own operations (the door, invites, starting the session, history and local saving)
 * plus the room-local state they read (the links lists and the adopted draft). Components
 * without the context can still render their data and hide the controls that need it.
 */
import { getContext, setContext } from 'svelte';

import type { Ledger } from '@libcon/structures';

import type { CataloguePublisherSnapshot } from '#lib/catalogue/publisher';
import type { BuilderDraft } from '#lib/builder/model';
import type { RestoredSession } from '#lib/rejoin.js';
import type { GroupIdentity, GroupIdentityKind } from '#lib/group-identity';

/** The knock form's agent declaration (ADR 0073 §4): free text, sent only on submit. */
export interface AgentKnockForm {
  /** True when the knocker says it is an AI agent. */
  readonly agent: boolean;
  /** The model id it runs as. */
  readonly model: string;
  /** Who runs it (optional). */
  readonly operator: string;
}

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

/** The step and artifact a guest link reads back from. */
export interface GuestReadBack {
  readonly stepId: string;
  readonly artifactId: string;
}

/** The room's own controls: room-level operations and the room-local state they read. */
export interface RoomControls {
  /** The personal links minted on this host page, newest first. */
  readonly personalLinks: readonly PersonalLink[];
  /** The guest links minted on this host page, newest first. */
  readonly guestLinks: readonly GuestLink[];
  /** A string the room accepted, ready for the host's builder. */
  readonly adoptedDraft: AdoptedDraft | null;
  /** The knock-only link (`#n=`, ADR 0070), empty until a room key and flow are known. */
  readonly knockUrl: string;
  /** A refusal of the last admission attempt, shown at the door. */
  readonly lobbyNotice: string;
  /** True once the room has finished its first setup pass (the builder can open). */
  readonly builderReady: boolean;
  /** True when this device keeps a copy of the session for restore. */
  readonly restoreOn: boolean;
  /** The saved session this device offers back, when restore is on. */
  readonly restored: RestoredSession | null;
  /** What the last history save did, shown in the export panel. */
  readonly exportStatus: string;
  /** The public catalogue's state for the in-room listing panel (ADR 0072). */
  readonly catalogue: CataloguePublisherSnapshot;
  /** The per-group key this browser currently holds for the room (ADR 0069). */
  readonly groupIdentity: GroupIdentity | null;
  /** A short line from the last identity choice or import attempt. */
  readonly groupIdentityNotice: string;

  /** The name field changed (free text, per session; the session hears it on submit). */
  setName(name: string): void;
  /** The knock form's agent declaration changed (ADR 0073 §4); the session hears it on submit. */
  setAgentKnock(patch: Partial<AgentKnockForm>): void;
  /** The role buttons: this page's choice, also told to the session before it starts. */
  chooseRole(isHost: boolean): void;
  /** Submit the name/role form: validate, tell the session, open the room. */
  startForm(event: SubmitEvent): Promise<void> | void;
  /** Host: admit a knocking peer (or send the engine command when another device runs the door). */
  admit(peerId: string, capabilities?: readonly string[]): Promise<void> | void;
  /** Host: refuse a knock, at the door and in the engine lobby. */
  deny(peerId: string): Promise<void> | void;
  /** Send one chat line to the room. */
  sendChat(text: string): Promise<void> | void;
  /** Send one instruction to the agent's current socket; resolves to an error, or null. */
  sendInstruction(agentName: string, text: string): Promise<string | null>;
  /** Start the session on the room's accepted string, the draft, or the default. */
  startSession(seed?: Ledger): void;
  /** Mint one personal link: the secret goes into the link, its hash into the room. */
  inviteMember(name: string, secret: string): void;
  /** Mint one guest link for the running step's artifact (ADR 0047). */
  inviteGuest(name: string, artifactId: string, readBack?: GuestReadBack): void;
  /** Accept or reject a proposed string, and adopt an accepted pre-start string as the draft. */
  decideProposal(decision: 'acceptProposal' | 'rejectProposal', proposalId: string): void;
  /** The opt-in session restore, remembered per room on this device. */
  setKeepCopy(on: boolean): void;
  /** Save the finished session to this device's history. */
  saveHistory(): Promise<void> | void;
  /** The host's local-saving choice: one `settings` command every peer applies. */
  setSavingAllowed(allowed: boolean): void;
  /** Hand the listing panel's Turnstile token to the catalogue publisher. */
  setCatalogueToken(token: string | null): void;
  /** Choose the group key kind explicitly; the choice is persisted for this group. */
  chooseGroupIdentity(kind: GroupIdentityKind): Promise<void> | void;
  /** Import a passphrase-wrapped identity file as this group's device key. */
  importGroupIdentity(file: unknown, passphrase: string): Promise<void> | void;
}

const KEY = Symbol('room-controls');

export function setRoomControls(controls: RoomControls): RoomControls {
  return setContext(KEY, controls);
}

export function getRoomControls(): RoomControls | undefined {
  return getContext<RoomControls | undefined>(KEY);
}

/** The room's controls for a component that only renders inside a room. */
export function useRoomControls(): RoomControls {
  const controls = getRoomControls();
  if (controls === undefined) throw new Error('RoomControls context is missing');
  return controls;
}
