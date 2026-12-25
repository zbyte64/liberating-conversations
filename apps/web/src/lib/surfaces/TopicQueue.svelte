<script lang="ts">
  // The topic queue (ADR 0035 §6, Lean Coffee): the grid of To discuss / Discussing / Discussed
  // ordered by the revealed dot vote. The round's topic is round k's k-th ranked card — a view
  // rule, not engine state. Before the vote opens the topics stay in write order and only the
  // sealed count is shown; each round's keep-going / move-on poll sits under the current topic.
  import { untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';

  import type { BoardCard } from './board';
  import { inkOfCard, tiltOf } from './board';
  import { asCard, type SurfaceProps } from './props';
  import { sealedOf, sealedSentence } from './sealed';
  import SvgBoard from './SvgBoard.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { boardAspect, type BoardRect, type SvgBoardApi } from './svg-board';
  import {
    effectiveTopicMeta,
    topicColumns,
    topicLaneOf,
    topicQueue,
    topicRoundOf,
    topicVotesFromRungs,
    topicsInColumn,
    TOPIC_OUTCOME_OPTIONS,
    type QueueTopic,
    type TopicColumn,
  } from './topics';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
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
      const current: Record<string, number> = {};
      for (const count of view.dots) {
        if (count.forId !== topicArtifactId) continue;
        if (count.forNote === undefined || !topicIds.has(count.forNote)) continue;
        current[count.forNote] = (current[count.forNote] ?? 0) + count.dots;
      }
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
  const occupiedZones = $derived(
    columns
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
      : columns.find((column) => column.id === topicLaneOf(current, columns))?.id,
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

  function topicKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
  }

  function myDotOn(card: BoardCard): boolean {
    return view.myDots.some(
      (dot) =>
        dot.forOwner === card.owner && dot.forId === card.artifactId && dot.forNote === card.noteId,
    );
  }

  function castDot(card: BoardCard): void {
    if (votesId === undefined) return;
    if (takeBackLocked && myDotOn(card)) return;
    actions.dispatch(
      build.vote({
        artifactId: votesId,
        forOwner: card.owner,
        forId: card.artifactId,
        noteFor: card.noteId,
      }),
    );
  }

  function tallyOf(optionId: string): number {
    return pollCard?.tallies.find((tally) => tally.option === optionId)?.count ?? 0;
  }
</script>

{#snippet topicLane(column: TopicColumn, bounds: BoardRect | undefined)}
  {@const entries = laneEntries.get(column.id) ?? []}
  <section
    class="topic-column"
    class:topic-lane={bounds !== undefined}
    class:prompt-stack={bounds === undefined}
    data-testid="topic-column"
    data-column={column.id}
    data-role={column.role}
    data-active={bounds !== undefined && activeLaneId === column.id ? 'true' : undefined}
    data-occupied={bounds !== undefined && occupiedZones.includes(column.id) ? 'true' : undefined}
    aria-labelledby={bounds !== undefined
      ? `topic-column-${column.id}`
      : `zone-prompt-${column.id}`}
    style:width={bounds !== undefined ? `${bounds.width * 100}%` : undefined}
    style:margin-left={bounds !== undefined ? laneLeft(column) : undefined}
    style:margin-top={bounds !== undefined ? laneTop(bounds) : undefined}
    style:min-height={bounds !== undefined ? laneHeight(bounds) : undefined}
  >
    {#if bounds !== undefined}
      <h3 id={`topic-column-${column.id}`} class="topic-column-title sr-only">
        {column.label}
      </h3>
      <p class="topic-lane-count" aria-hidden="true">
        <span class="topic-column-count" data-testid="topic-column-count">{entries.length}</span>
      </p>
    {:else}
      <ZonePrompt
        structureId={view.structureId}
        groupId={column.id}
        label={column.label}
        prompt={declaredZones.find((zone) => zone.id === column.id)?.prompt}
        count={entries.length}
      />
      <span class="sr-only" data-testid="topic-column-count">{entries.length}</span>
    {/if}
    {#if entries.length === 0}
      <p class="topic-column-empty" data-testid="topic-column-empty">Nothing here.</p>
    {:else}
      <ul class="topic-list">
        {#each entries as entry (entry.card.noteId)}
          {@const isCurrent = entry.card.noteId === queue.currentNoteId}
          {@const symbols = symbolsOf(entry.card.text)}
          <li
            class="topic-unit note-unit"
            data-testid="topic-card"
            data-note={entry.card.noteId}
            data-owner={entry.card.owner}
            data-status={entry.status}
            data-rank={revealed ? entry.rank : undefined}
            data-current={isCurrent ? 'true' : undefined}
          >
            <article
              class="topic-card note-face"
              class:current={isCurrent}
              data-note-id={entry.card.noteId}
              style:background={inkOfCard(entry.card, view.roster)}
              style:--tilt="{tiltOf(entry.card.noteId)}deg"
            >
              <p class="topic-card-text note-text" data-testid="topic-card-text">
                {#if symbols}
                  <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                  <span class="sr-only">{entry.card.text}</span>
                {:else}
                  {entry.card.text}
                {/if}
              </p>
              <footer class="topic-card-foot note-foot">
                <span class="note-author topic-author">{entry.card.ownerName}</span>
              </footer>
            </article>
            <div class="note-strip topic-strip">
              {#if showVotes || canVote}
                <div class="topic-card-actions">
                  {#if showVotes}
                    <span class="topic-votes" data-testid="topic-votes">
                      {entry.votes}
                      {entry.votes === 1 ? 'vote' : 'votes'}
                    </span>
                  {/if}
                  {#if canVote}
                    {@const dotted = myDotOn(entry.card)}
                    <button
                      type="button"
                      class="topic-dot"
                      class:on={dotted}
                      data-testid="topic-dot"
                      data-note={entry.card.noteId}
                      aria-pressed={dotted}
                      aria-label={dotted
                        ? 'Take your dot back'
                        : `Give a dot to ${entry.card.text}`}
                      disabled={(!dotted && dotsLeft <= 0) || (dotted && takeBackLocked)}
                      onclick={(event) => {
                        event.stopPropagation();
                        castDot(entry.card);
                      }}
                    >
                      <span class="dot-mark" aria-hidden="true"></span>
                      {#if dotted}
                        <span class="sr-only">Your dot</span>
                      {/if}
                    </button>
                  {/if}
                </div>
              {/if}
              {#if isCurrent}
                <span class="note-tag topic-now" data-testid="topic-now">Now</span>
              {/if}
              {#if effectiveTopicMeta(entry.card, view.topicDefaults)}
                <p class="topic-meta" data-testid="topic-meta">
                  {effectiveTopicMeta(entry.card, view.topicDefaults)}
                </p>
              {/if}
              {#if topicCardsDeclared && entry.card.owner === ownPeerId}
                <div class="topic-edit" data-testid="topic-edit">
                  <label class="topic-edit-field">
                    <span class="sr-only">Outcome for {entry.card.text}</span>
                    <select
                      class="select select-xs"
                      data-testid="topic-outcome"
                      aria-label={`Outcome for ${entry.card.text}`}
                      value={entry.card.outcome ?? ''}
                      onchange={(event) => {
                        const value = event.currentTarget.value;
                        actions.dispatch(
                          build.setTopicOutcome(
                            entry.card.artifactId,
                            entry.card.noteId,
                            value === '' ? null : (value as 'report' | 'explore' | 'decide'),
                          ),
                        );
                      }}
                    >
                      <option value="">No outcome</option>
                      {#each TOPIC_OUTCOME_OPTIONS as option (option.id)}
                        <option value={option.id}>{option.label}</option>
                      {/each}
                    </select>
                  </label>
                  <label class="topic-edit-field">
                    <span class="sr-only">Time box in minutes for {entry.card.text}</span>
                    <input
                      class="input input-xs topic-minutes"
                      type="number"
                      min="1"
                      max="120"
                      step="1"
                      data-testid="topic-minutes"
                      aria-label={`Time box in minutes for ${entry.card.text}`}
                      value={entry.card.timeBoxMinutes ?? ''}
                      onchange={(event) => {
                        const raw = event.currentTarget.value.trim();
                        if (raw === '') {
                          actions.dispatch(
                            build.setTopicTimeBox(entry.card.artifactId, entry.card.noteId, null),
                          );
                          return;
                        }
                        const parsed = Number(raw);
                        if (!Number.isFinite(parsed)) return;
                        const minutes = Math.min(120, Math.max(1, Math.round(parsed)));
                        actions.dispatch(
                          build.setTopicTimeBox(entry.card.artifactId, entry.card.noteId, minutes),
                        );
                      }}
                    />
                    <span class="topic-minutes-label">min</span>
                  </label>
                </div>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/snippet}

<section
  class="topic-queue"
  class:column-view={column}
  data-testid="topic-queue"
  aria-label="Topic queue"
>
  <header class="topic-head">
    <h2 class="topic-title">Topics</h2>
    {#if sealedVotes}
      <p class="topic-sealed" role="status" data-testid="topic-queue-sealed">
        {sealedSentence(sealedVotes)}
        <span class="topic-sealed-note">Topics stay in the order they were written.</span>
      </p>
    {:else if discussion}
      <p class="topic-round" data-testid="topic-round">
        Round {queue.round}{#if current}: now discussing “{current.card.text}”{:else}: the queue is
          clear{/if}
      </p>
    {/if}
  </header>

  {#if canWriteTopics}
    <form class="topic-composer" onsubmit={addTopic} data-testid="topic-composer">
      <label class="sr-only" for="topic-composer-input">Write a topic</label>
      <textarea
        id="topic-composer-input"
        class="textarea w-full text-base"
        data-testid="topic-input"
        data-note-composer={topicArtifactId}
        rows="2"
        maxlength="2000"
        placeholder={column
          ? 'Write a topic you want to talk about…'
          : 'Write a topic you want to talk about… Enter to add'}
        bind:value={topicDraft}
        onkeydown={topicKey}></textarea>
      <button
        type="submit"
        class="btn btn-primary btn-sm"
        data-testid="topic-add"
        disabled={topicDraft.trim() === ''}
      >
        Add topic
      </button>
    </form>
  {/if}

  {#if canVote}
    <p class="topic-dot-hint" data-testid="topic-dot-hint">
      {dotsLeft > 0
        ? `You have ${dotsLeft} ${dotsLeft === 1 ? 'dot' : 'dots'} to spend on the topics you most want to talk about.`
        : 'Your dots are placed. Tap a dotted topic to take one back.'}
    </p>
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
      >
        {#each columns as column (column.id)}
          {@const bounds = laneBounds.get(column.id)}
          {#if bounds !== undefined}
            {@render topicLane(column, bounds)}
          {/if}
        {/each}
      </SvgBoard>
    </div>
  {:else}
    <div class="topic-grid" style:--topic-cols={columns.length}>
      {#each columns as column (column.id)}
        {@render topicLane(column, undefined)}
      {/each}
    </div>
  {/if}

  {#if queueDone}
    <p class="topic-done" data-testid="topic-queue-done">
      Every topic has had its turn. The queue is clear.
    </p>
  {/if}

  {#if choice !== undefined && pollCard !== undefined && current !== undefined}
    <section
      class="topic-poll"
      data-testid="topic-poll"
      data-artifact={choice.artifactId}
      aria-labelledby="topic-poll-title"
    >
      <h3 id="topic-poll-title" class="label-caps opacity-80">Keep going or move on?</h3>
      <p class="topic-poll-question" data-testid="topic-poll-topic">{current.card.text}</p>
      {#if !pollRevealed}
        <p class="topic-poll-sealed" role="status" data-testid="topic-poll-sealed">
          {sealedSentence(sealedPoll ?? { cast: 0, reveal: 'step-end' })}
        </p>
      {/if}
      <div class="topic-poll-options" role="group" aria-label="Poll for this topic">
        {#each choice.options as option (option.id)}
          {@const mine = pollCard.mine === option.id}
          <button
            type="button"
            class="btn btn-sm topic-poll-option"
            aria-pressed={mine}
            data-testid="topic-poll-option"
            data-option={option.id}
            onclick={() =>
              actions.dispatch(
                build.choose(choice.artifactId, pollCard.noteId, mine ? null : option.id),
              )}
          >
            <span>{option.label}</span>
            {#if pollRevealed}
              <span class="topic-poll-count" data-testid="topic-poll-count">
                {tallyOf(option.id)}
              </span>
            {/if}
          </button>
        {/each}
      </div>
      {#if pollCard.mine !== null}
        <p class="topic-poll-mine" data-testid="topic-poll-mine">
          You chose {choice.options.find((option) => option.id === pollCard.mine)?.label ??
            pollCard.mine}.
        </p>
      {/if}
    </section>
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
  .topic-title {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(1.5rem, 2.4vw, 2rem);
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
    max-width: 60rem;
    margin-inline: auto;
    container-type: inline-size;
  }
  /* The drawing keeps its proportions at the top of the board; the board's own box (paper
     frame) and the lanes grow with the cards, so a topic in a lane is never hidden. */
  .topic-board-wrap :global(.svg-board) {
    aspect-ratio: auto;
    min-height: calc(100cqw / var(--topic-aspect, 1.846));
    border: 1.5px solid color-mix(in oklab, var(--color-base-content) 14%, transparent);
    border-radius: 1.25rem;
    background: color-mix(in oklab, var(--color-base-100) 40%, transparent);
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
  .topic-queue.column-view .topic-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .topic-queue.column-view .topic-unit {
    width: min(100%, var(--note-col-w));
    margin-inline: auto;
  }
  .topic-queue.column-view .topic-column {
    padding: 0.75rem 0;
    background: transparent;
  }
  .topic-queue.column-view .topic-dot,
  .topic-queue.column-view .topic-poll-option {
    min-height: 2.75rem;
    min-width: 2.75rem;
  }
  .topic-column {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.75rem;
    border-radius: 1rem;
    background: color-mix(in oklab, var(--color-base-200) 80%, transparent);
    min-width: 0;
  }
  .topic-column[data-role='discussing'] {
    background: color-mix(in oklab, var(--color-accent) 12%, var(--color-base-200));
  }
  /* On the lanes board each lane lays over its zone and grows with the cards it holds; its
     dashed frame is drawn here so it follows the content, while the drawing shows through. */
  .topic-column.topic-lane {
    position: relative;
    flex: none;
    gap: 0.4rem;
    /* Leave room for the count pill before the first card. */
    padding: 1.85rem 0.5rem 0.6rem;
    border: 2px dashed color-mix(in oklab, var(--color-base-content) 18%, transparent);
    border-radius: var(--radius-field, 0.625rem);
    background: color-mix(in oklab, var(--color-base-content) 3%, transparent);
    box-sizing: border-box;
    overflow: visible;
  }
  .topic-column.topic-lane[data-occupied] {
    background: color-mix(in oklab, var(--color-base-content) 7%, transparent);
    border-style: solid;
    border-color: color-mix(in oklab, var(--color-base-content) 36%, transparent);
  }
  .topic-column.topic-lane[data-active] {
    background: color-mix(in oklab, var(--color-accent) 16%, transparent);
    border: 3px solid color-mix(in oklab, var(--color-accent) 90%, transparent);
  }
  .topic-lane-count {
    position: absolute;
    top: 0.35rem;
    right: 0.45rem;
    display: flex;
    justify-content: flex-end;
    margin: 0;
  }
  .topic-lane-count .topic-column-count {
    background: color-mix(in oklab, var(--color-base-100) 75%, transparent);
    border-color: color-mix(in oklab, var(--color-base-content) 45%, transparent);
  }
  /* A lane card keeps the shared face size; the lane grows with it. */
  .topic-lane .topic-author,
  .topic-lane .topic-votes {
    white-space: nowrap;
  }
  .topic-column-title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    opacity: 0.85;
  }
  .topic-column-count {
    font-variant-numeric: tabular-nums;
    border: 1px solid currentColor;
    border-radius: 999px;
    padding: 0 0.4rem;
    font-size: 0.75rem;
  }
  .topic-column-empty {
    margin: 0;
    padding: 0.25rem 0.5rem;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 75%, transparent);
  }
  .topic-list {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .topic-unit {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-width: 0;
  }
  .topic-unit .note-strip {
    width: 100%;
    margin-inline: 0;
  }
  .topic-card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .topic-card {
    min-height: var(--note-min-h);
  }
  .topic-card.current {
    outline: 3px solid var(--color-base-content);
    outline-offset: 2px;
  }
  .topic-meta {
    margin: 0;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    opacity: 0.85;
  }
  .topic-edit {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  .topic-edit-field {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.75rem;
  }
  .topic-minutes {
    width: 4.2rem;
  }
  .topic-minutes-label {
    opacity: 0.75;
  }
  .topic-card-foot {
    justify-content: space-between;
  }
  .topic-votes {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    opacity: 0.85;
  }
  .topic-done,
  .topic-empty {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  .topic-poll {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.85rem 1rem;
    border-radius: 1rem;
    background: var(--color-base-200);
  }
  .topic-poll-question {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.125rem;
  }
  .topic-poll-sealed,
  .topic-poll-mine {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .topic-poll-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .topic-poll-option {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .topic-poll-option:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .topic-poll-option[aria-pressed='true'],
  .topic-poll-option[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .topic-poll-count {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  .topic-composer {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.4rem;
    width: min(100%, 40rem);
  }
  .topic-dot-hint {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.75;
  }
  .topic-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.9rem;
    min-height: 1.6rem;
    padding: 0 0.4rem;
    border: 1.5px solid color-mix(in oklab, var(--color-base-content) 55%, transparent);
    border-radius: 999px;
    background: transparent;
    color: var(--color-base-content);
    cursor: pointer;
  }
  .topic-dot:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .topic-dot:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .topic-dot .dot-mark {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 999px;
    border: 1.5px solid currentColor;
  }
  .topic-dot.on .dot-mark {
    background: var(--color-base-content);
  }
  @media (max-width: 48rem) {
    .topic-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
