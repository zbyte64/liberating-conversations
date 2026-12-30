<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';
  import type { Clock, SequencedEvent, SessionState } from '@libcon/engine';
  import { isCustomStructureId, type LsString, type StructureDefinition } from '@libcon/structures';
  import { SvelteMap } from 'svelte/reactivity';

  import { isNextStepStep } from '#lib/surfaces/boards';
  import DueForReview from '#lib/surfaces/DueForReview.svelte';
  import OpenCommitments from '#lib/surfaces/OpenCommitments.svelte';
  import SideBoards from '#lib/surfaces/SideBoards.svelte';
  import ActivityLog from '#lib/ActivityLog.svelte';
  import { useRoomControls } from '#lib/room-controls';
  import SessionExport from '#lib/SessionExport.svelte';
  import Sheet from '#lib/ui/Sheet.svelte';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';
  import ViewSheet from '#lib/ui/ViewSheet.svelte';
  import AgentDesk, { type AgentPeer, type AgentThreadEntry } from '#lib/room/AgentDesk.svelte';
  import Chat from '#lib/room/Chat.svelte';
  import ConsolePanel from '#lib/room/ConsolePanel.svelte';
  import Door from '#lib/room/Door.svelte';
  import GuestLinks from '#lib/room/GuestLinks.svelte';
  import IdentityKeys from '#lib/room/IdentityKeys.svelte';
  import PersonalLinks from '#lib/room/PersonalLinks.svelte';

  import type { KnockEntry, RoomEnvironment, RoomState } from './environment.js';
  import CataloguePanel from '#lib/room/CataloguePanel.svelte';
  import InviteSection from './InviteSection.svelte';
  import PreStart from './PreStart.svelte';
  import { canCopyKnockLink } from './room-chrome.js';
  import type { SheetState, StageSheet } from './sheets.svelte';
  import type { StageModel } from './stage-model.js';

  interface Props {
    readonly view: FlowView | null;
    readonly room: RoomState;
    readonly stage: StageModel;
    readonly sheets: SheetState;
    readonly clock: Clock;
    readonly environment: RoomEnvironment;
    readonly ownPeerId: string;
    readonly sessionState: SessionState | null;
    readonly exportEvents: () => readonly SequencedEvent[];
    readonly removed: boolean;
    readonly doorShut: boolean;
    readonly agentPeers: readonly AgentPeer[];
    readonly agentKnocks: readonly KnockEntry[];
    readonly agentThreads: Readonly<Record<string, readonly AgentThreadEntry[]>>;
    readonly engineKnock: (
      peerId: string,
    ) => { readonly agent: boolean; readonly requested: readonly string[] } | undefined;
    readonly removalNotice?: (knock: KnockEntry) => string | null;
    readonly runSheetString: LsString | null;
    readonly runSheetStructures: readonly {
      readonly entry: LsString['steps'][number];
      readonly structure: StructureDefinition;
    }[];
    readonly identity: Snippet<[boolean]>;
    readonly onPrintRunSheet?: () => void;
  }

  let {
    view,
    room,
    stage,
    sheets,
    clock,
    environment,
    ownPeerId,
    sessionState,
    exportEvents,
    removed,
    doorShut,
    agentPeers,
    agentKnocks,
    agentThreads,
    engineKnock,
    removalNotice = () => null,
    runSheetString,
    runSheetStructures,
    identity,
    onPrintRunSheet,
  }: Props = $props();

  const controls = useRoomControls();

  const CHAT_PAUSED =
    'Chat is paused while the room reconnects to its host; lines would not reach everyone.';
  const LOBBY_PAUSED = 'Nobody can be let in while the room reconnects to its host.';

  let draft = $state('');

  const { flags } = $derived(stage);
  const canAdmit = $derived(flags.canAdmit);
  const running = $derived(flags.running);
  const preStart = $derived(flags.preStart);
  const sessionStage = $derived(flags.sessionStage);
  const showConsole = $derived(flags.showConsole);

  /** Peer id to name for the chat: the flow roster, then the room roster for anyone it lacks. */
  const chatNames = $derived.by(() => {
    const names = new SvelteMap<string, string>();
    for (const member of room.roster) names.set(member.peerId, member.name);
    for (const member of view?.roster ?? []) names.set(member.peer, member.name);
    return names;
  });

  function openChange(sheet: StageSheet, next: boolean): void {
    if (next) sheets.show(sheet);
    else sheets.close(sheet);
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft;
    draft = '';
    await controls.sendChat(text);
  }
</script>

{#if view && flags.hasBoards}
  <Sheet
    open={sheets.open === 'boards'}
    onOpenChange={(next) => openChange('boards', next)}
    id="sheet-boards"
    title="Side boards"
    testid="sheet-boards"
    wide
  >
    <DueForReview reviews={view.dueForReview} />
    <OpenCommitments
      commitments={view.openCommitments}
      {ownPeerId}
      canFacilitate={view.canFacilitate}
    />
    <SideBoards
      boards={view.boards}
      structureId={view.structureId}
      {ownPeerId}
      roster={view.roster}
      openFirst={isNextStepStep(view)}
      canFacilitate={view.canFacilitate}
    />
  </Sheet>
{/if}

<Sheet
  open={sheets.open === 'chat'}
  onOpenChange={(next) => openChange('chat', next)}
  id="sheet-chat"
  title="Chat"
  testid="sheet-chat"
>
  <Chat
    messages={room.messages}
    ownPeerId={room.ownPeerId}
    ownName={room.name}
    names={chatNames}
    bind:draft
    enabled={flags.admitted && !removed}
    paused={doorShut ? CHAT_PAUSED : null}
    onSend={send}
  />
</Sheet>

<Sheet
  open={sheets.open === 'agent'}
  onOpenChange={(next) => openChange('agent', next)}
  id="sheet-agent"
  title="AI agent"
  testid="sheet-agent"
>
  <AgentDesk
    origin={environment.origin}
    invite={environment.inviteUrl}
    started={flags.started}
    canFacilitate={view?.canFacilitate === true}
    agents={agentPeers}
    threads={agentThreads}
    knocks={agentKnocks}
    {engineKnock}
    paused={doorShut ? LOBBY_PAUSED : null}
  />
</Sheet>

<Sheet
  open={sheets.open === 'lobby'}
  onOpenChange={(next) => openChange('lobby', next)}
  id="sheet-lobby"
  title="Lobby"
  testid="sheet-lobby"
>
  <div class="flex flex-col gap-6">
    <InviteSection
      inviteUrl={environment.inviteUrl}
      knockUrl={controls.knockUrl}
      canAdmit={canCopyKnockLink(view)}
    />
    <CataloguePanel
      snapshot={controls.catalogue}
      siteKey={environment.turnstileSiteKey}
      onToken={(token) => controls.setCatalogueToken(token)}
    />
    <Door
      knocks={stage.doorKnocks}
      {engineKnock}
      {removalNotice}
      paused={doorShut ? LOBBY_PAUSED : null}
      notice={controls.lobbyNotice || null}
      started={flags.started}
    />
  </div>
</Sheet>

<Sheet
  open={sheets.open === 'you'}
  onOpenChange={(next) => openChange('you', next)}
  id="sheet-you"
  title="You"
  testid="sheet-you"
>
  <div class="flex flex-col gap-6 text-sm">
    {@render identity(false)}
    <IdentityKeys groupId={environment.roomId} />
    <section class="flex flex-col gap-1.5" aria-labelledby="you-room-heading">
      <h3 id="you-room-heading" class="label-caps opacity-75">Room</h3>
      <p class="flex min-w-0 items-baseline gap-2">
        <code data-testid="you-room-id">{environment.roomId}</code>
      </p>
    </section>
    <CataloguePanel
      snapshot={controls.catalogue}
      siteKey={environment.turnstileSiteKey}
      onToken={(token) => controls.setCatalogueToken(token)}
    />
    <section class="flex flex-col gap-2" aria-labelledby="you-theme-heading">
      <h3 id="you-theme-heading" class="label-caps opacity-75">Theme</h3>
      <ThemeSwitch storage={environment.localStorage} />
    </section>
    {#if agentPeers.some((agent) => agent.removed !== true) && !showConsole}
      <section class="flex flex-col gap-2 md:hidden" aria-labelledby="you-agent-heading">
        <h3 id="you-agent-heading" class="label-caps opacity-75">AI agent</h3>
        <button
          type="button"
          class="btn btn-outline btn-sm self-start"
          data-testid="you-agent"
          onclick={() => sheets.show('agent')}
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
          onclick={() => sheets.show('lobby')}
        >
          Open the Lobby
        </button>
      </section>
    {/if}
  </div>
</Sheet>

{#if showConsole && view}
  <Sheet
    open={sheets.open === 'console'}
    onOpenChange={(next) => openChange('console', next)}
    id="facilitator-panel"
    title="Controls"
    testid="facilitator-panel"
    wide
  >
    {#if canAdmit && environment.roomKey !== null && environment.roomKey !== ''}
      <div class="mb-8 flex flex-col gap-6">
        <PersonalLinks
          links={controls.personalLinks}
          onInvite={(name, secret) => controls.inviteMember(name, secret)}
        />
        <GuestLinks
          artifacts={stage.guestArtifacts}
          answerStepId={stage.guestAnswerStepId}
          readBackOptions={stage.guestReadBackOptions}
          links={controls.guestLinks}
          onInvite={(name, artifactId, readBack) =>
            controls.inviteGuest(name, artifactId, readBack)}
        />
      </div>
    {/if}
    <ConsolePanel
      {view}
      {ownPeerId}
      onOpenAgent={() => sheets.show('agent')}
      agentUnread={stage.unreadAgentReplies}
      onOpenLobby={canAdmit && flags.started ? () => sheets.show('lobby') : undefined}
      lobbyKnocks={stage.doorKnocks.length}
    />
  </Sheet>
{/if}

<Sheet
  open={sheets.open === 'history'}
  onOpenChange={(next) => openChange('history', next)}
  id="sheet-history"
  title="History"
  testid="sheet-history"
>
  <div class="flex flex-col gap-7 text-sm">
    {#if view && (view.started || view.summary || view.stopped)}
      <section class="flex flex-col gap-2" aria-labelledby="history-steps-heading">
        <h3 id="history-steps-heading" class="label-caps opacity-75">This session</h3>
        <ol class="flex flex-col gap-1.5">
          {#each view.structureSteps as step, index (step.id)}
            {@const done = view.summary !== null || index < view.stepIndex}
            {@const now = view.started && index === view.stepIndex}
            <li class="flex items-center gap-2">
              <span
                class="size-2.5 shrink-0 rounded-full border border-base-content"
                class:bg-base-content={done}
                class:bg-accent={now}
                class:border-accent={now}
                aria-hidden="true"
              ></span>
              <span class:font-semibold={now} class={!done && !now ? 'text-base-content/70' : ''}>
                {step.title}
              </span>
              {#if now}<span class="sr-only">(now)</span>{/if}
            </li>
          {/each}
        </ol>
        <p class="text-xs opacity-75">
          {view.structureTitle}, structure {view.structureIndex + 1} of {view.structureCount}.
        </p>
      </section>
    {/if}

    {#if view && view.activity.length > 0}
      <ActivityLog entries={view.activity} />
    {/if}

    {#if view && sessionState && flags.exportAvailable && !flags.exportInBoard}
      <SessionExport
        {sessionState}
        events={exportEvents}
        viewer={ownPeerId}
        {clock}
        roomId={environment.roomId}
        historyOn={controls.restoreOn}
        savingAllowed={!view.localSavingDisabled}
        status={controls.exportStatus}
        onSaveHistory={() => void controls.saveHistory()}
        onKeepCopy={(on) => controls.setKeepCopy(on)}
      />
    {/if}

    <section class="flex flex-col gap-3" aria-labelledby="history-device-heading">
      <h3 id="history-device-heading" class="label-caps opacity-75">On this device</h3>
      <label class="flex items-start gap-3">
        <input
          type="checkbox"
          class="checkbox checkbox-sm mt-0.5"
          data-testid="restore-toggle"
          checked={controls.restoreOn}
          onchange={(event) => controls.setKeepCopy(event.currentTarget.checked)}
        />
        <span>
          Keep a copy of this session on this device, so you can reopen it and save it to history
        </span>
      </label>
      {#if controls.restoreOn}
        <p class="text-xs opacity-75" data-testid="keep-copy-on">
          A copy of this session is kept on this device.
        </p>
      {/if}
      {#if view?.canHost}
        <label class="flex items-start gap-3">
          <input
            type="checkbox"
            class="checkbox checkbox-sm mt-0.5"
            data-testid="saving-consent"
            checked={!view.localSavingDisabled}
            onchange={(event) => controls.setSavingAllowed(event.currentTarget.checked)}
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
          {#if room.relaySockets}
            <p data-testid="relay-info">Relay sockets in the room: {room.relaySockets}</p>
          {/if}
          <p>Signaling: <code data-testid="signaling-url">{environment.signalingUrl}</code></p>
        </div>
      </details>
    </section>
  </div>
</Sheet>

<Sheet
  open={sheets.open === 'view'}
  onOpenChange={(next) => openChange('view', next)}
  id="sheet-view"
  title="View"
  testid="sheet-view"
>
  <ViewSheet open={sheets.open === 'view'} storage={environment.localStorage} />
</Sheet>

<Sheet
  open={sheets.open === 'instructions'}
  onOpenChange={(next) => openChange('instructions', next)}
  id="sheet-instructions"
  title="Instructions"
  testid="sheet-instructions"
  wide={!running}
>
  <div class="flex flex-col gap-6 leading-relaxed">
    {#if running && view}
      <section class="flex flex-col gap-2">
        <h3 class="font-display text-3xl">{view.stepTitle}</h3>
        {#if stage.askerLine !== ''}
          <p class="label-caps opacity-75" data-testid="instructions-asker">{stage.askerLine}</p>
        {/if}
        {#if view.question}
          <p class="text-base font-semibold" data-testid="instructions-question">
            {view.question}
          </p>
        {/if}
        {#if view.prompt}
          <p class="text-base" data-testid="instructions-prompt">{view.prompt}</p>
        {/if}
        {#if view.canFacilitate && (stage.facilitatorSay || stage.facilitatorNote)}
          <div class="flex flex-col gap-2 rounded-box bg-base-100 p-3 text-sm">
            {#if stage.facilitatorSay}
              <blockquote class="font-bold italic" data-testid="instructions-say">
                <span class="sr-only">Say: </span>“{stage.facilitatorSay}”
              </blockquote>
            {/if}
            {#if stage.facilitatorNote}
              <p data-testid="instructions-note">
                <span class="font-semibold">For the facilitator:</span>
                {stage.facilitatorNote}
              </p>
            {/if}
          </div>
        {/if}
      </section>
    {:else if room.isHost}
      <p>
        Build the string on the board, let people in from the lobby, then start the session.
        Everyone sees one step at a time; you move the room on with Next step.
      </p>
      {#if preStart && view}
        <PreStart
          mode="run-sheet"
          {view}
          {room}
          {environment}
          {runSheetString}
          {runSheetStructures}
          onPrintRunSheet={() => onPrintRunSheet?.()}
        />
      {/if}
    {:else}
      <p>
        The host builds the string and starts the session. The steps appear here when it starts.
      </p>
    {/if}

    {#if stage.structure}
      <section class="flex flex-col gap-2 text-sm" data-testid="instructions-structure">
        <p class="label-caps flex items-center gap-2 opacity-75">
          {stage.structure.title}
          {#if isCustomStructureId(stage.structure.id)}
            <span class="badge badge-outline badge-sm" data-testid="custom-structure">
              Custom
            </span>
          {/if}
        </p>
        <p>{stage.structure.summary}</p>
        {#if stage.structure.attribution}
          <p class="opacity-75">
            By {stage.structure.attribution.authors}.
            {#if stage.structure.attribution.url}
              <a
                class="link font-semibold"
                href={stage.structure.attribution.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Read the original<span class="sr-only"> (opens in a new tab)</span>
              </a>
            {/if}
            {#if stage.structure.attribution.note}
              <span class="block">{stage.structure.attribution.note}</span>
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
