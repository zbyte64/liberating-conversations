<script lang="ts">
  import type { Snippet } from 'svelte';

  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import { build } from '@libcon/engine';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import SummaryScreen from '#lib/SummaryScreen.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { categoryOf } from '#lib/categories';
  import FramePanel from '#lib/room/FramePanel.svelte';
  import ProcessChangePanel from '#lib/room/ProcessChangePanel.svelte';
  import { waitingLine } from '#lib/room/cohort-state';
  import {
    canContribute,
    isWatching,
    seatBound,
    watchedGroups,
    writingAloneText,
  } from '#lib/room/watching';
  import { refusalSentence } from '#lib/room/refusal';
  import PhoneFold from '#lib/ui/PhoneFold.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { isNextStepStep } from '#lib/surfaces/boards';
  import type { BoardCard } from '#lib/surfaces/board';
  import { asCard } from '#lib/surfaces/props';
  import { openSeatsState } from '#lib/surfaces/spotlight';
  import GridBoard from '#lib/surfaces/GridBoard.svelte';
  import NoteBoard from '#lib/surfaces/NoteBoard.svelte';
  import PurposeBanner from '#lib/surfaces/PurposeBanner.svelte';
  import SelectionPanel from '#lib/surfaces/SelectionPanel.svelte';
  import { pinnedRoleOf } from '#lib/surfaces/pinned';
  import SideBoards from '#lib/surfaces/SideBoards.svelte';
  import SpeakingOrderStrip from '#lib/room/SpeakingOrderStrip.svelte';
  import { useRoomActions } from '#lib/room-actions';
  import { composerWriterState } from '#lib/room/composer';
  import {
    activeArtifactOf,
    declaredArtifacts,
    declaredOf,
  } from '#lib/room/step-composer-model.js';
  import EarlierVote from '#lib/artifact-panels/EarlierVote.svelte';
  import VoteControl from '#lib/artifact-panels/VoteControl.svelte';
  import { artifactGroups, inlineAnswerIds, voteStateOf } from '#lib/artifact-panels/helpers';
  import { attachedNoun, attachedWords } from '#lib/room/attached-words';
  import { surfaceFor } from '#lib/surfaces/index';

  const actions = useRoomActions();

  // The board of a running session: what the step collects. The step's name, round and prompt
  // live on the prompt card (`lib/room/PromptCard.svelte`) and the time in the top line; the
  // facilitator's controls live in the console (`lib/room/Console.svelte`). Everything here
  // renders from one `FlowView`.
  //
  // The running step's board is one poster: the page's `head` (the prompt card and the
  // facilitator's card) sits in its frame first, with the surface or generic cards underneath.
  // Live notices (a speaking round, open process changes, a cohort wait, a time box, seats)
  // stay above the poster; idle disclosures (starting a round, asking to change the process)
  // sit below it.
  //
  // A step that declares a `surface` renders the component it names (`surfaces/`) in place of
  // the generic cards; a step that declares none renders the cards its artifacts collect. The
  // writing a generic step asks for (`room/StepComposer.svelte`) sits in the stage's dock on a
  // phone and, from 48rem up, in flow at the foot of the poster's board region (`foot`), after
  // the cards it adds to.

  interface Props {
    readonly view: FlowView;
    /** The countdown to render now, measured by the page between flow events. */
    readonly timeLeft: string;
    /** This browser's own peer id. */
    readonly ownPeerId: string;
    /** True when the running entry's time box is already past, as this browser measures it. */
    readonly timeBoxOverrun?: boolean;
    /** True while the room's side-boards drawer is open: the inline review yields to it. */
    readonly boardsOpen?: boolean;
    /** Current speaker's time left in ms as this browser shows it now (ADR 0052). */
    readonly speakerMs?: number | null;
    /** The running step's poster head: the prompt card and the facilitator's card. */
    readonly head?: Snippet;
    /** The step's writing, at the foot of the poster's board region (from 48rem up). */
    readonly foot?: Snippet | undefined;
  }

  let {
    view,
    timeLeft,
    ownPeerId,
    boardsOpen = false,
    speakerMs = null,
    timeBoxOverrun,
    head,
    foot,
  }: Props = $props();

  const column = $derived(viewPrefs.column);
  const category = $derived(categoryOf(view.structureId));

  /**
   * The poster head's height. Surfaces under it are size containers (a diagram sizes to its
   * cell), so the board part of the poster needs a definite floor: the board's height less the
   * head's, never below a readable minimum (categories.css `.prompt-poster-board`).
   */
  let headHeight = $state(0);
  /**
   * What the step section holds besides the poster (live notices above it, idle disclosures
   * below it) and the gaps between them: the poster leaves them room, so the step fits the
   * board without a scroll whenever the floor allows.
   */
  let restHeight = $state(0);

  function measureHead(element: HTMLElement): () => void {
    const resize = new ResizeObserver(() => {
      headHeight = Math.ceil(element.getBoundingClientRect().height);
    });
    resize.observe(element);
    return () => resize.disconnect();
  }

  function measureRest(section: HTMLElement): () => void {
    const measure = (): void => {
      const items = [...section.children] as HTMLElement[];
      const gap = parseFloat(getComputedStyle(section).rowGap) || 0;
      let rest = 0;
      for (const item of items) {
        if (item.dataset['testid'] === 'step-poster') continue;
        rest += item.getBoundingClientRect().height + gap;
      }
      restHeight = Math.ceil(rest);
    };
    const resize = new ResizeObserver(measure);
    const observeItems = (): void => {
      resize.disconnect();
      for (const item of section.children) {
        if (item instanceof HTMLElement && item.dataset['testid'] !== 'step-poster') {
          resize.observe(item);
        }
      }
      measure();
    };
    const mutations = new MutationObserver(observeItems);
    mutations.observe(section, { childList: true });
    observeItems();
    return () => {
      resize.disconnect();
      mutations.disconnect();
    };
  }
  /** The line a member sees while their cohort node is closed and the next has not opened. */
  const cohortWait = $derived(waitingLine(view.cohort ?? null));

  /** A person watching an assembly reads the step; they have no seat in it. */
  const watching = $derived(isWatching(view));
  /**
   * The purpose-built surface this step declares, when this build can draw it. A surface drawn
   * from a seat (my pair, my card) has nothing to show a watcher: they get the plain board.
   */
  const surface = $derived(
    watching && seatBound(view) ? undefined : surfaceFor(view.surface?.component),
  );

  /** The open-seat panel for any step whose roles are filled by taking a seat. */
  const seatState = $derived.by(() => {
    if (!view.openSeats) return undefined;
    return openSeatsState({
      seats: view.openSeats.seats,
      seated: view.openSeats.seated,
      ownPeerId,
      agent: view.agent,
      canFacilitate: view.canFacilitate,
      agentPeers: view.roster.filter((member) => member.agent).map((member) => member.peer),
      ...(view.openSeats.only !== undefined ? { only: view.openSeats.only } : {}),
      nameOf,
    });
  });

  /** A refusal of a role-scoped write says how to take the seat rather than the generic line. */
  const refusalText = $derived.by(() => {
    if (view.refusal === '') return '';
    const refused = view.refusedCommand;
    const target =
      refused?.artifactId === undefined
        ? undefined
        : view.artifacts.find((artifact) => artifact.artifactId === refused.artifactId);
    return refusalSentence(view.refusal, {
      seatWriter:
        view.openSeats !== undefined &&
        target?.writer === 'role' &&
        !view.roleHolders.includes(ownPeerId),
    });
  });

  /** The Selection Process role and term, leading the board of every step of the structure. */
  const pinnedRole = $derived(pinnedRoleOf(view));
  /** The board already draws the role note as a card (the proposal a consent step asks about). */
  const roleOnBoard = $derived.by(() => {
    const noteId = pinnedRole?.noteId;
    if (noteId === undefined) return false;
    return (
      surfaceNoteIds.includes(noteId) ||
      view.choices.some((choice) => choice.cards.some((card) => card.noteId === noteId))
    );
  });

  /** The non-grid artifacts the generic panels render (the pinned role lives at the top). */
  const genericArtifacts = $derived(
    view.artifacts.filter(
      (artifact) => artifact.kind !== 'grid' && artifact.artifactId !== pinnedRole?.artifactId,
    ),
  );

  /**
   * A generic step whose notes hang on another notes artifact (Picture Forming's ideas on its
   * dimensions, Proposal Forming's on its questions): each target note stays a card with its
   * author, and the cards attached to it sit under it, so every note renders once and remains
   * visible as the note it is.
   */
  const attachedNotes = $derived.by(() => {
    const candidate = genericArtifacts.find(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.attachTo !== undefined &&
        artifact.artifactId !== artifact.attachTo,
    );
    if (candidate?.attachTo === undefined) return undefined;
    const targets = genericArtifacts.filter(
      (artifact) => artifact.artifactId === candidate.attachTo && artifact.kind === 'notes',
    );
    return targets.length > 0 && targets.every((target) => target.readOnly === true)
      ? candidate
      : undefined;
  });
  const attachedGroups = $derived.by(() => {
    if (attachedNotes === undefined) return [];
    const targetId = attachedNotes.attachTo;
    const targets = view.artifacts.filter(
      (artifact) =>
        artifact.artifactId === targetId &&
        artifact.noteId !== undefined &&
        artifact.text.trim() !== '',
    );
    const attachedValues = view.artifacts.filter(
      (artifact) => artifact.artifactId === attachedNotes.artifactId,
    );
    const cardsOf = (targetNoteId: string): BoardCard[] =>
      attachedValues
        .filter((value) => value.attachedTo === targetNoteId)
        .map(asCard)
        .filter((card): card is BoardCard => card !== null);
    const groups = targets.map((target) => {
      const targetCard = asCard(target);
      return {
        id: target.noteId as string,
        label: target.text.trim(),
        target: targetCard ?? undefined,
        cards: cardsOf(target.noteId as string),
      };
    });
    const loose = attachedValues
      .filter(
        (value) =>
          value.attachedTo === undefined ||
          !targets.some((target) => target.noteId === value.attachedTo),
      )
      .map(asCard)
      .filter((card): card is BoardCard => card !== null);
    return loose.length > 0
      ? [...groups, { id: 'loose', label: attachedNotes.label, target: undefined, cards: loose }]
      : groups;
  });
  const attachedSays = $derived(attachedWords(attachedNotes));
  /** The step's vote, for the hung cards and the cards they hang on. */
  const attachedVotes = $derived(
    voteStateOf(genericArtifacts, view.sealed, view.dots, view.myDots),
  );
  /** A later step can carry the attached notes read-only (a drafting step). */
  const attachedReadOnly = $derived(attachedNotes?.readOnly === true);
  /** What ArtifactPanels renders once the attached groups take their target and cards. */
  const panelArtifacts = $derived(
    attachedNotes === undefined
      ? genericArtifacts
      : genericArtifacts.filter(
          (artifact) =>
            artifact.artifactId !== attachedNotes.artifactId &&
            artifact.artifactId !== attachedNotes.attachTo,
        ),
  );
  /**
   * The artifact whose group the step's composer sits in on the wide board (DESIGN.md Dock
   * Rule: every composer is in flow on the poster inside the group it adds to, right after its
   * cards). Undefined while the stage docks (the column view, where the composer goes to the
   * board's lower edge), when the step's writing is ambiguous (several writable artifacts share
   * one composer), or when its group is not drawn by `ArtifactPanels` (an attached or hidden
   * artifact); the composer then stays at the poster's foot.
   */
  const composerGroup = $derived.by((): string | undefined => {
    if (foot === undefined || column) return undefined;
    if (!canContribute(view)) return undefined;
    const inline = inlineAnswerIds(view.artifacts, view.routing, view.choices);
    const exclude = [...(pinnedRole !== undefined ? [pinnedRole.artifactId] : []), ...inline];
    const declared = declaredArtifacts(view.artifacts, view.routing, exclude);
    const writerOf = (artifact: ArtifactView) =>
      composerWriterState({
        artifact,
        ownPeerId,
        roleHolders: view.roleHolders,
        canFacilitate: view.canFacilitate,
        nameOf,
        openSeat: view.openSeats !== undefined,
      });
    const writable = declaredOf(declared, writerOf);
    if (writable.length !== 1) return undefined;
    const active = activeArtifactOf(writable, null, writerOf);
    if (active === undefined) return undefined;
    const choiceTargets = new Set(view.choices.map((choice) => choice.of));
    const ownName =
      panelArtifacts.find((artifact) => artifact.owner === ownPeerId)?.ownerName ??
      view.roster.find((member) => member.peer === ownPeerId)?.name ??
      'You';
    const groups = artifactGroups(
      panelArtifacts,
      choiceTargets,
      inlineAnswerIds(panelArtifacts, view.routing, view.choices),
      { peer: ownPeerId, name: ownName },
      new Set([active.artifactId]),
    );
    return groups.some((group) => group.artifactId === active.artifactId)
      ? active.artifactId
      : undefined;
  });

  /**
   * Whether the generic board region draws anything a person can see. A participant-scope note
   * with no text yet draws nothing (ArtifactPanels keeps an empty card out of the board), so a
   * step whose only artifacts are those (or whose only artifact is the pinned role) would be a
   * blank board unless it says so instead (contract §13).
   */
  const panelShown = $derived(
    panelArtifacts.some(
      (artifact) =>
        !(
          artifact.kind === 'notes' &&
          artifact.scope === 'participant' &&
          artifact.text.trim() === '' &&
          artifact.withheld === undefined
        ),
    ) ||
      attachedGroups.length > 0 ||
      view.scores.length > 0 ||
      view.placements.length > 0 ||
      view.choices.length > 0 ||
      view.clusters.length > 0,
  );

  /** A watcher's board: each conversation's cards under the names of the people in it. */
  const watched = $derived(watching ? watchedGroups(view, panelArtifacts) : []);

  /** The display name of a peer in the roster. */
  function nameOf(peer: string): string {
    return view.roster.find((member) => member.peer === peer)?.name ?? peer;
  }

  /** The Next Step screen reviews the string's side boards below the commitments. */
  const boardReview = $derived(isNextStepStep(view) && !boardsOpen && view.boards.length > 0);

  /** The running step's surface element: its rendered cards name their note ids. */
  let surfaceHost = $state<HTMLElement | null>(null);
  /** The note ids the surface already draws, read from its `[data-note]` cards. */
  let surfaceNoteIds = $state<readonly string[]>([]);
  const surfaceScanKey = $derived(
    [
      view.stepId,
      view.surface?.component ?? '',
      view.artifacts.map((artifact) => artifact.noteId ?? '').join(','),
      view.priorRungs
        .map((rung) => rung.entries.map((entry) => entry.noteId ?? '').join(','))
        .join('|'),
      view.myNotesBoard.map((card) => card.noteId).join(','),
    ].join('~'),
  );
  $effect(() => {
    void surfaceScanKey;
    const ids: string[] = [];
    const host = surfaceHost;
    if (host && host.isConnected) {
      for (const element of host.querySelectorAll<HTMLElement>('[data-note]')) {
        const id = element.dataset['note'];
        if (id !== undefined && id !== '' && !ids.includes(id)) ids.push(id);
      }
    }
    surfaceNoteIds = ids;
  });

  /**
   * This person's own cards from earlier steps of the structure that the running step's
   * surface does not already draw. A card is shown once per page: every note card a surface
   * renders carries `data-note`, so the surface itself tells us what it already shows (the
   * current step's artifacts included). Card-mill draws the whole myNotesBoard without
   * `data-note` markers, so its extra area stays skipped. A card's place belongs to the board
   * it was dragged on, not to this recap, which gathers cards from several boards: the recap
   * flows them (a carried place would stack cards dragged near each other on one another).
   */
  const earlierNotes = $derived.by(() => {
    if (view.summary || view.stopped || view.stepId === '') return [];
    if (view.surface?.component === 'card-mill') return [];
    const shown = [...surfaceNoteIds];
    for (const artifact of view.artifacts) {
      if (artifact.noteId !== undefined && !shown.includes(artifact.noteId)) {
        shown.push(artifact.noteId);
      }
    }
    return view.myNotesBoard
      .filter((card) => !shown.includes(card.noteId))
      .map((card) => (card.pos === undefined ? card : { ...card, pos: undefined }));
  });
</script>

{#if view.summary}
  <SummaryScreen
    summary={view.summary}
    roster={view.roster}
    canFacilitate={view.canFacilitate}
    assembly={view.assembly === 'agents'}
    cadence={view.cadence}
    proposals={view.proposals}
    canDecideProposal={view.capabilities.includes('design')}
  />
{/if}

{#if view.stopped && !view.summary}
  <section class="flex flex-col gap-3 px-4 pt-8 pb-4 md:px-8 md:pt-14" data-testid="string-over">
    <h1 class="font-display text-[2rem]">The string is over</h1>
    <p class="max-w-[48ch] text-lg opacity-80">
      Every structure has run. The room can still read what it produced.
    </p>
  </section>
{/if}

{#if view.frame?.status === 'open'}
  <section
    class="flex min-h-0 flex-col gap-3 p-3 md:p-5"
    aria-label="The frame"
    data-testid="flow-frame"
  >
    <FramePanel {view} />
  </section>
{:else if view.started}
  <section
    class="flex h-full min-h-0 flex-col gap-3 p-3 md:p-5"
    aria-label="This step"
    data-testid="flow"
    {@attach measureRest}
  >
    {#if view.stepId !== '' && !view.summary && !view.stopped}
      <SpeakingOrderStrip {view} {ownPeerId} {speakerMs} part="live" />
    {/if}
    {#if cohortWait !== ''}
      <p
        class="rounded-field bg-base-200 px-3 py-2 text-sm font-semibold"
        role="status"
        data-testid="cohort-waiting"
      >
        {cohortWait}
      </p>
    {/if}
    <ProcessChangePanel {view} {ownPeerId} part="open" />
    {#if view.timeBox && !view.summary && !view.stopped}
      <p
        class="text-sm"
        role="status"
        data-testid="time-box-offer"
        data-overrun={(timeBoxOverrun ?? view.timeBox.overrun) ? 'true' : 'false'}
      >
        {#if timeBoxOverrun ?? view.timeBox.overrun}
          Time box is up ({view.timeBox.minutes} min). Ask the room whether to keep going, shorten another
          item, or move this one to next time. Nothing moves until the group agrees.
        {:else}
          Time box: {view.timeBox.minutes} min.
        {/if}
      </p>
    {/if}
    {#if seatState && view.surface?.component !== 'spotlight-stage'}
      {@const seats = seatState}
      {@const canSit =
        !view.openSeats ||
        view.openSeats.only === undefined ||
        view.openSeats.only.includes(ownPeerId)}
      {#snippet seatCount()}
        <p class="text-sm" data-testid="open-seats-count">
          {seats.filled} of {seats.seats} seated · {seats.seatsLeft}
          {seats.seatsLeft === 1 ? 'seat' : 'seats'} left
        </p>
      {/snippet}
      {#snippet seatButton()}
        {#if seats.mine}
          <button
            type="button"
            class="btn btn-sm min-h-[2.75rem]"
            data-testid="leave-seat"
            onclick={() => actions.dispatch(build.leaveSeat())}
          >
            Leave the seat
          </button>
        {:else if canSit && !watching}
          <button
            type="button"
            class="btn btn-sm btn-primary min-h-[2.75rem]"
            data-testid="take-seat"
            disabled={!seats.canTake}
            onclick={() => actions.dispatch(build.takeSeat())}
          >
            Take the seat
          </button>
        {/if}
      {/snippet}
      <!-- On a phone the seats fold to their count, with the seat to take or leave beside it. -->
      <PhoneFold
        label="the seats"
        testId="open-seats-fold"
        summary={seatCount}
        actions={seatButton}
      >
        <section
          class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
          aria-labelledby="open-seats-heading"
          data-testid="open-seats"
        >
          <h2 id="open-seats-heading" class="label-caps opacity-80">Seats</h2>
          {@render seatCount()}
          <p class="text-sm opacity-80" data-testid="open-seats-names">
            {seatState.seatedNames.length > 0
              ? `Seated now: ${seatState.seatedNames.join(', ')}`
              : 'No one is seated yet.'}
          </p>
          {#if !seatState.mine && seatState.reservedText !== undefined}
            <p class="text-sm opacity-80" data-testid="open-seats-reserved">
              {seatState.reservedText}
            </p>
          {/if}
          {#if seats.mine || (canSit && !watching)}
            <p>{@render seatButton()}</p>
          {/if}
        </section>
      </PhoneFold>
    {/if}
    <article
      class="prompt-poster"
      data-category={category.id}
      data-testid="step-poster"
      style:--poster-head-h={`${headHeight}px`}
      style:--poster-rest-h={`${restHeight}px`}
    >
      {#if head}
        <div class="prompt-poster-head" data-testid="prompt-head" {@attach measureHead}>
          {@render head()}
        </div>
      {/if}
      <div class="prompt-poster-board">
        {#if (pinnedRole !== undefined && !roleOnBoard) || view.selection !== undefined}
          <!-- Selection Process: the role and term, then the proposal the rule derives, lead the
           board on the field; the role note shows here only while no card on the board is it. -->
          <div class="flex flex-none flex-col gap-3 p-1 md:p-3">
            {#if pinnedRole !== undefined && !roleOnBoard}
              <div data-testid="pinned-role" data-artifact={pinnedRole.artifactId}>
                <PurposeBanner
                  {view}
                  artifactId={pinnedRole.artifactId}
                  pinnedArtifact
                  readOnly={pinnedRole.readOnly === true}
                  prefix="role"
                  label="Role and term:"
                  prompt="The role in one sentence, and its term"
                  waiting="The facilitator is writing the role and term."
                  saveLabel="Save role and term"
                />
              </div>
            {/if}
            {#if view.selection !== undefined}
              <SelectionPanel {view} />
            {/if}
          </div>
        {/if}
        {#if view.writingAlone !== undefined}
          <!-- What agents write alone opens to a watcher when a later step shares it: until then
             the board says how many have written, so it does not read as an idle room. -->
          <p class="writing-alone" role="status" data-testid="writing-alone">
            {writingAloneText(view.writingAlone)}
          </p>
        {/if}
        {#if surface}
          {@const Surface = surface}
          <!-- The companion panels above take vertical space; on a narrow stage the surface keeps a
           usable minimum height and the board region scrolls instead of collapsing to nothing. -->
          <div
            class="surface-host"
            data-surface-cell
            bind:this={surfaceHost}
            data-column={column ? '' : undefined}
          >
            <Surface {view} {timeLeft} {ownPeerId} />
          </div>
        {:else}
          {#if view.grids.length > 0}
            <!-- With panels under it the grid keeps its natural height (the board scrolls), so
             it never clips into a nested scroller over the panels that follow. -->
            <div
              class={view.scores.length > 0 || genericArtifacts.length > 0
                ? 'flex-none'
                : 'min-h-0 flex-1 overflow-y-auto'}
            >
              <GridBoard {view} {ownPeerId} />
            </div>
          {/if}
          {#if view.grids.length === 0 || view.scores.length > 0 || genericArtifacts.length > 0}
            <!-- A step with no surface of its own: what it collected, laid out across the board in as
             many columns as the width holds; in the column view it is one column. -->
            <div
              class={column
                ? `artifacts-column grid grid-cols-1 content-start gap-y-10 ${earlierNotes.length > 0 ? 'flex-none' : 'min-h-[16rem] flex-1 overflow-y-auto'}`
                : `grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(24rem,var(--zone-note-min))),1fr))] content-start gap-x-10 gap-y-10 p-1 md:p-3 ${earlierNotes.length > 0 ? 'flex-none' : 'min-h-[16rem] flex-1 overflow-y-auto'}`}
              data-column={column ? '' : undefined}
            >
              {#each watched as group (group.id)}
                <section
                  class="watched-group"
                  aria-labelledby={`watched-${group.id}`}
                  data-testid="watched-group"
                >
                  <h2 id={`watched-${group.id}`} class="text-base font-semibold">{group.label}</h2>
                  {#if group.artifacts.some((artifact) => artifact.text.trim() !== '' || artifact.entries.length > 0)}
                    <ArtifactPanels
                      artifacts={group.artifacts}
                      structureId={view.structureId}
                      dots={view.dots}
                      placements={[]}
                      choices={[]}
                      sealed={view.sealed}
                      slotTallies={[]}
                      clusters={[]}
                      roster={view.roster}
                      visibility={view.visibility}
                      groupingKind={view.groupingKind}
                      routing={view.routing}
                      stepKey={`${view.structureIndex}:${view.stepId}:${view.round}:${group.id}`}
                      {ownPeerId}
                      {nameOf}
                    />
                  {:else}
                    <p class="text-sm opacity-75">No cards yet.</p>
                  {/if}
                </section>
              {/each}
              <ArtifactPanels
                artifacts={watched.length > 0
                  ? panelArtifacts.filter((artifact) => artifact.kind === 'votes')
                  : panelArtifacts}
                composer={composerGroup !== undefined ? foot : undefined}
                composerTarget={composerGroup}
                ballot={genericArtifacts}
                structureId={view.structureId}
                dots={view.dots}
                placements={view.placements}
                choices={view.choices}
                scores={view.scores}
                sealed={view.sealed}
                slotTallies={view.slotTallies}
                clusters={view.clusters}
                myDots={view.myDots}
                roster={view.roster}
                roleHolders={view.roleHolders}
                visibility={view.visibility}
                groupingKind={view.groupingKind}
                routing={view.routing}
                stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
                {ownPeerId}
                {nameOf}
              />
              {#if attachedGroups.length > 0}
                <div class="attached-groups">
                  {#each attachedGroups as group (group.id)}
                    <section
                      class="prompt-stack"
                      data-testid="attached-group"
                      data-target={group.id === 'loose' ? undefined : group.id}
                    >
                      {#if group.target}
                        <NoteBoard
                          cards={[group.target]}
                          {ownPeerId}
                          roster={view.roster}
                          stepId={view.stepId}
                          readOnly
                          cardStrip={cardVote}
                          testId={`attached-target:${group.id}`}
                        />
                      {/if}
                      <ZonePrompt
                        structureId={view.structureId}
                        groupId={`${attachedNotes?.artifactId ?? 'attached'}:${group.id}`}
                        label={attachedNotes?.label ?? group.label}
                        count={attachedSays.partial && group.cards.length === 0
                          ? undefined
                          : group.cards.length}
                        noun={attachedNoun(attachedNotes)}
                        testId="attached-label"
                      />
                      <NoteBoard
                        cards={group.cards}
                        {ownPeerId}
                        roster={view.roster}
                        stepId={view.stepId}
                        readOnly={attachedReadOnly}
                        testId={`attached-board:${group.id}`}
                        emptyText={attachedSays.empty}
                        cardStrip={cardVote}
                        stripReplies
                        onEdit={attachedReadOnly
                          ? undefined
                          : (card, text) =>
                              actions.dispatch(build.editNote(card.artifactId, card.noteId, text))}
                        onDelete={attachedReadOnly
                          ? undefined
                          : (card) =>
                              actions.dispatch(build.deleteNote(card.artifactId, card.noteId))}
                      />
                    </section>
                  {/each}
                </div>
              {/if}
              {#if !panelShown && composerGroup === undefined && watched.length === 0 && view.writingAlone === undefined}
                <p class="board-empty" data-testid="board-empty">No cards here yet.</p>
              {/if}
            </div>
          {/if}
        {/if}
        {#if earlierNotes.length > 0}
          <section class="earlier-notes prompt-stack" data-testid="earlier-notes">
            <ZonePrompt
              structureId={view.structureId}
              groupId="earlier-notes"
              label="Your notes"
              count={earlierNotes.length}
            />
            <NoteBoard
              cards={earlierNotes}
              {ownPeerId}
              roster={view.roster}
              stepId={view.stepId}
              readOnly
              testId="earlier-board"
            />
          </section>
        {/if}
        {#if foot && composerGroup === undefined}
          <section class="stage-composer poster-composer" aria-label="Your writing">
            {@render foot()}
          </section>
        {/if}
      </div>
    </article>

    {#if view.stepId !== '' && !view.summary && !view.stopped}
      <SpeakingOrderStrip {view} {ownPeerId} {speakerMs} part="disclosure" />
    {/if}
    <ProcessChangePanel {view} {ownPeerId} part="propose" />

    {#if boardReview}
      <!-- Grows with its boards and lets the stage board scroll: as a shrinkable flex item it
           was squeezed to its padding under the poster and clipped every note to a sliver. -->
      <section
        class="flex flex-none flex-col gap-2 rounded-box bg-base-200 p-4"
        aria-label="Side boards to review"
        data-testid="next-step-review"
      >
        <h2 class="label-caps opacity-80">Side boards to review</h2>
        <SideBoards
          boards={view.boards}
          {ownPeerId}
          structureId={view.structureId}
          roster={view.roster}
          openFirst
          canFacilitate={view.canFacilitate}
        />
      </section>
    {/if}

    {#if view.refusal}
      <p class="text-sm text-base-content/70" role="status" data-testid="flow-refusal">
        {refusalText}
      </p>
    {/if}
  </section>
{/if}

{#snippet cardVote(card: BoardCard)}
  {#if card.earlierVote !== undefined}
    <EarlierVote vote={card.earlierVote} />
  {/if}
  <VoteControl votes={attachedVotes} {card} {ownPeerId} />
{/snippet}

<style>
  /* A hung group's boards take the height of their cards: as shares of the cell they let a long
     card run under the heading that follows it. */
  .attached-groups > .prompt-stack > :global(.board-frame) {
    flex: none;
    height: auto;
  }
  .attached-groups > .prompt-stack > :global(.board-frame) :global(.board-wrap) {
    flex: none;
  }
  .writing-alone {
    flex: none;
    margin: 0;
    padding: 0.5rem 0.25rem;
    font-weight: 600;
  }
  .watched-group {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  /* The step's writing on a wide stage: in flow at the foot of the poster's board region, under
     the cards it adds to; a short board leaves it at the poster's lower edge. */
  .poster-composer {
    flex: none;
    min-width: 0;
    margin-top: auto;
    padding: 0.75rem 0.5rem 0.5rem;
  }
  /* While the stage docks (the column view on a wide screen) the writing row must reach the
     board's lower edge, and sticky only travels inside its first box: the section adds no box,
     so the row is a flow item of the poster's board region, as tall as the notes it follows.
     The stage then sets it at that region's foot and docks it (Stage.svelte). */
  :global(.stage[data-dock] .stage-board) .poster-composer {
    display: contents;
  }
  /* Groups hung on earlier cards: each its own cell of the board's grid on a wide stage; in the
     column view they stand side by side as columns on a wide board (DESIGN.md The Columns Rule)
     and one under another on a phone. */
  .attached-groups {
    display: contents;
  }
  .artifacts-column .attached-groups {
    display: grid;
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    align-items: start;
    gap: 2.5rem 1.25rem;
    min-width: 0;
  }
</style>
