<script lang="ts">
  // The topic queue (ADR 0035 §6, Lean Coffee): the grid of To discuss / Discussing / Discussed
  // ordered by the revealed dot vote. The round's topic is round k's k-th ranked card — a view
  // rule, not engine state. Before the vote opens the topics stay in write order and only the
  // sealed count is shown; each round's keep-going / move-on poll sits under the current topic.
  import { Plus } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';

  import type { BoardCard } from './board';
  import { asCard, type SurfaceProps } from './props';
  import { sealedOf, sealedSentence } from './sealed';
  import SvgBoard from './SvgBoard.svelte';
  import TopicLane from './TopicLane.svelte';
  import TopicPoll from './TopicPoll.svelte';
  import { submitOnEnter } from './interaction/keyboard';
  import { useMediaQuery } from '#lib/room-screen/room-effects.svelte';
  import PhoneFold from '#lib/ui/PhoneFold.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { boardAspect, type BoardRect, type SvgBoardApi } from './svg-board';
  import {
    topicColumns,
    topicLaneOf,
    topicQueue,
    topicRoundOf,
    topicShownColumns,
    topicStructureHasRounds,
    topicVotesFromDots,
    topicVotesFromRungs,
    topicsInColumn,
    type QueueTopic,
    type TopicColumn,
  } from './topics';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /**
   * On a phone the sealed line and the dots hint share one fold (PhoneFold). While the stage
   * docks (the column view, or a phone) the topic composer is the surface's last child so the
   * stage docks it at the board's lower edge.
   */
  const phone = useMediaQuery('(max-width: 47.99rem)');
  const docked = $derived(viewPrefs.dock);
  const surfaceArtifacts = $derived(view.surface?.artifacts ?? []);

  /** The notes artifact holding the topics this step draws. */
  const topicArtifactId = $derived(
    (
      view.artifacts.find(
        (artifact) =>
          artifact.kind === 'notes' &&
          (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
      ) ?? view.artifacts.find((artifact) => artifact.kind === 'notes')
    )?.artifactId,
  );

  /** True when the topic notes artifact lets each author tag outcome and time box. */
  const topicCardsDeclared = $derived(
    view.artifacts.some(
      (artifact) => artifact.artifactId === topicArtifactId && artifact.topic === true,
    ),
  );

  /** The topics in write order: the step's cards, or the carried cards from an earlier rung. */
  const cards = $derived.by((): BoardCard[] => {
    const current = view.artifacts
      .filter((artifact) => artifact.artifactId === topicArtifactId && artifact.kind === 'notes')
      .map(asCard)
      .filter((card): card is BoardCard => card !== null);
    if (current.length > 0) return current;
    for (let index = view.priorRungs.length - 1; index >= 0; index -= 1) {
      const rung = view.priorRungs[index];
      if (
        rung === undefined ||
        (topicArtifactId !== undefined && rung.artifactId !== topicArtifactId)
      ) {
        continue;
      }
      const carried = rung.entries.flatMap((entry): BoardCard[] => {
        if (entry.noteId === undefined || entry.text.trim() === '') return [];
        return [
          {
            artifactId: rung.artifactId,
            noteId: entry.noteId,
            owner: entry.owner,
            ownerName: entry.ownerName,
            text: entry.text,
            stepId: rung.stepId,
            bornStepId: rung.stepId,
            held: false,
            ...(entry.zone !== undefined ? { zone: entry.zone } : {}),
            ...(entry.ink !== undefined ? { ink: entry.ink } : {}),
            ...(entry.replyTo !== undefined ? { replyTo: entry.replyTo } : {}),
            ...(entry.outcome !== undefined ? { outcome: entry.outcome } : {}),
            ...(entry.timeBoxMinutes !== undefined ? { timeBoxMinutes: entry.timeBoxMinutes } : {}),
          },
        ];
      });
      if (carried.length > 0) return carried;
    }
    return [];
  });

  const votesArtifact = $derived(
    view.artifacts.find(
      (artifact) =>
        artifact.kind === 'votes' &&
        (surfaceArtifacts.length === 0 || surfaceArtifacts.includes(artifact.artifactId)),
    ) ?? view.artifacts.find((artifact) => artifact.kind === 'votes'),
  );
  const votesId = $derived(votesArtifact?.artifactId);
  const sealedVotes = $derived(sealedOf(view.sealed, votesId));
  const revealed = $derived(sealedVotes === undefined);
  /** Once a held ballot's tallies are public its dots cannot be taken back. */
  const takeBackLocked = $derived(revealed && votesArtifact?.reveal !== undefined);
  const topicIds = $derived(new Set(cards.map((card) => card.noteId)));

  /** The revealed dot count on each topic: the current step's dots, else the vote rung's. */
  const votesByNote = $derived.by((): Record<string, number> => {
    if (!revealed) return {};
    if (votesId !== undefined) {
      const current = topicVotesFromDots(view.dots, topicArtifactId, topicIds);
      if (Object.keys(current).length > 0) return current;
    }
    return topicVotesFromRungs(view.priorRungs, topicIds, topicArtifactId);
  });

  const choice = $derived(
    view.choices.find(
      (candidate) =>
        surfaceArtifacts.length === 0 || surfaceArtifacts.includes(candidate.artifactId),
    ) ?? view.choices[0],
  );
  /** A step with a poll is a discussion round: only there does round k name a topic. */
  const discussion = $derived(choice !== undefined);
  const round = $derived(
    topicRoundOf({ round: view.round, rounds: view.rounds, stepId: view.stepId }, discussion),
  );
  const queue = $derived(topicQueue({ cards, votesByNote, revealed, round }));
  const board = $derived(view.surface?.board);
  /** The board's width divided by its height; lanes are sized in container-query width units. */
  const boardAspectValue = $derived(board === undefined ? 8 / 5 : boardAspect(board.svg));
  const declaredZones = $derived.by(() => {
    for (const artifact of view.artifacts) {
      if (artifact.artifactId !== topicArtifactId) continue;
      if (artifact.zones !== undefined) return artifact.zones.map((zone) => ({ ...zone }));
    }
    return [];
  });
  const columns = $derived(topicColumns(declaredZones));

  /** The lanes' boxes inside the SVG board, measured once the frame document is ready. */
  let svgBoard = $state<SvgBoardApi | null>(null);
  let boardEpoch = $state(0);
  function receiveBoard(api: SvgBoardApi): void {
    svgBoard = api;
  }
  function boardReady(): void {
    boardEpoch += 1;
  }
  const laneBounds = $derived.by(() => {
    void boardEpoch;
    const bounds = new SvelteMap<string, BoardRect>();
    if (board === undefined || svgBoard === null) return bounds;
    for (const column of columns) {
      const box = svgBoard.zoneBounds(column.id);
      if (box !== null) bounds.set(column.id, box);
    }
    return bounds;
  });
  const laneEntries = $derived.by(() => {
    const entries = new SvelteMap<string, QueueTopic[]>();
    for (const column of columns) {
      entries.set(column.id, topicsInColumn(queue, columns, column.id));
    }
    return entries;
  });
  /** True when a topic-queue step in this structure runs a discussion round (a poll). */
  const roundsInStructure = $derived(
    topicStructureHasRounds(view.stringPlan.structures, view.structureId),
  );
  /**
   * The lanes this step draws: all of them when the structure runs rounds (they fill as the
   * session goes), else only the lanes that can hold a card — a lane the structure never fills
   * is not shown.
   */
  const shownColumns = $derived(
    topicShownColumns(
      columns,
      (columnId) => (laneEntries.get(columnId)?.length ?? 0) > 0,
      roundsInStructure || discussion,
    ),
  );
  /** The board's bottom margin below the lowest lane, as a fraction of its natural height. */
  const laneMarginBottom = $derived.by(() => {
    let bottom = 0;
    for (const bounds of laneBounds.values()) bottom = Math.max(bottom, bounds.y + bounds.height);
    return bottom === 0 ? 0 : Math.max(0, 1 - bottom);
  });
  /** Lane geometry from the board's fractions in container-query width units (cqw). */
  function laneTop(bounds: BoardRect): string {
    return `${(bounds.y * 100) / boardAspectValue}cqw`;
  }
  function laneHeight(bounds: BoardRect): string {
    return `${(bounds.height * 100) / boardAspectValue}cqw`;
  }
  /** A lane's margin from the previous lane's right edge (or from the board's left edge). */
  function laneLeft(column: TopicColumn): string {
    const bounds = laneBounds.get(column.id);
    if (bounds === undefined) return '0%';
    const index = columns.findIndex((candidate) => candidate.id === column.id);
    const previous = index > 0 ? laneBounds.get(columns[index - 1]!.id) : undefined;
    const fraction =
      previous === undefined || Math.abs(previous.y - bounds.y) > 0.01
        ? bounds.x
        : Math.max(0, bounds.x - (previous.x + previous.width));
    return `${fraction * 100}%`;
  }
  /** The lane's position and size, or an empty object when the grid draws the lanes. */
  function laneStyle(column: TopicColumn, bounds: BoardRect | undefined) {
    if (bounds === undefined) return {};
    return {
      width: `${bounds.width * 100}%`,
      marginLeft: laneLeft(column),
      marginTop: laneTop(bounds),
      minHeight: laneHeight(bounds),
    };
  }
  const occupiedZones = $derived(
    shownColumns
      .filter((column) => (laneEntries.get(column.id)?.length ?? 0) > 0)
      .map((column) => column.id),
  );
  const current = $derived(
    queue.currentNoteId === undefined
      ? undefined
      : queue.topics.find((entry) => entry.card.noteId === queue.currentNoteId),
  );
  const activeLaneId = $derived(
    current === undefined
      ? undefined
      : shownColumns.find((column) => column.id === topicLaneOf(current, columns))?.id,
  );
  const pollCard = $derived(
    choice === undefined || queue.currentNoteId === undefined
      ? undefined
      : choice.cards.find((card) => card.noteId === queue.currentNoteId),
  );
  const sealedPoll = $derived(sealedOf(view.sealed, choice?.artifactId));
  const pollRevealed = $derived(choice?.revealed ?? false);
  const showVotes = $derived(
    revealed && (votesId !== undefined || Object.values(votesByNote).some((votes) => votes > 0)),
  );
  const queueDone = $derived(
    discussion && queue.currentNoteId === undefined && queue.topics.length > 0,
  );

  /** The writing this step asks for: topics before the vote, dots during it. */
  const canWriteTopics = $derived(
    topicArtifactId !== undefined && votesArtifact === undefined && choice === undefined,
  );
  /** On a wide board view the composer heads the To discuss lane, where a new topic lands. */
  const composerLaneId = $derived(
    canWriteTopics && !docked
      ? (shownColumns.find((candidate) => candidate.role === 'to-discuss') ?? shownColumns[0])?.id
      : undefined,
  );
  const canVote = $derived(votesId !== undefined && votesArtifact !== undefined);
  const dotsLeft = $derived(Math.max(0, (votesArtifact?.jar ?? 0) - view.myDots.length));
  let topicDraft = $state('');

  // A sitting change (step or discussion round) clears the unsent topic draft, so the next
  // step never opens with the last one's typing. The key is a primitive so view echoes that
  // keep the same sitting leave in-progress typing alone.
  const stepKey = $derived(`${view.stepId}\u0000${view.round}`);
  let previousStepKey = untrack(() => stepKey);
  $effect(() => {
    if (stepKey === previousStepKey) return;
    previousStepKey = stepKey;
    topicDraft = '';
  });

  function addTopic(event: SubmitEvent): void {
    event.preventDefault();
    const text = topicDraft.trim();
    if (text === '' || topicArtifactId === undefined) return;
    actions.saveNote(topicArtifactId, text);
    topicDraft = '';
  }
</script>

<section
  class="topic-queue"
  class:column-view={column}
  data-testid="topic-queue"
  aria-label="Topic queue"
>
  {#if sealedVotes || discussion}
    <header class="topic-head">
      {#if sealedVotes}
        {@const votes = sealedVotes}
        {#snippet sealedLine()}
          <p class="topic-sealed" role="status" data-testid="topic-queue-sealed">
            {sealedSentence(votes)}
            <span class="topic-sealed-note">Topics stay in the order they were written.</span>
          </p>
        {/snippet}
        <!-- On a phone the sealed line and the dots hint fold to one line (the hint when there
           are dots to spend), so the topics stay in reach. -->
        <PhoneFold
          label="how the dots are counted"
          testId="topic-sealed-fold"
          summary={canVote && phone.current ? dotHint : sealedLine}
        >
          {@render sealedLine()}
          {#if canVote && phone.current}
            {@render dotHint()}
          {/if}
        </PhoneFold>
      {:else if discussion}
        <p class="topic-round" data-testid="topic-round">
          Round {queue.round}{#if current}: now discussing “{current.card.text}”{:else}: the queue
            is clear{/if}
        </p>
      {/if}
    </header>
  {/if}

  {#if choice !== undefined && pollCard !== undefined && current !== undefined}
    <TopicPoll {choice} {pollCard} {current} {pollRevealed} {sealedPoll} />
  {/if}

  <!-- One composer: in the To discuss lane on a wide board view, the surface's last child while
       the stage docks (a board-composer, so the stage docks it). -->
  {#snippet topicComposer()}
    <form
      class="board-composer note-composer topic-composer"
      onsubmit={addTopic}
      data-testid="topic-composer"
    >
      <label class="sr-only" for="topic-composer-input">Write a topic</label>
      <textarea
        id="topic-composer-input"
        class="textarea max-h-32 min-h-12 min-w-0 [field-sizing:content] text-base"
        data-testid="topic-input"
        data-note-composer={topicArtifactId}
        data-participate
        rows="1"
        maxlength="2000"
        placeholder={column ? 'Write a topic…' : 'Write a topic… Enter to add'}
        bind:value={topicDraft}
        onkeydown={submitOnEnter}></textarea>
      <button
        type="submit"
        class="btn btn-primary btn-circle"
        data-testid="topic-add"
        aria-label="Add topic"
        disabled={topicDraft.trim() === ''}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </form>
  {/snippet}

  {#snippet dotHint()}
    <p class="topic-dot-hint" data-testid="topic-dot-hint">
      {dotsLeft > 0
        ? `You have ${dotsLeft} ${dotsLeft === 1 ? 'dot' : 'dots'} to spend on the topics you most want to talk about.`
        : 'Your dots are placed. Tap a dotted topic to take one back.'}
    </p>
  {/snippet}
  {#if canVote && !(phone.current && sealedVotes)}
    {@render dotHint()}
  {/if}

  {#if cards.length === 0}
    <p class="topic-empty" data-testid="topic-queue-empty">No topics yet.</p>
  {/if}

  {#if board && !column}
    <div
      class="topic-board-wrap"
      style:--topic-aspect={boardAspectValue}
      style:--topic-bottom={`${(laneMarginBottom * 100) / boardAspectValue}cqw`}
    >
      <SvgBoard
        {board}
        zones={declaredZones}
        activeZone={activeLaneId}
        occupied={occupiedZones}
        onapi={receiveBoard}
        onready={boardReady}
        ground="--color-base-200"
      >
        {#each shownColumns as column (column.id)}
          {@const bounds = laneBounds.get(column.id)}
          {#if bounds !== undefined}
            <TopicLane
              {view}
              {ownPeerId}
              {column}
              {bounds}
              entries={laneEntries.get(column.id) ?? []}
              currentNoteId={queue.currentNoteId}
              {revealed}
              {showVotes}
              {canVote}
              canWrite={canWriteTopics}
              {dotsLeft}
              {takeBackLocked}
              active={activeLaneId === column.id}
              occupied={occupiedZones.includes(column.id)}
              {topicCardsDeclared}
              prompt={declaredZones.find((zone) => zone.id === column.id)?.prompt}
              {votesId}
              laneStyle={laneStyle(column, bounds)}
              composer={composerLaneId === column.id ? topicComposer : undefined}
            />
          {/if}
        {/each}
      </SvgBoard>
    </div>
  {:else}
    <div class="topic-grid zone-columns" style:--topic-cols={shownColumns.length}>
      {#each shownColumns as column (column.id)}
        <TopicLane
          {view}
          {ownPeerId}
          {column}
          bounds={undefined}
          entries={laneEntries.get(column.id) ?? []}
          currentNoteId={queue.currentNoteId}
          {revealed}
          {showVotes}
          {canVote}
          canWrite={canWriteTopics}
          {dotsLeft}
          {takeBackLocked}
          active={false}
          occupied={false}
          {topicCardsDeclared}
          prompt={declaredZones.find((zone) => zone.id === column.id)?.prompt}
          {votesId}
          laneStyle={{}}
          composer={composerLaneId === column.id ? topicComposer : undefined}
        />
      {/each}
    </div>
  {/if}

  {#if queueDone}
    <p class="topic-done" data-testid="topic-queue-done">
      Every topic has had its turn. The queue is clear.
    </p>
  {/if}

  {#if canWriteTopics && docked}
    {@render topicComposer()}
  {/if}
</section>

<style>
  .topic-queue {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    height: 100%;
    min-height: 0;
    overflow: auto;
    padding: 0.5rem;
  }
  .topic-head {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .topic-round,
  .topic-sealed {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .topic-sealed {
    font-weight: 600;
    opacity: 1;
  }
  .topic-sealed-note {
    margin-left: 0.5rem;
    font-weight: 400;
    opacity: 0.75;
  }
  .topic-board-wrap {
    width: 100%;
    max-width: 72rem;
    margin-inline: auto;
    container-type: inline-size;
  }
  /* The lanes sit straight on the poster: the board has no box or sheet of its own (the frame
     paints the poster's ground, base-200), only its titles, arrows and doodles. The drawing
     keeps its proportions at the top and the lanes grow with their cards, so a topic in a
     lane is never hidden. */
  .topic-board-wrap :global(.svg-board) {
    aspect-ratio: auto;
    min-height: calc(100cqw / var(--topic-aspect, 1.846));
    border: 0;
    background: transparent;
  }
  .topic-board-wrap :global(.svg-board-frame) {
    inset: 0 0 auto 0;
    height: calc(100cqw / var(--topic-aspect, 1.846));
  }
  .topic-board-wrap :global(.svg-board-cards) {
    position: relative;
    inset: auto;
    display: flex;
    align-items: flex-start;
    min-height: calc(100cqw / var(--topic-aspect, 1.846));
    padding-bottom: var(--topic-bottom, 0px);
  }
  .topic-grid {
    display: grid;
    grid-template-columns: repeat(var(--topic-cols, 3), minmax(0, 1fr));
    gap: 0.75rem;
    align-items: start;
  }
  /* In the column view the lanes stay side by side as columns (Columns Rule): up to three
     across a desktop board, one on a phone. Restated here because a component's unlayered rule
     for .topic-grid would beat the layered core .zone-columns rule. */
  .topic-queue.column-view .topic-grid {
    grid-template-columns: repeat(
      auto-fit,
      minmax(min(100%, calc(var(--note-col-w) + 1.5rem)), 1fr)
    );
    gap: 0.75rem 1.25rem;
  }
  .topic-done,
  .topic-empty {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  /* In a narrow lane the field takes the whole row and the + sits under its end. */
  .topic-composer {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .topic-composer textarea {
    flex: 1 1 14rem;
  }
  .topic-composer .btn-circle {
    flex: none;
  }
  .topic-dot-hint {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  @media (max-width: 48rem) {
    .topic-grid {
      grid-template-columns: 1fr;
    }
  }
  /* While the stage docks (the column view, or a phone) the queue is one column that grows the poster and the stage board scrolls it:
     a scroller of its own would hold the topic composer (sticky bottom: 0 anchors to the
     nearest scroller), so it could never dock at the board's lower edge. */
  :global(.stage[data-dock]) .topic-queue {
    height: auto;
    overflow: visible;
  }
</style>
