<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { quintOut } from 'svelte/easing';

  import type { FlowView } from '@libcon/agent-peer';
  import { build as buildCommand } from '@libcon/engine';
  import type { Ledger } from '@libcon/structures';

  import FlowPanels from '#lib/FlowPanels.svelte';
  import SessionExport from '#lib/SessionExport.svelte';
  import { ledgerSummary, parseLedgerText } from '#lib/ledger.js';
  import type { AgentPeer } from '#lib/room/AgentDesk.svelte';
  import Console from '#lib/room/Console.svelte';
  import FacilitatorCard from '#lib/room/FacilitatorCard.svelte';
  import ProgressLine from '#lib/room/ProgressLine.svelte';
  import PromptCard from '#lib/room/PromptCard.svelte';
  import StepComposer from '#lib/room/StepComposer.svelte';
  import type { TimerActions } from '#lib/room/timer-control';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { kindOf } from '#lib/surfaces/motion-kind';
  import { reducedMotion, transition } from '#lib/surfaces/motion';
  import { setRoomActions } from '#lib/room-actions';
  import {
    attachInkFlow,
    configureInkRoster,
    initInkChoice,
    type InkFlow,
  } from '#lib/notes/ink-choice.svelte';
  import Rail, { type RailItem } from '#lib/ui/Rail.svelte';
  import Stage from '#lib/ui/Stage.svelte';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';
  import { UndoStack, setUndoContext } from '#lib/ui/undo.svelte';
  import {
    BookOpen,
    Bot,
    ClipboardList,
    Clock,
    DoorOpen,
    MessageSquare,
    SlidersHorizontal,
    Undo2,
  } from '@lucide/svelte';

  import { draftStringOf, runSheetStructuresOf } from './draft.js';
  import DoorScreens from './DoorScreens.svelte';
  import type { KnockEntry } from './environment.js';
  import { ownerAwayText, ownRoleTitle } from './labels.js';
  import PreStart from './PreStart.svelte';
  import RoomOverlay from './RoomOverlay.svelte';
  import { SheetState } from './sheets.svelte';
  import { stageModel } from './stage-model.js';
  import type { RoomScreenProps } from './types.js';

  let {
    view,
    room,
    actions,
    clock,
    environment,
    sessionState = null,
    exportEvents = () => [],
    roles = null,
    degradation = null,
    ownerAway = null,
    displaced = false,
    removed = false,
    rejoinClaimed = false,
    restoreOn = false,
    restored = null,
    exportStatus = '',
    lobbyNotice = '',
    builderReady = true,
    isHost = undefined,
    name = undefined,
    nameMissing = false,
    inviteArrival = false,
    personalLinks = [],
    guestLinks = [],
    adoptedDraft = null,
    agentThreads = {},
    onNameChange,
    onChooseRole,
    onSubmitStart,
    onAdmit,
    onDeny,
    onSendChat,
    onSendInstruction,
    onStartSession,
    onInviteMember,
    onInviteGuest,
    onDecideProposal,
    onKeepCopy,
    onSaveHistory,
    onSavingAllowed,
  }: RoomScreenProps = $props();

  // Everything a board or panel does goes through one context, set once at init from the
  // `actions` prop: its closures read the reactive state when called.
  // svelte-ignore state_referenced_locally
  setRoomActions(actions);

  /** One undo stack for the room; a step's actions are undone only within that step. */
  const undo = new UndoStack();
  setUndoContext(undo);

  /** The open overlay sheet, shared by the rail and the sheets. */
  const sheets = new SheetState();

  /** The scope Motion measures when a view change moves cards (motion.ts `transition`). */
  let surfaceRoot = $state<HTMLDivElement | null>(null);

  /** The view actually on screen: a prop change glides to it through `transition`. */
  // svelte-ignore state_referenced_locally
  let shownView = $state<FlowView | null>(view);
  /** When that view was measured, and the local clock the chrome renders countdowns with. */
  // svelte-ignore state_referenced_locally
  let measuredAt = $state(clock.now());
  // svelte-ignore state_referenced_locally
  let clockNow = $state(clock.now());

  /** Wide enough for the pre-start panel to sit at the foot of the board (desktop layout). */
  let wide = $state(true);

  /** The room's polite status line: the step on screen, a person at the door. */
  let statusNote = $state('');
  let shownStep = '';
  let knocksHeard: Set<string> | undefined;
  let doorNote: string | null = null;

  /** Local UI state the screen owns: chat unread counters, agent memory, the name field. */
  let seenMessages = $state(0);
  let seenAgentReplies = $state(0);
  let knownAgents = $state<Record<string, AgentPeer>>({});
  let announcementShown = $state(false);
  let lobbyPatience = $state(false);
  let rejoinToast = $state(false);
  let runSheetTick = $state(0);
  let undoStep = '';
  let localName = $state<string | null>(null);
  /** A ledger file the facilitator chose to bring into the coming run, and its one-line summary. */
  let ledgerSeed = $state<Ledger | null>(null);
  let ledgerImportSummary = $state('');
  let ledgerImportError = $state('');

  function chooseLedger(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      const result = parseLedgerText(text);
      if (!result.ok) {
        ledgerSeed = null;
        ledgerImportSummary = '';
        ledgerImportError = result.error;
        return;
      }
      try {
        const summary = ledgerSummary(result.ledger);
        ledgerSeed = result.ledger;
        ledgerImportSummary = summary;
        ledgerImportError = '';
      } catch (error) {
        ledgerSeed = null;
        ledgerImportSummary = '';
        ledgerImportError =
          error instanceof Error ? error.message : 'That ledger could not be read.';
      }
    });
  }

  const ANNOUNCEMENT_MS = 6000;
  const LOBBY_PATIENCE_MS = 25_000;

  /** This browser's peer id in the flow (the room's own after admission). */
  const ownPeerId = $derived(actions.ownPeerId || room.ownPeerId);
  const doorName = $derived(localName ?? name ?? room.name);
  const doorIsHost = $derived(isHost ?? room.isHost);
  const hostIsAgent = $derived(
    roles?.entries.find((entry) => entry.peer === roles?.hostPeer)?.agent ?? false,
  );
  const roleTitle = $derived(ownRoleTitle({ ownPeerId, view: shownView }));

  /** Mirrored knocks the engine lobby carries while this browser does not run the door. */
  const mirroredKnocks = $derived<readonly KnockEntry[]>(
    sessionState?.lobby
      .filter((knock) => knock.kind === 'mirror')
      .map((knock) => ({ peerId: knock.peer, name: knock.name, kind: 'mirror' })) ?? [],
  );

  /** The engine's knock detail for a waiting peer: whether it is an agent and what it asks. */
  const engineKnock = $derived((peerId: string) =>
    sessionState?.lobby.find((entry) => entry.peer === peerId),
  );

  /** Every agent reply in the open threads, as the rail's amber count's total. */
  const agentReplyCount = $derived(
    Object.values(agentThreads).reduce(
      (total, entries) => total + entries.filter((entry) => entry.from === 'agent').length,
      0,
    ),
  );

  /** Agents this browser has seen, kept after the room removes one so its thread stays readable. */
  $effect(() => {
    const roster = shownView?.roster ?? [];
    if (!shownView) return;
    const own = ownPeerId;
    // One member per display name before comparing: a bridge that dropped stays in the roster
    // (nothing removes a departed member), so a new bridge under the same name is a second
    // member with that name. The later one is the newer socket, and it wins.
    const agents = roster.filter((member) => member.agent && member.peer !== own);
    const latest = agents.filter(
      (member, index) => !agents.slice(index + 1).some((later) => later.name === member.name),
    );
    let changed = false;
    const next = { ...knownAgents };
    const present = latest.map((member) => member.name);
    for (const member of latest) {
      const known = knownAgents[member.name];
      const unchanged =
        known !== undefined &&
        known.peer === member.peer &&
        known.removed !== true &&
        known.capabilities !== undefined &&
        known.capabilities.length === member.capabilities.length &&
        known.capabilities.every((scope, index) => scope === member.capabilities[index]);
      if (unchanged) continue;
      next[member.name] = {
        peer: member.peer,
        name: member.name,
        capabilities: [...member.capabilities],
      };
      changed = true;
    }
    for (const [agentName, known] of Object.entries(knownAgents)) {
      if (known.removed === true || present.includes(agentName)) continue;
      next[agentName] = { ...known, removed: true };
      changed = true;
    }
    if (changed) knownAgents = next;
  });

  /** Admitted agents other than this peer, one entry per display name (the latest socket wins). */
  const agentPeers = $derived.by((): AgentPeer[] => {
    const list = Object.values(knownAgents);
    return [
      ...list.filter((agent) => agent.removed !== true),
      ...list.filter((agent) => agent.removed === true),
    ];
  });
  const hasAgents = $derived(agentPeers.some((agent) => agent.removed !== true));

  const stage = $derived(
    stageModel({
      view: shownView,
      room,
      now: clockNow,
      wide,
      ui: {
        measuredAt,
        sheet: sheets.open,
        seenMessages,
        seenAgentReplies,
        agentReplyCount,
        hasAgents,
        undoTop: undo.top?.label,
        mirroredKnocks,
      },
    }),
  );

  /** Agent knocks at the door: a bridge knock, or a door knock the engine lobby marks as agent. */
  const agentKnocks = $derived(
    stage.doorKnocks.filter(
      (knock) => knock.kind === 'bridge' || engineKnock(knock.peerId)?.agent === true,
    ),
  );

  const running = $derived(stage.flags.running);
  const preStart = $derived(stage.flags.preStart);

  /** The facilitator's timer controls; only the facilitator's time pill is given them. */
  const timerActions: TimerActions = {
    pause: () => actions.dispatch(buildCommand.pauseTimer()),
    resume: () => actions.dispatch(buildCommand.resumeTimer()),
    extend: (byMs) => actions.dispatch(buildCommand.extendTimer(byMs)),
    end: () => actions.dispatch(buildCommand.skipTimer()),
    start: () => actions.dispatch(buildCommand.startTimer()),
  };

  function railIcon(id: string): RailItem['icon'] {
    switch (id) {
      case 'instructions':
        return BookOpen;
      case 'chat':
        return MessageSquare;
      case 'agent':
        return Bot;
      case 'boards':
        return ClipboardList;
      case 'undo':
        return Undo2;
      case 'history':
        return Clock;
      case 'view':
        return SlidersHorizontal;
      case 'lobby':
        return DoorOpen;
      default:
        return BookOpen;
    }
  }

  const railItems = $derived<RailItem[]>(
    stage.railItems.map((item) => ({
      id: item.id,
      label: item.label,
      ...(item.compactLabel !== undefined ? { compactLabel: item.compactLabel } : {}),
      role: item.role,
      icon: railIcon(item.id),
      onclick: () => {
        if (item.action.kind === 'undo') {
          undo.undo();
          return;
        }
        if (item.action.toggle) sheets.toggle(item.action.sheet);
        else sheets.show(item.action.sheet);
      },
      ...(item.active !== undefined ? { active: item.active } : {}),
      ...(item.disabled !== undefined ? { disabled: item.disabled } : {}),
      ...(item.hint !== undefined ? { hint: item.hint } : {}),
      ...(item.badge !== undefined ? { badge: item.badge } : {}),
      ...(item.controls !== undefined ? { controls: item.controls } : {}),
      ...(item.narrowHidden !== undefined ? { narrowHidden: item.narrowHidden } : {}),
      testid: item.testid,
    })),
  );

  /**
   * The countdown as this browser should show it now. Events rebuild `view` when the timer
   * starts, pauses or is extended; between them the screen advances the local clock itself.
   */
  $effect(() => {
    const active =
      shownView?.timerRunning === true ||
      (shownView?.turn?.remainingMs ?? null) !== null ||
      (shownView?.timeBox ?? null) !== null;
    if (!active) return;
    const timer = setInterval(() => {
      const now = clock.now();
      if (Math.floor(now / 1000) !== Math.floor(clockNow / 1000)) clockNow = now;
    }, 250);
    return () => clearInterval(timer);
  });

  /**
   * A view change glides through the motion grammar; a new view restarts the local clock.
   * `transition()` flushes synchronously (and snapshots layout before the update), which must
   * happen outside Svelte's own effect flush: calling it inside the effect re-enters the
   * scheduler and corrupts its dependency bookkeeping. Defer one microtask instead.
   */
  let transitionQueued = false;
  $effect(() => {
    const next = view;
    if (next === shownView || transitionQueued) return;
    transitionQueued = true;
    queueMicrotask(() => {
      transitionQueued = false;
      const latest = view;
      if (latest === shownView) return;
      transition(
        surfaceRoot,
        () => {
          shownView = latest;
        },
        latest === null ? 'none' : kindOf(shownView, latest),
      );
      measuredAt = clock.now();
      clockNow = clock.now();
    });
  });

  /** The step on screen as a key: a change to it is announced and moves focus to its title. */
  $effect(() => {
    const active = shownView;
    if (!stage.flags.running || !active) return;
    const key = `${active.structureIndex}:${active.stepId}:${active.round}:${active.cohort?.myNode ?? ''}`;
    if (key === shownStep) return;
    shownStep = key;
    const round = active.rounds > 1 ? `, round ${active.round} of ${active.rounds}` : '';
    statusNote = `Step ${active.stepIndex + 1} of ${active.stepCount}: ${active.stepTitle}${round}`;
    void tick().then(() => {
      // Focus only when nothing holds it: the old step's controls have just left the page.
      const focused = document.activeElement;
      if (focused && focused !== document.body) return;
      document.querySelector<HTMLElement>('[data-testid="step-title"]')?.focus();
    });
  });

  /** Knocks the host has already heard of; a knock new to this list is announced once. */
  $effect(() => {
    if (!stage.flags.canAdmit) return;
    const current = stage.doorKnocks;
    const fresh = current.filter((knock) => !knocksHeard?.has(knock.peerId));
    knocksHeard = new Set(current.map((knock) => knock.peerId));
    if (fresh.length > 0) {
      const [first] = fresh;
      doorNote =
        fresh.length === 1
          ? `${first?.name ?? 'Someone'} is at the door`
          : `${fresh.length} people are at the door`;
      statusNote = doorNote;
      return;
    }
    if (doorNote !== null) {
      const nextNote =
        current.length === 0
          ? null
          : current.length === 1
            ? `${current[0]?.name ?? 'Someone'} is at the door`
            : `${current.length} people are at the door`;
      if (statusNote === doorNote) statusNote = nextNote ?? '';
      doorNote = nextNote;
    }
  });

  /** Wide enough for the pre-start panel to sit at the foot of the board (desktop layout). */
  $effect(() => {
    const query = window.matchMedia('(min-width: 48rem)');
    const sync = (): void => {
      wide = query.matches;
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });

  /** The newest decision worth announcing above the panels (a grant, a kick, an admission). */
  $effect(() => {
    if (stage.announcementText === '') return;
    announcementShown = true;
    const timer = window.setTimeout(() => (announcementShown = false), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  });

  $effect(() => {
    if (room.phase !== 'lobby') {
      lobbyPatience = false;
      return;
    }
    const timer = window.setTimeout(() => (lobbyPatience = true), LOBBY_PATIENCE_MS);
    return () => window.clearTimeout(timer);
  });

  $effect(() => {
    if (!rejoinClaimed) {
      rejoinToast = false;
      return;
    }
    rejoinToast = true;
    const timer = window.setTimeout(() => (rejoinToast = false), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  });

  /** Chat messages that arrived while the chat sheet was closed: the rail's amber count. */
  $effect(() => {
    if (sheets.open === 'chat') seenMessages = room.messages.length;
  });

  /** Agent replies already seen in the open Agent sheet. */
  $effect(() => {
    if (sheets.open === 'agent') seenAgentReplies = agentReplyCount;
  });

  /** One undo stack for the room; a step's actions are undone only within that step. */
  $effect(() => {
    const step = `${shownView?.stepId ?? ''}:${shownView?.cohort?.myNode ?? ''}`;
    if (step === undoStep) return;
    undoStep = step;
    undo.clear();
  });

  /** Bumped before printing so the hidden run sheet re-reads the saved draft. */
  const runSheetString = $derived.by(() => {
    void runSheetTick;
    if (
      sheets.open !== 'instructions' ||
      !stage.flags.preStart ||
      stage.flags.running ||
      room.isHost !== true
    ) {
      return null;
    }
    return draftStringOf(environment.localStorage, environment.roomId);
  });
  const runSheetStructures = $derived.by(() => {
    const string = runSheetString;
    if (!string) return [];
    return runSheetStructuresOf(string);
  });
  /** Print the facilitator's run sheet: the page's print CSS shows only the run sheet. */
  async function printRunSheet(): Promise<void> {
    runSheetTick += 1;
    await tick();
    document.body.classList.add('printing-run-sheet');
    const cleanup = (): void => {
      document.body.classList.remove('printing-run-sheet');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      cleanup();
    }
  }

  function printRunSheetHandler(): void {
    void printRunSheet();
  }

  /** Ctrl/Cmd+Z undoes the last action this person took in the room, unless they are typing. */
  function onUndoKey(event: KeyboardEvent): void {
    if (event.key.toLowerCase() !== 'z' || event.shiftKey || !(event.ctrlKey || event.metaKey))
      return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest('input, textarea, select'))
    ) {
      return;
    }
    if (undo.undo()) event.preventDefault();
  }

  function handleNameChange(value: string): void {
    localName = value;
    onNameChange?.(value);
  }

  function admit(peerId: string, capabilities?: readonly string[]): void {
    onAdmit?.(peerId, capabilities);
  }
  function deny(peerId: string): void {
    onDeny?.(peerId);
  }
  function inviteMember(memberName: string, secret: string): void {
    onInviteMember?.(memberName, secret);
  }
  function inviteGuest(
    memberName: string,
    artifactId: string,
    readBack?: { readonly stepId: string; readonly artifactId: string },
  ): void {
    onInviteGuest?.(memberName, artifactId, readBack);
  }
  function decideProposal(decision: 'acceptProposal' | 'rejectProposal', proposalId: string): void {
    onDecideProposal?.(decision, proposalId);
  }
  function startSession(seed?: Ledger): void {
    onStartSession?.(seed);
  }
  function openAgentSheet(): void {
    sheets.show('agent');
  }
  function keepCopy(on: boolean): void {
    onKeepCopy?.(on);
  }
  function saveHistory(): void {
    onSaveHistory?.();
  }
  function savingAllowed(allowed: boolean): void {
    onSavingAllowed?.(allowed);
  }

  /** The ink picker follows the RoomActions context (the flow session, or a preview's sink). */
  const inkFlow: InkFlow = {
    get preferredInk() {
      return actions.preferredInk;
    },
    setPreferredInk(ink: number | null) {
      actions.setPreferredInk(ink);
    },
  };

  onMount(() => {
    initInkChoice(environment.roomId, environment.localStorage);
    attachInkFlow(inkFlow);
    return () => attachInkFlow(null);
  });

  $effect(() => {
    if (shownView === null) return;
    configureInkRoster(ownPeerId, shownView.roster);
    attachInkFlow(inkFlow);
  });
</script>

<svelte:head>
  <title>Room {environment.roomId} — Liberating Conversations</title>
</svelte:head>

<svelte:window onkeydown={onUndoKey} />

{#snippet identity(withOwnName = true)}
  {#if room.phase === 'admitted'}
    <p>
      You are in as
      <strong data-testid={withOwnName ? 'own-name' : undefined}>{room.name}</strong>
      {#if hostIsAgent}
        <span class="badge badge-outline badge-sm ml-1" data-testid="state-host-agent-badge">
          session run by an agent
        </span>
      {/if}
    </p>
    {#if roles}
      <!-- What this person may do, from their capabilities and any acting role — never from
           which device happens to hold the session state (ADR 0033). -->
      <p class="mt-1 opacity-75">
        You are here as
        <strong data-testid="own-role">{roleTitle}</strong>.
      </p>
      <!-- Where the session runs is device detail: kept inside the disclosure for everyone. -->
      <details class="mt-1 opacity-75" data-testid="room-internals">
        <summary class="cursor-pointer underline underline-offset-4">How this room runs</summary>
        <p class="mt-1">{@render roleFacts()}</p>
      </details>
    {/if}
  {/if}
{/snippet}

{#snippet identityChip()}
  {#if room.phase === 'admitted'}
    {@const own = ownPeerId || room.ownPeerId || ''}
    <button
      type="button"
      class="flex min-w-0 max-w-[7rem] shrink items-center gap-1.5 rounded-full border border-base-content/25 py-1 pr-2.5 pl-1.5 text-sm font-semibold text-base-content"
      aria-label="You: {room.name}. Your details and theme"
      aria-haspopup="dialog"
      aria-expanded={sheets.open === 'you'}
      aria-controls="sheet-you"
      data-testid="identity-chip"
      onclick={() => sheets.toggle('you')}
    >
      <span
        class="size-3 shrink-0 rounded-full"
        style:background-color={NOTE_COLORS[colorIndexOf(own, shownView?.roster)] ?? NOTE_COLORS[0]}
        data-ink-owner={own}
        aria-hidden="true"
      ></span>
      <span class="truncate" data-testid="own-name">{room.name}</span>
    </button>
  {/if}
{/snippet}

{#snippet roleFacts()}
  The session runs on
  <strong data-testid="state-host-name">{roles?.hostName || 'nobody yet'}</strong>{roles?.stateHost
    ? ' (this device)'
    : ''}. This room was opened on
  <strong data-testid="room-host-name">
    {roles?.roomHost ? 'this device' : 'another device'}
  </strong>.
{/snippet}

{#snippet topNode()}
  {#if room.phase === 'admitted' && room.ownPeerId}
    <code hidden data-testid="own-peer-id">{room.ownPeerId}</code>
  {/if}
  {#if stage.flags.sessionStage && shownView}
    <ProgressLine
      view={shownView}
      timeLeft={stage.timer.liveTimeLeft}
      liveMs={stage.timer.liveMs}
      timeUp={stage.timer.timeUp}
      timeTestId={stage.flags.showConsole ? 'time-left' : 'my-time-left'}
      structureTitles={stage.structureTitles}
      structureIds={stage.structureIds}
      actions={stage.flags.showConsole ? timerActions : undefined}
      identity={identityChip}
      roomId={environment.roomId}
      {measuredAt}
    />
    <p class="sr-only">
      Room <code data-testid="room-id">{environment.roomId}</code> on
      <code data-testid="room-origin">{environment.origin}</code>.
    </p>
  {:else}
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <a href="/" class="font-display text-xl md:text-2xl">Liberating Conversations</a>
        <p class="flex min-w-0 items-baseline gap-2 text-sm">
          <span class="label-caps opacity-75">Room</span>
          <code class="truncate opacity-75" data-testid="room-id">{environment.roomId}</code>
          <span class="sr-only">
            on <code data-testid="room-origin">{environment.origin}</code>
          </span>
        </p>
      </div>
      <ThemeSwitch />
    </div>
    {#if room.phase === 'admitted'}
      <div class="mt-1 text-sm">{@render identity(true)}</div>
    {/if}
  {/if}

  <!-- Persistent live regions: a region must already exist to announce what is put in it. -->
  <p class="sr-only" role="status" data-testid="room-status">{statusNote}</p>

  {#if ownerAway}
    <!-- It floats over the board, like the announcement: a host leaving must not move cards
         under someone's pointer or finger. -->
    <div class="relative h-0">
      <div
        role="alert"
        class="pointer-events-none absolute inset-x-2 top-2 z-10 alert alert-warning alert-soft text-sm"
        data-testid="owner-away-banner"
      >
        <span>{ownerAwayText(ownerAway)}</span>
      </div>
    </div>
  {:else if degradation?.degraded}
    {@const hostPerson =
      shownView?.roster.find((member) => member.peer === shownView?.roomHost)?.name ??
      roles?.hostName}
    <div
      role="alert"
      class="alert alert-warning alert-soft mt-2 text-sm"
      data-testid="degraded-banner"
    >
      <span>
        <strong data-testid="degraded-host">{hostPerson || 'The session host'}</strong>
        cannot be reached. The last step you saw was
        <strong data-testid="degraded-step">
          {degradation.lastStep || 'not started yet'}
        </strong>{#if degradation.lastRemaining}
          with <strong data-testid="degraded-timer">{degradation.lastRemaining}</strong> on its timer{/if}.
        Trying to reconnect
        <span class="opacity-75" data-testid="degraded-silent">
          ({Math.round(degradation.silentForMs / 1000)} s)
        </span>.
      </span>
    </div>
  {/if}

  {#if room.connectionNote}
    <p class="mt-1 text-sm opacity-75" data-testid="connection-note">{room.connectionNote}</p>
  {/if}
  {#if !room.isHost && restoreOn && restored !== null}
    <p class="mt-1 text-sm opacity-75" data-testid="restored-session">
      This device still has the session you last saw: {restored.state &&
      typeof restored.state === 'object' &&
      'stepTitle' in restored.state
        ? String((restored.state as { stepTitle?: string }).stepTitle ?? '')
        : ''}
    </p>
  {/if}
{/snippet}

{#snippet toastNode()}
  <div role="status" class="flex flex-col items-center gap-2">
    {#if rejoinToast}
      <p
        class="rounded-full border border-base-300 bg-base-200 px-3 py-1 text-center text-sm"
        data-testid="rejoin-note"
      >
        Welcome back: this tab rejoined as the person it was, with their group and notes.
      </p>
    {/if}
    {#if announcementShown && stage.announcementText !== ''}
      <p
        class="inline-flex items-center gap-2 rounded-full border border-base-300 bg-base-200 py-1 pr-3 pl-2 text-sm"
        data-testid="announcement"
      >
        <span class="size-2 rounded-full bg-accent" aria-hidden="true"></span>
        {stage.announcementText}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet consolePill()}
  {#if shownView && stage.flags.showConsole}
    <Console
      view={shownView}
      timeUp={stage.timer.timeUp}
      expanded={sheets.open === 'console'}
      onToggle={() => sheets.toggle('console')}
    />
  {/if}
{/snippet}

{#snippet composerNode()}
  {#if shownView}
    <StepComposer
      artifacts={shownView.artifacts}
      {ownPeerId}
      visibility={stage.stepVisibility}
      groupingKind={shownView.groupingKind}
      stepKey={stage.promptKey}
      routing={shownView.routing}
      myCard={shownView.myCard}
      roleHolders={shownView.roleHolders}
      canFacilitate={shownView.canFacilitate}
      openSeat={shownView.openSeats !== undefined}
      nameOf={(peer) => shownView?.roster.find((member) => member.peer === peer)?.name ?? peer}
      excludeArtifacts={stage.pinnedRole ? [stage.pinnedRole.artifactId] : []}
    />
  {/if}
{/snippet}

{#snippet anchorNode()}
  {#if stage.flags.showAnchor}
    {@render preStartNode('panel')}
  {/if}
{/snippet}

{#snippet promptNode()}
  {#if running && shownView}
    <div class="prompt-strip-inner">
      {#key stage.promptKey}
        <div
          class="prompt-card-slot"
          in:fly={{ y: 24, duration: reducedMotion() ? 0 : 360, easing: quintOut }}
        >
          <PromptCard
            view={shownView}
            {ownPeerId}
            onMore={() => sheets.show('instructions')}
            planStep={stage.currentPlanStep}
            next={stage.nextUp}
          />
        </div>
      {/key}
      {#if stage.facilitatorGuide && shownView.canFacilitate}
        <FacilitatorCard guide={stage.facilitatorGuide} />
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet preStartNode(mode: 'panel' | 'setup' | 'print')}
  {#if shownView}
    <PreStart
      {mode}
      view={shownView}
      {room}
      {environment}
      {wide}
      {ownPeerId}
      canAdmit={stage.flags.canAdmit}
      doorKnocks={stage.doorKnocks}
      {engineKnock}
      doorShut={degradation !== null}
      {lobbyNotice}
      started={stage.flags.started}
      {builderReady}
      {adoptedDraft}
      {personalLinks}
      inviteUrl={environment.inviteUrl}
      {runSheetString}
      {runSheetStructures}
      {ledgerSeed}
      {ledgerImportSummary}
      {ledgerImportError}
      onChooseLedger={chooseLedger}
      onStart={startSession}
      onAdmit={admit}
      onDeny={deny}
      onInviteMember={inviteMember}
      onDecideProposal={decideProposal}
      onOpenAgent={openAgentSheet}
      onPrintRunSheet={printRunSheetHandler}
    />
  {/if}
{/snippet}

{#snippet railNode()}
  <Rail items={railItems} />
{/snippet}

{#snippet overlayNode()}
  <RoomOverlay
    view={shownView}
    {room}
    {stage}
    {sheets}
    {clock}
    {environment}
    {ownPeerId}
    {sessionState}
    {exportEvents}
    {removed}
    doorShut={degradation !== null}
    {lobbyNotice}
    {restoreOn}
    {exportStatus}
    {personalLinks}
    {guestLinks}
    {agentPeers}
    {agentKnocks}
    {agentThreads}
    {engineKnock}
    {runSheetString}
    {runSheetStructures}
    {identity}
    onAdmit={admit}
    onDeny={deny}
    {onSendChat}
    {onSendInstruction}
    onInviteMember={inviteMember}
    onInviteGuest={inviteGuest}
    onKeepCopy={keepCopy}
    onSaveHistory={saveHistory}
    onSavingAllowed={savingAllowed}
    onPrintRunSheet={printRunSheetHandler}
  />
{/snippet}

<Stage
  label="Room"
  top={removed || displaced ? undefined : topNode}
  anchor={!removed && !displaced && stage.flags.showAnchor ? anchorNode : undefined}
  rail={removed || displaced ? undefined : railNode}
  overlay={removed || displaced ? undefined : overlayNode}
  toast={removed || displaced ? undefined : toastNode}
  composer={!removed && !displaced && running && stage.flags.showComposer
    ? composerNode
    : undefined}
  controls={!removed && !displaced && stage.flags.showConsole ? consolePill : undefined}
>
  {#if displaced || removed || room.phase !== 'admitted'}
    <DoorScreens
      {room}
      {displaced}
      {removed}
      isHost={doorIsHost}
      name={doorName}
      {nameMissing}
      {inviteArrival}
      {lobbyPatience}
      onNameChange={handleNameChange}
      onChooseRole={(role) => onChooseRole?.(role)}
      onSubmit={(event) => onSubmitStart?.(event)}
    />
  {:else if preStart}
    {@render preStartNode('setup')}
  {:else if shownView}
    <div
      class="surface-root surface-fill flex min-h-0 flex-col"
      class:overflow-y-auto={stage.flags.exportInBoard}
      bind:this={surfaceRoot}
    >
      <div
        class={stage.flags.exportInBoard ? 'flex-none' : 'min-h-0 flex-1'}
        class:cohort-read-only={stage.flags.cohortWaiting}
        inert={stage.flags.cohortWaiting}
      >
        <FlowPanels
          view={shownView}
          timeLeft={stage.timer.liveTimeLeft}
          {ownPeerId}
          head={promptNode}
          boardsOpen={sheets.open === 'boards'}
          speakerMs={stage.timer.liveSpeakerMs}
          timeBoxOverrun={stage.timer.liveTimeBoxOverrun}
        />
      </div>
      {#if sessionState && stage.flags.exportAvailable && stage.flags.exportInBoard}
        <div class="px-4 pb-8 md:px-8">
          <SessionExport
            {sessionState}
            events={exportEvents}
            viewer={ownPeerId}
            {clock}
            roomId={environment.roomId}
            historyOn={restoreOn}
            savingAllowed={!shownView.localSavingDisabled}
            status={exportStatus}
            onSaveHistory={saveHistory}
            onKeepCopy={keepCopy}
          />
        </div>
      {/if}
    </div>
  {/if}
</Stage>

{#if preStart && shownView && room.isHost && runSheetString && runSheetStructures.length > 0}
  {@render preStartNode('print')}
{/if}

<style>
  /* The poster head: the prompt card and the facilitator's card. On a wide screen with room
     they sit beside each other; on a narrow screen or in the column view the facilitator's
     card goes under the step's words. */
  .prompt-strip-inner {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The card's own width decides its layout (a banner row when wide), not the viewport's. */
  .prompt-card-slot {
    container: prompt / inline-size;
    min-width: 0;
  }
  @media (min-width: 64rem) {
    :global(.stage:not([data-column])) .prompt-strip-inner {
      flex-direction: row;
      align-items: flex-start;
      gap: 1rem;
    }
    :global(.stage:not([data-column])) .prompt-card-slot {
      flex: 1 1 0;
      min-width: 0;
    }
    :global(.stage:not([data-column])) .prompt-strip-inner > :global(.facilitator-card) {
      flex: 0 1 21rem;
      max-width: 24rem;
    }
  }

  /* The board's wrapper fills the stage board: the poster inside takes the height the live
     notices and disclosures leave, so its surface and composer reach the board's lower edge. */
  .surface-fill {
    height: 100cqh;
  }

  /* A waiting member sees their closed node's step read-only: no add/edit composers. */
  .cohort-read-only :global(.board-composer),
  .cohort-read-only :global(.tear-strip) {
    display: none;
  }

  /* The print-only run sheet sits off-screen while the sheet is open so its board thumbnails
   * load; printing hides the stage and puts it back in normal flow. */
  :global(.run-sheet-print) {
    position: absolute;
    top: 0;
    left: -200vw;
    width: 60rem;
    pointer-events: none;
  }

  @media print {
    :global(body.printing-run-sheet .stage) {
      display: none !important;
    }
    :global(body.printing-run-sheet .run-sheet-print) {
      position: static !important;
      top: auto !important;
      left: auto !important;
      width: auto !important;
      padding: 0.5in;
      pointer-events: auto;
      background: var(--color-base-100);
      color: var(--color-base-content);
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
  }
</style>
