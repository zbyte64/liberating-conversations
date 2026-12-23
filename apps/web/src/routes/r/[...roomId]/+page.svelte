<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { quintOut } from 'svelte/easing';
  import { SvelteMap } from 'svelte/reactivity';

  import {
    buildGuestInviteUrl,
    buildInviteUrl,
    buildPersonalInviteUrl,
    readGuestSecretFromHash,
    readMemberSecretFromHash,
    recallGuestSecret,
    rememberGuestSecret,
    toRoomWebSocketUrl,
  } from '#lib/urls';
  import {
    AGENT_TOPIC,
    announcementOf,
    DEFAULT_STRUCTURE,
    exposeDiagnostics,
    FLOW_TOPIC,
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
    isCustomStructureId,
    resolveStructure,
    type Ledger,
    type LsString,
  } from '@libcon/structures';
  import {
    currentStep,
    formatRemaining,
    invitedPeerId,
    seatHash,
    type GuestView,
    type ScoreValue,
    type SessionState,
  } from '@libcon/engine';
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
  import { dueForReviewExtraCount, isNextStepStep, openBoardCount } from '#lib/surfaces/boards';
  import { pinnedRoleOf } from '#lib/surfaces/pinned';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { reducedMotion, transition } from '#lib/surfaces/motion';
  import { setNoteActions } from '#lib/surfaces/note-actions';
  import { attachInkFlow, configureInkRoster, initInkChoice } from '#lib/notes/ink-choice.svelte';
  import SideBoards from '#lib/surfaces/SideBoards.svelte';
  import OpenCommitments from '#lib/surfaces/OpenCommitments.svelte';
  import DueForReview from '#lib/surfaces/DueForReview.svelte';
  import { surfaceFor } from '#lib/surfaces/index';
  import { kindOf } from '#lib/surfaces/motion-kind';
  import SessionExport from '#lib/SessionExport.svelte';
  import { indexedDbHistoryStore, type HistoryStore } from '#lib/history.js';
  import { ledgerSummary, parseLedgerText } from '#lib/ledger.js';
  import { liveRemaining } from '#lib/live-timer.js';
  import { exportSessionJson, type SessionFile } from '#lib/session-export.js';
  import LsBuilder from '#lib/LsBuilder.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import { build, draftFromPlan, loadLocally, saveLocally, type BuilderDraft } from '#lib/builder';
  import ActivityLog from '#lib/ActivityLog.svelte';
  import { cadenceEveryPhrase } from '#lib/cadence';
  import { EMPTY_TALLY, setPromptAnswers } from '#lib/prompt-answers';
  import Stage from '#lib/ui/Stage.svelte';
  import Rail, { type RailItem } from '#lib/ui/Rail.svelte';
  import Sheet from '#lib/ui/Sheet.svelte';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';
  import { UndoStack, setUndoContext } from '#lib/ui/undo.svelte';
  import ViewSheet from '#lib/ui/ViewSheet.svelte';
  import AgentDesk, { type AgentPeer, type AgentThreadEntry } from '#lib/room/AgentDesk.svelte';
  import Chat from '#lib/room/Chat.svelte';
  import Console from '#lib/room/Console.svelte';
  import ConsolePanel from '#lib/room/ConsolePanel.svelte';
  import FacilitatorCard from '#lib/room/FacilitatorCard.svelte';
  import ProgressLine from '#lib/room/ProgressLine.svelte';
  import PromptCard from '#lib/room/PromptCard.svelte';
  import { waitingLine } from '#lib/room/cohort-state';
  import Door from '#lib/room/Door.svelte';
  import PersonalLinks from '#lib/room/PersonalLinks.svelte';
  import GuestLinks from '#lib/room/GuestLinks.svelte';
  import GuestPage from '#lib/room/GuestPage.svelte';
  import { GuestSession, type GuestRefusal } from '#lib/guest-session';
  import Proposals from '#lib/room/Proposals.svelte';
  import Roster from '#lib/room/Roster.svelte';
  import StepComposer from '#lib/room/StepComposer.svelte';
  import type { TimerActions } from '#lib/room/timer-control';
  import {
    BookOpen,
    Bot,
    Check,
    ChevronRight,
    ClipboardList,
    Clock,
    Copy,
    DoorOpen,
    MessageSquare,
    SlidersHorizontal,
    Undo2,
  } from '@lucide/svelte';
  import {
    attachFlow,
    bannerFor,
    hostFromElection,
    ownerAwayText,
    ownRoleTitle,
    resumeSeatOf,
    returningHostAction,
    roleView,
    type AttachOptions,
    type RejoinContext,
    type RoleView,
  } from '#lib/room-runtime.js';
  import {
    clearRejoinToken,
    indexedDbSessionStore,
    loadRejoinToken,
    newSeatSecret,
    restoreEnabled,
    saveRejoinToken,
    setRestoreEnabled,
    type RestoredSession,
    type SessionStore,
  } from '#lib/rejoin.js';
  import { claimSeat } from '#lib/seat-claim.js';

  let { data } = $props();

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

  /**
   * Start the session: on the LS string this browser built (the builder page saves it in
   * localStorage) when there is one that still reads back, else on the default structure. The
   * plans travel with the start command, so every peer can run the string. A ledger chosen
   * before start seeds the run with its kept entries and open commitments (ADR 0046).
   */
  function startSession(): void {
    if (!flow) return;
    const seed = ledgerSeed ?? undefined;
    // A string the room accepted (design mode) is the string: run exactly that plan rather
    // than the builder draft this browser happens to have.
    if (flow.state.stringIndex === null && flow.state.string.id !== 'none') {
      flow.startString(flow.state.string, seed);
      return;
    }
    const built =
      typeof localStorage === 'undefined' ? undefined : loadLocally(localStorage, data.roomId);
    if (built && built.entries.length > 0) {
      const result = build(built);
      if (result.ok) {
        flow.startString(planForString(result.string), seed);
        return;
      }
    }
    flow.start(DEFAULT_STRUCTURE, undefined, seed);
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
  /** The room key, kept in memory for building personal links (never sent anywhere). */
  let roomKeyValue = $state('');
  /** True when this page was opened from a personal link (`#k=…&m=…`). */
  let personalArrival = false;
  /** Personal links minted on this host page: the link is shown once, then only kept here. */
  let personalLinks = $state<
    readonly { readonly id: number; readonly name: string; readonly url: string }[]
  >([]);
  let personalLinkSeq = 0;
  /** A newly invited member: the secret goes into the link, its hash into the room. */
  function inviteMember(name: string, secret: string): void {
    const trimmed = name.trim();
    if (trimmed === '' || roomKeyValue === '') return;
    const url = buildPersonalInviteUrl(origin, data.roomId, roomKeyValue, secret);
    personalLinkSeq += 1;
    personalLinks = [{ id: personalLinkSeq, name: trimmed, url }, ...personalLinks];
    flow?.command({ type: 'inviteMember', name: trimmed, seat: seatHash(secret) });
  }
  /** Guest links minted on this host page, newest first (ADR 0047). */
  let guestLinks = $state<
    readonly {
      readonly id: number;
      readonly name: string;
      readonly artifactLabel: string;
      readonly url: string;
    }[]
  >([]);
  let guestLinkSeq = 0;
  /** True when this page was opened from a guest link (`#k=…&g=…`). */
  let guestArrival = $state(false);
  let guestSession = $state<GuestSession | null>(null);
  let guestView = $state<GuestView | null>(null);
  let guestRefusal = $state<GuestRefusal | null>(null);
  let guestError = $state('');
  let guestLoading = $state(true);
  /** The step and artifacts a guest may answer right now, for the facilitator's invite form. */
  const guestArtifacts = $derived.by(() => {
    const state = flow?.state;
    const step = state ? currentStep(state) : undefined;
    if (!step) return [];
    return step.artifacts
      .filter(
        (artifact) =>
          artifact.scope === 'participant' &&
          (artifact.kind === 'score' || artifact.kind === 'choice' || artifact.kind === 'notes'),
      )
      .map((artifact) => ({ id: artifact.id, label: artifact.label ?? artifact.id }));
  });
  const guestAnswerStepId = $derived.by(() => {
    const state = flow?.state;
    return state ? (currentStep(state)?.id ?? '') : '';
  });
  const guestReadBackOptions = $derived.by(
    (): readonly {
      readonly stepId: string;
      readonly artifactId: string;
      readonly label: string;
      readonly anonymous?: true;
    }[] => {
      const state = flow?.state;
      const step = state ? currentStep(state) : undefined;
      if (!step) return [];
      return step.artifacts.map((artifact) => ({
        stepId: step.id,
        artifactId: artifact.id,
        label: artifact.label ?? artifact.id,
        ...(artifact.kind === 'score' && artifact.anonymous === true
          ? { anonymous: true as const }
          : {}),
      }));
    },
  );
  /** A newly invited guest: the secret goes into the guest link, its hash into the room. */
  function inviteGuest(
    name: string,
    artifactId: string,
    readBack?: { readonly stepId: string; readonly artifactId: string },
  ): void {
    const trimmed = name.trim();
    const state = flow?.state;
    const step = state ? currentStep(state) : undefined;
    if (trimmed === '' || roomKeyValue === '' || !flow || !step) return;
    const secret = newSeatSecret();
    const url = buildGuestInviteUrl(origin, data.roomId, roomKeyValue, secret);
    const label =
      step.artifacts.find((artifact) => artifact.id === artifactId)?.label ?? artifactId;
    guestLinkSeq += 1;
    guestLinks = [{ id: guestLinkSeq, name: trimmed, artifactLabel: label, url }, ...guestLinks];
    flow.command({
      type: 'inviteGuest',
      name: trimmed,
      seat: seatHash(secret),
      stepId: step.id,
      artifactId,
      ...(readBack !== undefined ? { readBack } : {}),
    });
  }
  let guestKnockTimer: ReturnType<typeof setInterval> | null = null;
  let guestTeardown: (() => void) | null = null;
  function guestScore(
    artifactId: string,
    target: {
      readonly noteId?: string;
      readonly criterion?: string;
      readonly question?: string;
      readonly value: ScoreValue;
    },
  ): void {
    guestSession?.command({ type: 'score', artifactId, ...target });
  }
  function guestChoose(artifactId: string, noteId: string, option: string | null): void {
    guestSession?.command({ type: 'choose', artifactId, noteId, option });
  }
  function guestPostNote(artifactId: string, text: string, zone?: string): void {
    guestSession?.command({
      type: 'postNote',
      artifactId,
      text,
      ...(zone !== undefined ? { zone } : {}),
    });
  }
  function guestEditNote(artifactId: string, noteId: string, text: string): void {
    guestSession?.command({ type: 'editNote', artifactId, noteId, text });
  }
  function guestDeleteNote(artifactId: string, noteId: string): void {
    guestSession?.command({ type: 'deleteNote', artifactId, noteId });
  }
  let isHost = $state(false);
  /** An invite arrival (not this tab's room, not a room it hosted): only ever a guest. */
  let inviteArrival = $state(false);
  let name = $state('');
  let nameMissing = $state(false);
  /** The origin this browser opened; null until mount, when it replaces the server record. */
  let browserOrigin = $state<string | null>(null);
  /** What this page shows and connects to: the browser's own origin, else the server's record. */
  const origin = $derived(browserOrigin ?? data.publicOrigin);
  const signalingUrl = $derived(toRoomWebSocketUrl(origin, data.roomId));
  let draft = $state('');
  /** The sheets over the board. Each is closed until its rail item opens it. */
  let chatOpen = $state(false);
  let lobbyOpen = $state(false);
  let historyOpen = $state(false);
  let agentOpen = $state(false);
  let instructionsOpen = $state(false);
  let boardsOpen = $state(false);
  /** The View sheet: simple view, calm mode and theme (kept on this device). */
  let viewOpen = $state(false);
  /** The compact identity sheet: name, role, how the room runs and the theme. */
  let youOpen = $state(false);
  /** The facilitator's console is collapsed by default to the timer and "Next step". */
  let consoleOpen = $state(false);
  /** Facilitator ↔ agent threads, keyed by the agent's display name (a reconnect keeps its name). */
  let agentThreads = $state<Readonly<Record<string, readonly AgentThreadEntry[]>>>({});
  /** A string the room accepted: its draft is loaded into the builder for the host. */
  let adoptedDraft = $state<{ readonly draft: BuilderDraft; readonly message: string } | null>(
    null,
  );
  /** Agent replies the facilitator has already seen in the open Agent sheet. */
  let seenAgentReplies = $state(0);
  /** Opens one sheet and closes the others: Chat and Controls are never open together. */
  function openSheet(
    name:
      | 'instructions'
      | 'chat'
      | 'history'
      | 'lobby'
      | 'console'
      | 'agent'
      | 'boards'
      | 'view'
      | 'you'
      | null,
  ): void {
    instructionsOpen = name === 'instructions';
    chatOpen = name === 'chat';
    historyOpen = name === 'history';
    lobbyOpen = name === 'lobby';
    consoleOpen = name === 'console';
    agentOpen = name === 'agent';
    boardsOpen = name === 'boards';
    viewOpen = name === 'view';
    youOpen = name === 'you';
  }
  /** The LS builder reads localStorage, which a prerender-free page can only touch on mount. */
  let builderReady = $state(false);
  /** One undo stack for the room; a step's actions are undone only within that step. */
  const undo = new UndoStack();
  setUndoContext(undo);
  let undoStep = '';
  $effect(() => {
    const step = `${flowView?.stepId ?? ''}:${flowView?.cohort?.myNode ?? ''}`;
    if (step === undoStep) return;
    undoStep = step;
    undo.clear();
  });
  /** The step on screen as a key: a change to it is announced and moves focus to its title. */
  let shownStep = '';
  /** The room's polite status line: the step on screen, a person at the door. */
  let statusNote = $state('');
  $effect(() => {
    const view = flowView;
    if (!running || !view) return;
    const key = `${view.structureIndex}:${view.stepId}:${view.round}:${view.cohort?.myNode ?? ''}`;
    if (key === shownStep) return;
    shownStep = key;
    const round = view.rounds > 1 ? `, round ${view.round} of ${view.rounds}` : '';
    statusNote = `Step ${view.stepIndex + 1} of ${view.stepCount}: ${view.stepTitle}${round}`;
    void tick().then(() => {
      // Focus only when nothing holds it: the old step's controls have just left the page.
      const active = document.activeElement;
      if (active && active !== document.body) return;
      document.querySelector<HTMLElement>('[data-testid="step-title"]')?.focus();
    });
  });

  /** Knocks the host has already heard of; a knock new to this list is announced once. */
  let knocksHeard: Set<string> | undefined;
  /** The last door line put in the live region, so emptying the lobby clears only that line. */
  let doorNote: string | null = null;
  $effect(() => {
    if (!canAdmit) return;
    const fresh = doorKnocks.filter((knock) => !knocksHeard?.has(knock.peerId));
    knocksHeard = new Set(doorKnocks.map((knock) => knock.peerId));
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
        doorKnocks.length === 0
          ? null
          : doorKnocks.length === 1
            ? `${doorKnocks[0]?.name ?? 'Someone'} is at the door`
            : `${doorKnocks.length} people are at the door`;
      if (statusNote === doorNote) statusNote = nextNote ?? '';
      doorNote = nextNote;
    }
  });

  /** Focuses the element it is attached to when it mounts (a phase's one field). */
  function focusOnMount(node: HTMLElement): void {
    node.focus();
  }

  let session: RoomSession | null = null;
  let flow = $state.raw<ResilientFlow | null>(null);
  // Card replies and recolouring come from the room's flow session (ADR 0041): every board in
  // the step reads them from context.
  setNoteActions({
    reply: (card, text) => {
      flow?.saveNote(card.artifactId, text, undefined, undefined, { replyTo: card.noteId });
    },
    recolor: (card, ink) => {
      flow?.colorNote(card.artifactId, card.noteId, ink);
    },
  });
  let flowView = $state<FlowView | null>(null);
  // One-tap answers on prompt cards read the running step's tallies from the view and send
  // `answerPrompt` through the flow (ADR 0056). Context is set once at init; the closures read
  // the reactive state when called.
  setPromptAnswers({
    tally: (target) => {
      const view = flowView;
      if (view === null) return EMPTY_TALLY;
      const entry = view.promptAnswers.find((candidate) => candidate.target === target);
      return entry === undefined ? EMPTY_TALLY : { counts: entry.counts, mine: entry.mine };
    },
    answer: (target, answer) => {
      flow?.answerPrompt(target, answer);
    },
  });
  /** The scope Motion measures when a view change moves cards (motion.ts `transition`). */
  let surfaceRoot = $state<HTMLDivElement | null>(null);
  /** When that view's countdown was measured, and the local clock the page renders it with. */
  let viewAt = $state(Date.now());
  let clockNow = $state(Date.now());
  /** The engine's session state as a $state so the export panel is reactive. */
  let sessionState = $state<SessionState | null>(null);
  /** What the page shows when the state host cannot be reached (Phase 4). */
  let degradation = $state<DegradationView | null>(null);
  /** The room host's absence, from the moment it is gone; it leads the banner while it lasts. */
  let ownerAway = $state<OwnerAwayView | null>(null);
  /**
   * The room's door (admission and chat) runs in the state host's browser: the creator's hub,
   * or the door a promoted state host opens (ADR 0033). While the state host cannot be reached,
   * no door answers; the reasons say so instead of a dead control.
   */
  const doorShut = $derived(degradation !== null);
  const CHAT_PAUSED =
    'Chat is paused while the room reconnects to its host; lines would not reach everyone.';
  const LOBBY_PAUSED = 'Nobody can be let in while the room reconnects to its host.';
  /** The rejoin claim this tab made, until the host acknowledges it by rekeying. */
  let rejoinClaimed = $state(false);
  /** The invited member's name, once the room's roster tells this browser who it is. */
  let invitedName = '';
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
  /** Set when a newer tab of this browser takes the room's seat: this tab stops talking to it. */
  let displaced = $state(false);
  /** This tab's claim on the seat (see `claimSeat`); released when the tab leaves the room. */
  let releaseSeat: (() => void) | null = null;
  function displacedByAnotherTab(): void {
    displaced = true;
    releaseSeat?.();
    releaseSeat = null;
    teardown?.();
    teardown = null;
    session?.close();
  }

  /** True when the browser carrying the state host role is an agent (an agent-run room). */
  const hostIsAgent = $derived(
    roles?.entries.find((entry) => entry.peer === roles?.hostPeer)?.agent ?? false,
  );
  /** How long the activity toast stays after its entry arrives. */
  const ANNOUNCEMENT_MS = 6000;
  /** How long a knock waits before the page says the host may not have seen it. */
  const LOBBY_PATIENCE_MS = 25_000;
  /** The newest decision worth announcing above the panels (a grant, a kick, an admission). */
  const announcementText = $derived(
    flowView ? (announcementOf(flowView.activity)?.text ?? '') : '',
  );
  let announcementShown = $state(false);
  let lobbyPatience = $state(false);
  $effect(() => {
    if (announcementText === '') return;
    announcementShown = true;
    const timer = window.setTimeout(() => (announcementShown = false), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  });
  $effect(() => {
    if (view?.phase !== 'lobby') {
      lobbyPatience = false;
      return;
    }
    const timer = window.setTimeout(() => (lobbyPatience = true), LOBBY_PATIENCE_MS);
    return () => window.clearTimeout(timer);
  });
  /** The rejoin confirmation is a toast: it clears itself after a few seconds. */
  let rejoinToast = $state(false);
  $effect(() => {
    if (!rejoinClaimed) {
      rejoinToast = false;
      return;
    }
    rejoinToast = true;
    const timer = window.setTimeout(() => (rejoinToast = false), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  });
  /**
   * The countdown as this browser should show it now. Events rebuild `flowView` when the
   * timer starts, pauses or is extended; between them the page advances the remaining time
   * itself, once a second while the timer runs (see `live-timer.ts`).
   */
  const liveMs = $derived(
    flowView === null
      ? 0
      : liveRemaining(flowView.remainingMs, flowView.timerRunning, viewAt, clockNow),
  );
  const liveTimeLeft = $derived(formatRemaining(liveMs));
  /** The entry's time box ticks between flow events; overrun is offered, never forced. */
  const liveTimeBoxMs = $derived(
    flowView?.timeBox === null || flowView?.timeBox === undefined
      ? null
      : liveRemaining(flowView.timeBox.remainingMs, true, viewAt, clockNow),
  );
  const liveTimeBoxOverrun = $derived(liveTimeBoxMs !== null && liveTimeBoxMs <= 0);
  /** The current speaker's per-speaker timer, ticking between flow events (ADR 0052). */
  const liveSpeakerMs = $derived(
    flowView?.turn?.remainingMs === null || flowView?.turn?.remainingMs === undefined
      ? null
      : liveRemaining(flowView.turn.remainingMs, true, viewAt, clockNow),
  );

  /**
   * The timer has run out: the step's timer exists (running, or paused at zero) and zero remains.
   * It stays until the facilitator moves on; nothing auto-advances. A step with no timer at all
   * (`timer` cleared by ending it) is not "time up": the pill says "No timer".
   */
  const timeUp = $derived(
    flowView !== null && (flowView.timerRunning || flowView.timerPaused) && liveMs === 0,
  );

  /** Every string entry's structure title, in string order, for the progress line's segments. */
  const structureTitles = $derived(
    sessionState?.string.steps.map((entry) => {
      const title =
        sessionState?.string.structures.find((structure) => structure.id === entry.structureId)
          ?.title ?? entry.structureId;
      return isCustomStructureId(entry.structureId) ? `${title} · Custom` : title;
    }) ?? [],
  );
  /** Every string entry's structure id, in string order: each progress segment's category. */
  const structureIds = $derived(sessionState?.string.steps.map((entry) => entry.structureId) ?? []);

  /** The facilitator's timer controls; only the facilitator's time pill is given them. */
  const timerActions: TimerActions = {
    pause: () => flow?.pauseTimer(),
    resume: () => flow?.resumeTimer(),
    extend: (byMs) => flow?.extendTimer(byMs),
    end: () => flow?.skipTimer(),
    start: () => flow?.startTimer(),
  };

  /**
   * The string this browser would start right now: the builder draft saved locally, when it
   * still reads back. The proposal panel diffs against it, so "accept" compares like for like.
   */
  function draftString(): LsString | null {
    if (typeof localStorage === 'undefined') return null;
    const built = loadLocally(localStorage, data.roomId);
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
  function admitTransport(peer: string, onRefused?: (message: string) => void): void {
    if (session === null || admitting[peer] === true) return;
    admitting[peer] = true;
    void session
      .admit(peer)
      .catch((error: unknown) => {
        if (onRefused) {
          onRefused(error instanceof Error ? error.message : 'Could not admit that person.');
        }
      })
      .finally(() => {
        delete admitting[peer];
      });
  }

  /**
   * The scopes the host chose on each agent's knock, keyed by the knock's socket. The
   * transport admits the socket first; the engine admission that follows uses this exact list.
   */
  const admissionScopes: Record<string, readonly string[]> = {};
  /** Why the last admission did not happen (a knock whose socket had already left). */
  let lobbyNotice = $state('');

  /**
   * The door follows the state host (ADR 0033). The creator's hub is the door from the start;
   * a browser promoted to state host without one opens a door on its own socket, with the
   * people the session holds as members, and keeps adding the ones admitted since. A browser
   * that stops being the state host closes its door.
   */
  function syncDoor(): void {
    if (!flow || session === null || view?.phase !== 'admitted') return;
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
   * The engine may admit or refuse a peer this browser's door has not (someone holding
   * `host:admit` on another device, or an agent, ran the command): the transport follows, so the
   * peer's socket joins the roster instead of becoming a member nobody can reach, and a refused
   * knock (a banned peer knocking again, too) hears its answer.
   */
  function followEngineAtDoor(): void {
    if (!flow || !view?.door) return;
    for (const knock of view.knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) {
        admitTransport(knock.peerId);
      } else if (flow.state.banned.includes(knock.peerId)) {
        void session?.deny(knock.peerId);
      }
    }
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
        const capabilities = admissionScopes[knock.peer];
        trace('admit-engine', { peer: knock.peer, name: knock.name, agent: knock.agent });
        flow.admitPeer(knock.peer, knock.name, capabilities);
        if (capabilities !== undefined) delete admissionScopes[knock.peer];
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
      // A returning person knocks with the seat hash the room recorded for it: the host lets it
      // back in at once, and its rejoin claim moves the member, group and notes to the socket.
      // Checked before the lobby: a knock mirrored while this browser did not hold the seat (it
      // was not the state host yet) is still a returning person.
      if (knock.resume !== undefined && flow.state.roster.some((m) => m.seat === knock.resume)) {
        trace('knock-resume', { peer: knock.peerId });
        admitTransport(knock.peerId);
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
      hostName: view?.roster.find((member) => member.peerId === electedHost)?.name ?? '',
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
   * One agent-channel body. Replies and read receipts are accepted only from an admitted agent
   * (the flow roster is the authority); instructions are this page's outbound side.
   */
  function onAgentBody(
    from: string,
    topic: string,
    payload: Readonly<Record<string, unknown>>,
  ): void {
    if (topic !== AGENT_TOPIC) return;
    const body = parseAgentBody(payload);
    if (body === null || body.type === 'agent-instruction') return;
    if (!flow || !isAgentPeer(flow.state, from)) return;
    const agentName = flow.state.roster.find((member) => member.peer === from)?.name;
    if (agentName === undefined) return;
    const entries = agentThreads[agentName] ?? [];
    if (body.type === 'agent-reply') {
      if (entries.some((entry) => entry.from === 'agent' && entry.id === body.id)) return;
      const reply: AgentThreadEntry = {
        id: body.id,
        from: 'agent',
        text: body.text,
        at: body.at,
      };
      agentThreads = { ...agentThreads, [agentName]: [...entries, reply] };
      return;
    }
    // `agent-read`: the model has picked these instructions up.
    const readIds = new Set(body.ids);
    let changed = false;
    const next = entries.map((entry) => {
      if (entry.from !== 'you' || entry.status === 'read' || !readIds.has(entry.id)) return entry;
      changed = true;
      return { ...entry, status: 'read' as const };
    });
    if (changed) agentThreads = { ...agentThreads, [agentName]: next };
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
      owner: isHost,
      stores: { localStorage: window.localStorage },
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
    releaseSeat?.();
    releaseSeat = claimSeat({
      roomId: data.roomId,
      seat: attached.seat,
      onDisplaced: displacedByAnotherTab,
    });
    const initialView = created.view();
    flowView = initialView;
    viewAt = Date.now();
    configureInkRoster(created.ownPeerId, initialView.roster);
    attachInkFlow(created);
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
      configureInkRoster(created.ownPeerId, next.roster);
      // A personal link's invited name is the room's to say: once the roster names this
      // socket's member, show that name (and keep it for a later reload).
      if (personalArrival) {
        const known = next.roster.find((member) => member.peer === created.ownPeerId)?.name;
        if (known && known !== invitedName) {
          invitedName = known;
          name = known;
          mounted.setName(known);
          saveDisplayName(known);
        }
      }
      if (created.isHost) electedHost = created.ownSocket;
      syncDoor();
      if (created.isHost) completeAdmissions();
      followEngineAtDoor();
      deriveRoles();
      cacheSession();
      // The string just ended: save it once, when this device opted in and the host allows it.
      if (next.stopped && !wasStopped && restoreOn && !next.localSavingDisabled) {
        void saveHistory();
      }
    });
    if (!isHost) {
      // The rejoin claimed the identity this tab had before the refresh (the host moved the
      // person, their group and notes to the new socket); say so on the page. A first personal
      // link arrival is not a return, so it does not say "welcome back".
      rejoinClaimed =
        !personalArrival &&
        context.previousPeerId !== '' &&
        context.previousPeerId !== ownPeerId &&
        ownPeerId !== '';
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
      syncDoor();
      completeAdmissions();
      // A knock that arrived before this browser became the state host (a returning owner
      // takes the room back seconds after a guest's reload knocked) is answered now, not on
      // the next room change, which may never come.
      if (flow.isHost && view?.door) mirrorKnocks(view.knocks);
      degradation = bannerFor(flow);
      ownerAway = flow.ownerAway();
      deriveRoles();
      // A running timer has no events to redraw it: advance the page's clock once a second
      // so the countdown moves. A paused timer is frozen (its view is not running). The entry
      // time box is measured from the entry's start, so it also needs the live clock.
      if (
        flowView?.timerRunning ||
        (flowView?.turn?.remainingMs ?? null) !== null ||
        (flowView?.timeBox ?? null) !== null
      ) {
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
    initInkChoice(data.roomId, window.localStorage);
    builderReady = true;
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
    const hash = window.location.hash;
    const roomKey = resolveRoomKey(hash, data.roomId);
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
    roomKeyValue = roomKey;
    const memberSecret = readMemberSecretFromHash(hash);
    const guestSecret =
      memberSecret === null
        ? (readGuestSecretFromHash(hash) ?? recallGuestSecret(data.roomId, window.sessionStorage))
        : null;
    if (guestSecret !== null) {
      // A guest link (ADR 0047): a minimal one-artifact page, never the room UI or its state.
      guestArrival = true;
      rememberGuestSecret(data.roomId, guestSecret, window.sessionStorage);
      stripKeyFromAddress(hash);
      const created = roomSessionFor(setup, {
        name: 'Guest',
        participantKind: 'guest',
      });
      const client = new GuestSession({
        seat: seatHash(guestSecret),
        secret: guestSecret,
        name: 'Guest',
      });
      guestSession = client;
      const stopClient = client.onChange((next, refusal) => {
        guestView = next;
        guestRefusal = refusal;
        guestLoading = false;
        if (next !== null && guestKnockTimer !== null) {
          clearInterval(guestKnockTimer);
          guestKnockTimer = null;
        }
      });
      const stopApp = created.onApp((_from, topic, payload) => client.receive(topic, payload));
      let attached = false;
      let knockAttempts = 0;
      const stop = created.onChange((next) => {
        view = next;
        if (next.phase === 'error') {
          guestError = next.errorMessage;
          guestLoading = false;
        }
        if (next.phase === 'admitted' && !attached) {
          attached = true;
          const transport = created.transport;
          const send = transport?.app;
          if (send !== undefined && transport !== null) {
            client.attach(
              { app: (topic, payload) => send.call(transport, topic, payload) },
              next.ownPeerId,
            );
          }
          client.claim();
          client.resync();
          if (guestKnockTimer !== null) clearInterval(guestKnockTimer);
          guestKnockTimer = setInterval(() => {
            knockAttempts += 1;
            if (guestView !== null || knockAttempts > 10) {
              if (guestKnockTimer !== null) clearInterval(guestKnockTimer);
              guestKnockTimer = null;
              return;
            }
            client.claim();
            client.resync();
          }, 1_000);
        }
      });
      guestTeardown = () => {
        stop();
        stopApp();
        stopClient();
        created.close();
        if (guestKnockTimer !== null) {
          clearInterval(guestKnockTimer);
          guestKnockTimer = null;
        }
        guestSession = null;
      };
      void created.start(false, seatHash(guestSecret));
      return () => {
        guestTeardown?.();
        guestTeardown = null;
      };
    }
    personalArrival = memberSecret !== null;
    if (memberSecret !== null) {
      // A personal link's secret is this member's seat secret: keep it like a rejoin token so
      // a reload still belongs to the same invited member, and claim it as that member below.
      // The token's peer id is the invited seat's known id until the first claim moves it.
      saveRejoinToken(data.roomId, {
        peerId: invitedPeerId(seatHash(memberSecret)),
        name: loadDisplayName(),
        secret: memberSecret,
      });
    }
    inviteUrl = buildInviteUrl(here, data.roomId, roomKey);
    // Both fragment secrets are kept for this browser now; drop them from the address bar.
    stripKeyFromAddress(hash);
    // Rejoin: the identity this browser had in the room (localStorage), and the opt-in
    // session cache (IndexedDB) offered back for display. Both are local; neither is sent.
    store = indexedDbSessionStore();
    historyStore = indexedDbHistoryStore();
    // A refresh or a reopened link keeps the seat in this browser, so the token read here is
    // synchronous and is what decides whether this page is a rejoining participant (it opens
    // the room and knocks by itself, as the person it was) or a first visit (which asks who is
    // there).
    const rejoinToken = loadRejoinToken(data.roomId);
    context = {
      previousPeerId: rejoinToken?.peerId ?? '',
      ...(rejoinToken?.secret !== undefined ? { previousSecret: rejoinToken.secret } : {}),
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
    inviteArrival = !createdHere && !returningHost;
    const hostAction = returningHostAction({ hostedHere: returningHost, token: rejoinToken });
    trace('page', { returningHost, rejoining, hostAction, personalArrival });
    if (personalArrival) {
      // The link names the member: open the room and knock with the invited seat, without
      // asking who is here or waiting in the lobby (the host admits the seat automatically).
      isHost = false;
      inviteArrival = true;
      name = loadDisplayName() || 'Invited member';
      void autoJoin();
      return;
    }
    if (hostAction === 'rejoin') {
      // A host that refreshes still holds its seat (with the secret it kept for this tab): it
      // reopens the room and rejoins the live session as the person it was, host scopes intact.
      isHost = true;
      name = loadDisplayName();
      void autoJoin(true);
      return;
    }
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
    const stopAgentApp = created.onApp(onAgentBody);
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
      if (next.admitted && flow && next.door) completeAdmissions();
      // A knock the room has not let in yet is still a person waiting at the door. Mirror it
      // into the flow lobby (marked `mirror`, so it is never auto-admitted) so a delegate
      // holding `host:admit` — an agent, typically — can admit it before this browser admits
      // the socket. The delegate's admission is what makes the transport follow.
      if (flow?.isHost && next.door) mirrorKnocks(next.knocks);
      followEngineAtDoor();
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
        stopAgentApp();
        flow?.close();
        flow = null;
        attachInkFlow(null);
        sessionState = null;
        if (knockRetry !== null) clearInterval(knockRetry);
        knockRetry = null;
        if (watchdog !== null) clearInterval(watchdog);
        watchdog = null;
        created.close();
        releaseSeat?.();
        releaseSeat = null;
      };
      teardown();
    };
  });

  /**
   * Open the room this tab was in, as the person it was: a refresh is not a new arrival, so
   * the page knocks by itself and lets the rejoin claim (made by `attach`) move the member,
   * their group and their notes to the new socket.
   */
  async function autoJoin(hostAgain = false): Promise<void> {
    const created = roomSessionFor(setup, {
      name,
      inviteUrl,
      onRememberName: (value) => saveDisplayName(value),
      onRememberHosting: (roomId) => rememberHostedRoom(roomId),
    });
    session = created;
    view = created.state;
    const stopApp = created.onApp(onFlowBody);
    const stopAgentApp = created.onApp(onAgentBody);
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
      stopAgentApp();
      flow?.close();
      flow = null;
      attachInkFlow(null);
      sessionState = null;
      if (watchdog !== null) clearInterval(watchdog);
      watchdog = null;
      created.close();
    };
    // `start(false)` opens the transport and knocks; the admission then reaches `attach` and
    // the flow session starts exactly as a first visit's does.
    await created.start(hostAgain, resumeSeatOf(context));
  }

  /** The opt-in session restore, remembered per room in localStorage: keeps or stops a copy. */
  function setKeepCopy(next: boolean): void {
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

  function toggleRestore(event: Event): void {
    setKeepCopy((event.currentTarget as HTMLInputElement).checked);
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
          viewer: flow.ownPeerId,
        }),
      ) as SessionFile;
      await historyStore.save({
        roomId: data.roomId,
        run: flow.state.run ?? 1,
        title: flow.state.string.title,
        savedAt: Date.now(),
        participantCount: flow.state.roster.length,
        viewer: flow.ownPeerId,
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
    nameMissing = name.trim() === '';
    if (nameMissing) return;
    // The role is what the buttons last set — this page's state, which is also the visible
    // state — and the session is told before it opens anything.
    session?.setRole(isHost);
    session?.setName(name);
    await session?.start(isHost);
  }

  async function admit(peerId: string, capabilities?: readonly string[]): Promise<void> {
    // Another device runs the door: the admission is an engine command, which the door's
    // browser follows at the transport.
    if (!view?.door) {
      flow?.command({ type: 'admit', peer: peerId });
      return;
    }
    lobbyNotice = '';
    if (capabilities !== undefined) admissionScopes[peerId] = [...capabilities];
    // The engine is authoritative about who is banned: a kicked peer that knocks again must
    // not be let in at the transport either (the room keeps no ban list of its own).
    if (flow?.state.banned.includes(peerId)) {
      await session?.deny(peerId);
      return;
    }
    admitTransport(peerId, (message) => {
      lobbyNotice = message;
    });
  }

  async function deny(peerId: string): Promise<void> {
    if (!view?.door) {
      flow?.command({ type: 'deny', peer: peerId });
      return;
    }
    await session?.deny(peerId);
    // The knock was mirrored into the session lobby for whoever holds `host:admit` elsewhere:
    // the door's refusal takes it off there too, or they would see a ghost still knocking.
    if (flow?.isHost) flow.dropKnock(peerId);
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft;
    draft = '';
    await session?.send(text);
  }

  const admitted = $derived(view?.phase === 'admitted');
  /** The engine's ban list names this browser's peer: the host removed it from the room. */
  const removed = $derived(
    flowView !== null && (flow?.state.banned.includes(flow.ownPeerId) ?? false),
  );
  const started = $derived(flowView?.started === true);
  /**
   * This person may let people in: whoever holds `host:admit` (the room's host, its acting
   * host, a delegate), or the creator before its session view exists.
   */
  const canAdmit = $derived(
    flowView ? flowView.capabilities.includes('host:admit') : view?.door === true,
  );
  /**
   * The knocks this person can answer: the door's own lobby on the browser that runs it, and
   * otherwise the knocks the door mirrored into the session for whoever holds `host:admit`.
   */
  const doorKnocks = $derived<readonly KnockEntry[]>(
    view?.door
      ? view.knocks
      : (sessionState?.lobby ?? [])
          .filter((knock) => knock.kind === 'mirror')
          .map((knock) => ({ peerId: knock.peer, name: knock.name, kind: 'mirror' })),
  );
  /** A running step's anchor, or the pre-start one. A finished structure has none. */
  /** A step is running: the board is the surface, the anchor holds the step's words. */
  const running = $derived(admitted && started);
  /** A summary screen is up between structures (or after the last): it shares the step's stage line. */
  const showingSummary = $derived(admitted && flowView !== null && flowView.summary !== null);
  /** "Ada asks this time", when askers rotate (ADR 0048). */
  const askerLine = $derived.by(() => {
    const peer = flowView?.cadence?.asker ?? null;
    if (peer === null) return '';
    const name = flowView?.roster.find((member) => member.peer === peer)?.name;
    return name === undefined ? '' : `${name} asks this time`;
  });
  /** A running step or a summary: the compact top line with progress and the name chip. */
  const sessionStage = $derived(running || showingSummary);
  /** Admitted, before the first structure starts (a summary or the end is not "before"). */
  const preStart = $derived(
    admitted &&
      flowView !== null &&
      !flowView.started &&
      flowView.summary === null &&
      !flowView.stopped,
  );
  /** Wide enough for the pre-start panel to sit at the foot of the board (the desktop layout). */
  let wide = $state(true);
  $effect(() => {
    const query = window.matchMedia('(min-width: 48rem)');
    const sync = (): void => {
      wide = query.matches;
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });
  const showAnchor = $derived(preStart && wide);
  const showConsole = $derived(running && flowView?.canFacilitate === true);
  /** The line a member sees while their cohort node is closed and the next has not opened. */
  const cohortWait = $derived(waitingLine(flowView?.cohort ?? null));
  const cohortWaiting = $derived(cohortWait !== '');
  /** The running structure's plan: its summary, attribution and facilitator notes. */
  const structure = $derived(
    flowView
      ? sessionState?.string.structures.find((candidate) => candidate.id === flowView?.structureId)
      : undefined,
  );
  /** The running step's visibility: who sees what it writes (the composer's audience line). */
  const stepVisibility = $derived(
    structure?.steps.find((step) => step.id === flowView?.stepId)?.visibility ?? 'group',
  );
  /** The Selection Process role and term, pinned at the top of the board instead of the anchor. */
  const pinnedRole = $derived(flowView ? pinnedRoleOf(flowView) : undefined);
  /** A step that draws no surface of its own takes its writing in the anchor's composer. */
  const showComposer = $derived(
    flowView !== null &&
      surfaceFor(flowView.surface?.component) === null &&
      !cohortWaiting &&
      flowView.artifacts.some(
        (artifact) =>
          artifact.artifactId !== pinnedRole?.artifactId &&
          (artifact.kind === 'notes' || artifact.kind === 'commitment' || artifact.kind === 'list'),
      ),
  );
  /** The first sentence of a structure's summary, the fallback promise when none is declared. */
  function firstSentence(text: string): string {
    const trimmed = text.trim();
    const stop = trimmed.search(/[.!?](?:\s|$)/);
    return stop === -1 ? trimmed : trimmed.slice(0, stop + 1);
  }
  const currentPlanStep = $derived(structure?.steps.find((step) => step.id === flowView?.stepId));
  /**
   * What comes after the running step, for the prompt card's "Next:" line: the next step of
   * this structure (or the step a widening advance lands on), else the next structure's first
   * step. Absent on the last step of the last structure.
   */
  const nextUp = $derived.by(() => {
    if (!flowView) return undefined;
    const active = flowView;
    const steps = active.structureSteps;
    const at = steps.findIndex((step) => step.id === active.stepId);
    const skippedTo = active.nextSkips.at(-1)?.landedOn;
    const nextId = skippedTo ?? (at >= 0 ? steps[at + 1]?.id : undefined);
    if (nextId !== undefined) {
      const nextPlan = structure?.steps.find((step) => step.id === nextId);
      const title = nextPlan?.title ?? steps.find((step) => step.id === nextId)?.title ?? nextId;
      return {
        kind: 'step' as const,
        title,
        structureId: active.structureId,
        planStep: nextPlan,
      };
    }
    if (at >= 0 ? at + 1 >= steps.length : active.stepIndex + 1 >= active.stepCount) {
      const nextEntry = sessionState?.string.steps[active.structureIndex + 1];
      const nextStructure = nextEntry
        ? sessionState?.string.structures.find(
            (candidate) => candidate.id === nextEntry.structureId,
          )
        : undefined;
      if (nextStructure) {
        return {
          kind: 'structure' as const,
          title: nextStructure.title,
          structureId: nextStructure.id,
          planStep: nextStructure.steps[0],
        };
      }
    }
    return undefined;
  });
  const facilitatorNote = $derived(currentPlanStep?.facilitatorNote);
  const facilitatorSay = $derived(currentPlanStep?.say);
  /**
   * What the facilitator sees on the main step panel besides the step's words: the line to say,
   * the step's note, and the next step (or the next structure at the last step). Absent for
   * participants, so the notes and say lines never reach them.
   */
  const facilitatorGuide = $derived.by(() => {
    if (!flowView || !flowView.canFacilitate) return undefined;
    const active = flowView;
    const guide: {
      say?: string;
      note?: string;
      comingUp?:
        | { kind: 'step'; title: string; say?: string; note?: string }
        | { kind: 'structure'; id: string; title: string; promise?: string };
    } = {};
    if (facilitatorSay) guide.say = facilitatorSay;
    if (facilitatorNote) guide.note = facilitatorNote;

    const steps = active.structureSteps;
    const at = steps.findIndex((step) => step.id === active.stepId);
    // Widening steps the next advance skips land on a later step: look ahead to that one.
    const skippedTo = active.nextSkips.at(-1)?.landedOn;
    const nextId = skippedTo ?? (at >= 0 ? steps[at + 1]?.id : undefined);
    if (nextId !== undefined) {
      const nextPlan = structure?.steps.find((step) => step.id === nextId);
      const title = nextPlan?.title ?? steps.find((step) => step.id === nextId)?.title ?? nextId;
      guide.comingUp = {
        kind: 'step',
        title,
        ...(nextPlan?.say ? { say: nextPlan.say } : {}),
        ...(nextPlan?.facilitatorNote ? { note: nextPlan.facilitatorNote } : {}),
      };
    } else if (at >= 0 ? at + 1 >= steps.length : active.stepIndex + 1 >= active.stepCount) {
      const nextEntry = sessionState?.string.steps[active.structureIndex + 1];
      const nextStructure = nextEntry
        ? sessionState?.string.structures.find(
            (candidate) => candidate.id === nextEntry.structureId,
          )
        : undefined;
      if (nextStructure) {
        guide.comingUp = {
          kind: 'structure',
          id: nextStructure.id,
          title: nextStructure.title,
          promise: nextStructure.promise ?? firstSentence(nextStructure.summary),
        };
      }
    }
    if (!guide.say && !guide.note && !guide.comingUp) return undefined;
    return guide;
  });

  /** Bumped before printing so the hidden run sheet re-reads the saved draft. */
  let runSheetTick = $state(0);
  /** The host's string before the session starts, read fresh while the Instructions sheet is open. */
  const runSheetString = $derived.by(() => {
    void runSheetTick;
    if (!instructionsOpen || !preStart || running || view?.isHost !== true) return null;
    return draftString();
  });
  const runSheetStructures = $derived.by(() => {
    const string = runSheetString;
    if (!string) return [];
    return string.steps.flatMap((entry) => {
      const resolved = resolveStructure(entry.structureId, string);
      return resolved === undefined ? [] : [{ entry, structure: resolved }];
    });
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

  let inviteCopied = $state(false);
  async function copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      inviteCopied = true;
      setTimeout(() => (inviteCopied = false), 2000);
    } catch {
      // Clipboard refused (permissions): the link stays selectable on screen.
    }
  }

  /** Chat messages that arrived while the chat sheet was closed: the rail's amber count. */
  let seenMessages = $state(0);
  $effect(() => {
    if (chatOpen) seenMessages = view?.messages.length ?? 0;
  });
  const unreadMessages = $derived(Math.max(0, (view?.messages.length ?? 0) - seenMessages));

  /**
   * Agents this browser has seen, kept after the room removes one so its instruction thread
   * stays readable (marked Removed) instead of the desk falling back to the empty onboarding.
   */
  let knownAgents = $state<Record<string, AgentPeer>>({});

  $effect(() => {
    const roster = flowView?.roster ?? [];
    if (!flowView) return;
    const own = flow?.ownPeerId ?? '';
    // One member per display name before comparing: a bridge that dropped stays in the roster
    // (nothing removes a departed member), so a new bridge under the same name is a second
    // member with that name. The later one is the newer socket, and it wins. Comparing every
    // member instead would write each in turn and never settle, and Svelte would abort the
    // page with `effect_update_depth_exceeded`.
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
    for (const [name, known] of Object.entries(knownAgents)) {
      if (known.removed === true || present.includes(name)) continue;
      next[name] = { ...known, removed: true };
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

  /**
   * Agent knocks at the door. The room's own knock says `bridge` for an MCP bridge (its flow
   * knock, with the agent flag, cannot arrive before the room admits the socket); a knock the
   * door mirrored to a delegate carries the flag through the engine lobby instead.
   */
  const agentKnocks = $derived.by(() => {
    // Read `sessionState` so a flow knock mirrored into the engine lobby re-filters the door.
    void sessionState;
    return doorKnocks.filter(
      (knock) => knock.kind === 'bridge' || engineKnockOf(knock.peerId)?.agent === true,
    );
  });

  const agentReplyCount = $derived(
    Object.values(agentThreads).reduce(
      (total, entries) => total + entries.filter((entry) => entry.from === 'agent').length,
      0,
    ),
  );
  $effect(() => {
    if (agentOpen) seenAgentReplies = agentReplyCount;
  });
  const unreadAgentReplies = $derived(Math.max(0, agentReplyCount - seenAgentReplies));

  /**
   * Send one instruction to the agent's current socket. The thread stays keyed by display name,
   * so a bridge reconnect under a new socket continues the same conversation.
   */
  async function sendInstruction(agentName: string, text: string): Promise<string | null> {
    const body = text.trim();
    if (body === '') return null;
    const transport = session?.transport;
    if (!transport?.appTo) return 'Sending is not available in this room right now.';
    const agent = agentPeers.find((member) => member.name === agentName);
    if (!agent || agent.removed === true) return `${agentName} is not in the room right now.`;
    const draft = !started ? draftString() : null;
    const instruction: AgentInstruction = {
      type: 'agent-instruction',
      id: crypto.randomUUID(),
      text: body,
      name: view?.name ?? '',
      at: Date.now(),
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
    agentThreads = {
      ...agentThreads,
      [agentName]: [...(agentThreads[agentName] ?? []), entry],
    };
    const rollback = (): void => {
      const remaining = (agentThreads[agentName] ?? []).filter((item) => item.id !== entry.id);
      agentThreads = { ...agentThreads, [agentName]: remaining };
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
  /** Peer id to name for the chat: the flow roster, then the room roster for anyone it lacks. */
  const chatNames = $derived.by(() => {
    const names = new SvelteMap<string, string>();
    for (const member of view?.roster ?? []) names.set(member.peerId, member.name);
    for (const member of flowView?.roster ?? []) names.set(member.peer, member.name);
    return names;
  });
  /** The export lives in the board between structures and in History otherwise. */
  const exportAvailable = $derived(
    flow !== null &&
      sessionState !== null &&
      flowView !== null &&
      flowView.structureCount > 0 &&
      (flowView.stopped || flowView.canFacilitate),
  );
  const exportInBoard = $derived(flowView !== null && (!!flowView.summary || flowView.stopped));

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

  function decideProposal(decision: 'acceptProposal' | 'rejectProposal', proposalId: string): void {
    const proposal = flowView?.proposals.find((candidate) => candidate.id === proposalId);
    flow?.command(
      decision === 'acceptProposal'
        ? { type: 'acceptProposal', proposalId }
        : { type: 'rejectProposal', proposalId },
    );
    if (decision !== 'acceptProposal' || !proposal) return;
    // A mid-session agenda expansion rewrites the running string, not the planner's draft.
    if (flowView?.started) return;
    const draft = draftFromPlan(proposal.string);
    const message = `${proposal.byName}’s string is now the draft`;
    if (typeof localStorage !== 'undefined') saveLocally(draft, localStorage, data.roomId);
    adoptedDraft = { draft, message };
  }

  /** An agent is in the room: participants get the Agent desk too, read-only. */
  const hasAgents = $derived(agentPeers.some((agent) => agent.removed !== true));

  /** Open (unaddressed) side-board items and due reviews: the drawer's badge. */
  const boardOpenCount = $derived(
    flowView
      ? openBoardCount(flowView.boards) +
          dueForReviewExtraCount(flowView.boards, flowView.dueForReview) +
          flowView.openCommitments.filter((commitment) => commitment.status === undefined).length
      : 0,
  );
  const hasBoards = $derived(
    (flowView?.boards.length ?? 0) > 0 ||
      (flowView?.openCommitments.length ?? 0) > 0 ||
      (flowView?.dueForReview.length ?? 0) > 0,
  );

  const railItems = $derived<RailItem[]>([
    {
      id: 'instructions',
      label: 'Instructions',
      compactLabel: 'Guide',
      icon: BookOpen,
      active: instructionsOpen,
      controls: 'sheet-instructions',
      testid: 'rail-instructions',
      onclick: () => openSheet('instructions'),
    },
    {
      id: 'chat',
      label: 'Chat',
      icon: MessageSquare,
      active: chatOpen,
      disabled: !admitted,
      hint: admitted ? undefined : 'Chat opens once you are in the room',
      controls: 'sheet-chat',
      badge: chatOpen ? 0 : unreadMessages,
      testid: 'rail-chat',
      onclick: () => openSheet('chat'),
    },
    ...(flowView?.canFacilitate || hasAgents
      ? [
          {
            id: 'agent',
            label: 'Agent',
            icon: Bot,
            active: agentOpen,
            narrowHidden: sessionStage,
            controls: 'sheet-agent',
            badge: agentOpen ? 0 : unreadAgentReplies,
            testid: 'rail-agent',
            onclick: () => openSheet('agent'),
          },
        ]
      : []),
    ...(hasBoards
      ? [
          {
            id: 'boards',
            label: 'Boards',
            icon: ClipboardList,
            active: boardsOpen,
            controls: 'sheet-boards',
            badge: boardsOpen ? 0 : boardOpenCount,
            hint: boardOpenCount > 0 ? `${boardOpenCount} open` : 'Side boards',
            testid: 'rail-boards',
            onclick: () => openSheet('boards'),
          },
        ]
      : []),
    {
      id: 'undo',
      label: 'Undo',
      icon: Undo2,
      disabled: undo.top === undefined,
      hint: undo.top?.label ?? 'Nothing to undo',
      testid: 'rail-undo',
      onclick: () => undo.undo(),
    },
    {
      id: 'history',
      label: 'History',
      icon: Clock,
      active: historyOpen,
      controls: 'sheet-history',
      testid: 'rail-history',
      onclick: () => openSheet('history'),
    },
    {
      id: 'view',
      label: 'View',
      icon: SlidersHorizontal,
      active: viewOpen,
      controls: 'sheet-view',
      testid: 'rail-view',
      onclick: () => openSheet(viewOpen ? null : 'view'),
    },
    ...(canAdmit && sessionStage
      ? [
          {
            id: 'lobby',
            label: 'Lobby',
            icon: DoorOpen,
            badge: doorKnocks.length,
            active: lobbyOpen,
            narrowHidden: sessionStage,
            controls: 'sheet-lobby',
            testid: 'rail-lobby',
            onclick: () => openSheet('lobby'),
          },
        ]
      : []),
  ]);

  /** The engine's knock detail for a waiting peer: whether it is an agent and what it asks for. */
  function engineKnockOf(peerId: string) {
    return flow?.state.lobby.find((entry) => entry.peer === peerId);
  }
</script>

<svelte:head>
  <title>Room {data.roomId} — Liberating Conversations</title>
</svelte:head>

<svelte:window onkeydown={onUndoKey} />

{#snippet identity(withOwnName = true)}
  {#if view?.phase === 'admitted'}
    <p>
      You are in as
      <strong data-testid={withOwnName ? 'own-name' : undefined}>{view.name}</strong>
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
        <strong data-testid="own-role">
          {ownRoleTitle({ ownPeerId: flow?.ownPeerId ?? view.ownPeerId, view: flowView })}
        </strong>.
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
  {#if view?.phase === 'admitted'}
    {@const ownPeer = flow?.ownPeerId ?? view.ownPeerId ?? ''}
    <button
      type="button"
      class="flex min-w-0 max-w-[7rem] shrink items-center gap-1.5 rounded-full border border-base-content/25 py-1 pr-2.5 pl-1.5 text-sm font-semibold text-base-content"
      aria-label="You: {view.name}. Your details and theme"
      aria-haspopup="dialog"
      aria-expanded={youOpen}
      aria-controls="sheet-you"
      data-testid="identity-chip"
      onclick={() => openSheet(youOpen ? null : 'you')}
    >
      <span
        class="size-3 shrink-0 rounded-full"
        style:background-color={NOTE_COLORS[colorIndexOf(ownPeer, flowView?.roster)] ??
          NOTE_COLORS[0]}
        data-ink-owner={ownPeer}
        aria-hidden="true"
      ></span>
      <span class="truncate" data-testid="own-name">{view.name}</span>
    </button>
  {/if}
{/snippet}

{#snippet roleFacts()}
  The session runs on
  <strong data-testid="state-host-name">
    {roles?.hostName || 'nobody yet'}
  </strong>{roles?.stateHost ? ' (this device)' : ''}. This room was opened on
  <strong data-testid="room-host-name">
    {roles?.roomHost ? 'this device' : 'another device'}
  </strong>.
{/snippet}

{#snippet topNode()}
  {#if view?.phase === 'admitted' && view.ownPeerId}
    <code hidden data-testid="own-peer-id">{view.ownPeerId}</code>
  {/if}
  {#if sessionStage && flowView}
    <ProgressLine
      view={flowView}
      timeLeft={liveTimeLeft}
      {liveMs}
      {timeUp}
      timeTestId={showConsole ? 'time-left' : 'my-time-left'}
      {structureTitles}
      {structureIds}
      actions={showConsole ? timerActions : undefined}
      identity={identityChip}
      roomId={data.roomId}
      measuredAt={viewAt}
      onMarkDone={(done) => flow?.markDone(done)}
    />
    <p class="sr-only">
      Room <code data-testid="room-id">{data.roomId}</code> on
      <code data-testid="room-origin">{origin}</code>.
    </p>
  {:else}
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <a href="/" class="font-display text-xl md:text-2xl">Liberating Conversations</a>
        <p class="flex min-w-0 items-baseline gap-2 text-sm">
          <span class="label-caps opacity-75">Room</span>
          <code class="truncate opacity-75" data-testid="room-id">{data.roomId}</code>
          <span class="sr-only">on <code data-testid="room-origin">{origin}</code></span>
        </p>
      </div>
      <ThemeSwitch />
    </div>
    {#if admitted}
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
      flowView?.roster.find((member) => member.peer === flowView?.roomHost)?.name ??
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

  {#if view?.connectionNote}
    <p class="mt-1 text-sm opacity-75" data-testid="connection-note">{view.connectionNote}</p>
  {/if}
  {#if !view?.isHost && restoreOn && restored !== null}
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
    {#if announcementShown && announcementText !== ''}
      <p
        class="inline-flex items-center gap-2 rounded-full border border-base-300 bg-base-200 py-1 pr-3 pl-2 text-sm"
        data-testid="announcement"
      >
        <span class="size-2 rounded-full bg-accent" aria-hidden="true"></span>
        {announcementText}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet consolePill()}
  {#if flowView && showConsole}
    <Console
      view={flowView}
      {timeUp}
      expanded={consoleOpen}
      onToggle={() => openSheet(consoleOpen ? null : 'console')}
      onAdvance={(from) => flow?.advance(from)}
      onFinish={() => flow?.finishStructure()}
      onRelease={(artifactId) => flow?.release(artifactId)}
      onStartTimer={() => flow?.startTimer()}
      onCloseGate={() => flow?.closeGate()}
      onCloseNode={(nodeId) => flow?.closeGate(nodeId)}
      onMoveOn={() => flow?.advance()}
    />
  {/if}
{/snippet}

{#snippet composerNode()}
  {#if flowView}
    <StepComposer
      artifacts={flowView.artifacts}
      ownPeerId={flow?.ownPeerId ?? ''}
      visibility={stepVisibility}
      stepKey={`${flowView.structureIndex}:${flowView.stepId}:${flowView.round}:${flowView.cohort?.myNode ?? ''}`}
      routing={flowView.routing}
      myCard={flowView.myCard}
      roleHolders={flowView.roleHolders}
      canFacilitate={flowView.canFacilitate}
      openSeat={flowView.openSeats !== undefined}
      nameOf={(peer) => flowView?.roster.find((member) => member.peer === peer)?.name ?? peer}
      excludeArtifacts={pinnedRole ? [pinnedRole.artifactId] : []}
      onSaveNote={(artifactId, text, attachedTo, options) =>
        flow?.saveNote(artifactId, text, attachedTo, undefined, options)}
      onEditNote={(artifactId, noteId, text, attachedTo, options) =>
        flow?.editNote(artifactId, noteId, text, attachedTo, options)}
      onDeleteNote={(artifactId, noteId) => flow?.deleteNote(artifactId, noteId)}
    />
  {/if}
{/snippet}

{#snippet anchorNode()}
  {#if preStart}
    {@render preStartPanel()}
  {/if}
{/snippet}

{#snippet promptNode()}
  {#if running && flowView}
    {#if cohortWaiting}
      <p
        class="mb-2 rounded-field bg-base-200 px-3 py-2 text-sm font-semibold"
        role="status"
        data-testid="cohort-waiting"
      >
        {cohortWait}
      </p>
    {/if}
    <div class="prompt-strip-inner">
      {#key `${flowView.structureIndex}:${flowView.stepId}:${flowView.round}:${flowView.cohort?.myNode ?? ''}`}
        <div
          class="prompt-card-slot"
          in:fly={{ y: 24, duration: reducedMotion() ? 0 : 360, easing: quintOut }}
        >
          <PromptCard
            view={flowView}
            ownPeerId={flow?.ownPeerId ?? ''}
            onMore={() => openSheet('instructions')}
            planStep={currentPlanStep}
            next={nextUp}
          />
        </div>
      {/key}
      {#if facilitatorGuide && flowView.canFacilitate}
        <FacilitatorCard guide={facilitatorGuide} />
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet inviteSection()}
  {#if inviteUrl}
    <section class="flex flex-col gap-2" aria-labelledby="invite-heading">
      <h2 id="invite-heading" class="label-caps opacity-75">Invite</h2>
      <code
        class="block truncate rounded-field bg-base-200 px-3 py-2 text-xs md:max-h-20 md:overflow-y-auto md:break-all md:whitespace-normal"
        data-testid="invite-url"
      >
        {inviteUrl}
      </code>
      <button type="button" class="btn btn-outline btn-sm self-start" onclick={copyInvite}>
        {#if inviteCopied}
          <Check size={16} strokeWidth={1.75} aria-hidden="true" /> Copied
        {:else}
          <Copy size={16} strokeWidth={1.5} aria-hidden="true" /> Copy the invite link
        {/if}
      </button>
      <p class="text-xs leading-relaxed opacity-75">
        The key is in the link, after the #. It never reaches a server.
      </p>
    </section>
  {/if}
{/snippet}

{#snippet preStartPanel()}
  {#if flowView && view}
    <div class="flex flex-col gap-6 px-4 pt-4 pb-5 md:px-7 md:pt-6 md:pb-7">
      <div class="flex flex-col gap-2">
        <h1 class="font-display text-[2.25rem] md:text-[clamp(2.5rem,3.6vw,3.5rem)]">
          {view.isHost ? 'Set up the room' : 'You are in'}
        </h1>
        <p class="text-base leading-snug opacity-80" data-testid="flow-not-started">
          The session has not started yet.
        </p>
      </div>

      {#if flowView.canFacilitate}
        <button
          type="button"
          class="btn btn-primary btn-lg w-full"
          data-testid="start-session"
          onclick={startSession}
        >
          Start the session
          <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      {/if}

      {#if flowView.canFacilitate}
        <section class="flex flex-col gap-2" data-testid="ledger-import-section">
          <label class="flex flex-col gap-1.5">
            <span class="label-caps opacity-75">Bring in a ledger</span>
            <input
              type="file"
              accept="application/json,.json"
              class="file-input file-input-sm"
              data-testid="ledger-import"
              onchange={chooseLedger}
            />
          </label>
          {#if ledgerImportSummary}
            <p class="text-sm opacity-80" data-testid="ledger-import-summary">
              {ledgerImportSummary}
            </p>
          {/if}
          {#if ledgerImportError}
            <p class="text-sm opacity-80" role="alert" data-testid="ledger-import-error">
              {ledgerImportError}
            </p>
          {/if}
        </section>
      {/if}

      {#if view.isHost}
        {@render inviteSection()}
      {/if}

      {#if canAdmit && roomKeyValue !== ''}
        <PersonalLinks links={personalLinks} onInvite={inviteMember} />
      {/if}

      {#if flowView.canFacilitate}
        <section class="flex flex-col gap-2" aria-labelledby="prestart-agent-heading">
          <h2 id="prestart-agent-heading" class="label-caps opacity-75">AI agent</h2>
          <p class="text-sm opacity-75">An agent can help design the string before you start.</p>
          <button
            type="button"
            class="btn btn-outline btn-sm self-start"
            data-testid="open-agent-sheet"
            onclick={() => openSheet('agent')}
          >
            Add an AI agent
          </button>
        </section>
      {/if}

      {#if canAdmit}
        <Door
          knocks={doorKnocks}
          engineKnock={engineKnockOf}
          onAdmit={admit}
          onDeny={deny}
          paused={doorShut ? LOBBY_PAUSED : null}
          notice={lobbyNotice || null}
          {started}
        />
        <Roster
          roster={flowView.roster}
          canHost={flowView.canHost}
          ownPeerId={flow?.ownPeerId ?? ''}
          onGrant={(peer, capabilities) => flow?.grant(peer, capabilities)}
          onRevoke={(peer, capabilities) => flow?.revoke(peer, capabilities)}
          onKick={(peer) => flow?.kick(peer)}
        />
      {:else}
        <section class="flex flex-col gap-2" aria-labelledby="here-heading">
          <h2 id="here-heading" class="label-caps opacity-75">Here so far</h2>
          <ul class="flex flex-wrap gap-1.5">
            {#each flowView.roster as member (member.peer)}
              <li
                class="inline-flex items-center gap-1.5 rounded-full bg-base-200 px-3 py-1 text-sm font-semibold"
              >
                <span data-testid="here-name">{member.name}</span>
                {#if member.agent}
                  <span class="badge badge-outline badge-sm" data-testid="roster-agent-badge">
                    <span data-testid="agent-badge">agent</span>
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet railNode()}
  <Rail items={railItems} />
{/snippet}

{#snippet overlayNode()}
  {#if flowView && hasBoards}
    <Sheet bind:open={boardsOpen} id="sheet-boards" title="Side boards" testid="sheet-boards" wide>
      <DueForReview
        reviews={flowView.dueForReview}
        onSetBoardReview={(boardId, noteId, review) =>
          flow?.setBoardReview(boardId, noteId, review)}
        onMarkBoardNote={(boardId, noteId, status) => flow?.markBoardNote(boardId, noteId, status)}
      />
      <OpenCommitments
        commitments={flowView.openCommitments}
        ownPeerId={flow?.ownPeerId ?? ''}
        canFacilitate={flowView.canFacilitate}
        onMarkCommitment={(stepId, artifactId, status) =>
          flow?.markCommitment(stepId, artifactId, status)}
      />
      <SideBoards
        boards={flowView.boards}
        structureId={flowView.structureId}
        ownPeerId={flow?.ownPeerId ?? ''}
        openFirst={isNextStepStep(flowView)}
        canFacilitate={flowView.canFacilitate}
        onPostBoardNote={(boardId, text) => flow?.postBoardNote(boardId, text)}
        onEditBoardNote={(boardId, noteId, text) => flow?.editBoardNote(boardId, noteId, text)}
        onDeleteBoardNote={(boardId, noteId) => flow?.deleteBoardNote(boardId, noteId)}
        onMarkBoardNote={(boardId, noteId, status) => flow?.markBoardNote(boardId, noteId, status)}
        onSetBoardReview={(boardId, noteId, review) =>
          flow?.setBoardReview(boardId, noteId, review)}
        onMoveBoardNote={(boardId, noteId, zone) => flow?.moveBoardNote(boardId, noteId, zone)}
        onKeepBoardNote={(boardId, noteId, keep) => flow?.keepBoardNote(boardId, noteId, keep)}
      />
    </Sheet>
  {/if}

  <Sheet bind:open={chatOpen} id="sheet-chat" title="Chat" testid="sheet-chat">
    <Chat
      messages={view?.messages ?? []}
      ownPeerId={view?.ownPeerId ?? ''}
      ownName={view?.name ?? ''}
      names={chatNames}
      bind:draft
      enabled={admitted && !removed}
      paused={doorShut ? CHAT_PAUSED : null}
      onSend={send}
    />
  </Sheet>

  <Sheet bind:open={agentOpen} id="sheet-agent" title="AI agent" testid="sheet-agent">
    <AgentDesk
      {origin}
      invite={inviteUrl}
      {started}
      canFacilitate={flowView?.canFacilitate === true}
      agents={agentPeers}
      threads={agentThreads}
      knocks={agentKnocks}
      engineKnock={engineKnockOf}
      paused={doorShut ? LOBBY_PAUSED : null}
      onAdmit={admit}
      onDeny={deny}
      onSend={sendInstruction}
    />
  </Sheet>

  <Sheet bind:open={lobbyOpen} id="sheet-lobby" title="Lobby" testid="sheet-lobby">
    <div class="flex flex-col gap-6">
      {@render inviteSection()}
      {#if view}
        <Door
          knocks={doorKnocks}
          engineKnock={engineKnockOf}
          onAdmit={admit}
          onDeny={deny}
          paused={doorShut ? LOBBY_PAUSED : null}
          notice={lobbyNotice || null}
          {started}
        />
      {/if}
    </div>
  </Sheet>

  <Sheet bind:open={youOpen} id="sheet-you" title="You" testid="sheet-you">
    <div class="flex flex-col gap-6 text-sm">
      {@render identity(false)}
      <section class="flex flex-col gap-1.5" aria-labelledby="you-room-heading">
        <h3 id="you-room-heading" class="label-caps opacity-75">Room</h3>
        <p class="flex min-w-0 items-baseline gap-2">
          <code data-testid="you-room-id">{data.roomId}</code>
        </p>
      </section>
      <section class="flex flex-col gap-2" aria-labelledby="you-theme-heading">
        <h3 id="you-theme-heading" class="label-caps opacity-75">Theme</h3>
        <ThemeSwitch />
      </section>
      {#if hasAgents && !showConsole}
        <section class="flex flex-col gap-2 md:hidden" aria-labelledby="you-agent-heading">
          <h3 id="you-agent-heading" class="label-caps opacity-75">AI agent</h3>
          <button
            type="button"
            class="btn btn-outline btn-sm self-start"
            data-testid="you-agent"
            onclick={() => openSheet('agent')}
          >
            Open the AI agent desk
          </button>
        </section>
      {/if}
      {#if canAdmit && sessionStage && !showConsole}
        <section class="flex flex-col gap-2 md:hidden" aria-labelledby="you-lobby-heading">
          <h3 id="you-lobby-heading" class="label-caps opacity-75">People at the door</h3>
          <button
            type="button"
            class="btn btn-outline btn-sm self-start"
            data-testid="you-lobby"
            onclick={() => openSheet('lobby')}
          >
            Open the Lobby
          </button>
        </section>
      {/if}
    </div>
  </Sheet>

  {#if showConsole && flowView}
    <Sheet
      bind:open={consoleOpen}
      id="facilitator-panel"
      title="Controls"
      testid="facilitator-panel"
      wide
    >
      {#if canAdmit && roomKeyValue !== ''}
        <div class="mb-8 flex flex-col gap-6">
          <PersonalLinks links={personalLinks} onInvite={inviteMember} />
          <GuestLinks
            artifacts={guestArtifacts}
            answerStepId={guestAnswerStepId}
            readBackOptions={guestReadBackOptions}
            links={guestLinks}
            onInvite={inviteGuest}
          />
        </div>
      {/if}
      <ConsolePanel
        view={flowView}
        ownPeerId={flow?.ownPeerId ?? ''}
        onFinishStructure={() => flow?.finishStructure()}
        onRelease={(artifactId) => flow?.release(artifactId)}
        onCloseGate={() => flow?.closeGate()}
        onCloseNode={(nodeId) => flow?.closeGate(nodeId)}
        onMoveOn={() => flow?.advance()}
        onGrant={(peer, capabilities) => flow?.grant(peer, capabilities)}
        onRevoke={(peer, capabilities) => flow?.revoke(peer, capabilities)}
        onKick={(peer) => flow?.kick(peer)}
        onOpenAgent={() => openSheet('agent')}
        agentUnread={unreadAgentReplies}
        onOpenLobby={canAdmit && started ? () => openSheet('lobby') : undefined}
        lobbyKnocks={doorKnocks.length}
      />
    </Sheet>
  {/if}

  <Sheet bind:open={historyOpen} id="sheet-history" title="History" testid="sheet-history">
    <div class="flex flex-col gap-7 text-sm">
      {#if flowView && (flowView.started || flowView.summary || flowView.stopped)}
        <section class="flex flex-col gap-2" aria-labelledby="history-steps-heading">
          <h3 id="history-steps-heading" class="label-caps opacity-75">This session</h3>
          <ol class="flex flex-col gap-1.5">
            {#each flowView.structureSteps as step, index (step.id)}
              {@const done = flowView.summary !== null || index < flowView.stepIndex}
              {@const now = flowView.started && index === flowView.stepIndex}
              <li class="flex items-center gap-2" class:opacity-60={!done && !now}>
                <span
                  class="size-2.5 shrink-0 rounded-full border border-base-content"
                  class:bg-base-content={done}
                  class:bg-accent={now}
                  class:border-accent={now}
                  aria-hidden="true"
                ></span>
                <span class:font-semibold={now}>{step.title}</span>
                {#if now}<span class="sr-only">(now)</span>{/if}
              </li>
            {/each}
          </ol>
          <p class="text-xs opacity-75">
            {flowView.structureTitle}, structure {flowView.structureIndex + 1} of
            {flowView.structureCount}.
          </p>
        </section>
      {/if}

      {#if flowView && flowView.activity.length > 0}
        <ActivityLog entries={flowView.activity} />
      {/if}

      {#if flow && sessionState && flowView && exportAvailable && !exportInBoard}
        <SessionExport
          {flow}
          {sessionState}
          roomId={data.roomId}
          historyOn={restoreOn}
          savingAllowed={!flowView.localSavingDisabled}
          status={exportStatus}
          onSaveHistory={saveHistory}
          onKeepCopy={setKeepCopy}
        />
      {/if}

      <section class="flex flex-col gap-3" aria-labelledby="history-device-heading">
        <h3 id="history-device-heading" class="label-caps opacity-75">On this device</h3>
        <label class="flex items-start gap-3">
          <input
            type="checkbox"
            class="checkbox checkbox-sm mt-0.5"
            data-testid="restore-toggle"
            checked={restoreOn}
            onchange={toggleRestore}
          />
          <span>
            Keep a copy of this session on this device, so you can reopen it and save it to history
          </span>
        </label>
        {#if restoreOn}
          <p class="text-xs opacity-75" data-testid="keep-copy-on">
            A copy of this session is kept on this device.
          </p>
        {/if}
        {#if flowView?.canHost}
          <label class="flex items-start gap-3">
            <input
              type="checkbox"
              class="checkbox checkbox-sm mt-0.5"
              data-testid="saving-consent"
              checked={!flowView.localSavingDisabled}
              onchange={toggleSavingConsent}
            />
            <span>Allow everyone to keep a local copy of this session</span>
          </label>
        {/if}
        <!-- A new tab: leaving the room page closes this browser's socket, which the room would
             read as this person leaving (for the host, a takeover countdown). -->
        <a class="link font-semibold" href="/history" target="_blank" rel="noopener">
          Open the full history
        </a>
      </section>

      <section class="flex flex-col gap-1.5 text-xs opacity-75" aria-label="Connection">
        <p>The room key stays in this browser and is never sent to a server.</p>
        <details data-testid="connection-details">
          <summary class="cursor-pointer link">Connection details</summary>
          <div class="mt-1.5 flex flex-col gap-1.5">
            {#if view?.relaySockets}
              <p data-testid="relay-info">Relay sockets in the room: {view.relaySockets}</p>
            {/if}
            <p>Signaling: <code data-testid="signaling-url">{signalingUrl}</code></p>
          </div>
        </details>
      </section>
    </div>
  </Sheet>

  <Sheet bind:open={viewOpen} id="sheet-view" title="View" testid="sheet-view">
    <ViewSheet bind:open={viewOpen} />
  </Sheet>

  <Sheet
    bind:open={instructionsOpen}
    id="sheet-instructions"
    title="Instructions"
    testid="sheet-instructions"
    wide={!running}
  >
    <div class="flex flex-col gap-6 leading-relaxed">
      {#if running && flowView}
        <section class="flex flex-col gap-2">
          <h3 class="font-display text-3xl">{flowView.stepTitle}</h3>
          {#if askerLine !== ''}
            <p class="label-caps opacity-75" data-testid="instructions-asker">{askerLine}</p>
          {/if}
          {#if flowView.question}
            <p class="text-base font-semibold" data-testid="instructions-question">
              {flowView.question}
            </p>
          {/if}
          {#if flowView.prompt}
            <p class="text-base" data-testid="instructions-prompt">{flowView.prompt}</p>
          {/if}
          {#if flowView.canFacilitate && (facilitatorSay || facilitatorNote)}
            <div class="flex flex-col gap-2 rounded-box bg-base-100 p-3 text-sm">
              {#if facilitatorSay}
                <blockquote class="font-bold italic" data-testid="instructions-say">
                  <span class="sr-only">Say: </span>“{facilitatorSay}”
                </blockquote>
              {/if}
              {#if facilitatorNote}
                <p data-testid="instructions-note">
                  <span class="font-semibold">For the facilitator:</span>
                  {facilitatorNote}
                </p>
              {/if}
            </div>
          {/if}
        </section>
      {:else if view?.isHost}
        <p>
          Build the string on the board, let people in from the lobby, then start the session.
          Everyone sees one step at a time; you move the room on with Next step.
        </p>
        {#if preStart}
          {#if runSheetString && runSheetStructures.length > 0}
            <section class="flex flex-col gap-3" data-testid="instructions-run-sheet">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p class="label-caps opacity-75">Run sheet</p>
                  <p class="font-display text-2xl">{runSheetString.title}</p>
                </div>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  data-testid="print-run-sheet"
                  onclick={printRunSheet}
                >
                  Print run sheet
                </button>
              </div>
              <p class="text-sm opacity-80">{runSheetString.invitation}</p>
              {#if runSheetString.cadence}
                <p class="text-sm opacity-80" data-testid="run-sheet-cadence">
                  Repeats {cadenceEveryPhrase(runSheetString.cadence.every)}. Next run:
                  {runSheetString.cadence.start === 'auto'
                    ? 'starts by itself when due'
                    : 'starts by hand'}.
                  {#if runSheetString.cadence.asker === 'rotate'}
                    Who asks rotates each run.
                  {/if}
                </p>
              {/if}
              <ol class="flex flex-col gap-6" data-testid="run-sheet">
                {#each runSheetStructures as item, index (index)}
                  <li
                    class="flex flex-col gap-2"
                    data-testid="run-sheet-structure"
                    data-structure={item.structure.id}
                  >
                    <p class="label-caps flex flex-wrap items-center gap-2 opacity-75">
                      Structure {index + 1} of {runSheetStructures.length}
                      {#if isCustomStructureId(item.structure.id)}
                        <span class="badge badge-outline badge-sm" data-testid="custom-structure">
                          Custom
                        </span>
                      {/if}
                    </p>
                    <StructureCard structure={item.structure} faces={['run']} />
                  </li>
                {/each}
              </ol>
            </section>
          {:else}
            <p class="text-sm opacity-75" data-testid="run-sheet-empty">
              Add at least one structure to the string to see the run sheet here.
            </p>
          {/if}
        {/if}
      {:else}
        <p>
          The host builds the string and starts the session. The steps appear here when it starts.
        </p>
      {/if}

      {#if structure}
        <section class="flex flex-col gap-2 text-sm" data-testid="instructions-structure">
          <p class="label-caps flex items-center gap-2 opacity-75">
            {structure.title}
            {#if isCustomStructureId(structure.id)}
              <span class="badge badge-outline badge-sm" data-testid="custom-structure">
                Custom
              </span>
            {/if}
          </p>
          <p>{structure.summary}</p>
          {#if structure.attribution}
            <p class="opacity-75">
              By {structure.attribution.authors}.
              {#if structure.attribution.url}
                <a
                  class="link font-semibold"
                  href={structure.attribution.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Read the original<span class="sr-only"> (opens in a new tab)</span>
                </a>
              {/if}
              {#if structure.attribution.note}
                <span class="block">{structure.attribution.note}</span>
              {/if}
            </p>
          {/if}
        </section>
      {/if}

      <p class="text-xs leading-relaxed opacity-75">
        Free to host on Cloudflare's free tier. Code under CC BY-SA 4.0, spec under MIT. Liberating
        Structures text is CC BY-SA 4.0 too, so it is reused here with attribution; see
        <a class="link" href="https://www.liberatingstructures.com/">liberatingstructures.com</a>
        for the source.
      </p>
    </div>
  </Sheet>
{/snippet}

{#if guestArrival}
  <GuestPage
    view={guestView}
    refusal={guestRefusal}
    error={guestError}
    loading={guestLoading}
    onConsent={() => guestSession?.command({ type: 'giveConsent' })}
    onScore={guestScore}
    onChoose={guestChoose}
    onPostNote={guestPostNote}
    onEditNote={guestEditNote}
    onDeleteNote={guestDeleteNote}
  />
{:else}
  <Stage
    label="Room"
    top={removed || displaced ? undefined : topNode}
    prompt={!removed && !displaced && running && flowView ? promptNode : undefined}
    anchor={!removed && !displaced && showAnchor ? anchorNode : undefined}
    rail={removed || displaced ? undefined : railNode}
    overlay={removed || displaced ? undefined : overlayNode}
    toast={removed || displaced ? undefined : toastNode}
    composer={!removed && !displaced && running && showComposer ? composerNode : undefined}
    controls={!removed && !displaced && showConsole ? consolePill : undefined}
  >
    {#if displaced}
      <div
        class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14"
        role="status"
        data-testid="displaced-panel"
      >
        <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">
          This room is open in another tab
        </h1>
        <p class="max-w-[52ch] text-lg">
          This browser's seat in the room now belongs to the tab you opened last, so this tab has
          stopped. Use that tab.
        </p>
        <a class="btn btn-outline self-start" href="/">Back to the start</a>
      </div>
    {:else if removed}
      <div
        class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14"
        role="status"
        data-testid="removed-panel"
      >
        <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">
          You were removed from this room
        </h1>
        <p class="max-w-[52ch] text-lg">The host removed you, so you can no longer take part.</p>
        <a class="btn btn-outline self-start" href="/">Back to the start</a>
      </div>
    {:else if view}
      {#if view.phase === 'error'}
        <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
          <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">This room cannot open</h1>
          <p role="alert" class="max-w-[52ch] text-lg" data-testid="room-error">
            {view.errorMessage}
          </p>
          <a class="btn btn-outline self-start" href="/">Back to the start</a>
        </div>
      {:else if view.phase === 'name'}
        <form
          class="flex min-h-full flex-col justify-end gap-6 px-4 pb-8 md:px-8 md:pb-14"
          onsubmit={start}
        >
          <h1 class="font-display text-[clamp(2.75rem,8vw,6.5rem)]">
            {isHost ? 'Open the room' : 'Join the room'}
          </h1>
          <div class="flex w-full max-w-md flex-col gap-5">
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-semibold">Your name (kept only on this device)</span>
              <input
                type="text"
                class="input input-lg w-full"
                name="display-name"
                data-testid="display-name"
                maxlength="64"
                bind:value={name}
                autocomplete="nickname"
                {@attach focusOnMount}
              />
            </label>
            {#if nameMissing}
              <p role="alert" class="text-sm text-error" data-testid="name-missing">
                Type your name first. The others in the room see it.
              </p>
            {/if}
            {#if !inviteArrival}
              <fieldset class="flex w-full flex-col gap-2">
                <legend class="text-sm font-semibold">
                  Are you hosting this room or joining it?
                </legend>
                <div class="join w-full">
                  <button
                    type="button"
                    class="btn join-item flex-1"
                    class:btn-primary={!isHost}
                    class:btn-outline={isHost}
                    aria-pressed={!isHost}
                    data-testid="join-button"
                    onclick={() => choose(false)}
                  >
                    Join as a guest
                  </button>
                  <button
                    type="button"
                    class="btn join-item flex-1"
                    class:btn-primary={isHost}
                    class:btn-outline={!isHost}
                    aria-pressed={isHost}
                    data-testid="host-button"
                    onclick={() => choose(true)}
                  >
                    Host the room
                  </button>
                </div>
              </fieldset>
            {/if}
            <button type="submit" class="btn btn-primary btn-lg" data-testid="start-button">
              {isHost ? 'Open the room' : 'Knock to join'}
            </button>
            <p class="text-sm leading-relaxed opacity-75">
              The room key stays in this browser and is never sent to a server.
            </p>
          </div>
        </form>
      {:else if view.phase === 'lobby'}
        <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
          <span class="loading loading-dots loading-lg" aria-hidden="true"></span>
          <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">At the door</h1>
          <p class="text-lg" role="status" data-testid="lobby-wait">
            Waiting for the host to let you in…
          </p>
          {#if lobbyPatience}
            <p class="max-w-[52ch] opacity-75" data-testid="lobby-patience">
              Still waiting. Keep this page open: you will be let in as soon as the host admits you.
              If nobody answers, the host may be gone or the invite link may be wrong. Ask the host
              for a new link.
            </p>
          {/if}
          <p class="opacity-75">
            Knocking as <strong data-testid="knock-name">{view.name}</strong>
          </p>
        </div>
      {:else if view.phase === 'denied'}
        <div class="flex min-h-full flex-col justify-end gap-4 px-4 pb-8 md:px-8 md:pb-14">
          <h1 class="font-display text-[clamp(2.5rem,7vw,5.5rem)]">Not this time</h1>
          <p role="alert" class="text-lg" data-testid="denied">The host did not let you in.</p>
          <a class="btn btn-outline self-start" href="/">Back to the start</a>
        </div>
      {:else if view.phase === 'admitted'}
        {#if preStart}
          <div class="flex min-h-full flex-col gap-6 p-3 md:p-5">
            {#if !wide}
              {@render preStartPanel()}
            {/if}
            {#if flowView && flowView.proposals.length > 0}
              <Proposals
                proposals={flowView.proposals}
                current={draftString()}
                canDecide={flowView.capabilities.includes('design')}
                onDecide={decideProposal}
              />
            {/if}
            {#if view.isHost && builderReady}
              <LsBuilder storage={localStorage} roomId={data.roomId} adopt={adoptedDraft} />
            {:else if !view.isHost}
              <div class="flex flex-1 flex-col justify-end gap-3 px-1 pb-4 md:px-3 md:pb-8">
                <span class="loading loading-dots loading-lg" aria-hidden="true"></span>
                <p class="font-display text-[clamp(2.25rem,6vw,4.5rem)]">
                  The host is getting the session ready
                </p>
                <p class="max-w-[50ch] text-lg opacity-80">
                  The first step appears here when it starts. Keep your video call open beside this
                  window.
                </p>
              </div>
            {/if}
          </div>
        {:else if flowView}
          <div
            class="surface-root surface-fill flex min-h-0 flex-col"
            class:overflow-y-auto={exportInBoard}
            bind:this={surfaceRoot}
          >
            <div
              class={exportInBoard ? 'flex-none' : 'min-h-0 flex-1'}
              class:cohort-read-only={cohortWaiting}
              inert={cohortWaiting}
            >
              <FlowPanels
                view={flowView}
                timeLeft={liveTimeLeft}
                ownPeerId={flow?.ownPeerId ?? ''}
                {boardsOpen}
                onNextStructure={() => flow?.nextStructure()}
                onChangeNext={(structureId) => flow?.changeNext(structureId)}
                onStartNextRun={() => flow?.startNextRun()}
                speakerMs={liveSpeakerMs}
                timeBoxOverrun={liveTimeBoxOverrun}
                onStartTurnRound={(options) => flow?.startTurnRound(options)}
                onEndTurn={() => flow?.endTurn()}
                onPassTurn={() => flow?.passTurn()}
                onStopTurnRound={() => flow?.stopTurnRound()}
                onSetTurnSeconds={(seconds) => flow?.setTurnSeconds(seconds)}
                onSetTopicOutcome={(artifactId, noteId, outcome) =>
                  flow?.command({ type: 'setTopicOutcome', artifactId, noteId, outcome })}
                onSetTopicTimeBox={(artifactId, noteId, minutes) =>
                  flow?.command({ type: 'setTopicTimeBox', artifactId, noteId, minutes })}
                onDecideProposal={decideProposal}
                onAnswerExpansion={(proposalId, option) =>
                  flow?.command({ type: 'answerExpansion', proposalId, option })}
                onProposeProcessChange={(options) => flow?.proposeProcessChange(options)}
                onAnswerProcessChange={(changeId, option) =>
                  flow?.answerProcessChange(changeId, option)}
                onWithdrawProcessChange={(changeId) => flow?.withdrawProcessChange(changeId)}
                onSaveNote={(artifact, text, attachedTo, broughtFrom, options) =>
                  flow?.saveNote(artifact, text, attachedTo, broughtFrom, options)}
                onVote={(options) => flow?.vote(options)}
                onRelease={(artifactId, stepId) => flow?.release(artifactId, stepId)}
                onRate={(artifactId, noteId, score) => flow?.rate({ artifactId, noteId, score })}
                onSetCell={(artifactId, row, column, value) =>
                  flow?.setCell(artifactId, row, column, value)}
                onScore={(artifactId, target) => flow?.score({ artifactId, ...target })}
                onChoose={(artifactId, noteId, option) => flow?.choose(artifactId, noteId, option)}
                onConfirmProposal={(artifactId, noteId) =>
                  flow?.confirmProposal(artifactId, noteId)}
                onPlaceCard={(artifactId, noteId, values) =>
                  flow?.placeCard(artifactId, noteId, values)}
                onJoinCommitment={(options) => flow?.joinCommitment(options)}
                onTakeSeat={() => flow?.takeSeat()}
                onLeaveSeat={(peer) => flow?.leaveSeat(peer)}
                onPostBoardNote={(boardId, text) => flow?.postBoardNote(boardId, text)}
                onEditBoardNote={(boardId, noteId, text) =>
                  flow?.editBoardNote(boardId, noteId, text)}
                onDeleteBoardNote={(boardId, noteId) => flow?.deleteBoardNote(boardId, noteId)}
                onMarkBoardNote={(boardId, noteId, status) =>
                  flow?.markBoardNote(boardId, noteId, status)}
                onSetBoardReview={(boardId, noteId, review) =>
                  flow?.setBoardReview(boardId, noteId, review)}
                onMoveBoardNote={(boardId, noteId, zone) =>
                  flow?.moveBoardNote(boardId, noteId, zone)}
                onKeepBoardNote={(boardId, noteId, keep) =>
                  flow?.keepBoardNote(boardId, noteId, keep)}
                onMarkCommitment={(stepId, artifactId, status) =>
                  flow?.markCommitment(stepId, artifactId, status)}
                onFlagEntry={(artifactId, entry, tags) => flow?.flagEntry(artifactId, entry, tags)}
                onEditNote={(artifactId, noteId, text, attachedTo, options) =>
                  flow?.editNote(artifactId, noteId, text, attachedTo, options)}
                onMoveNote={(artifactId, noteId, x, y, zone) =>
                  flow?.moveNote(artifactId, noteId, x, y, zone)}
                onMarkNote={(artifactId, noteId, status, reason) =>
                  flow?.markNote(artifactId, noteId, status, reason)}
                onSpotlight={(round, change) => flow?.spotlight(round, change)}
                onDeleteNote={(artifactId, noteId) => flow?.deleteNote(artifactId, noteId)}
                onMakeListener={(artifactId, noteId) => flow?.makeListener(artifactId, noteId)}
                onSetPosition={(artifactId, axis, value) =>
                  flow?.setPosition(artifactId, axis, value)}
                onLink={(artifactId, from, to, relation) =>
                  flow?.link(artifactId, from, to, relation)}
                onDraw={(artifactId, mark) => flow?.draw(artifactId, mark)}
                onUndoMark={(artifactId) => flow?.undoMark(artifactId)}
              />
            </div>
            {#if flow && sessionState && flowView && exportAvailable && exportInBoard}
              <div class="px-4 pb-8 md:px-8">
                <SessionExport
                  {flow}
                  {sessionState}
                  roomId={data.roomId}
                  historyOn={restoreOn}
                  savingAllowed={!flowView.localSavingDisabled}
                  status={exportStatus}
                  onSaveHistory={saveHistory}
                  onKeepCopy={setKeepCopy}
                />
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    {/if}
  </Stage>
{/if}

{#if preStart && view?.isHost && runSheetString && runSheetStructures.length > 0}
  <article class="run-sheet-print" data-testid="run-sheet-print" aria-hidden="true" inert>
    <h1 class="font-display text-3xl">{runSheetString.title}</h1>
    <p class="mt-1 text-base">{runSheetString.invitation}</p>
    {#if runSheetString.cadence}
      <p class="mt-1 text-sm">
        Repeats {cadenceEveryPhrase(runSheetString.cadence.every)}.
        {runSheetString.cadence.start === 'auto' ? 'Starts by itself when due.' : 'Starts by hand.'}
        {#if runSheetString.cadence.asker === 'rotate'}
          Who asks rotates each run.{/if}
      </p>
    {/if}
    <ol class="mt-6 flex list-none flex-col gap-8 p-0">
      {#each runSheetStructures as item, index (index)}
        <li data-structure={item.structure.id} style="break-inside: avoid;">
          <p class="label-caps opacity-75">
            Structure {index + 1} of {runSheetStructures.length}
            {#if isCustomStructureId(item.structure.id)}
              <span class="badge badge-outline badge-sm">Custom</span>
            {/if}
          </p>
          <StructureCard structure={item.structure} faces={['run']} />
        </li>
      {/each}
    </ol>
  </article>
{/if}

<style>
  /* The prompt strip stacks the prompt card and the facilitator card on a phone and in the
     column view; on a wide screen with room they sit side by side, wrapping otherwise. */
  .prompt-strip-inner {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The card's own width decides its layout (a banner when wide), not the viewport's. */
  .prompt-card-slot {
    container: prompt / inline-size;
    min-width: 0;
  }
  @media (min-width: 48rem) {
    :global(.stage:not([data-column])) .prompt-strip-inner {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 1rem;
    }
    :global(.stage:not([data-column])) .prompt-card-slot {
      flex: 1 1 34rem;
      max-width: 72rem;
    }
    :global(.stage:not([data-column])) .prompt-strip-inner > :global(.facilitator-card) {
      flex: 0 1 22rem;
      max-width: 26rem;
    }
  }
  /* Pinned at the board's left (Stage, 80rem up): the facilitator's card stacks under the
     prompt card in the same column. */
  @media (min-width: 80rem) {
    :global(.stage:not([data-column])) .prompt-strip-inner {
      flex-direction: column;
      flex-wrap: nowrap;
    }
    :global(.stage:not([data-column])) .prompt-card-slot,
    :global(.stage:not([data-column])) .prompt-strip-inner > :global(.facilitator-card) {
      flex: none;
      max-width: none;
      width: 100%;
    }
  }

  /* The surface fills what the board has left under the prompt card, so a surface's composer
     sits in view at the board's lower edge; on a short screen it keeps a usable floor and the
     board scrolls instead of the surface collapsing. */
  .surface-fill {
    height: max(calc(100cqh - var(--stage-prompt-h, 0px)), min(22rem, 100cqh));
  }
  /* In the column view the surface reads as a list under the prompt card, so the floor is low:
     the surface's composer (its sticky dock) stays in view under a tall prompt card. */
  :global(.stage[data-column]) .surface-fill {
    height: max(calc(100cqh - var(--stage-prompt-h, 0px)), min(12rem, 100cqh));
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
