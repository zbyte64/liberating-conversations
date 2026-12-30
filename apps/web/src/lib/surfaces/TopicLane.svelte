<script lang="ts">
  // One lane of the topic queue: a zone of the notes board (or a grid column when the board
  // has no drawing), holding its topics with their dot controls, outcome and time-box editors.
  import type { FlowView } from '@libcon/agent-peer';
  import type { Snippet } from 'svelte';

  import CardSource from '#lib/notes/CardSource.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import FaceText from '#lib/notes/FaceText.svelte';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import NoteTear from '#lib/notes/NoteTear.svelte';
  import { noteTarget } from '#lib/prompt-answers';
  import type { BoardCard } from './board';
  import { inkOfCard, tiltOf } from './board';
  import type { BoardRect } from './svg-board';
  import {
    effectiveTopicMeta,
    topicLaneGuide,
    topicOutcomeOf,
    topicTimeBoxEdit,
    TOPIC_MAX_MINUTES,
    TOPIC_MIN_MINUTES,
    TOPIC_OUTCOME_OPTIONS,
    type QueueTopic,
    type TopicColumn,
  } from './topics';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface LaneStyle {
    readonly width?: string;
    readonly marginLeft?: string;
    readonly marginTop?: string;
    readonly minHeight?: string;
  }

  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly column: TopicColumn;
    /** The lane's zone box on the SVG board, or undefined when the grid draws the lanes. */
    readonly bounds: BoardRect | undefined;
    readonly entries: readonly QueueTopic[];
    readonly currentNoteId: string | undefined;
    readonly revealed: boolean;
    readonly showVotes: boolean;
    readonly canVote: boolean;
    /** True when this step lets the person write topics: their own then edit in place. */
    readonly canWrite: boolean;
    readonly dotsLeft: number;
    readonly takeBackLocked: boolean;
    /** True when this lane holds the round's current topic. */
    readonly active: boolean;
    /** True when at least one topic sits in this lane. */
    readonly occupied: boolean;
    /** True when the topic notes artifact lets authors tag outcome and time box. */
    readonly topicCardsDeclared: boolean;
    readonly prompt: string | undefined;
    readonly votesId: string | undefined;
    readonly laneStyle: LaneStyle;
    /** The topic composer, when this lane is where a new topic lands (above its topics). */
    readonly composer?: Snippet | undefined;
  }

  let {
    view,
    ownPeerId,
    column,
    bounds,
    entries,
    currentNoteId,
    revealed,
    showVotes,
    canVote,
    canWrite,
    dotsLeft,
    takeBackLocked,
    active,
    occupied,
    topicCardsDeclared,
    prompt,
    votesId,
    laneStyle,
    composer,
  }: Props = $props();

  const actions = useRoomActions();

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

  function setOutcome(card: BoardCard, raw: string): void {
    actions.dispatch(build.setTopicOutcome(card.artifactId, card.noteId, topicOutcomeOf(raw)));
  }

  function setTimeBox(card: BoardCard, raw: string): void {
    const edit = topicTimeBoxEdit(raw);
    if (edit.kind === 'ignore') return;
    actions.dispatch(
      build.setTopicTimeBox(
        card.artifactId,
        card.noteId,
        edit.kind === 'clear' ? null : edit.minutes,
      ),
    );
  }
</script>

<section
  class="topic-column"
  class:topic-lane={bounds !== undefined}
  class:prompt-stack={bounds === undefined}
  data-testid="topic-column"
  data-column={column.id}
  data-role={column.role}
  data-active={bounds !== undefined && active ? 'true' : undefined}
  data-occupied={bounds !== undefined && occupied ? 'true' : undefined}
  aria-labelledby={bounds !== undefined ? `topic-column-${column.id}` : `zone-prompt-${column.id}`}
  style:width={bounds !== undefined ? laneStyle.width : undefined}
  style:margin-left={bounds !== undefined ? laneStyle.marginLeft : undefined}
  style:margin-top={bounds !== undefined ? laneStyle.marginTop : undefined}
  style:min-height={bounds !== undefined ? laneStyle.minHeight : undefined}
>
  {#if bounds !== undefined}
    <h2 id={`topic-column-${column.id}`} class="topic-column-title sr-only">
      {column.label}
    </h2>
    <p class="topic-lane-count" aria-hidden="true">
      <span class="topic-column-count" data-testid="topic-column-count">{entries.length}</span>
    </p>
  {:else}
    <ZonePrompt
      structureId={view.structureId}
      groupId={column.id}
      label={column.label}
      {prompt}
      count={entries.length}
    />
    <span class="sr-only" data-testid="topic-column-count">{entries.length}</span>
  {/if}
  {@render composer?.()}
  {#if entries.length === 0}
    {#if composer === undefined}
      <p class="topic-column-empty" data-testid="topic-column-empty">
        {topicLaneGuide(column.role)}
      </p>
    {/if}
  {:else}
    <ul class="topic-list note-grid">
      {#each entries as entry (entry.card.noteId)}
        {@const isCurrent = entry.card.noteId === currentNoteId}
        {@const ownTopic = canWrite && !canVote && entry.card.owner === ownPeerId}
        {@const meta = effectiveTopicMeta(entry.card, view.topicDefaults)}
        {@const editsTopic = topicCardsDeclared && entry.card.owner === ownPeerId}
        <li
          class="topic-unit"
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
            <FaceText
              text={entry.card.text}
              editable={ownTopic}
              label="your topic"
              textClass="topic-card-text"
              textTestId="topic-card-text"
              editTestId="topic-card-edit"
              inputTestId="topic-card-edit-input"
              onSave={(text) =>
                actions.dispatch(build.editNote(entry.card.artifactId, entry.card.noteId, text))}
              onDelete={() =>
                actions.dispatch(build.deleteNote(entry.card.artifactId, entry.card.noteId))}
            />
            {#if entry.card.source !== undefined}
              <CardSource source={entry.card.source} />
            {/if}
            {#if ownTopic}
              <NoteTear
                note={entry.card.noteId}
                testId="topic-card-tear"
                onTear={() =>
                  actions.dispatch(build.deleteNote(entry.card.artifactId, entry.card.noteId))}
              />
            {/if}
            <footer class="topic-card-foot note-foot">
              <span class="note-author topic-author">{entry.card.ownerName}</span>
              <!-- While dots are cast, reactions would show support before the count does. -->
              {#if !canVote}
                <NoteReactions
                  target={noteTarget(entry.card.noteId)}
                  about={`${entry.card.ownerName}'s topic`}
                />
              {/if}
            </footer>
            {#if showVotes || canVote || isCurrent || meta !== undefined || editsTopic}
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
                        data-participate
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
                {#if meta !== undefined}
                  <p class="topic-meta" data-testid="topic-meta">{meta}</p>
                {/if}
                {#if editsTopic}
                  <div class="topic-edit" data-testid="topic-edit">
                    <label class="topic-edit-field">
                      <span class="sr-only">Outcome for {entry.card.text}</span>
                      <select
                        class="select select-xs"
                        data-testid="topic-outcome"
                        aria-label={`Outcome for ${entry.card.text}`}
                        value={entry.card.outcome ?? ''}
                        onchange={(event) => setOutcome(entry.card, event.currentTarget.value)}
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
                        min={TOPIC_MIN_MINUTES}
                        max={TOPIC_MAX_MINUTES}
                        step="1"
                        data-testid="topic-minutes"
                        aria-label={`Time box in minutes for ${entry.card.text}`}
                        value={entry.card.timeBoxMinutes ?? ''}
                        onchange={(event) => setTimeBox(entry.card, event.currentTarget.value)}
                      />
                      <span class="topic-minutes-label">min</span>
                    </label>
                  </div>
                {/if}
              </div>
            {/if}
          </article>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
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
  /* Topics keep the shared face width: a narrow lane stacks them, a wide one (a lone queue
     lane) sets them side by side in rows instead of stretching each across the board. */
  .topic-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    grid-auto-rows: max-content;
    justify-content: center;
    align-items: start;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .topic-unit {
    display: flex;
    flex-direction: column;
    min-width: 0;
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
  /* The answer row inherits the note ink on its text lines; the Now chip keeps the inverted
     paper text of a `.note-tag` and lines up with the row's pills. */
  .topic-now {
    align-self: center;
    color: var(--color-ink-1);
  }
  .topic-votes {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    opacity: 0.85;
  }
  .topic-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.9rem;
    min-height: 1.6rem;
    padding: 0 0.4rem;
    border: 1.5px solid color-mix(in oklab, var(--color-ink-text) 60%, transparent);
    border-radius: 999px;
    background: transparent;
    color: var(--color-ink-text);
    cursor: pointer;
  }
  .topic-dot:hover {
    background: color-mix(in oklab, var(--color-ink-text) 10%, transparent);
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
  .topic-dot.on {
    border-color: var(--color-ink-text);
  }
  .topic-dot.on .dot-mark {
    background: var(--color-ink-text);
  }
  /* In the column view a lane's topics are the shared note grid (Columns Rule): one per row on
     a phone, several in a lone full-width lane. Restated here because a component's unlayered
     rule for .topic-list would beat the layered core .note-grid rule. */
  :global(.topic-queue.column-view) .topic-list {
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-col-w)));
    justify-content: start;
    gap: 0.75rem;
  }
  :global(.topic-queue.column-view) .topic-column {
    padding: 0.75rem 0;
    background: transparent;
  }
  :global(.topic-queue.column-view) .topic-dot {
    min-height: 2.75rem;
    min-width: 2.75rem;
  }
</style>
