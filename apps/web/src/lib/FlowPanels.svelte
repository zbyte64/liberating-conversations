<script lang="ts">
  import type { Snippet } from 'svelte';

  import type { FlowView } from '@libcon/agent-peer';
  import type { NoteOrigin, ScoreValue } from '@libcon/engine';
  import ArtifactPanels from '#lib/ArtifactPanels.svelte';
  import SummaryScreen from '#lib/SummaryScreen.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { categoryOf } from '#lib/categories';
  import ProcessChangePanel from '#lib/room/ProcessChangePanel.svelte';
  import { waitingLine } from '#lib/room/cohort-state';
  import { refusalSentence } from '#lib/room/refusal';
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
  import { surfaceFor } from '#lib/surfaces/index';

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
  // writing a generic step asks for sits in the stage's dock (`room/StepComposer.svelte`).

  interface Props {
    readonly view: FlowView;
    /** The countdown to render now, measured by the page between flow events. */
    readonly timeLeft: string;
    /** This browser's own peer id. */
    readonly ownPeerId: string;
    readonly onNextStructure: () => void;
    /** On a summary screen, run another structure next (a facilitator's `changeNext`). */
    readonly onChangeNext: (structureId: string) => void;
    readonly onSaveNote: (
      artifact: string,
      text: string,
      attachedTo?: string,
      broughtFrom?: NoteOrigin,
      options?: {
        readonly slot?: string;
        readonly due?: string;
        readonly review?: string;
        readonly driver?: string;
        readonly rule?: 'lazy-consent';
        readonly replyTo?: string;
      },
    ) => void;
    readonly onVote: (options: {
      artifactId: string;
      forOwner: string;
      forId: string;
      noteFor?: string;
      remove?: boolean;
    }) => void;
    /** Reveal a held artifact's values to the room (a facilitator's action). */
    readonly onRelease: (artifactId: string, stepId?: string) => void;
    /** Score one routed card in a rating round (`rate`). */
    readonly onRate: (artifactId: string, noteId: string, score: number) => void;
    /** True when the running entry's time box is already past, as this browser measures it. */
    readonly timeBoxOverrun?: boolean;
    /** Set or clear one cell of a grid artifact (`setCell`, ADR 0043). */
    readonly onSetCell: (
      artifactId: string,
      row: string,
      column: string,
      value: boolean | number | string | null,
    ) => void;
    /** Flag one entry of this person's own list. */
    readonly onFlagEntry: (artifactId: string, entry: string, tags: readonly string[]) => void;
    /** Edit one of this person's own note cards in place. */
    readonly onEditNote: (
      artifactId: string,
      noteId: string,
      text: string,
      attachedTo?: string,
      options?: {
        readonly review?: string | null;
        readonly driver?: string | null;
        readonly rule?: 'lazy-consent' | null;
      },
    ) => void;
    /** Move one of this person's own note cards on its board: a position, a zone, or both. */
    readonly onMoveNote: (
      artifactId: string,
      noteId: string,
      x?: number,
      y?: number,
      zone?: string,
    ) => void;
    /** Set or clear the status of one of this person's own cards (a step's declared statuses). */
    readonly onMarkNote: (
      artifactId: string,
      noteId: string,
      status: string | null,
      reason?: string,
    ) => void;
    /** Choose a round's spotlight: its client (`null` clears it) and up to three consultants. */
    readonly onSpotlight: (
      round: number,
      change: { readonly client?: string | null; readonly consultants?: readonly string[] },
    ) => void;
    /** Tear one of this person's own note cards off the board. */
    readonly onDeleteNote: (artifactId: string, noteId: string) => void;
    readonly onMakeListener: (artifactId: string, noteId: string) => void;
    readonly onSetPosition: (artifactId: string, axis: string, value: number) => void;
    readonly onLink: (artifactId: string, from: string, to: string, relation: string) => void;
    readonly onDraw: (artifactId: string, mark: string) => void;
    readonly onUndoMark: (artifactId: string) => void;
    /** Choose an option for one card of a `choice` artifact, or clear it with `null`. */
    readonly onChoose: (artifactId: string, noteId: string, option: string | null) => void;
    /** Confirm an amended proposal's current text (ADR 0049). */
    readonly onConfirmProposal?: (artifactId: string, noteId: string) => void;
    /** Place one card on some of a `placement` artifact's axes, or lift it with `null`. */
    readonly onPlaceCard: (
      artifactId: string,
      noteId: string,
      values: Readonly<Record<string, number>> | null,
    ) => void;
    /** Score one card on one criterion, or answer one survey question (ADR 0042). */
    readonly onScore: (
      artifactId: string,
      target: {
        readonly noteId?: string;
        readonly criterion?: string;
        readonly question?: string;
        readonly value: ScoreValue;
      },
    ) => void;
    /** Join or leave a joinable commitment as a helper. */
    readonly onJoinCommitment: (options: {
      readonly artifactId: string;
      readonly owner: string;
      readonly join: boolean;
      readonly stepId?: string;
    }) => void;
    /** Take a free seat in an open-seat step. */
    readonly onTakeSeat: () => void;
    /** Leave an open seat; a facilitator may name `peer` to free somebody else's seat. */
    readonly onLeaveSeat: (peer?: string) => void;
    /** Write a note on one string-level side board. */
    readonly onPostBoardNote: (boardId: string, text: string) => void;
    /** Edit one of this person's own notes on a side board. */
    readonly onEditBoardNote: (boardId: string, noteId: string, text: string) => void;
    /** Tear off one of this person's own notes on a side board. */
    readonly onDeleteBoardNote: (boardId: string, noteId: string) => void;
    /** Mark a side-board note `addressed` or `retired`, or clear the mark with `null`. */
    readonly onMarkBoardNote: (
      boardId: string,
      noteId: string,
      status: 'addressed' | 'retired' | null,
    ) => void;
    /** Set or clear a side-board note's review date (ADR 0051). */
    readonly onSetBoardReview?: (boardId: string, noteId: string, review: string | null) => void;
    /** Move a side-board note to one of its board's zones, or clear it (ADR 0051). */
    readonly onMoveBoardNote?: (boardId: string, noteId: string, zone: string | null) => void;
    /** Keep or unkeep this person's own entry on a ledger board (ADR 0046). */
    readonly onKeepBoardNote: (boardId: string, noteId: string, keep: boolean) => void;
    /** Mark a commitment done or dropped, or clear it back to open. */
    readonly onMarkCommitment: (
      stepId: string,
      artifactId: string,
      status: 'done' | 'dropped' | null,
    ) => void;
    /** True while the room's side-boards drawer is open: the inline review yields to it. */
    readonly boardsOpen?: boolean;
    /** Start the next run of a string with cadence (facilitator, ADR 0048). */
    readonly onStartNextRun?: () => void;
    /** Current speaker's time left in ms as this browser shows it now (ADR 0052). */
    readonly speakerMs?: number | null;
    /** Start a spoken round (facilitate, ADR 0052). */
    readonly onStartTurnRound?: (options?: {
      readonly seconds?: number | null;
      readonly noPass?: boolean;
    }) => void;
    /** End the current speaker's turn, or a facilitator's silent-speaker advance. */
    readonly onEndTurn?: () => void;
    /** Pass the current speaker's own turn. */
    readonly onPassTurn?: () => void;
    /** Stop the running spoken round (facilitate). */
    readonly onStopTurnRound?: () => void;
    /** Set or clear the running round's per-speaker seconds (facilitate). */
    readonly onSetTurnSeconds?: (seconds: number | null) => void;
    /** Set or clear the outcome tag on one of this person's own agenda topic cards (ADR 0053). */
    readonly onSetTopicOutcome?: (
      artifactId: string,
      noteId: string,
      outcome: 'report' | 'explore' | 'decide' | null,
    ) => void;
    /** Set or clear the time box on one of this person's own agenda topic cards (ADR 0053). */
    readonly onSetTopicTimeBox?: (
      artifactId: string,
      noteId: string,
      minutes: number | null,
    ) => void;
    /** Accept or object to an agenda expansion proposal (ADR 0053). */
    readonly onDecideProposal?: (
      type: 'acceptProposal' | 'rejectProposal',
      proposalId: string,
    ) => void;
    /** Answer an open agenda expansion proposal (ADR 0053); null clears this person's answer. */
    readonly onAnswerExpansion?: (
      proposalId: string,
      option: 'agree' | 'not-yet' | 'object' | null,
    ) => void;
    /** Ask the room to change the process by consent (ADR 0054). */
    readonly onProposeProcessChange?: (options: {
      readonly kind: 'extend' | 'skip' | 'repeat' | 'next-structure' | 'other';
      readonly minutes?: number;
      readonly text?: string;
      readonly structureId?: string;
    }) => void;
    /** Answer an open process change (ADR 0054); null clears this person's answer. */
    readonly onAnswerProcessChange?: (
      changeId: string,
      option: 'agree' | 'not-yet' | 'object' | null,
    ) => void;
    /** Withdraw one's own open process change. */
    readonly onWithdrawProcessChange?: (changeId: string) => void;
    /** The running step's poster head: the prompt card and the facilitator's card. */
    readonly head?: Snippet;
  }

  let {
    view,
    timeLeft,
    ownPeerId,
    onNextStructure,
    onChangeNext,
    onSaveNote,
    onVote,
    onRelease,
    onRate,
    onSetCell,
    onScore,
    onFlagEntry,
    onEditNote,
    onMoveNote,
    onMarkNote,
    onSpotlight,
    onDeleteNote,
    onMakeListener,
    onSetPosition,
    onLink,
    onDraw,
    onUndoMark,
    onChoose,
    onConfirmProposal,
    onPlaceCard,
    onJoinCommitment,
    onTakeSeat,
    onLeaveSeat,
    onPostBoardNote,
    onEditBoardNote,
    onDeleteBoardNote,
    onMarkBoardNote,
    onSetBoardReview,
    onMoveBoardNote,
    onKeepBoardNote,
    onMarkCommitment,
    boardsOpen = false,
    onStartNextRun,
    speakerMs = null,
    onStartTurnRound,
    onEndTurn,
    onPassTurn,
    onStopTurnRound,
    onSetTurnSeconds,
    onSetTopicOutcome,
    onSetTopicTimeBox,
    onDecideProposal,
    onAnswerExpansion,
    onProposeProcessChange,
    onAnswerProcessChange,
    onWithdrawProcessChange,
    timeBoxOverrun,
    head,
  }: Props = $props();

  const column = $derived(viewPrefs.column);
  const category = $derived(categoryOf(view.structureId));

  /**
   * The poster head's height. Surfaces under it are size containers (a diagram sizes to its
   * cell), so the board part of the poster needs a definite floor: the board's height less the
   * head's, never below a readable minimum (categories.css `.prompt-poster-board`).
   */
  let headHeight = $state(0);

  function measureHead(element: HTMLElement): () => void {
    const resize = new ResizeObserver(() => {
      headHeight = Math.ceil(element.getBoundingClientRect().height);
    });
    resize.observe(element);
    return () => resize.disconnect();
  }
  /** The line a member sees while their cohort node is closed and the next has not opened. */
  const cohortWait = $derived(waitingLine(view.cohort ?? null));

  /** The purpose-built surface this step declares, when this build can draw it. */
  const surface = $derived(surfaceFor(view.surface?.component));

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

  /** The Selection Process role and term, pinned at the top of every step of the structure. */
  const pinnedRole = $derived(pinnedRoleOf(view));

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
  const attachedNoun = $derived.by(() => {
    if (attachedNotes === undefined) return 'note';
    const raw = (attachedNotes.declarationLabel ?? attachedNotes.label ?? 'note')
      .trim()
      .toLowerCase();
    return raw.endsWith('s') ? raw.slice(0, -1) : raw;
  });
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
          artifact.text.trim() === ''
        ),
    ) ||
      attachedGroups.length > 0 ||
      view.scores.length > 0 ||
      view.placements.length > 0 ||
      view.choices.length > 0 ||
      view.clusters.length > 0,
  );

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
   * `data-note` markers, so its extra area stays skipped.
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
    return view.myNotesBoard.filter((card) => !shown.includes(card.noteId));
  });
</script>

{#if view.summary}
  <SummaryScreen
    summary={view.summary}
    roster={view.roster}
    canFacilitate={view.canFacilitate}
    onNext={onNextStructure}
    {onChangeNext}
    cadence={view.cadence}
    {onStartNextRun}
    proposals={view.proposals}
    canDecideProposal={view.capabilities.includes('design')}
    {...onDecideProposal !== undefined
      ? {
          onDecideProposal: (type, proposalId) => onDecideProposal(type, proposalId),
        }
      : {}}
    {...onAnswerExpansion !== undefined ? { onAnswerExpansion } : {}}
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

{#if view.started}
  <section
    class="flex h-full min-h-0 flex-col gap-3 p-3 md:p-5"
    aria-label="This step"
    data-testid="flow"
  >
    {#if view.stepId !== '' && !view.summary && !view.stopped}
      <SpeakingOrderStrip
        {view}
        {ownPeerId}
        {speakerMs}
        part="live"
        onStart={(options) => onStartTurnRound?.(options)}
        onEnd={() => onEndTurn?.()}
        onPass={() => onPassTurn?.()}
        onStop={() => onStopTurnRound?.()}
        onSetSeconds={(seconds) => onSetTurnSeconds?.(seconds)}
      />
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
    {#if pinnedRole !== undefined}
      <div class="pinned-role" data-testid="pinned-role" data-artifact={pinnedRole.artifactId}>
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
          onSave={(text) => onSaveNote(pinnedRole.artifactId, text)}
          onEdit={(noteId, text) => onEditNote(pinnedRole.artifactId, noteId, text)}
          onDelete={(noteId) => onDeleteNote(pinnedRole.artifactId, noteId)}
        />
      </div>
    {/if}
    {#if view.selection !== undefined}
      <SelectionPanel {view} />
    {/if}
    <ProcessChangePanel
      {view}
      part="open"
      {...onProposeProcessChange !== undefined ? { onPropose: onProposeProcessChange } : {}}
      {...onAnswerProcessChange !== undefined ? { onAnswer: onAnswerProcessChange } : {}}
      {...onWithdrawProcessChange !== undefined ? { onWithdraw: onWithdrawProcessChange } : {}}
    />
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
      <section
        class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
        aria-labelledby="open-seats-heading"
        data-testid="open-seats"
      >
        <h2 id="open-seats-heading" class="label-caps opacity-80">Seats</h2>
        <p class="text-sm" data-testid="open-seats-count">
          {seatState.filled} of {seatState.seats} seated · {seatState.seatsLeft}
          {seatState.seatsLeft === 1 ? 'seat' : 'seats'} left
        </p>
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
        {#if seatState.mine}
          <p>
            <button
              type="button"
              class="btn btn-sm min-h-[2.75rem]"
              data-testid="leave-seat"
              onclick={() => onLeaveSeat()}
            >
              Leave the seat
            </button>
          </p>
        {:else if !view.openSeats || view.openSeats.only === undefined || view.openSeats.only.includes(ownPeerId)}
          <p>
            <button
              type="button"
              class="btn btn-sm btn-primary min-h-[2.75rem]"
              data-testid="take-seat"
              disabled={!seatState.canTake}
              onclick={() => onTakeSeat()}
            >
              Take the seat
            </button>
          </p>
        {/if}
      </section>
    {/if}
    <article
      class="prompt-poster"
      data-category={category.id}
      data-testid="step-poster"
      style:--poster-head-h={`${headHeight}px`}
    >
      {#if head}
        <div class="prompt-poster-head" data-testid="prompt-head" {@attach measureHead}>
          {@render head()}
        </div>
      {/if}
      <div class="prompt-poster-board">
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
            <Surface
              {view}
              {timeLeft}
              {ownPeerId}
              {onSaveNote}
              {onEditNote}
              {onMoveNote}
              {onMarkNote}
              {onSpotlight}
              {onDeleteNote}
              {onMakeListener}
              {onSetPosition}
              {onLink}
              {onDraw}
              {onUndoMark}
              {onVote}
              {onFlagEntry}
              {onRate}
              {onSetCell}
              {onScore}
              {onRelease}
              {onChoose}
              {onConfirmProposal}
              {onPlaceCard}
              {onJoinCommitment}
              {onTakeSeat}
              {onLeaveSeat}
              {onPostBoardNote}
              {onEditBoardNote}
              {onDeleteBoardNote}
              {onMarkBoardNote}
              {onSetBoardReview}
              {onMoveBoardNote}
              {onKeepBoardNote}
              {onMarkCommitment}
              {onSetTopicOutcome}
              {onSetTopicTimeBox}
            />
          </div>
        {:else}
          {#if view.grids.length > 0}
            <div class="min-h-0 flex-1 overflow-y-auto">
              <GridBoard {view} {ownPeerId} {onSetCell} />
            </div>
          {/if}
          {#if view.grids.length === 0 || view.scores.length > 0 || genericArtifacts.length > 0}
            <!-- A step with no surface of its own: what it collected, laid out across the board in as
             many columns as the width holds; in the column view it is one column. -->
            <div
              class={column
                ? `artifacts-column grid grid-cols-1 content-start gap-y-10 ${earlierNotes.length > 0 ? 'flex-none' : 'min-h-[16rem] flex-1 overflow-y-auto'}`
                : `grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] content-start gap-x-10 gap-y-10 p-1 md:p-3 ${earlierNotes.length > 0 ? 'flex-none' : 'min-h-[16rem] flex-1 overflow-y-auto'}`}
              data-column={column ? '' : undefined}
            >
              <ArtifactPanels
                artifacts={panelArtifacts}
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
                {ownPeerId}
                {nameOf}
                {onVote}
                {onChoose}
                {onPlaceCard}
                {onScore}
                {onJoinCommitment}
                {onMarkCommitment}
                {onEditNote}
                {onDeleteNote}
              />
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
                      testId={`attached-target:${group.id}`}
                    />
                  {/if}
                  <ZonePrompt
                    structureId={view.structureId}
                    groupId={`${attachedNotes?.artifactId ?? 'attached'}:${group.id}`}
                    label={attachedNotes?.label ?? group.label}
                    count={group.cards.length}
                    noun={attachedNoun}
                    answers={false}
                    testId="attached-label"
                  />
                  <NoteBoard
                    cards={group.cards}
                    {ownPeerId}
                    roster={view.roster}
                    stepId={view.stepId}
                    readOnly={attachedReadOnly}
                    testId={`attached-board:${group.id}`}
                    emptyText="No ideas here yet."
                    onEdit={attachedReadOnly
                      ? undefined
                      : (card, text) => onEditNote(card.artifactId, card.noteId, text)}
                    onDelete={attachedReadOnly
                      ? undefined
                      : (card) => onDeleteNote(card.artifactId, card.noteId)}
                  />
                </section>
              {/each}
              {#if !panelShown}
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
              level={2}
              answers={false}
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
      </div>
    </article>

    {#if view.stepId !== '' && !view.summary && !view.stopped}
      <SpeakingOrderStrip
        {view}
        {ownPeerId}
        {speakerMs}
        part="disclosure"
        onStart={(options) => onStartTurnRound?.(options)}
        onEnd={() => onEndTurn?.()}
        onPass={() => onPassTurn?.()}
        onStop={() => onStopTurnRound?.()}
        onSetSeconds={(seconds) => onSetTurnSeconds?.(seconds)}
      />
    {/if}
    <ProcessChangePanel
      {view}
      part="propose"
      {...onProposeProcessChange !== undefined ? { onPropose: onProposeProcessChange } : {}}
      {...onAnswerProcessChange !== undefined ? { onAnswer: onAnswerProcessChange } : {}}
      {...onWithdrawProcessChange !== undefined ? { onWithdraw: onWithdrawProcessChange } : {}}
    />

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
          {onPostBoardNote}
          {onEditBoardNote}
          {onDeleteBoardNote}
          {onMarkBoardNote}
          {onSetBoardReview}
          {onMoveBoardNote}
          {onKeepBoardNote}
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
