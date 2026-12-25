<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import {
    isCustomStructureId,
    type Ledger,
    type LsString,
    type StructureDefinition,
  } from '@libcon/structures';
  import { ChevronRight } from '@lucide/svelte';

  import { cadenceEveryPhrase } from '#lib/cadence';
  import LsBuilder from '#lib/LsBuilder.svelte';
  import StructureCard from '#lib/StructureCard.svelte';
  import Door from '#lib/room/Door.svelte';
  import PersonalLinks from '#lib/room/PersonalLinks.svelte';
  import Proposals from '#lib/room/Proposals.svelte';
  import Roster from '#lib/room/Roster.svelte';

  import { draftStringOf } from './draft.js';
  import type { KnockEntry, RoomEnvironment, RoomState } from './environment.js';
  import InviteSection from './InviteSection.svelte';
  import type { AdoptedDraft, PersonalLink } from './types.js';

  /**
   * The room before its first structure starts: the setup panel (start, ledger import, invite
   * links, personal links, agent desk, door and roster), the proposals and builder beneath it,
   * the run sheet in the Instructions sheet, and the off-screen print copy of that run sheet.
   */
  interface Props {
    readonly view: FlowView;
    readonly room: RoomState;
    readonly environment: RoomEnvironment;
    readonly mode: 'panel' | 'setup' | 'run-sheet' | 'print';
    readonly wide?: boolean;
    readonly ownPeerId?: string;
    readonly canAdmit?: boolean;
    readonly doorKnocks?: readonly KnockEntry[];
    readonly engineKnock?: (
      peerId: string,
    ) => { readonly agent: boolean; readonly requested: readonly string[] } | undefined;
    readonly doorShut?: boolean;
    readonly lobbyNotice?: string;
    readonly started?: boolean;
    readonly builderReady?: boolean;
    readonly adoptedDraft?: AdoptedDraft | null;
    readonly personalLinks?: readonly PersonalLink[];
    readonly inviteUrl?: string;
    readonly runSheetString?: LsString | null;
    readonly runSheetStructures?: readonly {
      readonly entry: LsString['steps'][number];
      readonly structure: StructureDefinition;
    }[];
    readonly ledgerSeed?: Ledger | null;
    readonly ledgerImportSummary?: string;
    readonly ledgerImportError?: string;
    readonly onChooseLedger?: (event: Event) => void;
    readonly onStart?: (seed?: Ledger) => void;
    readonly onAdmit?: (peerId: string, capabilities?: readonly string[]) => void;
    readonly onDeny?: (peerId: string) => void;
    readonly onInviteMember?: (name: string, secret: string) => void;
    readonly onDecideProposal?: (
      decision: 'acceptProposal' | 'rejectProposal',
      proposalId: string,
    ) => void;
    readonly onOpenAgent?: () => void;
    readonly onPrintRunSheet?: () => void;
  }

  let {
    view,
    room,
    environment,
    mode,
    wide = true,
    ownPeerId = '',
    canAdmit = false,
    doorKnocks = [],
    engineKnock = () => undefined,
    doorShut = false,
    lobbyNotice = '',
    started = false,
    builderReady = true,
    adoptedDraft = null,
    personalLinks = [],
    inviteUrl = environment.inviteUrl,
    runSheetString = null,
    runSheetStructures = [],
    ledgerSeed = null,
    ledgerImportSummary = '',
    ledgerImportError = '',
    onChooseLedger,
    onStart,
    onAdmit,
    onDeny,
    onInviteMember,
    onDecideProposal,
    onOpenAgent,
    onPrintRunSheet,
  }: Props = $props();

  const currentDraft = $derived(draftStringOf(environment.localStorage, environment.roomId));

  const LOBBY_PAUSED = 'Nobody can be let in while the room reconnects to its host.';
</script>

{#snippet panel()}
  <div class="flex flex-col gap-6 px-4 pt-4 pb-5 md:px-7 md:pt-6 md:pb-7">
    <div class="flex flex-col gap-2">
      <h1 class="font-display text-[2rem]">
        {room.isHost ? 'Set up the room' : 'You are in'}
      </h1>
      <p class="text-base leading-snug opacity-80" data-testid="flow-not-started">
        The session has not started yet.
      </p>
    </div>

    {#if view.canFacilitate}
      <button
        type="button"
        class="btn btn-primary btn-lg w-full"
        data-testid="start-session"
        onclick={() => onStart?.(ledgerSeed ?? undefined)}
      >
        Start the session
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    {/if}

    {#if view.canFacilitate}
      <section class="flex flex-col gap-2" data-testid="ledger-import-section">
        <label class="flex flex-col gap-1.5">
          <span class="label-caps opacity-75">Bring in a ledger</span>
          <input
            type="file"
            accept="application/json,.json"
            class="file-input file-input-sm"
            data-testid="ledger-import"
            onchange={(event) => onChooseLedger?.(event)}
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

    {#if room.isHost}
      <InviteSection {inviteUrl} />
    {/if}

    {#if canAdmit && environment.roomKey !== null && environment.roomKey !== ''}
      <PersonalLinks
        links={personalLinks}
        onInvite={(name, secret) => onInviteMember?.(name, secret)}
      />
    {/if}

    {#if view.canFacilitate}
      <section class="flex flex-col gap-2" aria-labelledby="prestart-agent-heading">
        <h2 id="prestart-agent-heading" class="label-caps opacity-75">AI agent</h2>
        <p class="text-sm opacity-75">An agent can help design the string before you start.</p>
        <button
          type="button"
          class="btn btn-outline btn-sm self-start"
          data-testid="open-agent-sheet"
          onclick={() => onOpenAgent?.()}
        >
          Add an AI agent
        </button>
      </section>
    {/if}

    {#if canAdmit}
      <Door
        knocks={doorKnocks}
        {engineKnock}
        onAdmit={(peerId, capabilities) => onAdmit?.(peerId, capabilities)}
        onDeny={(peerId) => onDeny?.(peerId)}
        paused={doorShut ? LOBBY_PAUSED : null}
        notice={lobbyNotice || null}
        {started}
      />
      <Roster roster={view.roster} canHost={view.canHost} {ownPeerId} />
    {:else}
      <section class="flex flex-col gap-2" aria-labelledby="here-heading">
        <h2 id="here-heading" class="label-caps opacity-75">Here so far</h2>
        <ul class="flex flex-wrap gap-1.5">
          {#each view.roster as member (member.peer)}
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
{/snippet}

{#if mode === 'panel'}
  {@render panel()}
{:else if mode === 'setup'}
  <div class="flex min-h-full flex-col gap-6 p-3 md:p-5">
    {#if !wide}
      {@render panel()}
    {/if}
    {#if view.proposals.length > 0}
      <Proposals
        proposals={view.proposals}
        current={currentDraft}
        canDecide={view.capabilities.includes('design')}
        onDecide={(decision, proposalId) => onDecideProposal?.(decision, proposalId)}
      />
    {/if}
    {#if room.isHost && builderReady}
      <LsBuilder
        storage={environment.localStorage}
        roomId={environment.roomId}
        adopt={adoptedDraft}
      />
    {:else if !room.isHost}
      <div class="flex flex-1 flex-col justify-end gap-3 px-1 pb-4 md:px-3 md:pb-8">
        <span class="loading loading-dots loading-lg" aria-hidden="true"></span>
        <p class="font-display text-[clamp(2.25rem,6vw,4.5rem)]">
          The host is getting the session ready
        </p>
        <p class="max-w-[50ch] text-lg opacity-80">
          The first step appears here when it starts. Keep your video call open beside this window.
        </p>
      </div>
    {/if}
  </div>
{:else if mode === 'run-sheet'}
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
          onclick={() => onPrintRunSheet?.()}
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
{:else if mode === 'print' && runSheetString && runSheetStructures.length > 0}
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
