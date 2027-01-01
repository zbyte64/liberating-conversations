import {
  AGENT_TOPIC,
  DEFAULT_STRUCTURE,
  exposeDiagnostics,
  isAgentPeer,
  parseAgentBody,
  planForString,
  trace,
  type AgentInstruction,
  type DegradationView,
  type FlowView,
  type OwnerAwayView,
  type FlowSession,
} from '@libcon/agent-peer';
import {
  build as buildCommand,
  currentStep,
  seatHash,
  type Clock,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';
import { knockKeyOf } from '@libcon/protocol';
import type { Ledger } from '@libcon/structures';

import { draftFromPlan } from '#lib/builder/import';
import { CataloguePublisher, type CataloguePublisherSnapshot } from '#lib/catalogue/publisher';
import { saveLocally } from '#lib/builder/storage';
import { loadDisplayName, rememberHostedRoom, saveDisplayName } from '#lib/identity';
import { EMPTY_TALLY } from '#lib/prompt-answers';
import type {
  AdoptedDraft,
  AgentKnockForm,
  GuestLink,
  GuestReadBack,
  PersonalLink,
  RoomControls,
} from '#lib/room-controls';
import type { RoomActions } from '#lib/room-actions';
import { newSeatSecret, type RestoredSession } from '#lib/rejoin.js';
import type { RoomSetup } from '#lib/room-client';
import {
  attachFlow,
  bannerFor,
  roleView,
  resumeSeatOf,
  type AttachOptions,
  type RejoinContext,
  type RoleView,
} from '#lib/room-runtime.js';
import {
  initialState,
  type AgentDeclaration,
  type RoomPhase,
  type RoomSession,
  type RoomState,
} from '#lib/room-session';
import { signIdentityChallenge } from '@libcon/protocol';
import {
  browserPasskeyAdapter,
  importGroupIdentity as importGroupIdentityFile,
  indexedDbGroupSeedStore,
  loadDeviceGroupIdentity,
  loadGroupIdentityChoice,
  passkeyGroupIdentity,
  resolveGroupIdentity,
  saveGroupIdentityChoice,
  type GroupIdentity,
  type GroupIdentityKind,
} from '#lib/group-identity';
import { claimSeat } from '#lib/seat-claim.js';
import {
  buildGuestInviteUrl,
  buildKnockInviteUrl,
  buildPersonalInviteUrl,
  insecureContextMessage,
  recallRoomKey,
} from '#lib/urls';
import type { AgentThreadEntry } from '#lib/room/AgentDesk.svelte';

import { RoomAdmissions } from './controller/admissions.svelte.js';
import { HostElection } from './controller/election.svelte.js';
import { SessionHistory } from './controller/history.svelte.js';
import { draftStringOf } from './draft.js';
import type { RoomEnvironment } from './environment.js';

/** What the controller asks a session factory for (the page passes `roomSessionFor`). */
export interface RoomSessionFactoryOptions {
  readonly name: string;
  readonly inviteUrl?: string;
  readonly knockOnly?: boolean;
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
 * the seat, attaching the resilient flow, and the gestures the screen sends back through these
 * methods, `actions` and `controls`. The host election and rejoin, the door and admissions, and
 * the history and restore saving live in their own pieces under `controller/`, composed here.
 */
export class RoomController implements RoomControls {
  readonly environment: RoomEnvironment;
  readonly clock: Clock;
  readonly #sessionFactory: RoomSessionFactory;
  readonly #election: HostElection;
  readonly #admissions: RoomAdmissions;
  readonly #history: SessionHistory;

  room = $state<RoomState>(initialState());
  phase = $state<RoomPhase>('name');
  flowView = $state<FlowView | null>(null);
  sessionState = $state<SessionState | null>(null);
  degradation = $state<DegradationView | null>(null);
  ownerAway = $state<OwnerAwayView | null>(null);
  roles = $state<RoleView | null>(null);
  displaced = $state(false);
  removed = $state(false);
  builderReady = $state(false);
  isHost = $state(false);
  name = $state('');
  nameMissing = $state(false);
  agentKnock = $state<AgentKnockForm>({ agent: false, model: '', operator: '' });
  modelMissing = $state(false);
  inviteArrival = $state(false);
  inviteUrl = $state('');
  knockUrl = $state('');
  personalLinks = $state<readonly PersonalLink[]>([]);
  guestLinks = $state<readonly GuestLink[]>([]);
  adoptedDraft = $state<AdoptedDraft | null>(null);
  agentThreads = $state<Readonly<Record<string, readonly AgentThreadEntry[]>>>({});
  groupIdentity = $state<GroupIdentity | null>(null);
  groupIdentityNotice = $state('');
  catalogue = $state<CataloguePublisherSnapshot>({
    visibility: null,
    elected: false,
    listing: null,
    refreshedAt: null,
    needsToken: false,
    status: 'idle',
    error: '',
  });

  readonly actions: RoomActions;

  #session: RoomSession | null = null;
  #flow: FlowSession | null = null;
  #groupIdentityPending = false;

  #teardown: (() => void) | null = null;
  #releaseSeat: (() => void) | null = null;
  #watchdog: ReturnType<typeof setInterval> | null = null;
  #knockRetry: ReturnType<typeof setInterval> | null = null;
  #invitedName = '';
  #personalLinkSeq = 0;
  #guestLinkSeq = 0;
  /** Identifies the latest knock-link derivation, so a slower one cannot overwrite a newer. */
  #knockUrlToken = '';
  #catalogue: CataloguePublisher | null = null;
  #stopCatalogue: (() => void) | null = null;

  get rejoinClaimed(): boolean {
    return this.#election.rejoinClaimed;
  }

  get lobbyNotice(): string {
    return this.#admissions.lobbyNotice;
  }

  get restoreOn(): boolean {
    return this.#history.restoreOn;
  }

  get restored(): RestoredSession | null {
    return this.#history.restored;
  }

  get exportStatus(): string {
    return this.#history.exportStatus;
  }

  constructor(options: RoomControllerOptions) {
    this.environment = options.environment;
    this.clock = options.clock;
    this.#sessionFactory = options.sessionFactory;
    this.#election = new HostElection(this.environment);
    this.#admissions = new RoomAdmissions({
      session: () => this.#session,
      flow: () => this.#flow,
      room: () => this.room,
    });
    this.#history = new SessionHistory({
      environment: this.environment,
      clock: this.clock,
      flow: () => this.#flow,
    });
    const flowOf = () => this.#flow;
    const viewOf = () => this.flowView;
    this.actions = {
      get ownPeerId() {
        return flowOf()?.ownPeerId ?? '';
      },
      get canFacilitate() {
        return viewOf()?.canFacilitate === true;
      },
      get canContribute() {
        return viewOf()?.capabilities.includes('contribute') === true;
      },
      get assembly() {
        return viewOf()?.assembly ?? null;
      },
      get replyMode() {
        return viewOf()?.replyMode ?? null;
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
        return entry === undefined
          ? EMPTY_TALLY
          : {
              counts: entry.counts,
              ...(entry.watcherCounts !== undefined ? { watcherCounts: entry.watcherCounts } : {}),
              mine: entry.mine,
            };
      },
      answer: (target, answer) => {
        flowOf()?.command(buildCommand.answerPrompt(target, answer));
      },
      flagNote: (card, need) => {
        flowOf()?.flagNote(card.artifactId, card.noteId, need);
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
    const knockOnly = env.roomKey === null && env.knockKey !== null;
    return this.#sessionFactory(
      {
        roomId: env.roomId,
        relayUrl: env.signalingUrl,
        ...(env.roomKey !== null ? { roomKey: env.roomKey } : {}),
        ...(env.knockKey !== null ? { knockKey: env.knockKey } : {}),
      },
      {
        name,
        ...(this.inviteUrl !== '' ? { inviteUrl: this.inviteUrl } : {}),
        ...(knockOnly ? { knockOnly: true } : {}),
        onRememberName: (value) => saveDisplayName(value, env.localStorage),
        onRememberHosting: (roomId) => rememberHostedRoom(roomId, env.localStorage),
      },
    );
  }

  #installTeardown(created: RoomSession, stops: readonly (() => void)[]): void {
    this.#teardown = () => {
      this.#stopCatalogue?.();
      this.#stopCatalogue = null;
      this.#catalogue?.stop();
      this.#catalogue = null;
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
    if (env.roomKey === null && env.knockKey === null) {
      // No key in this link: say so instead of opening anything.
      this.#applyRoom({
        ...initialState(),
        phase: 'error',
        errorMessage: 'This link has no room key. Ask the host for the full invite link.',
      });
      return;
    }
    this.inviteUrl = env.inviteUrl;
    this.#history.begin();
    const plan = this.#election.prepare();
    this.isHost = plan.isHost;
    this.inviteArrival = plan.inviteArrival;
    if (plan.name !== null) this.name = plan.name;
    if (plan.decision === 'personal-link') {
      // The link names the member: open the room and knock with the invited seat, without
      // asking who is here or waiting in the lobby (the host admits the seat automatically).
      this.isHost = false;
      this.inviteArrival = true;
      await this.#autoJoin();
      return;
    }
    if (plan.decision === 'rejoin-host') {
      // A host that refreshes still holds its seat: reopen the room's Hub and rejoin as itself.
      this.isHost = true;
      await this.#autoJoin(true);
      return;
    }
    if (plan.decision === 'rejoin-guest') {
      // A refresh is not a new arrival: open the room and knock as the person it was.
      this.isHost = false;
      await this.#autoJoin();
      return;
    }
    await this.#openFirstVisit(plan.createdHere);
  }

  /** The rejoin context the flow session attaches with. */
  #rejoinContext(): RejoinContext {
    return this.#election.context({
      restoreOn: this.#history.restoreOn,
      restored: this.#history.restored,
    });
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
    this.#catalogue?.update();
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
      const declared = this.#agentDeclaration();
      const knockOptions = declared === null ? {} : { agent: true, ...declared };
      flow.knock([], knockOptions);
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
        this.#flow.knock([], knockOptions);
      }, 300);
    }
    if (next.admitted && this.#flow && next.door) this.#admissions.completeAdmissions();
    if (this.#flow?.isHost && next.door) this.#admissions.mirrorKnocks(next.knocks);
    this.#admissions.followEngineAtDoor();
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
    await created.start(hostAgain, resumeSeatOf(this.#rejoinContext()));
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

  #groupStore() {
    return indexedDbGroupSeedStore(typeof indexedDB !== 'undefined' ? indexedDB : undefined);
  }

  /** Apply a resolved group key to the flow session, then bind, claim or knock as needed. */
  #activateGroupIdentity(flow: FlowSession, resolved: GroupIdentity): void {
    const seed = resolved.identity.seed;
    flow.setGroupIdentity({
      key: resolved.identity.did,
      signChallenge: (challenge) => signIdentityChallenge(seed, challenge),
    });
    const self = flow.state.roster.find((member) => member.peer === flow.ownPeerId);
    if (flow.isHost) {
      if (self === undefined || self.key !== resolved.identity.did) flow.bindKey();
      return;
    }
    if (self !== undefined) {
      if (self.key === undefined) flow.bindKey();
      return;
    }
    if (this.#election.previousPeerId !== '') flow.rejoin();
    else flow.knock([]);
  }

  #rememberGroupIdentity(resolved: GroupIdentity): void {
    this.groupIdentity = resolved;
    saveGroupIdentityChoice(this.environment.localStorage, this.environment.roomId, resolved.kind);
    this.groupIdentityNotice = '';
  }

  /** Resolve this group's key on demand (ADR 0069), never silently creating a fallback key. */
  async #ensureGroupIdentity(flow: FlowSession): Promise<void> {
    if (this.#groupIdentityPending) return;
    if (this.groupIdentity !== null) {
      this.#activateGroupIdentity(flow, this.groupIdentity);
      return;
    }
    this.#groupIdentityPending = true;
    try {
      const env = this.environment;
      const store = this.#groupStore();
      const preferred = loadGroupIdentityChoice(env.localStorage, env.roomId) ?? undefined;
      const resolved = await resolveGroupIdentity({
        groupId: env.roomId,
        adapter: browserPasskeyAdapter(),
        store,
        ...(preferred !== undefined ? { prefer: preferred } : {}),
      });
      if (resolved === null) {
        this.groupIdentityNotice =
          'No group key is ready. Choose a passkey or a device key to continue.';
        return;
      }
      this.#rememberGroupIdentity(resolved);
      this.#activateGroupIdentity(flow, resolved);
    } finally {
      this.#groupIdentityPending = false;
    }
  }

  /** Show a previously stored device key in the panel without creating anything new. */
  async #loadStoredGroupIdentity(): Promise<void> {
    if (this.groupIdentity !== null || this.#groupIdentityPending) return;
    if (
      loadGroupIdentityChoice(this.environment.localStorage, this.environment.roomId) === 'passkey'
    ) {
      return;
    }
    const stored = await loadDeviceGroupIdentity(this.environment.roomId, this.#groupStore());
    if (stored !== null && this.groupIdentity === null) this.groupIdentity = stored;
  }

  /** Choose the group key kind explicitly from the identity panel (ADR 0069). */
  async chooseGroupIdentity(kind: GroupIdentityKind): Promise<void> {
    if (this.#groupIdentityPending) return;
    this.#groupIdentityPending = true;
    this.groupIdentityNotice = '';
    try {
      const env = this.environment;
      const store = this.#groupStore();
      const resolved =
        kind === 'passkey'
          ? await passkeyGroupIdentity(env.roomId, browserPasskeyAdapter())
          : await resolveGroupIdentity({ groupId: env.roomId, store, prefer: 'device' });
      if (resolved === null) {
        this.groupIdentityNotice =
          'That passkey was cancelled or unavailable. Choose a device key instead.';
        return;
      }
      this.#rememberGroupIdentity(resolved);
      if (this.#flow !== null) this.#activateGroupIdentity(this.#flow, resolved);
    } finally {
      this.#groupIdentityPending = false;
    }
  }

  /** Import a wrapped identity file as this group's device key (ADR 0069). */
  async importGroupIdentity(file: unknown, passphrase: string): Promise<void> {
    if (this.#groupIdentityPending) return;
    this.#groupIdentityPending = true;
    this.groupIdentityNotice = '';
    try {
      const env = this.environment;
      const resolved = await importGroupIdentityFile({
        groupId: env.roomId,
        store: this.#groupStore(),
        file,
        passphrase,
      });
      this.#rememberGroupIdentity(resolved);
      this.groupIdentityNotice = 'Identity imported for this group.';
      if (this.#flow !== null) this.#activateGroupIdentity(this.#flow, resolved);
    } catch {
      this.groupIdentityNotice = 'That file or passphrase did not open an identity.';
    } finally {
      this.#groupIdentityPending = false;
    }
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
      choice: this.#election.hostChoice(ownPeerId, this.isHost),
      roomHostPeer: null,
      ownName: this.#session.state.name,
      context: this.#rejoinContext(),
      owner: this.isHost,
      stores: { localStorage: env.localStorage, sessionStorage: env.sessionStorage },
      ownerStore: env.ownerStore,
      ...(env.roomKey !== null ? { roomKey: env.roomKey } : {}),
      ...(env.assembly !== null ? { options: { assembly: env.assembly } } : {}),
    } satisfies AttachOptions);
    const created = attached.flow;
    this.#flow = created;
    this.sessionState = created.state;
    void this.#loadStoredGroupIdentity();
    const publisher = new CataloguePublisher({
      origin: env.origin,
      roomId: env.roomId,
      ownPeerId: created.ownPeerId,
      getState: () => created.state,
      present: (peer) => peer === created.ownPeerId || created.present(peer),
      getRoomKey: () => env.roomKey ?? recallRoomKey(env.roomId, env.sessionStorage),
      onChange: (snapshot) => {
        this.catalogue = snapshot;
      },
    });
    this.#catalogue = publisher;
    const stopKnock = created.onKnockLinkChanged(() => publisher.refreshNow());
    const onLeave = (): void => publisher.leave();
    const hasWindow = typeof window !== 'undefined';
    if (hasWindow) {
      window.addEventListener('pagehide', onLeave);
      window.addEventListener('beforeunload', onLeave);
    }
    this.#stopCatalogue = () => {
      stopKnock();
      if (hasWindow) {
        window.removeEventListener('pagehide', onLeave);
        window.removeEventListener('beforeunload', onLeave);
      }
    };
    this.#session?.setKnockEpoch(created.state.knockEpoch ?? 0);
    void this.#refreshKnockUrl(created.state.knockEpoch ?? 0);
    this.removed = created.state.banned.includes(created.ownPeerId);
    trace('attach', {
      role: attached.isHostRole ? 'host' : 'guest',
      peer: ownPeerId,
      host: this.#election.electedHost,
    });
    if (attached.isHostRole) this.#election.recordHost(ownPeerId);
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
      publisher.update();
      const epoch = created.state.knockEpoch ?? 0;
      this.#session?.setKnockEpoch(epoch);
      void this.#refreshKnockUrl(epoch);
      this.removed = created.state.banned.includes(created.ownPeerId);
      if (
        next.refusal === 'key-required' ||
        (created.isHost && next.charter?.identity === 'keys' && this.groupIdentity === null)
      ) {
        void this.#ensureGroupIdentity(created);
      }
      // A personal link's invited name is the room's to say: once the roster names this
      // socket's member, show that name (and keep it for a later reload).
      if (this.#election.personalArrival) {
        const known = next.roster.find((member) => member.peer === created.ownPeerId)?.name;
        if (known && known !== this.#invitedName) {
          this.#invitedName = known;
          this.name = known;
          mounted.setName(known);
          saveDisplayName(known, env.localStorage);
        }
      }
      if (created.isHost) this.#election.recordHost(created.ownSocket);
      this.#admissions.syncDoor();
      if (created.isHost) this.#admissions.completeAdmissions();
      this.#admissions.followEngineAtDoor();
      this.#deriveRoles();
      this.#history.cache();
      // The string just ended: save it once, when this device opted in and the host allows it.
      this.#history.onViewChange(created, wasStopped);
    });
    // The rejoin claimed the identity this tab had before the refresh; a first personal link
    // arrival is not a return, so it does not say "welcome back".
    this.#election.noteAttached({
      roomHost: this.isHost,
      ownPeerId,
      isHostRole: attached.isHostRole,
    });
    publisher.update();
    this.#deriveRoles();
    // The degradation watchdog: the session's answer to "can we reach the host?" drives the
    // banner, refreshed on a timer rather than every frame.
    clearInterval(this.#watchdog ?? undefined);
    this.#watchdog = setInterval(() => {
      const flow = this.#flow;
      if (!flow) return;
      flow.checkHostLoss();
      this.#admissions.syncDoor();
      this.#admissions.completeAdmissions();
      if (flow.isHost && this.room.door) this.#admissions.mirrorKnocks(this.room.knocks);
      this.degradation = bannerFor(flow);
      this.ownerAway = flow.ownerAway();
      this.#deriveRoles();
    }, 250);
  }

  /** Rebuild the knock-only link when the room key and knock epoch are known (ADR 0070). */
  async #refreshKnockUrl(epoch: number): Promise<void> {
    const env = this.environment;
    if (env.roomKey === null || env.roomKey === '') {
      this.knockUrl = '';
      this.#knockUrlToken = '';
      return;
    }
    const token = `${env.roomKey}:${epoch}`;
    if (this.#knockUrlToken === token && this.knockUrl !== '') return;
    this.#knockUrlToken = token;
    try {
      const knockKey = await knockKeyOf(env.roomKey, epoch);
      if (this.#knockUrlToken !== token) return;
      this.knockUrl = buildKnockInviteUrl(env.origin, env.roomId, knockKey, env.assembly);
    } catch {
      if (this.#knockUrlToken === token) this.knockUrl = '';
    }
  }

  /** Who holds what, derived once per change by `lib/room-runtime.ts`. */
  #deriveRoles(): void {
    if (!this.#flow) {
      this.roles = null;
      return;
    }
    const hostPeer = this.#election.electedHost;
    this.roles = roleView({
      ownPeerId: this.#session?.state.ownPeerId ?? '',
      hostPeer,
      hostName: this.room.roster.find((member) => member.peerId === hostPeer)?.name ?? '',
      flow: this.flowView,
      roomHostPeer: this.isHost ? null : hostPeer,
      ownName: this.#session?.state.name ?? '',
    });
  }

  /** One flow body from another peer; the socket it arrives from is evidence of the host. */
  #onFlowBody(from: string, topic: string, payload: Readonly<Record<string, unknown>>): void {
    this.#election.receiveFlowBody(from, topic, payload, this.#flow);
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

  /** The name field changed (free text, per session; the session hears it on submit). */
  setName(value: string): void {
    this.name = value;
  }

  /** The knock form's agent declaration changed (ADR 0073 §4). */
  setAgentKnock(patch: Partial<AgentKnockForm>): void {
    this.agentKnock = { ...this.agentKnock, ...patch };
  }

  /**
   * What this browser declares when it knocks: null for a person or a host, else the trimmed
   * model and operator (an empty field is left out).
   */
  #agentDeclaration(): AgentDeclaration | null {
    if (this.isHost || !this.agentKnock.agent) return null;
    const model = this.agentKnock.model.trim();
    const operator = this.agentKnock.operator.trim();
    return {
      ...(model !== '' ? { model } : {}),
      ...(operator !== '' ? { operator } : {}),
    };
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
    // An assembly admits an agent only with a declared model (ADR 0073 §4): say so here
    // rather than leave the knock to be refused at the door.
    const declared = this.#agentDeclaration();
    this.modelMissing =
      declared !== null && this.environment.assembly === 'agents' && declared.model === undefined;
    if (this.nameMissing || this.modelMissing) return;
    this.#session?.setRole(this.isHost);
    this.#session?.setName(this.name);
    this.#session?.setAgent(declared);
    await this.#session?.start(this.isHost);
  }

  /** Host: admit a knocking peer (or send the engine command when another device runs the door). */
  async admit(peerId: string, capabilities?: readonly string[]): Promise<void> {
    await this.#admissions.admit(peerId, capabilities);
  }

  /** Host: refuse a knock, at the door and in the engine lobby. */
  async deny(peerId: string): Promise<void> {
    await this.#admissions.deny(peerId);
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
    const url = buildPersonalInviteUrl(env.origin, env.roomId, roomKey, secret, env.assembly);
    this.#personalLinkSeq += 1;
    this.personalLinks = [{ id: this.#personalLinkSeq, name: trimmed, url }, ...this.personalLinks];
    this.#flow?.command({ type: 'inviteMember', name: trimmed, seat: seatHash(secret) });
  }

  /** Mint one guest link for the running step's artifact (ADR 0047). */
  inviteGuest(name: string, artifactId: string, readBack?: GuestReadBack): void {
    const trimmed = name.trim();
    const flow = this.#flow;
    const state = flow?.state;
    const step = state ? currentStep(state) : undefined;
    const roomKey = this.environment.roomKey;
    if (trimmed === '' || roomKey === null || roomKey === '' || !flow || !step) return;
    const env = this.environment;
    const secret = newSeatSecret();
    const url = buildGuestInviteUrl(env.origin, env.roomId, roomKey, secret, env.assembly);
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

  /** The opt-in session restore, remembered per room in device storage. */
  setKeepCopy(next: boolean): void {
    this.#history.setKeepCopy(next);
  }

  /**
   * Save the finished session to this device's history. Only called when this device opted
   * in and the host allows local copies; the document is the same one the download button
   * writes.
   */
  async saveHistory(): Promise<void> {
    await this.#history.saveHistory();
  }

  /** The host's local-saving choice: one `settings` command every peer applies. */
  setSavingAllowed(allowed: boolean): void {
    this.#history.setSavingAllowed(allowed);
  }

  /** Hand the listing panel's Turnstile token to the catalogue publisher. */
  setCatalogueToken(token: string | null): void {
    this.#catalogue?.setToken(token);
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
