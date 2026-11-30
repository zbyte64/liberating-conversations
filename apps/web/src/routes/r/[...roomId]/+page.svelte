<script lang="ts">
  import { onMount } from 'svelte';

  import { buildInviteUrl } from '#lib/urls';
  import { loadDisplayName, rememberHostedRoom, saveDisplayName } from '#lib/identity';
  import { resolveRoomKey, roomSessionFor, stripKeyFromAddress } from '#lib/room-client';
  import { RoomSession, type RoomState } from '#lib/room-session';
  import FlowPanels from '#lib/FlowPanels.svelte';
  import { build, loadLocally } from '#lib/builder';
  import {
    DEFAULT_STRUCTURE,
    FLOW_TOPIC,
    flowTransportFor,
    planForString,
    type FlowView,
  } from '#lib/flow-session';
  import { ResilientFlow, type DegradationView } from '#lib/resilient-flow';
  import {
    clearRejoinToken,
    indexedDbSessionStore,
    loadRejoinToken,
    restoreEnabled,
    saveRejoinToken,
    setRestoreEnabled,
    type RestoredSession,
    type SessionStore,
  } from '#lib/rejoin';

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
  /** The identity this tab had in this room before a refresh (sessionStorage). */
  let previousPeerId = '';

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
   * Attach the flow session once this browser is admitted: the resilient session (deputy
   * replication, migration, rejoin, degradation) wraps the same `FlowSession` the page
   * rendered in Phase 2/3, so the views do not change shape.
   *
   * The state host's browser is the host; a participant follows whoever the room says is the
   * host. A participant does not know the host's socket id before the first heartbeat, so the
   * resilience layer learns it from that heartbeat (an empty `hostPeerId`).
   */
  function attachFlow(): void {
    if (flow || !session) return;
    const transport = session.transport;
    if (!transport) return;
    const role = session.state.isHost ? 'state-host' : 'participant';
    const ownPeerId = session.state.ownPeerId;
    const presencePeers = (): Array<{ peer: string; kind: string; stable: boolean }> => {
      const peers = (session?.state.roster ?? []).map((entry) => ({
        peer: entry.peerId,
        kind: 'browser',
        stable: true,
      }));
      return peers.filter((peer) => peer.peer !== ownPeerId);
    };
    const created = new ResilientFlow({
      role,
      ownPeerId,
      sessionId: data.roomId,
      transport: flowTransportFor(transport),
      ownName: session.state.name,
      // Nobody yet: the host's first `flow-election` names it (see ResilientFlow.receive).
      hostPeerId: role === 'state-host' ? ownPeerId : '',
      presence: presencePeers,
      present: (peer) =>
        peer === ownPeerId || (session?.state.roster ?? []).some((entry) => entry.peerId === peer),
      ...(previousPeerId !== '' && role !== 'state-host' ? { previousPeerId } : {}),
    });
    flow = created;
    flowView = created.view();
    created.onChange((next) => {
      flowView = next;
      cacheSession();
    });
    if (role === 'state-host') {
      // The state host already knows itself (with its display name); it admits everybody the
      // room admits as they arrive.
      created.admitPeer(ownPeerId || 'host', session.state.name || 'Host');
      // A host is the person this tab was, and no longer needs the token.
      clearRejoinToken(data.roomId);
    } else {
      // The rejoin: claim the identity this tab had before the refresh, then ask for the
      // state missed in between (the host moves the person, their group and notes to the new
      // socket). Nothing to claim on a first join.
      if (previousPeerId !== '' && previousPeerId !== ownPeerId) {
        created.rejoin(previousPeerId);
        rejoinClaimed = true;
      }
      saveRejoinToken(data.roomId, { peerId: ownPeerId, name: session.state.name });
    }
    // The degradation watchdog: the store's answer to "can we reach the host?" drives the
    // banner (last known step and timer), and is refreshed on a timer, not per frame.
    if (watchdog !== null) clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (!flow) return;
      flow.checkHostLoss();
      degradation = flow.degradation();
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
    previousPeerId = loadRejoinToken(data.roomId)?.peerId ?? '';
    restoreOn = restoreEnabled(data.roomId);
    store = indexedDbSessionStore();
    if (restoreOn) {
      void store.load(data.roomId).then((saved) => {
        if (saved !== null) restored = saved;
      });
    }
    const created = roomSessionFor(setup, {
      name: loadDisplayName(),
      inviteUrl,
      onRememberName: (value) => saveDisplayName(value),
      onRememberHosting: (roomId) => rememberHostedRoom(roomId),
    });
    // Flow bodies from other peers go straight to this browser's flow session.
    const stopApp = created.onApp((from, topic, payload) => {
      if (topic !== FLOW_TOPIC || !flow) return;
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
      // The first moment this browser is in the room is when the flow session can start.
      if (!wasAdmitted && next.phase === 'admitted') attachFlow();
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
  });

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
