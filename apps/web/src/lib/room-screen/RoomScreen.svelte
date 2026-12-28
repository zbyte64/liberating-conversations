<script lang="ts">
  import type { AgentPeer } from '#lib/room/AgentDesk.svelte';
  import { setRoomActions } from '#lib/room-actions';
  import { setRoomControls } from '#lib/room-controls';
  import Stage from '#lib/ui/Stage.svelte';
  import { UndoStack, setUndoContext } from '#lib/ui/undo.svelte';

  import DoorScreens from './DoorScreens.svelte';
  import { ownRoleTitle } from './labels.js';
  import { LedgerImport } from './ledger-import.svelte.js';
  import PreStart from './PreStart.svelte';
  import {
    useMediaQuery,
    usePatienceFlag,
    useRoomInk,
    useRoomStatus,
    useTimedFlag,
  } from './room-effects.svelte.js';
  import { RunSheet } from './run-sheet.svelte.js';
  import RoomBoard from './RoomBoard.svelte';
  import RoomComposerDock from './RoomComposerDock.svelte';
  import RoomConsolePill from './RoomConsolePill.svelte';
  import RoomIdentity from './RoomIdentity.svelte';
  import RoomOverlay from './RoomOverlay.svelte';
  import RoomRail from './RoomRail.svelte';
  import RoomToasts from './RoomToasts.svelte';
  import RoomTopBar from './RoomTopBar.svelte';
  import {
    agentKnocksOf,
    agentPeersOf,
    agentReplyTotal,
    hasActiveAgent,
    hostIsAgentOf,
    knockRemovalNoteOf,
    mirroredKnocksOf,
    nextKnownAgents,
  } from './room-chrome.js';
  import { SheetState } from './sheets.svelte';
  import { stageModel } from './stage-model.js';
  import type { RoomScreenProps } from './types.js';

  let {
    view,
    room,
    actions,
    controls,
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
    isHost = undefined,
    name = undefined,
    nameMissing = false,
    agentKnock = { agent: false, model: '', operator: '' },
    modelMissing = false,
    inviteArrival = false,
    agentThreads = {},
  }: RoomScreenProps = $props();

  // Everything a board or panel does goes through one context, set once at init from the
  // `actions` and `controls` props: their closures read the reactive state when called.
  // svelte-ignore state_referenced_locally
  setRoomActions(actions);
  // svelte-ignore state_referenced_locally
  setRoomControls(controls);

  /** One undo stack for the room; a step's actions are undone only within that step. */
  const undo = new UndoStack();
  setUndoContext(undo);

  /** The open overlay sheet, shared by the rail and the sheets. */
  const sheets = new SheetState();

  /** When that view was measured, and the local clock the chrome renders countdowns with. */
  // svelte-ignore state_referenced_locally
  let measuredAt = $state(clock.now());
  // svelte-ignore state_referenced_locally
  let clockNow = $state(clock.now());

  /** Wide enough for the pre-start panel to sit at the foot of the board (desktop layout). */
  const wideMedia = useMediaQuery('(min-width: 48rem)');
  const wide = $derived(wideMedia.current);

  /** Local UI state the screen owns: chat unread counters, agent memory, the name field. */
  let seenMessages = $state(0);
  let seenAgentReplies = $state(0);
  let knownAgents = $state<Record<string, AgentPeer>>({});
  let undoStep = '';
  /** A ledger file the facilitator chose to bring into the coming run, and its one-line summary. */
  const ledger = new LedgerImport();
  /** The pre-start run sheet's saved string, structures and print bump. */
  const runSheet = new RunSheet();

  const ANNOUNCEMENT_MS = 6000;
  const LOBBY_PATIENCE_MS = 25_000;

  /** This browser's peer id in the flow (the room's own after admission). */
  const ownPeerId = $derived(actions.ownPeerId || room.ownPeerId);
  const doorName = $derived(name ?? room.name);
  const doorIsHost = $derived(isHost ?? room.isHost);
  const hostIsAgent = $derived(hostIsAgentOf(roles));
  const roleTitle = $derived(ownRoleTitle({ ownPeerId, view }));

  /** Mirrored knocks the engine lobby carries while this browser does not run the door. */
  const mirroredKnocks = $derived(mirroredKnocksOf(sessionState));

  /** The engine's knock detail for a waiting peer: whether it is an agent and what it asks. */
  const engineKnock = $derived((peerId: string) =>
    sessionState?.lobby.find((entry) => entry.peer === peerId),
  );

  /** A past removal's review date beside a knock from that seat (ADR 0065 §4). */
  const removalNotice = $derived((knock: { readonly resume?: string }) =>
    knockRemovalNoteOf(sessionState?.removals, knock, clockNow),
  );

  /** Every agent reply in the open threads, as the rail's amber count's total. */
  const agentReplyCount = $derived(agentReplyTotal(agentThreads));

  /** Agents this browser has seen, kept after the room removes one so its thread stays readable. */
  $effect(() => {
    const roster = view?.roster ?? [];
    if (!view) return;
    const { next, changed } = nextKnownAgents(knownAgents, roster, ownPeerId);
    if (changed) knownAgents = next;
  });

  /** Admitted agents other than this peer, one entry per display name (the latest socket wins). */
  const agentPeers = $derived(agentPeersOf(knownAgents));
  const hasAgents = $derived(hasActiveAgent(knownAgents));

  const stage = $derived(
    stageModel({
      view,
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
    agentKnocksOf(stage.doorKnocks, (peerId) => engineKnock(peerId)?.agent === true),
  );

  const running = $derived(stage.flags.running);
  /**
   * The generic step composer (DESIGN.md The Dock Rule): below 48rem it docks in the stage's
   * row under the board; from 48rem up it sits in flow in the poster, after the cards it adds
   * to. One instance at a time, so its test ids stay unique.
   */
  const composerShown = $derived(!removed && !displaced && running && stage.flags.showComposer);
  const preStart = $derived(stage.flags.preStart);

  /** The room's polite status line: the step on screen, a person at the door. */
  const status = useRoomStatus({
    view: () => view,
    running: () => running,
    promptKey: () => stage.promptKey,
    canAdmit: () => stage.flags.canAdmit,
    doorKnocks: () => stage.doorKnocks,
  });

  /** The transient notices: the newest decision, lobby patience and a claimed rejoin. */
  const announcement = useTimedFlag(() => stage.announcementText !== '', ANNOUNCEMENT_MS, false);
  const lobbyPatience = usePatienceFlag(() => room.phase === 'lobby', LOBBY_PATIENCE_MS);
  const rejoinToast = useTimedFlag(() => rejoinClaimed, ANNOUNCEMENT_MS);

  /**
   * The countdown as this browser should show it now. Events rebuild `view` when the timer
   * starts, pauses or is extended; between them the screen advances the local clock itself.
   */
  $effect(() => {
    const active =
      view?.timerRunning === true ||
      (view?.turn?.remainingMs ?? null) !== null ||
      (view?.timeBox ?? null) !== null;
    if (!active) return;
    const timer = setInterval(() => {
      const now = clock.now();
      if (Math.floor(now / 1000) !== Math.floor(clockNow / 1000)) clockNow = now;
    }, 250);
    return () => clearInterval(timer);
  });

  /** A new view restarts the local clock the chrome renders countdowns with. */
  $effect(() => {
    void view;
    measuredAt = clock.now();
    clockNow = clock.now();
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
    const step = `${view?.stepId ?? ''}:${view?.cohort?.myNode ?? ''}`;
    if (step === undoStep) return;
    undoStep = step;
    undo.clear();
  });

  /** Bumped before printing so the hidden run sheet re-reads the saved draft. */
  const runSheetString = $derived(
    runSheet.stringFor({
      sheet: sheets.open,
      preStart: stage.flags.preStart,
      running: stage.flags.running,
      isHost: room.isHost,
      storage: environment.localStorage,
      roomId: environment.roomId,
    }),
  );
  const runSheetStructures = $derived(runSheet.structuresFor(runSheetString));

  function printRunSheetHandler(): void {
    void runSheet.print();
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

  function openAgentSheet(): void {
    sheets.show('agent');
  }

  /** The ink picker follows the RoomActions context (the flow session, or a preview's sink). */
  useRoomInk({
    actions: () => actions,
    environment: () => environment,
    ownPeerId: () => ownPeerId,
    view: () => view,
  });
</script>

<svelte:head>
  <title>Room {environment.roomId} — Liberating Conversations</title>
</svelte:head>

<svelte:window onkeydown={onUndoKey} />

{#snippet identity(withOwnName = true)}
  <RoomIdentity {room} {roles} {roleTitle} {hostIsAgent} {withOwnName} />
{/snippet}

{#snippet topNode()}
  <RoomTopBar
    {view}
    {room}
    {stage}
    {environment}
    {roles}
    {ownerAway}
    {degradation}
    statusNote={status.statusNote}
    {measuredAt}
    {sheets}
    {ownPeerId}
    {hostIsAgent}
    {roleTitle}
  />
{/snippet}

{#snippet toastNode()}
  <RoomToasts
    rejoinToast={rejoinToast.shown}
    announcementShown={announcement.shown}
    announcementText={stage.announcementText}
  />
{/snippet}

{#snippet consolePill()}
  {#if view && stage.flags.showConsole}
    <RoomConsolePill {view} {stage} {sheets} />
  {/if}
{/snippet}

{#snippet composerNode()}
  {#if view}
    <RoomComposerDock {view} {ownPeerId} {stage} />
  {/if}
{/snippet}

{#snippet anchorNode()}
  {#if stage.flags.showAnchor}
    {@render preStartNode('panel')}
  {/if}
{/snippet}

{#snippet preStartNode(mode: 'panel' | 'setup' | 'print')}
  {#if view}
    <PreStart
      {mode}
      {view}
      {room}
      {environment}
      {wide}
      {ownPeerId}
      canAdmit={stage.flags.canAdmit}
      doorKnocks={stage.doorKnocks}
      {engineKnock}
      {removalNotice}
      doorShut={degradation !== null}
      started={stage.flags.started}
      inviteUrl={environment.inviteUrl}
      {runSheetString}
      {runSheetStructures}
      ledgerSeed={ledger.seed}
      ledgerImportSummary={ledger.summary}
      ledgerImportError={ledger.error}
      onChooseLedger={(event) => ledger.choose(event)}
      onOpenAgent={openAgentSheet}
      onPrintRunSheet={printRunSheetHandler}
    />
  {/if}
{/snippet}

{#snippet railNode()}
  <RoomRail items={stage.railItems} {sheets} />
{/snippet}

{#snippet overlayNode()}
  <RoomOverlay
    {view}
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
    {agentPeers}
    {agentKnocks}
    {agentThreads}
    {engineKnock}
    {removalNotice}
    {runSheetString}
    {runSheetStructures}
    {identity}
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
  composer={composerShown && !wide ? composerNode : undefined}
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
      {agentKnock}
      {modelMissing}
      {inviteArrival}
      lobbyPatience={lobbyPatience.shown}
      assembly={environment.assembly}
    />
  {:else if preStart}
    {@render preStartNode('setup')}
  {:else if view}
    <RoomBoard
      {view}
      {ownPeerId}
      {stage}
      composer={composerShown && wide ? composerNode : undefined}
      {environment}
      {sheets}
      {sessionState}
      {exportEvents}
      {clock}
    />
  {/if}
</Stage>

{#if preStart && view && room.isHost && runSheetString && runSheetStructures.length > 0}
  {@render preStartNode('print')}
{/if}

<style>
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
