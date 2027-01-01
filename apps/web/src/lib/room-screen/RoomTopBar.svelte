<script lang="ts">
  import type { DegradationView, FlowView, OwnerAwayView } from '@libcon/agent-peer';

  import ProgressLine from '#lib/room/ProgressLine.svelte';
  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { useRoomActions } from '#lib/room-actions';
  import { useRoomControls } from '#lib/room-controls';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';

  import type { RoomEnvironment, RoomState } from './environment.js';
  import { ownerAwayText } from './labels.js';
  import RoomIdentity from './RoomIdentity.svelte';
  import type { SheetState } from './sheets.svelte';
  import type { StageModel } from './stage-model.js';
  import type { RoomRoles } from './types.js';
  import { restoredStepTitle, timerActionsOf } from './room-chrome.js';

  /**
   * The top of the stage: the progress line (or the room's own header before the session
   * starts), the polite status line, the host-away and degraded banners, and the connection
   * notices. The host's leaving banner floats over the board without moving cards.
   */
  interface Props {
    readonly view: FlowView | null;
    readonly room: RoomState;
    readonly stage: StageModel;
    readonly environment: RoomEnvironment;
    readonly roles: RoomRoles | null;
    readonly ownerAway: OwnerAwayView | null;
    readonly degradation: DegradationView | null;
    readonly statusNote: string;
    readonly measuredAt: number;
    readonly sheets: SheetState;
    readonly ownPeerId: string;
    readonly hostIsAgent: boolean;
    readonly roleTitle: string;
  }

  let {
    view,
    room,
    stage,
    environment,
    roles,
    ownerAway,
    degradation,
    statusNote,
    measuredAt,
    sheets,
    ownPeerId,
    hostIsAgent,
    roleTitle,
  }: Props = $props();

  const actions = useRoomActions();
  const controls = useRoomControls();
  const timerActions = timerActionsOf(actions);
</script>

{#snippet identityChip()}
  {#if room.phase === 'admitted'}
    {@const own = ownPeerId || room.ownPeerId || ''}
    <button
      type="button"
      class="flex min-w-0 max-w-[7rem] md:max-w-[16rem] shrink items-center gap-1.5 rounded-full border border-base-content/25 py-1 pr-2.5 pl-1.5 text-sm font-semibold text-base-content"
      aria-label="You: {room.name}. Your details and theme"
      aria-haspopup="dialog"
      aria-expanded={sheets.open === 'you'}
      aria-controls="sheet-you"
      data-testid="identity-chip"
      onclick={() => sheets.toggle('you')}
    >
      <span
        class="size-3 shrink-0 rounded-full"
        style:background-color={NOTE_COLORS[colorIndexOf(own, view?.roster)] ?? NOTE_COLORS[0]}
        data-ink-owner={own}
        aria-hidden="true"
      ></span>
      <span class="truncate" data-testid="own-name">{room.name}</span>
    </button>
  {/if}
{/snippet}

{#if room.phase === 'admitted' && room.ownPeerId}
  <code hidden data-testid="own-peer-id">{room.ownPeerId}</code>
{/if}
{#if stage.flags.sessionStage && view}
  <ProgressLine
    {view}
    timeLeft={stage.timer.liveTimeLeft}
    liveMs={stage.timer.liveMs}
    timeUp={stage.timer.timeUp}
    timeTestId={stage.flags.showConsole ? 'time-left' : 'my-time-left'}
    structureTitles={stage.structureTitles}
    structureIds={stage.structureIds}
    actions={stage.flags.showConsole ? timerActions : undefined}
    identity={identityChip}
    roomId={environment.roomId}
    storage={environment.sessionStorage}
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
    <ThemeSwitch storage={environment.localStorage} />
  </div>
  {#if room.phase === 'admitted'}
    <div class="mt-1 text-sm">
      <RoomIdentity {room} {roles} {roleTitle} {hostIsAgent} withOwnName />
    </div>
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
    view?.roster.find((member) => member.peer === view?.roomHost)?.name ?? roles?.hostName}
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
{#if !room.isHost && controls.restoreOn && controls.restored !== null}
  <p class="mt-1 text-sm opacity-75" data-testid="restored-session">
    This device still has the session you last saw: {restoredStepTitle(controls.restored)}
  </p>
{/if}
