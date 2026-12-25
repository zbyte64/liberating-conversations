import {
  AGENT_TOPIC,
  DEFAULT_STRUCTURE,
  FLOW_TOPIC,
  exposeDiagnostics,
  isAgentPeer,
  parseAgentBody,
  planForString,
  trace,
  type AgentInstruction,
  type DegradationView,
  type FlowView,
  type OwnerAwayView,
  type ResilientFlow,
} from '@libcon/agent-peer';
import {
  build as buildCommand,
  currentStep,
  invitedPeerId,
  seatHash,
  type Clock,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import type { Ledger } from '@libcon/structures';

import { draftFromPlan, saveLocally } from '#lib/builder';
import { loadDisplayName, rememberHostedRoom, saveDisplayName } from '#lib/identity';
import { EMPTY_TALLY } from '#lib/prompt-answers';
import type { RoomActions } from '#lib/room-actions';
import {
  clearRejoinToken,
  loadRejoinToken,
  newSeatSecret,
  restoreEnabled,
  saveRejoinToken,
  setRestoreEnabled,
  type RestoredSession,
} from '#lib/rejoin.js';
import type { RoomSetup } from '#lib/room-client';
import {
  attachFlow,
  bannerFor,
  hostFromElection,
  returningHostAction,
  roleView,
  resumeSeatOf,
  type AttachOptions,
  type RejoinContext,
  type RoleView,
} from '#lib/room-runtime.js';
import {
  initialState,
  type KnockEntry,
  type RoomPhase,
  type RoomSession,
  type RoomState,
} from '#lib/room-session';
import { claimSeat } from '#lib/seat-claim.js';
import { exportSessionJson, type SessionFile } from '#lib/session-export.js';
import { buildGuestInviteUrl, buildPersonalInviteUrl, insecureContextMessage } from '#lib/urls';
import type { AgentThreadEntry } from '#lib/room/AgentDesk.svelte';

import { draftStringOf } from './draft.js';
import type { RoomEnvironment } from './environment.js';
import type { AdoptedDraft, GuestLink, PersonalLink } from './types.js';

/** What the controller asks a session factory for (the page passes `roomSessionFor`). */
export interface RoomSessionFactoryOptions {
  readonly name: string;
  readonly inviteUrl?: string;
  readonly onRememberName?: (name: string) => void;
  readonly onRememberHosting?: (roomId: string) => void;
}

/** Builds the room session for a room setup; unit tests inject a fake transport this way. */
export type RoomSessionFactory = (
  setup: RoomSetup,
  options: RoomSessionFactoryOptions,
) => RoomSession;

export interface RoomControllerOptions {
  readonly environment: RoomEnvironment;
  readonly clock: Clock;
  readonly sessionFactory: RoomSessionFactory;
}

/**
 * The room's connection lifecycle, apart from its rendering: opening the room session, claiming
 * the seat, attaching the resilient flow, the election and rejoin steps, the door and admission
 * sync, the restore cache and history save. Every field the screen shows is a rune here; the
 * screen renders it and sends gestures back through these methods or `actions`.
 */
export class RoomController {
  readonly environment: RoomEnvironment;
  readonly clock: Clock;
  readonly #sessionFactory: RoomSessionFactory;

  room = $state<RoomState>(initialState());
  phase = $state<RoomPhase>('name');
  flowView = $state<FlowView | null>(null);
  sessionState = $state<SessionState | null>(null);
  degradation = $state<DegradationView | null>(null);
  ownerAway = $state<OwnerAwayView | null>(null);
  roles = $state<RoleView | null>(null);
  displaced = $state(false);
  removed = $state(false);
  rejoinClaimed = $state(false);
  restoreOn = $state(false);
  restored = $state<RestoredSession | null>(null);
  exportStatus = $state('');
  lobbyNotice = $state('');
  builderReady = $state(false);
  isHost = $state(false);
  name = $state('');
  nameMissing = $state(false);
  inviteArrival = $state(false);
  inviteUrl = $state('');
  personalLinks = $state<readonly PersonalLink[]>([]);
  guestLinks = $state<readonly GuestLink[]>([]);
  adoptedDraft = $state<AdoptedDraft | null>(null);
  agentThreads = $state<Readonly<Record<string, readonly AgentThreadEntry[]>>>({});

  readonly actions: RoomActions;

  #session: RoomSession | null = null;
  #flow: ResilientFlow | null = null;
  #teardown: (() => void) | null = null;
  #releaseSeat: (() => void) | null = null;
  #watchdog: ReturnType<typeof setInterval> | null = null;
  #knockRetry: ReturnType<typeof setInterval> | null = null;
  #context: RejoinContext = { previousPeerId: '', restoreOn: false, restored: null };
  #electedHost = '';
  #personalArrival = false;
  #invitedName = '';
  #admitting: Record<string, true> = {};
  #admissionScopes: Record<string, readonly string[]> = {};
  #personalLinkSeq = 0;
  #guestLinkSeq = 0;

  constructor(options: RoomControllerOptions) {
    this.environment = options.environment;
    this.clock = options.clock;
    this.#sessionFactory = options.sessionFactory;
    const flowOf = () => this.#flow;
    const viewOf = () => this.flowView;
    this.actions = {
      get ownPeerId() {
        return flowOf()?.ownPeerId ?? '';
      },
      get canFacilitate() {
        return viewOf()?.canFacilitate === true;
      },
      dispatch: (command) => {
        flowOf()?.command(command);
      },
      saveNote: (artifactId, text, attachedTo, broughtFrom, saveOptions) => {
        flowOf()?.saveNote(artifactId, text, attachedTo, broughtFrom, saveOptions);
      },
      reply: (card, text) => {
        flowOf()?.saveNote(card.artifactId, text, undefined, undefined, {
          replyTo: card.noteId,
        });
      },
      recolor: (card, ink) => {
        flowOf()?.command(buildCommand.colorNote(card.artifactId, card.noteId, ink));
      },
      canRecolor: (card) => {
        const view = viewOf();
        if (view === null) return false;
        return card.owner === (flowOf()?.ownPeerId ?? '') || view.canFacilitate;
      },
      tally: (target) => {
        const view = viewOf();
        if (view === null) return EMPTY_TALLY;
        const entry = view.promptAnswers.find((candidate) => candidate.target === target);
        return entry === undefined ? EMPTY_TALLY : { counts: entry.counts, mine: entry.mine };
      },
      answer: (target, answer) => {
        flowOf()?.command(buildCommand.answerPrompt(target, answer));
      },
      get preferredInk() {
        return flowOf()?.preferredInk ?? null;
      },
      setPreferredInk: (ink) => {
        flowOf()?.setPreferredInk(ink);
      },
      changeNext: (structureId) => {
        flowOf()?.changeNext(structureId);
      },
      proposeProcessChange: (processOptions) => {
        flowOf()?.proposeProcessChange(processOptions);
      },
    };
  }

  /** The event log behind the current flow session (empty before it attaches). */
  get events(): readonly SequencedEvent[] {
    return this.#flow?.log ?? [];
  }

  #applyRoom(next: RoomState): void {
    this.room = next;
    this.phase = next.phase;
  }

  #makeSession(name: string): RoomSession {
    const env = this.environment;
    return this.#sessionFactory(
      { roomId: env.roomId, relayUrl: env.signalingUrl },
      {
        name,
        ...(this.inviteUrl !== '' ? { inviteUrl: this.inviteUrl } : {}),
        onRememberName: (value) => saveDisplayName(value, env.localStorage),
        onRememberHosting: (roomId) => rememberHostedRoom(roomId, env.localStorage),
      },
    );
  }

  #installTeardown(created: RoomSession, stops: readonly (() => void)[]): void {
    this.#teardown = () => {
      for (const stop of stops) stop();
      this.#flow?.close();
      this.#flow = null;
      this.sessionState = null;
      clearInterval(this.#knockRetry ?? undefined);
      this.#knockRetry = null;
      clearInterval(this.#watchdog ?? undefined);
      this.#watchdog = null;
      created.close();
      this.#releaseSeat?.();
      this.#releaseSeat = null;
    };
  }

  /** Start the room lifecycle (call on mount); returns once the first open has resolved. */
  async start(): Promise<void> {
    exposeDiagnostics();
    trace('page', 'mount');
    this.builderReady = true;
    const env = this.environment;
    if (!env.secure) {
      // No Web Crypto on this origin: say what to open instead, before touching storage or
      // building a transport that could only fail on its first key derivation.
      this.#applyRoom({
        ...initialState(),
        phase: 'error',
        errorMessage: insecureContextMessage(env.origin),
      });
      return;
    }
    if (env.roomKey === null) {
      // No key in this link: say so instead of opening anything.
      this.#applyRoom({
        ...initialState(),
        phase: 'error',
        errorMessage: 'This link has no room key. Ask the host for the full invite link.',
      });
      return;
    }
    this.inviteUrl = env.inviteUrl;
    const memberSecret = env.memberSecret;
    this.#personalArrival = memberSecret !== null;
    if (memberSecret !== null) {
      // A personal link's secret is this member's seat secret: keep it like a rejoin token so
      // a reload still belongs to the same invited member, and claim it as that member below.
      saveRejoinToken(
        env.roomId,
        {
          peerId: invitedPeerId(seatHash(memberSecret)),
          name: loadDisplayName(env.localStorage),
          secret: memberSecret,
        },
        env.localStorage,
      );
    }
    // Both fragment secrets are kept for this browser now; drop them from the address bar.
    env.stripSecrets();
    const rejoinToken = loadRejoinToken(env.roomId, env.localStorage);
    this.#context = {
      previousPeerId: rejoinToken?.peerId ?? '',
      ...(rejoinToken?.secret !== undefined ? { previousSecret: rejoinToken.secret } : {}),
      restoreOn: restoreEnabled(env.roomId, env.localStorage),
      restored: null,
    };
    this.restoreOn = this.#context.restoreOn;
    if (this.restoreOn) {
      void env.sessionStore.load(env.roomId).then((saved) => {
        this.#context = { ...this.#context, restored: saved };
        this.restored = saved;
      });
    }
    const rejoining =
      this.#context.previousPeerId !== '' && loadDisplayName(env.localStorage) !== '';
    const createdHere = env.createdHere;
    if (createdHere) this.isHost = true;
    const returningHost = env.hostedHere;
    this.inviteArrival = !createdHere && !returningHost;
    const hostAction = returningHostAction({ hostedHere: returningHost, token: rejoinToken });
    trace('page', {
      returningHost,
      rejoining,
      hostAction,
      personalArrival: this.#personalArrival,
    });
    if (this.#personalArrival) {
      // The link names the member: open the room and knock with the invited seat, without
      // asking who is here or waiting in the lobby (the host admits the seat automatically).
      this.isHost = false;
      this.inviteArrival = true;
      this.name = loadDisplayName(env.localStorage) || 'Invited member';
      await this.#autoJoin();
      return;
    }
    if (hostAction === 'rejoin') {
      // A host that refreshes still holds its seat: reopen the room's Hub and rejoin as itself.
      this.isHost = true;
      this.name = loadDisplayName(env.localStorage);
      await this.#autoJoin(true);
      return;
    }
    if (returningHost) {
      clearRejoinToken(env.roomId, env.localStorage);
      this.#context = { ...this.#context, previousPeerId: '' };
      this.isHost = true;
    } else if (rejoining) {
      // A refresh is not a new arrival: open the room and knock as the person it was.
      this.isHost = false;
      this.name = loadDisplayName(env.localStorage);
      await this.#autoJoin();
      return;
    }
    await this.#openFirstVisit(createdHere);
  }

  async #openFirstVisit(createdHere: boolean): Promise<void> {
    const created = this.#makeSession(loadDisplayName(this.environment.localStorage));
    this.#session = created;
    this.#applyRoom(created.state);
    this.name = created.state.name;
    const stopApp = created.onApp((from, topic, payload) => this.#onFlowBody(from, topic, payload));
    const stopAgentApp = created.onApp((from, topic, payload) =>
      this.#onAgentBody(from, topic, payload),
    );
    const stop = created.onChange((next) => this.#onSessionChange(next));
    this.#installTeardown(created, [stop, stopApp, stopAgentApp]);
    if (createdHere && created.state.name.trim() !== '') await created.start(true);
  }

  #onSessionChange(next: RoomState): void {
    const wasAdmitted = this.room.phase === 'admitted';
    this.#applyRoom(next);
    // `isHost` follows the role this browser chose: the page's own decision, never the
    // session's neutral default.
    if (next.phase === 'admitted' && !next.isHost) this.isHost = false;
    const justAdmitted = !wasAdmitted && next.phase === 'admitted';
    if (justAdmitted) this.#attach();
    // A participant tells the state host it is here and then asks for the state it missed
    // before it joined. The knock is repeated a few times: the first one may race the room's
    // own admission and the host's flow hears it only once it is listening.
    if (justAdmitted && !next.isHost && this.#flow) {
      const flow = this.#flow;
      flow.knock([]);
      flow.resync();
      clearInterval(this.#knockRetry ?? undefined);
      let attempts = 0;
      this.#knockRetry = setInterval(() => {
        attempts += 1;
        if (
          !this.#flow ||
          attempts > 10 ||
          this.#flow.view().roster.some((member) => member.peer === next.ownPeerId)
        ) {
          clearInterval(this.#knockRetry ?? undefined);
          this.#knockRetry = null;
          return;
        }
        this.#flow.knock([]);
      }, 300);
    }
    if (next.admitted && this.#flow && next.door) this.#completeAdmissions();
    if (this.#flow?.isHost && next.door) this.#mirrorKnocks(next.knocks);
    this.#followEngineAtDoor();
  }

  async #autoJoin(hostAgain = false): Promise<void> {
    const created = this.#makeSession(this.name);
    this.#session = created;
    this.#applyRoom(created.state);
    const stopApp = created.onApp((from, topic, payload) => this.#onFlowBody(from, topic, payload));
    const stopAgentApp = created.onApp((from, topic, payload) =>
      this.#onAgentBody(from, topic, payload),
    );
    const stop = created.onChange((next) => {
      const wasAdmitted = this.room.phase === 'admitted';
      this.#applyRoom(next);
      if (wasAdmitted || next.phase !== 'admitted') return;
      this.#attach();
      // The claim goes out again now: the first one may have left before the host listened.
      this.#flow?.rejoin();
      this.#flow?.resync();
    });
    this.#installTeardown(created, [stop, stopApp, stopAgentApp]);
    // `start(false)` opens the transport and knocks; the admission then reaches `attach`.
    await created.start(hostAgain, resumeSeatOf(this.#context));
  }

  /** Stop every listener, timer and socket; safe to call more than once. */
  destroy(): void {
    const teardown = this.#teardown;
    this.#teardown = null;
    teardown?.();
  }

  #displacedByAnotherTab(): void {
    this.displaced = true;
    const release = this.#releaseSeat;
    this.#releaseSeat = null;
    release?.();
    const teardown = this.#teardown;
    this.#teardown = null;
    teardown?.();
    this.#session?.close();
  }

  #attach(): void {
    if (this.#flow || !this.#session || !this.#session.transport) return;
    const env = this.environment;
    const ownPeerId = this.#session.state.ownPeerId;
    const mounted = this.#session;
    const attached = attachFlow({
      roomId: env.roomId,
      room: {
        get state() {
          return mounted.state;
        },
        get transport() {
          return mounted.transport;
        },
      },
      // The room's creator re-opens the Hub so admissions keep working, but the session follows
      // whoever already leads it: a beat heard from a promoted deputy makes this a follower.
      choice:
        this.isHost && (this.#electedHost === '' || this.#electedHost === ownPeerId)
          ? 'host'
          : 'guest',
      roomHostPeer: null,
      ownName: this.#session.state.name,
      context: this.#context,
      owner: this.isHost,
      stores: { localStorage: env.localStorage },
      ...(env.roomKey !== null ? { roomKey: env.roomKey } : {}),
    } satisfies AttachOptions);
    const created = attached.flow;
    this.#flow = created;
    this.sessionState = created.state;
    this.removed = created.state.banned.includes(created.ownPeerId);
    trace('attach', {
      role: attached.isHostRole ? 'host' : 'guest',
      peer: ownPeerId,
      host: this.#electedHost,
    });
    if (attached.isHostRole) this.#electedHost = ownPeerId;
    this.#releaseSeat?.();
    this.#releaseSeat = claimSeat({
      roomId: env.roomId,
      seat: attached.seat,
      onDisplaced: () => this.#displacedByAnotherTab(),
    });
    const initialView = created.view();
    this.flowView = initialView;
    created.onChange((next) => {
      const wasStopped = this.flowView?.stopped ?? false;
      this.flowView = next;
      this.sessionState = created.state;
      this.removed = created.state.banned.includes(created.ownPeerId);
      // A personal link's invited name is the room's to say: once the roster names this
      // socket's member, show that name (and keep it for a later reload).
      if (this.#personalArrival) {
        const known = next.roster.find((member) => member.peer === created.ownPeerId)?.name;
        if (known && known !== this.#invitedName) {
          this.#invitedName = known;
          this.name = known;
          mounted.setName(known);
          saveDisplayName(known, env.localStorage);
        }
      }
      if (created.isHost) this.#electedHost = created.ownSocket;
      this.#syncDoor();
      if (created.isHost) this.#completeAdmissions();
      this.#followEngineAtDoor();
      this.#deriveRoles();
      this.#cacheSession();
      // The string just ended: save it once, when this device opted in and the host allows it.
      if (next.stopped && !wasStopped && this.restoreOn && !next.localSavingDisabled) {
        void this.saveHistory();
      }
    });
    if (!this.isHost) {
      // The rejoin claimed the identity this tab had before the refresh; a first personal
      // link arrival is not a return, so it does not say "welcome back".
      this.rejoinClaimed =
        !this.#personalArrival &&
        this.#context.previousPeerId !== '' &&
        this.#context.previousPeerId !== ownPeerId &&
        ownPeerId !== '';
    } else {
      this.rejoinClaimed = false;
    }
    this.#deriveRoles();
    // The degradation watchdog: the session's answer to "can we reach the host?" drives the
    // banner, refreshed on a timer rather than every frame.
    clearInterval(this.#watchdog ?? undefined);
    this.#watchdog = setInterval(() => {
      const flow = this.#flow;
      if (!flow) return;
      flow.checkHostLoss();
      this.#syncDoor();
      this.#completeAdmissions();
      if (flow.isHost && this.room.door) this.#mirrorKnocks(this.room.knocks);
      this.degradation = bannerFor(flow);
      this.ownerAway = flow.ownerAway();
      this.#deriveRoles();
    }, 250);
  }

  /** Persist the opt-in cache: the last state this browser saw, for the restore offer. */
  #cacheSession(): void {
    const env = this.environment;
    const flow = this.#flow;
    if (!this.restoreOn || flow === null) return;
    const current = flow.view();
    if (current.localSavingDisabled) return;
    void env.sessionStore.save({
      roomId: env.roomId,
      savedAt: this.clock.now(),
      // Display only: the host's snapshot replaces every field of it on rejoin.
      state: {
        stepTitle: current.stepTitle,
        structureTitle: current.structureTitle,
        ownName: current.roster.find((member) => member.peer === flow.ownPeerId)?.name ?? '',
      },
    });
  }

  /** Who holds what, derived once per change by `lib/room-runtime.ts`. */
  #deriveRoles(): void {
    if (!this.#flow) {
      this.roles = null;
      return;
    }
    this.roles = roleView({
      ownPeerId: this.#session?.state.ownPeerId ?? '',
      hostPeer: this.#electedHost,
      hostName: this.room.roster.find((member) => member.peerId === this.#electedHost)?.name ?? '',
      flow: this.flowView,
      roomHostPeer: this.isHost ? null : this.#electedHost,
      ownName: this.#session?.state.name ?? '',
    });
  }

  /**
   * The door follows the state host (ADR 0033). The creator's hub is the door from the start;
   * a browser promoted to state host without one opens a door on its own socket, with the
   * people the session holds as members, and keeps adding the ones admitted since.
   */
  #syncDoor(): void {
    const flow = this.#flow;
    const session = this.#session;
    if (!flow || session === null || this.room.phase !== 'admitted') return;
    if (!flow.isHost) {
      session.closeDoor();
      return;
    }
    const own = flow.ownSocket;
    session.openDoor(
      flow.state.roster
        .filter((member) => member.peer !== own)
        .map((member) => ({
          peerId: member.peer,
          name: member.name,
          ...(member.kind === 'guest' && member.guest !== undefined ? { guest: true } : {}),
        })),
    );
  }

  /**
   * The engine may admit or refuse a peer this browser's door has not: the transport follows,
   * so the peer's socket joins the roster instead of becoming a member nobody can reach.
   */
  #followEngineAtDoor(): void {
    const flow = this.#flow;
    if (!flow || !this.room.door) return;
    for (const knock of this.room.knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) {
        this.#admitTransport(knock.peerId);
      } else if (flow.state.banned.includes(knock.peerId)) {
        void this.#session?.deny(knock.peerId);
      }
    }
  }

  /**
   * Complete the engine admission of a peer this room already let in: the flow lobby has its
   * knock (with the agent flag and requested scopes), so admitting from here uses its claims.
   */
  #completeAdmissions(): void {
    const flow = this.#flow;
    if (!flow || !flow.isHost) return;
    for (const knock of flow.state.lobby) {
      if (knock.kind === 'mirror') continue;
      if (this.room.roster.some((entry) => entry.peerId === knock.peer)) {
        const capabilities = this.#admissionScopes[knock.peer];
        trace('admit-engine', { peer: knock.peer, name: knock.name, agent: knock.agent });
        flow.admitPeer(knock.peer, knock.name, capabilities);
        if (capabilities !== undefined) delete this.#admissionScopes[knock.peer];
      }
    }
  }

  /**
   * Copy the room's pending knocks into the flow lobby, once each, so a delegate holding
   * `host:admit` can admit a person before this browser admits the socket.
   */
  #mirrorKnocks(knocks: readonly KnockEntry[]): void {
    const flow = this.#flow;
    if (!flow) return;
    for (const knock of knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) continue;
      if (knock.resume !== undefined && flow.state.roster.some((m) => m.seat === knock.resume)) {
        trace('knock-resume', { peer: knock.peerId });
        this.#admitTransport(knock.peerId);
        continue;
      }
      if (flow.state.lobby.some((entry) => entry.peer === knock.peerId)) continue;
      trace('knock-mirror', { peer: knock.peerId, name: knock.name, kind: knock.kind });
      flow.receive(knock.peerId, {
        type: 'flow-knock',
        requested: [],
        agent: knock.kind === 'bridge',
        kind: 'mirror',
        name: knock.name,
      });
    }
  }

  /** One flow body from another peer; the socket it arrives from is evidence of the host. */
  #onFlowBody(from: string, topic: string, payload: Readonly<Record<string, unknown>>): void {
    trace('flow', `${from}:${String(payload['type'])}:${String(payload['term'] ?? '')}`);
    const flow = this.#flow;
    if (topic !== FLOW_TOPIC || !flow) return;
    const stale = payload['type'] === 'flow-election' && Number(payload['term'] ?? 0) < flow.term;
    if (!stale) {
      const named = hostFromElection(from, payload, {
        host: this.#electedHost,
        follow: (peer) => this.#flow?.follow(peer),
      });
      if (named !== null) this.#electedHost = named;
    }
    flow.receive(from, payload);
  }

  /** One agent-channel body: replies and read receipts only from an admitted agent. */
  #onAgentBody(from: string, topic: string, payload: Readonly<Record<string, unknown>>): void {
    if (topic !== AGENT_TOPIC) return;
    const body = parseAgentBody(payload);
    if (body === null || body.type === 'agent-instruction') return;
    const flow = this.#flow;
    if (!flow || !isAgentPeer(flow.state, from)) return;
    const agentName = flow.state.roster.find((member) => member.peer === from)?.name;
    if (agentName === undefined) return;
    const entries = this.agentThreads[agentName] ?? [];
    if (body.type === 'agent-reply') {
      if (entries.some((entry) => entry.from === 'agent' && entry.id === body.id)) return;
      const reply: AgentThreadEntry = {
        id: body.id,
        from: 'agent',
        text: body.text,
        at: body.at,
      };
      this.agentThreads = { ...this.agentThreads, [agentName]: [...entries, reply] };
      return;
    }
    // `agent-read`: the model has picked these instructions up.
    const readIds = body.ids;
    let changed = false;
    const next = entries.map((entry) => {
      if (entry.from !== 'you' || entry.status === 'read' || !readIds.includes(entry.id)) {
        return entry;
      }
      changed = true;
      return { ...entry, status: 'read' as const };
    });
    if (changed) this.agentThreads = { ...this.agentThreads, [agentName]: next };
  }

  #admitTransport(peer: string, onRefused?: (message: string) => void): void {
    const session = this.#session;
    if (session === null || this.#admitting[peer] === true) return;
    this.#admitting[peer] = true;
    void session
      .admit(peer)
      .catch((error: unknown) => {
        if (onRefused) {
          onRefused(error instanceof Error ? error.message : 'Could not admit that person.');
        }
      })
      .finally(() => {
        delete this.#admitting[peer];
      });
  }

  /** The name field changed (free text, per session; the session hears it on submit). */
  setName(value: string): void {
    this.name = value;
  }

  /** The role buttons: this page's choice, also told to the session before it starts. */
  chooseRole(role: boolean): void {
    this.isHost = role;
    this.#session?.setRole(role);
  }

  /** Submit the name/role form: validate, tell the session, open the room. */
  async startForm(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.nameMissing = this.name.trim() === '';
    if (this.nameMissing) return;
    this.#session?.setRole(this.isHost);
    this.#session?.setName(this.name);
    await this.#session?.start(this.isHost);
  }

  /** Host: admit a knocking peer (or send the engine command when another device runs the door). */
  async admit(peerId: string, capabilities?: readonly string[]): Promise<void> {
    if (!this.room.door) {
      this.#flow?.command({ type: 'admit', peer: peerId });
      return;
    }
    this.lobbyNotice = '';
    if (capabilities !== undefined) this.#admissionScopes[peerId] = [...capabilities];
    if (this.#flow?.state.banned.includes(peerId)) {
      await this.#session?.deny(peerId);
      return;
    }
    this.#admitTransport(peerId, (message) => {
      this.lobbyNotice = message;
    });
  }

  /** Host: refuse a knock, at the door and in the engine lobby. */
  async deny(peerId: string): Promise<void> {
    if (!this.room.door) {
      this.#flow?.command({ type: 'deny', peer: peerId });
      return;
    }
    await this.#session?.deny(peerId);
    if (this.#flow?.isHost) this.#flow.dropKnock(peerId);
  }

  /** Send one chat line to the room. */
  async sendChat(text: string): Promise<void> {
    await this.#session?.send(text);
  }

  /** Start the session on the room's accepted string, the builder draft, or the default. */
  startSession(seed?: Ledger): void {
    const flow = this.#flow;
    if (!flow) return;
    // A string the room accepted (design mode) is the string: run exactly that plan rather
    // than the builder draft this browser happens to have.
    if (flow.state.stringIndex === null && flow.state.string.id !== 'none') {
      flow.command(buildCommand.startString(flow.state.string, seed));
      return;
    }
    const draft = draftStringOf(this.environment.localStorage, this.environment.roomId);
    if (draft !== null) {
      flow.command(buildCommand.startString(planForString(draft), seed));
      return;
    }
    flow.start(DEFAULT_STRUCTURE, undefined, seed);
  }

  /** Mint one personal link: the secret goes into the link, its hash into the room. */
  inviteMember(name: string, secret: string): void {
    const trimmed = name.trim();
    const roomKey = this.environment.roomKey;
    if (trimmed === '' || roomKey === null || roomKey === '') return;
    const env = this.environment;
    const url = buildPersonalInviteUrl(env.origin, env.roomId, roomKey, secret);
    this.#personalLinkSeq += 1;
    this.personalLinks = [{ id: this.#personalLinkSeq, name: trimmed, url }, ...this.personalLinks];
    this.#flow?.command({ type: 'inviteMember', name: trimmed, seat: seatHash(secret) });
  }

  /** Mint one guest link for the running step's artifact (ADR 0047). */
  inviteGuest(
    name: string,
    artifactId: string,
    readBack?: { readonly stepId: string; readonly artifactId: string },
  ): void {
    const trimmed = name.trim();
    const flow = this.#flow;
    const state = flow?.state;
    const step = state ? currentStep(state) : undefined;
    const roomKey = this.environment.roomKey;
    if (trimmed === '' || roomKey === null || roomKey === '' || !flow || !step) return;
    const env = this.environment;
    const secret = newSeatSecret();
    const url = buildGuestInviteUrl(env.origin, env.roomId, roomKey, secret);
    const label =
      step.artifacts.find((artifact) => artifact.id === artifactId)?.label ?? artifactId;
    this.#guestLinkSeq += 1;
    this.guestLinks = [
      { id: this.#guestLinkSeq, name: trimmed, artifactLabel: label, url },
      ...this.guestLinks,
    ];
    flow.command({
      type: 'inviteGuest',
      name: trimmed,
      seat: seatHash(secret),
      stepId: step.id,
      artifactId,
      ...(readBack !== undefined ? { readBack } : {}),
    });
  }

  /** Accept or reject a proposed string, and adopt an accepted pre-start string as the draft. */
  decideProposal(decision: 'acceptProposal' | 'rejectProposal', proposalId: string): void {
    const proposal = this.flowView?.proposals.find((candidate) => candidate.id === proposalId);
    this.#flow?.command(
      decision === 'acceptProposal'
        ? buildCommand.acceptProposal(proposalId)
        : buildCommand.rejectProposal(proposalId),
    );
    if (decision !== 'acceptProposal' || !proposal) return;
    // A mid-session agenda expansion rewrites the running string, not the planner's draft.
    if (this.flowView?.started) return;
    const draft = draftFromPlan(proposal.string);
    const message = `${proposal.byName}’s string is now the draft`;
    saveLocally(draft, this.environment.localStorage, this.environment.roomId);
    this.adoptedDraft = { draft, message };
  }

  /** The opt-in session restore, remembered per room in localStorage. */
  setKeepCopy(next: boolean): void {
    this.restoreOn = next;
    const env = this.environment;
    setRestoreEnabled(env.roomId, next, env.localStorage);
    if (!next) {
      this.restored = null;
      void env.sessionStore.clear(env.roomId);
      return;
    }
    // Turning it on now offers today's session on the next visit, not just future ones.
    this.#cacheSession();
  }

  /**
   * Save the finished session to this device's history. Only called when this device opted
   * in and the host allows local copies; the document is the same one the download button
   * writes.
   */
  async saveHistory(): Promise<void> {
    const env = this.environment;
    const flow = this.#flow;
    if (!flow || !this.restoreOn) return;
    if (flow.view().localSavingDisabled) return;
    try {
      const now = this.clock.now();
      const file = JSON.parse(
        exportSessionJson({
          roomId: env.roomId,
          state: flow.state,
          events: flow.log,
          exportedAt: now,
          viewer: flow.ownPeerId,
        }),
      ) as SessionFile;
      await env.historyStore.save({
        roomId: env.roomId,
        run: flow.state.run ?? 1,
        title: flow.state.string.title,
        savedAt: now,
        participantCount: flow.state.roster.length,
        viewer: flow.ownPeerId,
        file,
      });
      this.exportStatus = 'Saved to history on this device.';
    } catch (error) {
      this.exportStatus = error instanceof Error ? error.message : 'Could not save this session.';
    }
  }

  /** The host's local-saving choice: one `settings` command every peer applies. */
  setSavingAllowed(allowed: boolean): void {
    const flow = this.#flow;
    if (!flow) return;
    flow.command({
      type: 'settings',
      settings: { ...flow.state.settings, disableLocalSaving: !allowed },
    });
  }

  /** Send one instruction to the agent's current socket (thread keyed by display name). */
  async sendInstruction(agentName: string, text: string): Promise<string | null> {
    const body = text.trim();
    if (body === '') return null;
    const transport = this.#session?.transport;
    if (!transport?.appTo) return 'Sending is not available in this room right now.';
    const own = this.#flow?.ownPeerId ?? '';
    const agents =
      this.flowView?.roster.filter(
        (member) => member.agent && member.name === agentName && member.peer !== own,
      ) ?? [];
    const agent = agents.at(-1);
    if (agent === undefined) return `${agentName} is not in the room right now.`;
    const draft =
      this.flowView?.started === true
        ? null
        : draftStringOf(this.environment.localStorage, this.environment.roomId);
    const instruction: AgentInstruction = {
      type: 'agent-instruction',
      id: crypto.randomUUID(),
      text: body,
      name: this.room.name,
      at: this.clock.now(),
      ...(draft !== null ? { draft: draft as unknown as Readonly<Record<string, unknown>> } : {}),
    };
    const entry: AgentThreadEntry = {
      id: instruction.id,
      from: 'you',
      text: body,
      at: instruction.at,
      status: 'sent',
    };
    // The line shows locally at once, marked Sent; a failed send takes it back off.
    this.agentThreads = {
      ...this.agentThreads,
      [agentName]: [...(this.agentThreads[agentName] ?? []), entry],
    };
    const rollback = (): void => {
      const remaining = (this.agentThreads[agentName] ?? []).filter((item) => item.id !== entry.id);
      this.agentThreads = { ...this.agentThreads, [agentName]: remaining };
    };
    try {
      const result = await transport.appTo(
        agent.peer,
        AGENT_TOPIC,
        instruction as unknown as Record<string, unknown>,
      );
      if (result && result.delivered === false) {
        rollback();
        return `${agentName} could not be reached; it may have left the room.`;
      }
    } catch (error) {
      rollback();
      return error instanceof Error ? error.message : `Could not send to ${agentName}.`;
    }
    return null;
  }
}
