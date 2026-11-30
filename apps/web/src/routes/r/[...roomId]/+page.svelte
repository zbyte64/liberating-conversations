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
    FlowSession,
    flowTransportFor,
    planForString,
    type FlowView,
  } from '#lib/flow-session';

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
  let flow: FlowSession | null = null;
  let flowView = $state<FlowView | null>(null);
  /** The bounded re-knock loop a participant uses until the state host knows it. */
  let knockRetry: ReturnType<typeof setInterval> | null = null;

  /**
   * Attach the flow session once this browser is admitted. The host's browser is the state
   * host (it runs the engine and broadcasts events); everyone else is a participant replica.
   * Called more than once after a re-admission: the existing session is kept.
   */
  function attachFlow(): void {
    if (flow || !session) return;
    const transport = session.transport;
    if (!transport) return;
    const role = session.state.isHost ? 'state-host' : 'participant';
    const created = new FlowSession({
      role,
      ownPeerId: session.state.ownPeerId,
      sessionId: data.roomId,
      transport: flowTransportFor(transport),
      ownName: session.state.name,
      // Timers are compared on the host's clock; the Phase 1 clock sync supplies the offset
      // for a participant (the state host's offset to itself is zero).
      hostOffset: () => 0,
    });
    flow = created;
    flowView = created.view();
    created.onChange((next) => {
      flowView = next;
    });
    if (role === 'state-host') {
      // The state host already knows itself (with its display name); it admits everybody the
      // room admits as they arrive.
      created.admitPeer(session.state.ownPeerId || 'host', session.state.name || 'Host');
    }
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
      created.close();
    };
  });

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
