<script lang="ts">
  import { onMount } from 'svelte';

  import { buildInviteUrl, toRoomWebSocketUrl } from '#lib/urls';
  import {
    announcementOf,
    DEFAULT_STRUCTURE,
    exposeDiagnostics,
    FLOW_TOPIC,
    planForString,
    trace,
    type DegradationView,
    type FlowView,
    type ResilientFlow,
  } from '@libcon/agent-peer';
  import type { LsString } from '@libcon/structures';
  import { formatRemaining, type SessionState } from '@libcon/engine';
  import {
    consumeRoomCreated,
    loadDisplayName,
    loadHostedRooms,
    rememberHostedRoom,
    saveDisplayName,
  } from '#lib/identity';
  import { resolveRoomKey, roomSessionFor, stripKeyFromAddress } from '#lib/room-client';
  import { RoomSession, type KnockEntry, type RoomState } from '#lib/room-session';
  import FlowPanels from '#lib/FlowPanels.svelte';
  import { transition } from '#lib/surfaces/motion';
  import { kindOf } from '#lib/surfaces/motion-kind';
  import SessionExport from '#lib/SessionExport.svelte';
  import { indexedDbHistoryStore, type HistoryStore } from '#lib/history.js';
  import { liveRemaining } from '#lib/live-timer.js';
  import { exportSessionJson, type SessionFile } from '#lib/session-export.js';
  import { build, loadLocally } from '#lib/builder';
  import { diffStrings } from '#lib/proposal-diff';
  import ActivityLog from '#lib/ActivityLog.svelte';
  import {
    attachFlow,
    bannerFor,
    hostFromElection,
    roleView,
    selfTitle,
    type AttachOptions,
    type RejoinContext,
    type RoleView,
  } from '#lib/room-runtime.js';
  import {
    clearRejoinToken,
    indexedDbSessionStore,
    loadRejoinToken,
    restoreEnabled,
    saveRejoinToken,
    setRestoreEnabled,
    type RestoredSession,
    type SessionStore,
  } from '#lib/rejoin.js';

  let { data } = $props();

  /**
   * Start the session: on the LS string this browser built (the builder page saves it in
   * localStorage) when there is one that still reads back, else on the default structure. The
   * plans travel with the start command, so every peer can run the string.
   */
  function startSession(): void {
    if (!flow) return;
    // A string the room accepted (design mode) is the string: run exactly that plan rather
    // than the builder draft this browser happens to have.
    if (flow.state.stringIndex === null && flow.state.string.id !== 'none') {
      flow.startString(flow.state.string);
      return;
    }
    const built = typeof localStorage === 'undefined' ? undefined : loadLocally(localStorage);
    if (built && built.entries.length > 0) {
      const result = build(built);
      if (result.ok) {
        flow.startString(planForString(result.string));
        return;
      }
    }
    flow.start(DEFAULT_STRUCTURE);
  }

  /**
   * Everything on this page renders from one state machine (`lib/room-session.ts`), which is
   * unit-tested with a fake transport: start → lobby → admit → roster → messages. The page
   * owns only the browser parts — reading the key from the fragment, the address bar, local
   * storage — and forwards user actions to the session.
   *
   * Phase 2 adds the flow session (`lib/flow-session.ts`) on the same transport: once this
   * browser is admitted, `FlowSession` rides the sealed `app` channel, the state host's
   * browser runs the engine, and everyone else keeps a replica that catches up from a
   * snapshot after a gap.
   */
  let view = $state<RoomState | null>(null);
  let inviteUrl = $state('');
  let isHost = $state(false);
  let name = $state('');
  /** The origin this browser opened; null until mount, when it replaces the server record. */
  let browserOrigin = $state<string | null>(null);
  /** What this page shows and connects to: the browser's own origin, else the server's record. */
  const origin = $derived(browserOrigin ?? data.publicOrigin);
  const signalingUrl = $derived(toRoomWebSocketUrl(origin, data.roomId));
  let draft = $state('');
  /** During a surface step the room's chrome lives in drawers (catalog §1.4). The drawer
   * stands open off a surface step (messages are ordinary chrome there) and closes when a
   * surface step begins, so the participant's screen is the board. */
  const surfaceActive = $derived(
    flowView?.started === true && flowView.surface !== undefined && !flowView.summary,
  );
  let roomDrawer = $derived(!surfaceActive);
  let session: RoomSession | null = null;
  let flow = $state.raw<ResilientFlow | null>(null);
  let flowView = $state<FlowView | null>(null);
  /** The scope Motion measures when a view change moves cards (motion.ts `transition`). */
  let surfaceRoot = $state<HTMLDivElement | null>(null);
  /** When that view's countdown was measured, and the local clock the page renders it with. */
  let viewAt = Date.now();
  let clockNow = $state(Date.now());
  /** The engine's session state as a $state so the export panel is reactive. */
  let sessionState = $state<SessionState | null>(null);
  /** What the page shows when the state host cannot be reached (Phase 4). */
  let degradation = $state<DegradationView | null>(null);
  /** The rejoin claim this tab made, until the host acknowledges it by rekeying. */
  let rejoinClaimed = $state(false);
  /** The opt-in session restore from IndexedDB (off unless this browser turned it on). */
  let restoreOn = $state(false);
  /** The saved session found on load, offered back to the person (display only). */
  let restored = $state<RestoredSession | null>(null);
  /** The bounded re-knock loop a participant uses until the state host knows it. */
  let knockRetry: ReturnType<typeof setInterval> | null = null;
  /** The degradation watchdog: asks the session, on a timer, whether the host is silent. */
  let watchdog: ReturnType<typeof setInterval> | null = null;
  /** The IndexedDB store the opt-in restore uses (opened once). */
  let store: SessionStore | null = null;
  /** The local session history store, opened beside the restore cache. */
  let historyStore: HistoryStore | null = null;
  /** The export panel's save result or error. */
  let exportStatus = $state('');
  /** What this tab knew before it loaded: its identity, and the opt-in restore's cache. */
  let context: RejoinContext = { previousPeerId: '', restoreOn: false, restored: null };
  /** Who holds what, as the page shows it: the room's host and the session's state host. */
  let roles = $state<RoleView | null>(null);
  /**
   * The socket the room's state host speaks from, as far as this browser has heard: this
   * browser's own while it chairs the session, otherwise the socket a heartbeat arrives from.
   */
  let electedHost = $state('');
  /** Tears the room session's listeners down (the page's teardown, however it opened). */
  let teardown: (() => void) | null = null;

  /** True when the browser carrying the state host role is an agent (an agent-run room). */
  const hostIsAgent = $derived(
    roles?.entries.find((entry) => entry.peer === roles?.hostPeer)?.agent ?? false,
  );
  /** The newest decision worth announcing above the panels (a grant, a kick, an admission). */
  const announcement = $derived(flowView ? announcementOf(flowView.activity) : null);
  /**
   * The countdown as this browser should show it now. Events rebuild `flowView` when the
   * timer starts, pauses or is extended; between them the page advances the remaining time
   * itself, once a second while the timer runs (see `live-timer.ts`).
   */
  const liveTimeLeft = $derived(
    flowView === null
      ? '0:00'
      : formatRemaining(
          liveRemaining(flowView.remainingMs, flowView.timerRunning, viewAt, clockNow),
        ),
  );

  /**
   * The string this browser would start right now: the builder draft saved locally, when it
   * still reads back. The proposal panel diffs against it, so "accept" compares like for like.
   */
  function draftString(): LsString | null {
    if (typeof localStorage === 'undefined') return null;
    const built = loadLocally(localStorage);
    if (!built || built.entries.length === 0) return null;
    const result = build(built);
    return result.ok ? result.string : null;
  }

  /**
   * Admit a socket at the transport, once. Both the lobby's Admit button and the engine's
   * admission (a delegate admitted the peer at the flow layer) can ask for the same socket;
   * the room refuses a second admission with "no knock", which would surface as an unhandled
   * rejection on the page. The room is authoritative either way.
   */
  const admitting: Record<string, true> = {};
  function admitTransport(peer: string): void {
    if (session === null || admitting[peer] === true) return;
    admitting[peer] = true;
    void session
      .admit(peer)
      .catch(() => undefined)
      .finally(() => {
        delete admitting[peer];
      });
  }

  /**
   * Complete the engine admission of a peer this room already let in: the flow lobby has its
   * knock (with the agent flag and requested scopes), so admitting from here uses the peer's
   * own claims. Called on every transport admission and every flow change.
   */
  function completeAdmissions(): void {
    if (!flow || !flow.isHost || view === null) return;
    for (const knock of flow.state.lobby) {
      // A `mirror` entry is the transport knock copied for a delegate to act on; it carries
      // no claims, so this browser does not admit it on its own.
      if (knock.kind === 'mirror') continue;
      // Only a peer the room has already let in can be in this lobby.
      if (view.roster.some((entry) => entry.peerId === knock.peer)) {
        trace('admit-engine', { peer: knock.peer, name: knock.name, agent: knock.agent });
        flow.admitPeer(knock.peer, knock.name);
      }
    }
  }

  /**
   * Copy the room's pending knocks into the flow lobby, once each. The flow knock of a peer
   * the room has not admitted cannot exist yet (nothing it sends is accepted), so a delegated
   * host would otherwise have nobody to admit.
   */
  function mirrorKnocks(knocks: readonly KnockEntry[]): void {
    if (!flow) return;
    for (const knock of knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) continue;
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

  /** Persist the opt-in cache: the last state this browser saw, for the restore offer. */
  function cacheSession(): void {
    if (!restoreOn || store === null || flow === null) return;
    const current = flow.view();
    if (current.localSavingDisabled) return;
    void store.save({
      roomId: data.roomId,
      savedAt: Date.now(),
      // Display only: the host's snapshot replaces every field of it on rejoin.
      state: {
        stepTitle: current.stepTitle,
        structureTitle: current.structureTitle,
        ownName: current.roster.find((member) => member.peer === flow?.ownPeerId)?.name ?? '',
      },
    });
  }

  /**
   * Who holds what, derived once per change by `lib/room-runtime.ts`: the room's admitting
   * host (this browser's choice, confirmed by the transport) and the session's state host
   * (whoever the resilience layer addresses — the room's host, or a deputy that promoted
   * itself). The page only renders the answer.
   */
  function deriveRoles(): void {
    if (!flow) {
      roles = null;
      return;
    }
    // The state host as this browser has heard it: the socket whose beats are the room's. A
    // guest's own replica keeps its `_resilient` address until it is promoted, so its
    // `hostPeerId` is not evidence of who chairs the room.
    roles = roleView({
      ownPeerId: session?.state.ownPeerId ?? '',
      hostPeer: electedHost,
      hostName: '',
      // The flow roster carries the names: the state host is named from the member its socket
      // names, wherever that member joined.
      flow: flowView,
      // A guest's room host is the socket its beats came from; after a migration that is the
      // promoted browser, so the page no longer claims to know who opened the room.
      roomHostPeer: isHost ? null : electedHost,
      ownName: session?.state.name ?? '',
    });
  }

  /**
   * One flow body from another peer. The socket it arrives from is evidence of who chairs the
   * room — a heartbeat is the host's — and a beat from a socket this page does not follow moves
   * the page and its replica to the node the room now runs on. A beat from an earlier term is a
   * frame the dead host left in flight: it must not move anybody back.
   */
  function onFlowBody(
    from: string,
    topic: string,
    payload: Readonly<Record<string, unknown>>,
  ): void {
    trace('flow', `${from}:${String(payload['type'])}:${String(payload['term'] ?? '')}`);
    if (topic !== FLOW_TOPIC || !flow) return;
    const stale = payload['type'] === 'flow-election' && Number(payload['term'] ?? 0) < flow.term;
    if (!stale) {
      const named = hostFromElection(from, payload, {
        host: electedHost,
        follow: (peer) => flow?.follow(peer),
      });
      if (named !== null) electedHost = named;
    }
    flow.receive(from, payload);
  }

  /**
   * Attach the flow session once this browser is admitted: the resilient session (deputy
   * replication, migration, rejoin, degradation) wraps the same `FlowSession` the page
   * rendered in Phase 2/3, so the views do not change shape.
   *
   * The composition — which role this browser creates, which host it addresses, what a reload
   * claims — is `attachFlow` in `lib/room-runtime.ts`, so it is unit-tested without a browser.
   */
  function attach(): void {
    if (flow || !session || !session.transport) return;
    const ownPeerId = session.state.ownPeerId;
    const mounted = session;
    const attached = attachFlow({
      roomId: data.roomId,
      room: {
        get state() {
          return mounted.state;
        },
        get transport() {
          return mounted.transport;
        },
      },
      // The room's creator re-opens the Hub so admissions keep working, but the session follows
      // whoever already leads it: a beat heard from a promoted deputy before re-admission makes
      // this browser a follower, not a second state host.
      choice: isHost && (electedHost === '' || electedHost === ownPeerId) ? 'host' : 'guest',
      // A guest is told the host's socket by the first heartbeat (the room's own roster lists
      // people, not the host), so it starts addressing nothing and learns the address there.
      roomHostPeer: null,
      ownName: session.state.name,
      context,
      stores: { sessionStorage: window.sessionStorage, localStorage: window.localStorage },
    } satisfies AttachOptions);
    const created = attached.flow;
    flow = created;
    sessionState = created.state;
    trace('attach', {
      role: attached.isHostRole ? 'host' : 'guest',
      peer: ownPeerId,
      host: electedHost,
    });
    if (attached.isHostRole) electedHost = ownPeerId;
    flowView = created.view();
    viewAt = Date.now();
    created.onChange((next) => {
      const wasStopped = flowView?.stopped ?? false;
      // Synchronous: deriveRoles() and cacheSession() below read the new view.
      transition(
        surfaceRoot,
        () => {
          flowView = next;
        },
        kindOf(flowView, next),
      );
      viewAt = Date.now();
      sessionState = created.state;
      if (created.isHost) electedHost = created.ownSocket;
      if (created.isHost) completeAdmissions();
      // The engine may admit a peer this browser's room has not (an agent holding
      // `host:admit` ran the command): the transport follows, so the peer's socket joins the
      // roster instead of becoming a member nobody can reach.
      if (created.isHost) {
        for (const member of next.roster) {
          if (view?.knocks.some((knock) => knock.peerId === member.peer)) {
            admitTransport(member.peer);
          }
        }
      }
      deriveRoles();
      cacheSession();
      // The string just ended: save it once, when this device opted in and the host allows it.
      if (next.stopped && !wasStopped && restoreOn && !next.localSavingDisabled) {
        void saveHistory();
      }
    });
    if (!isHost) {
      // The rejoin claimed the identity this tab had before the refresh (the host moved the
      // person, their group and notes to the new socket); say so on the page.
      rejoinClaimed =
        context.previousPeerId !== '' && context.previousPeerId !== ownPeerId && ownPeerId !== '';
      saveRejoinToken(data.roomId, { peerId: ownPeerId, name: session.state.name });
    } else {
      rejoinClaimed = false;
    }
    deriveRoles();
    // The degradation watchdog: the session's answer to "can we reach the host?" drives the
    // banner (last known step and timer), refreshed on a timer rather than every frame.
    if (watchdog !== null) clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (!flow) return;
      flow.checkHostLoss();
      completeAdmissions();
      degradation = bannerFor(flow);
      deriveRoles();
      // A running timer has no events to redraw it: advance the page's clock once a second
      // so the countdown moves. A paused timer is frozen (its view is not running).
      if (flowView?.timerRunning) {
        const now = Date.now();
        if (Math.floor(now / 1000) !== Math.floor(clockNow / 1000)) clockNow = now;
      }
    }, 250);
  }

  const setup = {
    get roomId() {
      return data.roomId;
    },
    get relayUrl() {
      return signalingUrl;
    },
  };

  onMount(() => {
    exposeDiagnostics();
    trace('page', 'mount');
    // Every URL this page shows or connects to comes from the address the user typed, not from
    // the server's configured PUBLIC_ORIGIN (which may name a different host, e.g. in Docker).
    const here = window.location.origin;
    browserOrigin = here;
    if (!window.isSecureContext) {
      // No Web Crypto on this origin: say what to open instead, before touching storage or
      // building a transport that could only fail on its first key derivation.
      const blocked = new RoomSession({
        name: '',
        create: () => ({ connect: never, close: noop, chat: never }),
      });
      blocked.setInsecureContext(here);
      view = blocked.state;
      return;
    }
    const roomKey = resolveRoomKey(window.location.hash, data.roomId);
    if (roomKey === null) {
      // No key in this link: say so instead of opening anything.
      const missing = new RoomSession({
        name: '',
        create: () => ({ connect: never, close: noop, chat: never }),
      });
      missing.setKeyMissing();
      view = missing.state;
      return;
    }
    inviteUrl = buildInviteUrl(here, data.roomId, roomKey);
    // The key is in sessionStorage for this tab now; drop it from the address bar.
    stripKeyFromAddress(window.location.hash);
    // Rejoin: the identity this tab had before a refresh (sessionStorage), and the opt-in
    // session cache (IndexedDB) offered back for display. Both are local; neither is sent.
    store = indexedDbSessionStore();
    historyStore = indexedDbHistoryStore();
    // A refresh keeps this tab's storage, so the token read here is synchronous and is what
    // decides whether this page is a rejoining participant (it opens the room and knocks by
    // itself, as the person it was) or a first visit (which asks who is there).
    context = {
      previousPeerId: loadRejoinToken(data.roomId)?.peerId ?? '',
      restoreOn: restoreEnabled(data.roomId),
      restored: null,
    };
    restoreOn = context.restoreOn;
    if (restoreOn) {
      void store.load(data.roomId).then((saved) => {
        context = { ...context, restored: saved };
        restored = saved;
      });
    }
    const rejoining = context.previousPeerId !== '' && loadDisplayName() !== '';
    // This tab created the room on the home page: it is the host, no role question.
    const createdHere = consumeRoomCreated(data.roomId);
    if (createdHere) isHost = true;
    // A host that refreshes is the room's creator, not a rejoining participant. Its tab's token
    // is dropped, and the page falls through to the first-visit role form with "I am hosting
    // this room" pre-selected: one click re-opens the room's Hub, so the room can admit people
    // again. A refresh is never a new arrival in the session — the click is the confirmation.
    const returningHost = loadHostedRooms().includes(data.roomId);
    trace('page', { returningHost, rejoining });
    if (returningHost) {
      clearRejoinToken(data.roomId);
      context = { ...context, previousPeerId: '' };
      isHost = true;
    } else if (rejoining) {
      // A refresh is not a new arrival: this tab was in this room, so it opens it and knocks as
      // the person it was (the rejoin claim moves the member, group and notes to the new
      // socket). The name comes from the token, not from a store a browser may not keep.
      isHost = false;
      name = loadDisplayName();
      void autoJoin();
      return;
    }
    const created = roomSessionFor(setup, {
      name: loadDisplayName(),
      inviteUrl,
      onRememberName: (value) => saveDisplayName(value),
      onRememberHosting: (roomId) => rememberHostedRoom(roomId),
    });
    const stopApp = created.onApp(onFlowBody);
    session = created;
    view = created.state;
    name = created.state.name;
    // `isHost` is the page's own choice for the role buttons; the session starts neutral, so
    // copying its state here would reset the role the page is showing.
    const stop = created.onChange((next) => {
      const wasAdmitted = view?.phase === 'admitted';
      view = next;
      // `isHost` follows the role this browser chose (the buttons set it before the session
      // started): the page's own decision, never the session's neutral default.
      if (next.phase === 'admitted' && !view?.isHost) isHost = next.isHost;
      // The first moment this browser is in the room is when the flow session can start.
      const justAdmitted = !wasAdmitted && next.phase === 'admitted';
      if (justAdmitted) attach();
      // A participant tells the state host it is here and then asks for the state it missed
      // before it joined. The knock is repeated a few times: the first one may race the
      // room's own admission and the host's flow hears it only once it is listening. Knocking
      // is idempotent (the host keeps one lobby entry per peer), so a repeat costs nothing.
      // This runs on the *transition*, not on every state update: an update follows every
      // frame (a presence, an error), and knocking from it would answer each error with a
      // fresh knock.
      if (justAdmitted && !next.isHost && flow) {
        flow.knock([]);
        flow.resync();
        if (knockRetry !== null) clearInterval(knockRetry);
        let attempts = 0;
        knockRetry = setInterval(() => {
          attempts += 1;
          if (!flow || attempts > 10 || flow.view().roster.some((m) => m.peer === next.ownPeerId)) {
            if (knockRetry !== null) clearInterval(knockRetry);
            knockRetry = null;
            return;
          }
          flow.knock([]);
        }, 300);
      }
      // The engine's lobby and the room's lobby are two views of one door. A peer this browser
      // admitted at the transport has knocked at the flow layer too (it cannot send until it is
      // admitted), and admitting it there is what carries its own claims — `agent`, and the
      // scopes its knock asked for. Admitting before the knock lands would grant the human
      // defaults instead, so the flow change below completes the admission.
      if (next.admitted && flow && next.isHost) completeAdmissions();
      // A knock the room has not let in yet is still a person waiting at the door. Mirror it
      // into the flow lobby (marked `mirror`, so it is never auto-admitted) so a delegate
      // holding `host:admit` — an agent, typically — can admit it before this browser admits
      // the socket. The delegate's admission is what makes the transport follow.
      if (flow?.isHost) mirrorKnocks(next.knocks);
    });
    // The creator's name came from the home page: open the room as host right away. With no
    // saved name the form above shows once, host pre-selected.
    if (createdHere && created.state.name.trim() !== '') {
      void created.start(true);
    }
    return () => {
      teardown = () => {
        stop();
        stopApp();
        flow?.close();
        flow = null;
        sessionState = null;
        if (knockRetry !== null) clearInterval(knockRetry);
        knockRetry = null;
        if (watchdog !== null) clearInterval(watchdog);
        watchdog = null;
        created.close();
      };
      teardown();
    };
  });

  /**
   * Open the room this tab was in, as the person it was: a refresh is not a new arrival, so
   * the page knocks by itself and lets the rejoin claim (made by `attach`) move the member,
   * their group and their notes to the new socket.
   */
  async function autoJoin(): Promise<void> {
    const created = roomSessionFor(setup, {
      name,
      inviteUrl,
      onRememberName: (value) => saveDisplayName(value),
      onRememberHosting: (roomId) => rememberHostedRoom(roomId),
    });
    session = created;
    view = created.state;
    const stopApp = created.onApp(onFlowBody);
    const stop = created.onChange((next) => {
      const wasAdmitted = view?.phase === 'admitted';
      view = next;
      // A refresh is not a new arrival: `start(false)` has asked to join, so the page waits for
      // the admission rather than attaching from the lobby (the flow session needs the socket
      // the room gave this tab, and the claim must reach a host that is listening).
      if (wasAdmitted || next.phase !== 'admitted') return;
      attach();
      // The claim goes out again now: the first one may have left before the host listened, and
      // a second `flow-identity` for an already-moved member is a no-op. The snapshot request
      // names what this tab missed in between.
      flow?.rejoin();
      flow?.resync();
    });
    teardown = () => {
      stop();
      stopApp();
      flow?.close();
      flow = null;
      sessionState = null;
      if (watchdog !== null) clearInterval(watchdog);
      watchdog = null;
      created.close();
    };
    // `start(false)` opens the transport and knocks; the admission then reaches `attach` and
    // the flow session starts exactly as a first visit's does.
    await created.start(false);
  }

  /** The opt-in session restore: remembered per room in localStorage. */
  function toggleRestore(event: Event): void {
    const next = (event.currentTarget as HTMLInputElement).checked;
    restoreOn = next;
    setRestoreEnabled(data.roomId, next);
    if (!next) {
      restored = null;
      void store?.clear(data.roomId);
      return;
    }
    // Turning it on now offers today's session on the next visit, not just future ones.
    cacheSession();
  }

  /**
   * Save the finished session to this device's history. Only called when this device opted
   * in and the host allows local copies; the export document is the same one the download
   * button writes.
   */
  async function saveHistory(): Promise<void> {
    if (!flow || !restoreOn || !historyStore) return;
    if (flow.view().localSavingDisabled) return;
    try {
      const file = JSON.parse(
        exportSessionJson({
          roomId: data.roomId,
          state: flow.state,
          events: flow.log,
          exportedAt: Date.now(),
        }),
      ) as SessionFile;
      await historyStore.save({
        roomId: data.roomId,
        title: flow.state.string.title,
        savedAt: Date.now(),
        participantCount: flow.state.roster.length,
        file,
      });
      exportStatus = 'Saved to history on this device.';
    } catch (error) {
      exportStatus = error instanceof Error ? error.message : 'Could not save this session.';
    }
  }

  /** The host's local-saving choice: one `settings` command every peer applies. */
  function toggleSavingConsent(event: Event): void {
    const allowed = (event.currentTarget as HTMLInputElement).checked;
    flow?.command({
      type: 'settings',
      settings: { ...flow.state.settings, disableLocalSaving: !allowed },
    });
  }

  async function never(): Promise<never> {
    throw new Error('this session has no transport');
  }

  function noop(): void {
    // A session with no key never opens a transport.
  }

  function choose(role: boolean): void {
    isHost = role;
    session?.setRole(role);
  }

  async function start(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    // The role is what the buttons last set — this page's state, which is also the visible
    // state — and the session is told before it opens anything.
    session?.setRole(isHost);
    session?.setName(name);
    await session?.start(isHost);
  }

  async function admit(peerId: string): Promise<void> {
    // The engine is authoritative about who is banned: a kicked peer that knocks again must
    // not be let in at the transport either (the room keeps no ban list of its own).
    if (flow?.state.banned.includes(peerId)) {
      await session?.deny(peerId);
      return;
    }
    admitTransport(peerId);
  }

  async function deny(peerId: string): Promise<void> {
    await session?.deny(peerId);
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft;
    draft = '';
    await session?.send(text);
  }
</script>

<svelte:head>
  <title>Room {data.roomId} — Liberating Conversations</title>
</svelte:head>

<h1>Room</h1>

<p class="muted">
  Room <code data-testid="room-id">{data.roomId}</code> on
  <code data-testid="room-origin">{origin}</code>. The room key stays in this browser and is never
  sent to a server.
</p>

{#if view}
  {#if view.phase === 'error'}
    <p role="alert" data-testid="room-error">{view.errorMessage}</p>
    <p><a href="/">Back to the start</a></p>
  {:else}
    {#if inviteUrl}
      <p class="muted">
        Invite link: <code data-testid="invite-url">{inviteUrl}</code>
      </p>
    {/if}
    <label class="field">
      <span>Your name (kept only on this device)</span>
      <input
        type="text"
        name="display-name"
        data-testid="display-name"
        maxlength="64"
        bind:value={name}
        autocomplete="nickname"
      />
    </label>

    {#if view.phase === 'name'}
      <div class="choices">
        <button
          type="button"
          data-testid="host-button"
          onclick={() => choose(true)}
          class:on={isHost}
        >
          I am hosting this room
        </button>
        <button
          type="button"
          data-testid="join-button"
          onclick={() => choose(false)}
          class:on={!isHost}
        >
          I am joining
        </button>
      </div>
      <form onsubmit={start}>
        <button type="submit" data-testid="start-button">
          {isHost ? 'Open the room' : 'Knock to join'}
        </button>
      </form>
    {:else if view.phase === 'lobby'}
      <p class="wait" data-testid="lobby-wait" role="status">Waiting for the host to let you in…</p>
    {:else if view.phase === 'denied'}
      <p role="alert" data-testid="denied">The host did not let you in.</p>
    {:else if view.phase === 'admitted'}
      <p class="muted">
        You are in as <strong data-testid="own-name">{view.name}</strong>
        {#if view.ownPeerId}(<code data-testid="own-peer-id">{view.ownPeerId}</code>){/if}
        {#if !surfaceActive}
          . Relay sockets in the room:
          <span data-testid="relay-info">{view.relaySockets}</span>{#if view.isHost}
            , {view.knocks.length} waiting to be let in{/if}
        {/if}.
      </p>

      {#if roles}
        <p class="muted">
          You are here as <strong data-testid="own-role">
            {roles.stateHost ? selfTitle('state-host') : selfTitle('participant')}
          </strong>. The session runs on
          <strong data-testid="state-host-name">{roles.hostName || 'nobody yet'}</strong>
          {#if hostIsAgent}<span class="badge" data-testid="state-host-agent-badge">
              agent
            </span>{/if}
          ({roles.stateHost ? 'this browser' : 'another browser'}); this room was opened by
          <strong data-testid="room-host-name">
            {roles.roomHost ? 'this browser' : 'another browser'}
          </strong>.
        </p>
      {/if}

      {#if announcement}
        <p role="status" data-testid="announcement" class="muted">{announcement.text}</p>
      {/if}

      {#if flowView?.proposals.length}
        {#if !flowView.started}
          <section class="card" aria-labelledby="proposal-heading" data-testid="proposal-panel">
            <h2 id="proposal-heading">Proposed strings</h2>
            {#each flowView.proposals as proposal (proposal.id)}
              {@const diff = diffStrings(draftString(), proposal.string)}
              <article data-testid="proposal" data-proposal={proposal.id}>
                <h3 data-testid="proposal-title">{proposal.title}</h3>
                <p class="muted">
                  proposed by <span data-testid="proposal-author">{proposal.byName}</span>
                  {#if proposal.agent}
                    <span class="badge" data-testid="proposal-agent-badge">agent</span>
                  {/if}
                </p>
                <ul data-testid="proposal-diff">
                  {#each diff.lines as line, index (index)}
                    <li data-kind={line.kind}>{line.text}</li>
                  {/each}
                </ul>
                <div class="choices">
                  <button
                    type="button"
                    data-testid="accept-proposal"
                    disabled={!flowView.capabilities.includes('design')}
                    onclick={() =>
                      flow?.command({ type: 'acceptProposal', proposalId: proposal.id })}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    data-testid="reject-proposal"
                    disabled={!flowView.capabilities.includes('design')}
                    onclick={() =>
                      flow?.command({ type: 'rejectProposal', proposalId: proposal.id })}
                  >
                    Reject
                  </button>
                </div>
              </article>
            {/each}
          </section>
        {/if}
      {/if}

      {#if flowView?.activity.length}
        {#if surfaceActive}
          <details class="room-drawer">
            <summary>Room activity</summary>
            <ActivityLog entries={flowView.activity} />
          </details>
        {:else}
          <ActivityLog entries={flowView.activity} />
        {/if}
      {/if}

      {#if view.isHost}
        <section class="card" aria-labelledby="lobby-heading">
          <h2 id="lobby-heading">Waiting in the lobby</h2>
          {#if view.knocks.length === 0}
            <p class="muted" data-testid="lobby-empty">Nobody is knocking right now.</p>
          {:else}
            <ul data-testid="lobby-list">
              {#each view.knocks as knock (knock.peerId)}
                {@const engineKnock = flow?.state.lobby.find(
                  (entry) => entry.peer === knock.peerId,
                )}
                <li data-peer={knock.peerId}>
                  <span data-testid="knock">{knock.name}</span>
                  ({knock.kind})
                  {#if engineKnock?.agent}
                    <span class="badge" data-testid="knock-agent-badge">agent</span>
                  {/if}
                  <span class="muted" data-testid="knock-scope">
                    ({(engineKnock?.requested ?? []).join(', ')})
                  </span>
                  <button type="button" onclick={() => admit(knock.peerId)} data-testid="admit">
                    Admit
                  </button>
                  <button type="button" onclick={() => deny(knock.peerId)} data-testid="deny">
                    Deny
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/if}

      {#if view.isHost && (!surfaceActive || roomDrawer)}
        <section aria-labelledby="roster-heading">
          <h2 id="roster-heading">Roster</h2>
          {#if view.roster.length === 0}
            <p class="muted" data-testid="roster-empty">This browser is the only one here.</p>
          {/if}
          <ul data-testid="roster">
            {#each view.roster as entry (entry.peerId)}
              {@const flowMember = flowView?.roster.find((member) => member.peer === entry.peerId)}
              <li>
                <span data-testid="roster-name">{entry.name}</span>
                {#if flowMember?.agent}
                  <span class="badge" data-testid="roster-agent-badge">agent</span>
                {/if}
                <code>{entry.peerId}</code>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if degradation?.degraded}
        <p role="alert" data-testid="degraded-banner">
          The session host cannot be reached. The last step you saw was
          <strong data-testid="degraded-step">
            {degradation.lastStep || 'not started yet'}
          </strong>{#if degradation.lastRemaining}
            with <strong data-testid="degraded-timer">{degradation.lastRemaining}</strong> on its timer{/if}.
          Trying to reconnect
          <span class="muted" data-testid="degraded-silent">
            ({Math.round(degradation.silentForMs / 1000)} s)
          </span>.
        </p>
      {/if}

      {#if !surfaceActive || flowView?.canHost}
        <label class="field">
          <input
            type="checkbox"
            data-testid="restore-toggle"
            checked={restoreOn}
            onchange={toggleRestore}
          />
          <span>
            Keep a copy of this session on this device (restore offer and local history)
          </span>
        </label>

        {#if flowView?.canHost}
          <label class="field">
            <input
              type="checkbox"
              data-testid="saving-consent"
              checked={!flowView.localSavingDisabled}
              onchange={toggleSavingConsent}
            />
            <span>Allow everyone to keep a local copy of this session</span>
          </label>
        {/if}
      {/if}

      {#if !view.isHost && restoreOn && restored !== null}
        <p class="muted" data-testid="restored-session">
          This device still has the session you last saw: {restored.state &&
          typeof restored.state === 'object' &&
          'stepTitle' in restored.state
            ? String((restored.state as { stepTitle?: string }).stepTitle ?? '')
            : ''}
        </p>
      {/if}

      {#if rejoinClaimed}
        <p class="muted" data-testid="rejoin-note">
          Welcome back: this tab rejoined as the person it was, with their group and notes.
        </p>
      {/if}

      {#if flowView}
        <div class="surface-root" bind:this={surfaceRoot}>
          <FlowPanels
            view={flowView}
            timeLeft={liveTimeLeft}
            ownPeerId={flow?.ownPeerId ?? ''}
            onStart={startSession}
            onAdvance={() => flow?.advance()}
            onFinishStructure={() => flow?.finishStructure()}
            onNextStructure={() => flow?.nextStructure()}
            onStartTimer={() => flow?.startTimer()}
            onPauseTimer={() => flow?.pauseTimer()}
            onResumeTimer={() => flow?.resumeTimer()}
            onExtendTimer={() => flow?.extendTimer(60_000)}
            onSkipTimer={() => flow?.skipTimer()}
            onSaveNote={(artifact, text, attachedTo) => flow?.saveNote(artifact, text, attachedTo)}
            onVote={(options) => flow?.vote(options)}
            onRelease={(artifactId, stepId) => flow?.release(artifactId, stepId)}
            onRate={(artifactId, noteId, score) => flow?.rate({ artifactId, noteId, score })}
            onFlagEntry={(artifactId, entry, tags) => flow?.flagEntry(artifactId, entry, tags)}
            onGrant={(peer, capabilities) => flow?.grant(peer, capabilities)}
            onRevoke={(peer, capabilities) => flow?.revoke(peer, capabilities)}
            onKick={(peer) => flow?.kick(peer)}
            onEditNote={(artifactId, noteId, text, attachedTo) =>
              flow?.editNote(artifactId, noteId, text, attachedTo)}
            onMoveNote={(artifactId, noteId, x, y) => flow?.moveNote(artifactId, noteId, x, y)}
            onMarkNote={(artifactId, noteId, status, reason) =>
              flow?.markNote(artifactId, noteId, status, reason)}
            onSpotlight={(round, change) => flow?.spotlight(round, change)}
            onDeleteNote={(artifactId, noteId) => flow?.deleteNote(artifactId, noteId)}
            onSetPosition={(artifactId, axis, value) => flow?.setPosition(artifactId, axis, value)}
            onLink={(artifactId, from, to, relation) => flow?.link(artifactId, from, to, relation)}
            onDraw={(artifactId, mark) => flow?.draw(artifactId, mark)}
            onUndoMark={(artifactId) => flow?.undoMark(artifactId)}
          />
        </div>
      {/if}

      {#if flow && sessionState && flowView && flowView.structureCount > 0 && (flowView.stopped || flowView.canFacilitate)}
        <SessionExport
          {flow}
          {sessionState}
          roomId={data.roomId}
          historyOn={restoreOn}
          savingAllowed={!flowView.localSavingDisabled}
          status={exportStatus}
          onSaveHistory={saveHistory}
        />
      {/if}

      {#if !surfaceActive || roomDrawer}
        <details class="room-drawer" bind:open={roomDrawer}>
          <summary>Room</summary>
          <section aria-labelledby="messages-heading">
            <h2 id="messages-heading">Messages</h2>
            <ul data-testid="messages">
              {#each view.messages as message, index (index)}
                <li>
                  <strong>{message.name}</strong>:
                  <span data-testid="message-text">{message.text}</span>
                  <span class="muted">({message.path})</span>
                </li>
              {/each}
            </ul>
            <form onsubmit={send} class="composer">
              <label>
                <span class="muted">Say something (encrypted end to end)</span>
                <input
                  type="text"
                  bind:value={draft}
                  maxlength="4000"
                  data-testid="message-input"
                />
              </label>
              <button type="submit" data-testid="send-button">Send</button>
            </form>
          </section>
        </details>
      {:else}
        <details
          class="room-drawer"
          ontoggle={(event) => {
            roomDrawer = event.currentTarget.open;
          }}
        >
          <summary>Room</summary>
        </details>
      {/if}
    {/if}

    {#if view.connectionNote}
      <p class="muted" data-testid="connection-note">{view.connectionNote}</p>
    {/if}
  {/if}
{/if}

<p class="muted">
  Signaling: <code data-testid="signaling-url">{signalingUrl}</code>
</p>
