<script lang="ts">
  import { onMount } from 'svelte';

  import { buildInviteUrl } from '#lib/urls';
  import { loadDisplayName, rememberHostedRoom, saveDisplayName } from '#lib/identity';
  import { resolveRoomKey, roomSessionFor, stripKeyFromAddress } from '#lib/room-client';
  import { RoomSession, type RoomState } from '#lib/room-session';
  import FlowPanels from '#lib/FlowPanels.svelte';
  import { build, loadLocally } from '#lib/builder';
  import { DEFAULT_STRUCTURE, FLOW_TOPIC, planForString, type FlowView } from '#lib/flow-session';
  import type { ResilientFlow, DegradationView } from '#lib/resilient-flow.js';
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
  let draft = $state('');
  let session: RoomSession | null = null;
  let flow: ResilientFlow | null = null;
  let flowView = $state<FlowView | null>(null);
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
  /** What this tab knew before it loaded: its identity, and the opt-in restore's cache. */
  let context: RejoinContext = { previousPeerId: '', restoreOn: false, restored: null };
  /** Who holds what, as the page shows it: the room's host and the session's state host. */
  let roles = $state<RoleView | null>(null);
  /** The socket the room's roster named as the host, once a guest has heard a heartbeat. */
  let roomHostPeer = $state<string | null>(null);
  /**
   * The socket the room's state host speaks from, as far as this browser has heard: this
   * browser's own while it chairs the session, otherwise the socket a heartbeat arrives from.
   */
  let electedHost = $state('');
  /** Tears the room session's listeners down (the page's teardown, however it opened). */
  let teardown: (() => void) | null = null;

  /** Persist the opt-in cache: the last state this browser saw, for the restore offer. */
  function cacheSession(): void {
    if (!restoreOn || store === null || flow === null) return;
    const current = flow.view();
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
      flow: null,
      roomHostPeer: isHost ? null : roomHostPeer,
      ownName: session?.state.name ?? '',
    });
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
      choice: isHost ? 'host' : 'guest',
      // The socket this guest believes is the host: what a heartbeat or a snapshot named, or —
      // before either — the only member the room lists that is not this browser (a guest was
      // admitted after the host, so the host is in its roster). Following the right socket
      // first is what keeps a guest from hearing a deputy's beats as its own host's.
      roomHostPeer: isHost
        ? null
        : (roomHostPeer ??
          mounted.state.roster.find((entry) => entry.peerId !== ownPeerId)?.peerId ??
          null),
      ownName: session.state.name,
      context,
      stores: { sessionStorage: window.sessionStorage, localStorage: window.localStorage },
    } satisfies AttachOptions);
    const created = attached.flow;
    flow = created;
    if (isHost) electedHost = ownPeerId;
    flowView = created.view();
    created.onChange((next) => {
      flowView = next;
      if (created.isHost) electedHost = created.ownSocket;
      deriveRoles();
      cacheSession();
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
      degradation = bannerFor(flow);
      deriveRoles();
    }, 250);
  }

  const setup = {
    get roomId() {
      return data.roomId;
    },
    get relayUrl() {
      return data.signalingUrl;
    },
    get publicOrigin() {
      return data.publicOrigin;
    },
  };

  onMount(() => {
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
    inviteUrl = buildInviteUrl(data.publicOrigin, data.roomId, roomKey);
    // The key is in sessionStorage for this tab now; drop it from the address bar.
    stripKeyFromAddress(window.location.hash);
    // Rejoin: the identity this tab had before a refresh (sessionStorage), and the opt-in
    // session cache (IndexedDB) offered back for display. Both are local; neither is sent.
    store = indexedDbSessionStore();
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
    if (rejoining) {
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
    // Flow bodies from other peers go straight to this browser's flow session, and the socket
    // each of them arrives from is evidence of who chairs the room (a heartbeat is the host's):
    // a beat from another socket moves this page and its replica to the node the room runs on.
    const stopApp = created.onApp((from, topic, payload) => {
      if (topic !== FLOW_TOPIC || !flow) return;
      const named = hostFromElection(from, payload, {
        host: electedHost,
        follow: (peer) => flow?.follow(peer),
      });
      if (named !== null) electedHost = named;
      flow.receive(from, payload);
    });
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
      if (!wasAdmitted && next.phase === 'admitted') attach();
      // A participant tells the state host it is here and then asks for the state it missed
      // before it joined. The knock is repeated a few times: the first one may race the
      // room's own admission and the host's flow hears it only once it is listening. Knocking
      // is idempotent (the host keeps one lobby entry per peer), so a repeat costs nothing.
      if (next.phase === 'admitted' && !next.isHost && flow) {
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
      // The host admits each participant the room admits, so the two rosters stay in step.
      if (next.admitted && flow && next.isHost) {
        flow.admitPeer(next.admitted.peerId, next.admitted.name, []);
      }
    });
    return () => {
      teardown = () => {
        stop();
        stopApp();
        flow?.close();
        flow = null;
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
    const stopApp = created.onApp((from, topic, payload) => {
      if (topic !== FLOW_TOPIC || !flow) return;
      const named = hostFromElection(from, payload, {
        host: electedHost,
        follow: (peer) => flow?.follow(peer),
      });
      if (named !== null) electedHost = named;
      flow.receive(from, payload);
    });
    const stop = created.onChange((next) => {
      const wasAdmitted = view?.phase === 'admitted';
      view = next;
      // A refresh is not a new arrival: `start(false)` has already asked to join, so the page
      // may pass through the lobby phase without anyone clicking "knock" again.
      if (!wasAdmitted && (next.phase === 'admitted' || next.phase === 'lobby')) attach();
    });
    teardown = () => {
      stop();
      stopApp();
      flow?.close();
      flow = null;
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
    await session?.admit(peerId);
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
  <code data-testid="room-origin">{data.publicOrigin}</code>. The room key stays in this browser and
  is never sent to a server.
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
        {#if view.ownPeerId}(<code data-testid="own-peer-id">{view.ownPeerId}</code>){/if}. Relay
        sockets in the room:
        <span data-testid="relay-info">{view.relaySockets}</span>{#if view.isHost}
          , {view.knocks.length} waiting to be let in{/if}.
      </p>

      {#if roles}
        <p class="muted">
          You are here as <strong data-testid="own-role">
            {roles.stateHost ? selfTitle('state-host') : selfTitle('participant')}
          </strong>. The session runs on
          <strong data-testid="state-host-name">{roles.hostName || 'nobody yet'}</strong>
          ({roles.stateHost ? 'this browser' : 'another browser'}); this room was opened by
          <strong data-testid="room-host-name">
            {roles.roomHost ? 'this browser' : 'another browser'}
          </strong>.
        </p>
      {/if}

      {#if view.isHost}
        <section class="card" aria-labelledby="lobby-heading">
          <h2 id="lobby-heading">Waiting in the lobby</h2>
          {#if view.knocks.length === 0}
            <p class="muted" data-testid="lobby-empty">Nobody is knocking right now.</p>
          {:else}
            <ul data-testid="lobby-list">
              {#each view.knocks as knock (knock.peerId)}
                <li>
                  <span data-testid="knock">{knock.name}</span>
                  ({knock.kind})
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

        <section aria-labelledby="roster-heading">
          <h2 id="roster-heading">Roster</h2>
          {#if view.roster.length === 0}
            <p class="muted" data-testid="roster-empty">This browser is the only one here.</p>
          {/if}
          <ul data-testid="roster">
            {#each view.roster as entry (entry.peerId)}
              <li>
                <span data-testid="roster-name">{entry.name}</span>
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

      {#if view.isHost}
        <label class="field">
          <input
            type="checkbox"
            data-testid="restore-toggle"
            checked={restoreOn}
            onchange={toggleRestore}
          />
          <span>Keep a copy of this session on this device so a refresh can offer it back</span>
        </label>
      {:else if restoreOn && restored !== null}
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
        <FlowPanels
          view={flowView}
          onStart={startSession}
          onAdvance={() => flow?.advance()}
          onFinishStructure={() => flow?.finishStructure()}
          onNextStructure={() => flow?.nextStructure()}
          onStartTimer={() => flow?.startTimer()}
          onPauseTimer={() => flow?.pauseTimer()}
          onResumeTimer={() => flow?.resumeTimer()}
          onExtendTimer={() => flow?.extendTimer(60_000)}
          onSkipTimer={() => flow?.skipTimer()}
          onSaveNote={(artifact, text) => flow?.saveNote(artifact, text)}
          onVote={(options) => flow?.vote(options)}
        />
      {/if}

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
            <input type="text" bind:value={draft} maxlength="4000" data-testid="message-input" />
          </label>
          <button type="submit" data-testid="send-button">Send</button>
        </form>
      </section>
    {/if}

    {#if view.connectionNote}
      <p class="muted" data-testid="connection-note">{view.connectionNote}</p>
    {/if}
  {/if}
{/if}

<p class="muted">
  Signaling: <code data-testid="signaling-url">{data.signalingUrl}</code>
</p>
