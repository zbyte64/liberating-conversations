<script lang="ts">
  // The verdict board (per-card consent; ADR 0035 §7, ADR 0049). Steps of a consent round share
  // this surface: proposals with optional driver/review/rule, clarifying questions and replies,
  // held reactions, the held consent verdict (agree / not yet / object), amendments with a
  // strategy choice and the proposer's confirmation, re-consent on unresolved proposals only,
  // and the recorded decisions. "No answer yet" is never shown as a not-yet verdict.
  import type { ArtifactView, ChoiceView } from '@libcon/agent-peer';
  import {
    consentOptionLabel,
    consentOptions,
    reworkArtifactOf,
    reworkNotesFor,
  } from '@libcon/agent-peer';
  import RangeOfTolerance from './RangeOfTolerance.svelte';
  import { verdictBoardModel } from './verdict-view';
  import { effectiveTopicMeta } from './topics';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { inkOfCard, tiltOf } from './board';
  import type { SurfaceProps } from './props';
  import { revealOpenPhrase } from './sealed';
  import StepComposer from '../room/StepComposer.svelte';
  import OwnCardEditor from '../room/OwnCardEditor.svelte';
  import { canEditOwnCard } from '../room/composer';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /** The edit forms of this person's own proposals, keyed by note id, for a face tap. */
  let ownEditors = $state<Record<string, { startEditing: () => void } | undefined>>({});
  const consentChoices = $derived(view.choices.filter((choice) => choice.consent));
  const surfaceArtifacts = $derived(view.surface?.artifacts ?? []);

  /** The proposals artifact of this round: the consent choice's `of`, or a surfaced notes artifact. */
  const proposalsId = $derived(
    consentChoices[0]?.of ??
      surfaceArtifacts.find(
        (id) =>
          id === 'proposals' ||
          view.artifacts.some(
            (artifact) =>
              artifact.artifactId === id &&
              artifact.kind === 'notes' &&
              artifact.attachTo === undefined &&
              artifact.versioned === true,
          ),
      ) ??
      null,
  );

  /** The proposal cards visible in this step. */
  const proposalCards = $derived(
    proposalsId === null
      ? []
      : view.artifacts.filter(
          (artifact) =>
            artifact.artifactId === proposalsId &&
            artifact.kind === 'notes' &&
            artifact.noteId !== undefined,
        ),
  );

  /** The attached notes artifact of this phase (questions or reactions), if any. */
  const attachedId = $derived(
    surfaceArtifacts.find((id) => {
      if (id === proposalsId) return false;
      return view.artifacts.some(
        (artifact) =>
          artifact.artifactId === id &&
          artifact.kind === 'notes' &&
          artifact.attachTo === proposalsId,
      );
    }) ?? null,
  );
  const attachedArtifact = $derived(
    attachedId === null
      ? undefined
      : view.artifacts.find((artifact) => artifact.artifactId === attachedId),
  );
  const attachedHeld = $derived(attachedArtifact?.held === true);
  const isReactions = $derived(attachedId === 'reactions');
  const isDecisionsStep = $derived(surfaceArtifacts.includes('decisions'));
  const isResolveStep = $derived(view.stepId === 'resolve');

  /** The effective outcome/time-box meta for an agenda topic card, if this is a topic artifact. */
  function topicMetaOf(card: ArtifactView): string | undefined {
    return card.topic === true
      ? effectiveTopicMeta(
          { outcome: card.outcome, timeBoxMinutes: card.timeBoxMinutes },
          view.topicDefaults,
        )
      : undefined;
  }

  /** The proposal writer when no consent choice is showing and this is the propose step. */
  const writeArtifacts = $derived(
    view.artifacts.filter(
      (artifact) =>
        artifact.kind === 'notes' &&
        artifact.attachTo === undefined &&
        surfaceArtifacts.includes(artifact.artifactId),
    ),
  );

  /** What a held consent ballot says before the reveal: how many answered, never what. */
  function sealedText(cast: number, reveal: 'release' | 'step-end' | 'gate' | undefined): string {
    const who =
      cast === 0
        ? 'No one has responded yet.'
        : `${cast} ${cast === 1 ? 'person has' : 'people have'} responded.`;
    return `${who} The tallies open ${revealOpenPhrase(reveal, 'them')}.`;
  }

  /** The live amendment notes hanging on one proposal. */
  function reworkNotesOf(rework: { artifactId: string }, cardId: string): ArtifactView[] {
    return reworkNotesFor(view.artifacts, rework.artifactId, cardId).filter(
      (note): note is ArtifactView => note.noteId !== undefined,
    );
  }

  /** Attached notes (questions or reactions) hanging on one proposal card, in write order. */
  function attachedNotesOf(
    artifactId: string,
    cardId: string,
  ): { readonly note: ArtifactView; readonly replies: readonly ArtifactView[] }[] {
    const notes = view.artifacts.filter(
      (artifact) =>
        artifact.artifactId === artifactId &&
        artifact.kind === 'notes' &&
        artifact.noteId !== undefined &&
        artifact.text.trim() !== '',
    );
    const roots = notes.filter((note) => note.attachedTo === cardId);
    return roots.map((note) => ({
      note,
      replies: notes.filter((reply) => reply.replyTo === note.noteId),
    }));
  }

  /** The choice artifact behind the amendment strategy picker, when the step has one. */
  const strategyChoice = $derived.by(() => {
    const consentChoice = consentChoices[0];
    const amendments =
      consentChoice === undefined ? undefined : reworkArtifactOf(view.artifacts, consentChoice.of);
    if (amendments === undefined) return undefined;
    return view.choices.find(
      (choice) =>
        !choice.consent &&
        choice.of === amendments.artifactId &&
        (choice.options ?? []).some((option) => option.id === 'defer'),
    );
  });

  let drafts = $state<Record<string, string>>({});
  let attachDrafts = $state<Record<string, string>>({});
  let replyDrafts = $state<Record<string, string>>({});
  let editDrafts = $state<Record<string, string>>({});

  $effect(() => {
    void view.stepId;
    drafts = {};
    attachDrafts = {};
    replyDrafts = {};
    editDrafts = {};
  });

  function addRework(event: SubmitEvent, rework: { artifactId: string }, cardId: string): void {
    event.preventDefault();
    const text = (drafts[cardId] ?? '').trim();
    if (text === '') return;
    actions.saveNote(rework.artifactId, text, cardId);
    drafts[cardId] = '';
  }

  function addAttached(event: SubmitEvent, artifactId: string, cardId: string): void {
    event.preventDefault();
    const key = `${artifactId}:${cardId}`;
    const text = (attachDrafts[key] ?? '').trim();
    if (text === '') return;
    actions.saveNote(artifactId, text, cardId);
    attachDrafts[key] = '';
  }

  function addReply(event: SubmitEvent, artifactId: string, questionId: string): void {
    event.preventDefault();
    const text = (replyDrafts[questionId] ?? '').trim();
    if (text === '') return;
    actions.saveNote(artifactId, text, undefined, undefined, { replyTo: questionId });
    replyDrafts[questionId] = '';
  }

  function labelOf(choice: ChoiceView): string {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === choice.artifactId && artifact.kind === 'choice',
      )?.label ?? 'Consent'
    );
  }

  /** The strategy a participant chose on one amendment note. */
  function strategyOf(choice: ChoiceView, noteId: string): string | null {
    return choice.cards.find((card) => card.noteId === noteId)?.mine ?? null;
  }
</script>

<section
  class="spec-sieve verdict-board"
  class:column-view={column}
  data-testid="verdict-board"
  aria-labelledby="verdict-heading"
>
  <h2 id="verdict-heading" class="sr-only">Verdicts</h2>

  {#if view.consentLoop !== undefined}
    <p class="text-sm opacity-80" data-testid="verdict-loop-rule">
      This consent loop runs at most {view.consentLoop.max}
      {view.consentLoop.max === 1 ? 'pass' : 'passes'} by rule (pass {view.consentLoop.passes} of
      {view.consentLoop.max}); after that unresolved items stay unresolved and the round moves on.
    </p>
  {/if}

  {#if consentChoices.length === 0 && isDecisionsStep}
    <!-- Record decisions step: agreed decisions are recorded from the tally. -->
    <section class="flex min-w-0 flex-col gap-3" data-testid="decisions-panel">
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId="decisions"
          label="Decisions"
          count={proposalCards.length}
          noun="proposal"
          answers={false}
        />
        {#if proposalCards.length === 0}
          <p class="text-base-content/70">No proposals were written in this round.</p>
        {:else}
          <ul class="verdict-list">
            {#each proposalCards as card (card.noteId)}
              {@const decisionSymbols = symbolsOf(card.text)}
              {@const decision = view.artifacts.find(
                (artifact) =>
                  artifact.kind === 'notes' &&
                  artifact.artifactId === 'decisions' &&
                  artifact.text === card.text,
              )}
              {@const topicMeta = topicMetaOf(card)}
              <li
                class="verdict-card"
                data-testid="decision-card"
                data-note={card.noteId}
                data-recorded={decision !== undefined ? 'true' : 'false'}
              >
                <article
                  class="proposal-sheet note-face panel-note"
                  data-note-id={card.noteId}
                  style:background={inkOfCard(card, view.roster)}
                  style:--tilt="{tiltOf(card.noteId ?? '')}deg"
                >
                  <p class="proposal-text note-text">
                    {#if decisionSymbols}
                      <span class="note-symbol" aria-hidden="true">
                        {decisionSymbols.join(' ')}
                      </span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </p>
                  <footer class="note-foot">
                    <span class="note-author">{card.ownerName}</span>
                  </footer>
                </article>
                <div class="note-strip">
                  {#if topicMeta !== undefined}
                    <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
                  {/if}
                  {#if card.driver !== undefined}
                    <p class="proposal-meta" data-testid="decision-driver">{card.driver}</p>
                  {/if}
                  {#if (isResolveStep && card.version !== undefined && card.version > 1) || card.review !== undefined || card.rule === 'lazy-consent'}
                    <p class="flex flex-wrap gap-x-2 text-xs text-base-content/75">
                      {#if isResolveStep && card.version !== undefined && card.version > 1}
                        <span class="note-meta">version {card.version}</span>
                      {/if}
                      {#if card.review !== undefined}
                        <span class="note-meta" data-testid="decision-review">
                          review {card.review}
                        </span>
                      {/if}
                      {#if card.rule === 'lazy-consent'}
                        <span class="note-meta" data-testid="decision-rule">
                          lazy-consent rule
                        </span>
                      {/if}
                    </p>
                  {/if}
                  {#if decision === undefined}
                    <p class="verdict-outcome" data-testid="decision-unrecorded">
                      <strong>Not recorded</strong>
                      <span class="opacity-75"> · the proposal did not reach consent.</span>
                    </p>
                  {:else}
                    <p class="verdict-outcome" data-testid="decision-recorded">
                      <strong>Recorded</strong>
                      <span class="opacity-75"> · agreed by consent.</span>
                    </p>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </section>
  {:else if consentChoices.length === 0 && attachedId !== null}
    <!-- Clarifying questions / quick reactions: attached notes on each proposal. -->
    <section class="flex min-w-0 flex-col gap-3" data-testid="attached-proposals">
      {#if proposalCards.length === 0}
        <p class="text-base-content/70" data-testid="verdict-empty">
          Nothing to decide yet. Proposals appear here when someone writes one.
        </p>
      {:else}
        <p class="text-sm opacity-75" data-testid="attached-prompt">
          {isReactions
            ? 'Write a few sentences on how each proposal lands. Reactions open together when the step ends.'
            : 'Hang your question on the proposal; the proposal’s author answers under it.'}
        </p>
        <ul class="verdict-list">
          {#each proposalCards as card (card.noteId)}
            {@const cardSymbols = symbolsOf(card.text)}
            {@const notes = attachedNotesOf(attachedId, card.noteId ?? '')}
            {@const topicMeta = topicMetaOf(card)}
            <li class="verdict-card" data-testid="attached-card" data-note={card.noteId}>
              <article
                class="proposal-sheet note-face panel-note"
                data-note-id={card.noteId}
                style:background={inkOfCard(card, view.roster)}
                style:--tilt="{tiltOf(card.noteId ?? '')}deg"
              >
                <p class="proposal-text note-text" data-testid="verdict-card-text">
                  {#if cardSymbols}
                    <span class="note-symbol" aria-hidden="true">{cardSymbols.join(' ')}</span>
                    <span class="sr-only">{card.text}</span>
                  {:else}
                    {card.text}
                  {/if}
                </p>
                <footer class="note-foot">
                  <span class="note-author">{card.ownerName}</span>
                </footer>
              </article>
              <div class="note-strip">
                {#if topicMeta !== undefined}
                  <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
                {/if}
                {#if card.driver !== undefined}
                  <p class="proposal-meta" data-testid="proposal-driver-line">{card.driver}</p>
                {/if}
                {#if (isResolveStep && card.version !== undefined && card.version > 1) || card.review !== undefined || card.rule === 'lazy-consent'}
                  <p class="flex flex-wrap gap-x-2 text-xs text-base-content/75">
                    {#if isResolveStep && card.version !== undefined && card.version > 1}
                      <span class="note-meta">version {card.version}</span>
                    {/if}
                    {#if card.review !== undefined}
                      <span class="note-meta" data-testid="proposal-review-line">
                        review {card.review}
                      </span>
                    {/if}
                    {#if card.rule === 'lazy-consent'}
                      <span class="note-meta" data-testid="proposal-rule-line">
                        lazy-consent rule
                      </span>
                    {/if}
                  </p>
                {/if}

                {#if notes.length > 0}
                  <ul class="flex flex-col gap-2" data-testid="attached-notes">
                    {#each notes as entry (entry.note.noteId)}
                      {@const noteSymbols = symbolsOf(entry.note.text)}
                      <li
                        class="attached-note note-face"
                        data-testid="attached-note"
                        data-note={entry.note.noteId}
                        data-note-id={entry.note.noteId}
                        style:background={inkOfCard(entry.note, view.roster)}
                        style:--tilt="{tiltOf(entry.note.noteId ?? '')}deg"
                      >
                        <p class="note-text">
                          {#if noteSymbols}
                            <span class="note-symbol" aria-hidden="true">
                              {noteSymbols.join(' ')}
                            </span>
                            <span class="sr-only">{entry.note.text}</span>
                          {:else}
                            {entry.note.text}
                          {/if}
                        </p>
                        <footer class="note-foot">
                          <span class="note-author">{entry.note.ownerName}</span>
                          {#if entry.note.held}
                            <AudienceTag audience="you" />
                          {/if}
                        </footer>
                        {#if !isReactions}
                          <ul class="flex flex-col gap-1 pl-3" data-testid="question-replies">
                            {#each entry.replies as reply (reply.noteId)}
                              {@const replySymbols = symbolsOf(reply.text)}
                              <li
                                class="attached-reply note-face"
                                data-testid="question-reply"
                                data-note={reply.noteId}
                                data-note-id={reply.noteId}
                                style:background={inkOfCard(reply, view.roster)}
                              >
                                <p class="note-text">
                                  {#if replySymbols}
                                    <span class="note-symbol" aria-hidden="true">
                                      {replySymbols.join(' ')}
                                    </span>
                                    <span class="sr-only">{reply.text}</span>
                                  {:else}
                                    {reply.text}
                                  {/if}
                                </p>
                                <footer class="note-foot">
                                  <span class="note-author">{reply.ownerName}</span>
                                </footer>
                              </li>
                            {/each}
                          </ul>
                          <form
                            class="flex items-end gap-2"
                            data-testid="reply-form"
                            data-note={entry.note.noteId}
                            onsubmit={(event) =>
                              addReply(event, attachedId, entry.note.noteId ?? '')}
                          >
                            <label class="min-w-0 flex-1">
                              <span class="sr-only">Answer {entry.note.text}</span>
                              <input
                                type="text"
                                class="input input-sm w-full"
                                placeholder="Answer the question…"
                                maxlength="2000"
                                data-testid="reply-input"
                                data-note-composer={attachedId}
                                bind:value={replyDrafts[entry.note.noteId ?? '']}
                              />
                            </label>
                            <button
                              type="submit"
                              class="btn btn-primary btn-sm"
                              data-testid="reply-save"
                            >
                              Reply
                            </button>
                          </form>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                {/if}

                {#if !(attachedHeld && !notes.some((entry) => entry.note.owner === ownPeerId)) || isReactions}
                  <form
                    class="flex items-end gap-2"
                    data-testid="attached-form"
                    data-note={card.noteId}
                    onsubmit={(event) => addAttached(event, attachedId, card.noteId ?? '')}
                  >
                    <label class="min-w-0 flex-1">
                      <span class="sr-only">
                        {isReactions ? 'Reaction' : 'Question'} for {card.text}
                      </span>
                      <textarea
                        class="textarea textarea-sm w-full"
                        rows="2"
                        maxlength="2000"
                        placeholder={isReactions
                          ? 'A few sentences on how it lands…'
                          : 'What do you need to know?'}
                        data-testid="attached-input"
                        data-note={card.noteId}
                        data-note-composer={attachedId}
                        bind:value={attachDrafts[`${attachedId}:${card.noteId ?? ''}`]}></textarea>
                    </label>
                    <button
                      type="submit"
                      class="btn btn-primary btn-sm"
                      data-testid="attached-save"
                      disabled={(
                        attachDrafts[`${attachedId}:${card.noteId ?? ''}`] ?? ''
                      ).trim() === ''}
                    >
                      {isReactions ? 'Add reaction' : 'Add question'}
                    </button>
                  </form>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else if consentChoices.length === 0}
    {#if proposalCards.length > 0}
      <ul class="verdict-list" data-testid="proposal-cards">
        {#each proposalCards as card (card.noteId)}
          {@const cardSymbols = symbolsOf(card.text)}
          {@const topicMeta = topicMetaOf(card)}
          <li class="verdict-card" data-testid="proposal-card" data-note={card.noteId}>
            <article
              class="proposal-sheet note-face panel-note"
              data-note-id={card.noteId}
              style:background={inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId ?? '')}deg"
            >
              {#if canEditOwnCard(card, ownPeerId)}
                <button
                  type="button"
                  class="note-body"
                  data-testid="composer-card-edit-start"
                  data-note={card.noteId}
                  aria-label={`Edit ${card.label}: ${card.text}`}
                  onclick={() => {
                    if (card.noteId !== undefined) ownEditors[card.noteId]?.startEditing();
                  }}
                >
                  <span class="proposal-text note-text">
                    {#if cardSymbols}
                      <span class="note-symbol" aria-hidden="true">{cardSymbols.join(' ')}</span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </span>
                  <span class="sr-only"> Edit</span>
                </button>
              {:else}
                <p class="proposal-text note-text">
                  {#if cardSymbols}
                    <span class="note-symbol" aria-hidden="true">{cardSymbols.join(' ')}</span>
                    <span class="sr-only">{card.text}</span>
                  {:else}
                    {card.text}
                  {/if}
                </p>
              {/if}
              <footer class="note-foot">
                <span class="note-author">{card.ownerName}</span>
              </footer>
            </article>
            <div class="note-strip">
              {#if topicMeta !== undefined}
                <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
              {/if}
              {#if card.driver !== undefined}
                <p class="proposal-meta" data-testid="proposal-driver-line">{card.driver}</p>
              {/if}
              {#if card.review !== undefined || card.rule === 'lazy-consent'}
                <p class="flex flex-wrap gap-x-2 text-xs text-base-content/75">
                  {#if card.review !== undefined}
                    <span class="note-meta" data-testid="proposal-review-line">
                      review {card.review}
                    </span>
                  {/if}
                  {#if card.rule === 'lazy-consent'}
                    <span class="note-meta" data-testid="proposal-rule-line">
                      lazy-consent rule
                    </span>
                  {/if}
                </p>
              {/if}
              {#if canEditOwnCard(card, ownPeerId)}
                <OwnCardEditor
                  bind:this={ownEditors[card.noteId ?? '']}
                  artifact={card}
                  {card}
                  showMeta={false}
                />
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
    {#if writeArtifacts.length > 0}
      <div class="verdict-write">
        <StepComposer
          artifacts={writeArtifacts}
          {ownPeerId}
          visibility={view.visibility}
          groupingKind={view.groupingKind}
          stepKey={`${view.structureIndex}:${view.stepId}:${view.round}`}
          routing={view.routing}
          myCard={view.myCard}
          roleHolders={view.roleHolders}
          canFacilitate={view.canFacilitate}
          nameOf={(peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer}
        />
      </div>
    {:else if proposalCards.length === 0}
      <p class="text-base-content/70" data-testid="verdict-empty">
        Nothing to decide yet. Proposals appear here when someone writes one.
      </p>
    {/if}
  {/if}

  {#each consentChoices as choice (choice.artifactId)}
    {@const model = verdictBoardModel(choice, view, consentOptionLabel, labelOf(choice))}
    {@const proposalArtifact = view.artifacts.find(
      (artifact) =>
        artifact.artifactId === choice.of &&
        artifact.kind === 'notes' &&
        artifact.versioned === true,
    )}
    <section
      class="flex min-w-0 flex-col gap-3"
      aria-labelledby={`zone-prompt-${choice.artifactId}`}
      data-testid="verdict-panel"
      data-artifact={choice.artifactId}
    >
      <div class="prompt-stack">
        <ZonePrompt
          structureId={view.structureId}
          groupId={choice.artifactId}
          label={labelOf(choice)}
          count={model.cards.length}
          noun="proposal"
          answers={false}
        />
        <header class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {#if choice.revealed}
            <p class="text-sm opacity-75" role="status" data-testid="verdict-open">
              The tallies are open.
            </p>
          {:else}
            <p class="text-sm opacity-75" role="status" data-testid="verdict-sealed">
              {sealedText(
                view.sealed.find((entry) => entry.artifactId === choice.artifactId)?.cast ?? 0,
                view.sealed.find((entry) => entry.artifactId === choice.artifactId)?.reveal,
              )}
            </p>
          {/if}
        </header>

        {#if model.rangeLine !== null}
          <p class="text-sm opacity-80" data-testid="verdict-range">
            {model.rangeLine}
          </p>
        {/if}

        {#if model.rangeOfTolerance !== null}
          <RangeOfTolerance />
        {/if}

        {#if model.lazyConsentRule !== undefined}
          <p class="rounded-box bg-base-200 px-3 py-2 text-sm" data-testid="verdict-lazy-rule">
            <strong>Lazy-consent rule in force</strong>
            {#if model.lazyConsentRule.by !== undefined}
              <span class="opacity-75">
                (agreed by the room{model.lazyConsentRule.by !== undefined
                  ? `, proposed by ${model.lazyConsentRule.by}`
                  : ''})
              </span>
            {/if}: silence at the gate deadline counts as consent for this step.
            <span class="opacity-75">“{model.lazyConsentRule.text}”</span>
          </p>
        {/if}

        {#if choice.hidden === true}
          <p class="text-sm opacity-75" role="status" data-testid="verdict-hidden">
            You step aside for this consent round; you answer next.
          </p>
        {:else if model.cards.length === 0}
          <p class="text-base-content/70" data-testid="verdict-empty-cards">
            No proposals to decide yet.
          </p>
        {:else}
          <ul class="verdict-list">
            {#each model.cards as card (card.noteId)}
              {@const rework = reworkArtifactOf(view.artifacts, choice.of)}
              {@const reworkNotes = rework === undefined ? [] : reworkNotesOf(rework, card.noteId)}
              <li class="verdict-card" data-testid="verdict-card" data-note={card.noteId}>
                <article
                  class="proposal-sheet note-face panel-note"
                  data-note-id={card.noteId}
                  style:background={inkOfCard(card, view.roster)}
                  style:--tilt="{tiltOf(card.noteId)}deg"
                >
                  <p class="proposal-text note-text" data-testid="verdict-card-text">
                    {#if symbolsOf(card.text)}
                      <span class="note-symbol" aria-hidden="true">
                        {symbolsOf(card.text)?.join(' ')}
                      </span>
                      <span class="sr-only">{card.text}</span>
                    {:else}
                      {card.text}
                    {/if}
                  </p>
                  <footer class="note-foot">
                    <span class="note-author">{card.ownerName}</span>
                  </footer>
                </article>

                <div class="note-strip">
                  {#if card.topicMeta !== undefined}
                    <p class="proposal-meta" data-testid="proposal-topic-meta">{card.topicMeta}</p>
                  {/if}
                  {#if card.driver !== undefined}
                    <p class="proposal-meta" data-testid="proposal-driver-line">{card.driver}</p>
                  {/if}
                  {#if card.showVersion || card.review !== undefined || card.rule === 'lazy-consent' || card.confirmed}
                    <p class="flex flex-wrap gap-x-2 text-xs text-base-content/75">
                      {#if card.showVersion}
                        <span class="note-meta" data-testid="proposal-version">
                          version {card.version}
                        </span>
                      {/if}
                      {#if card.review !== undefined}
                        <span class="note-meta" data-testid="proposal-review-line">
                          review {card.review}
                        </span>
                      {/if}
                      {#if card.rule === 'lazy-consent'}
                        <span class="note-meta" data-testid="proposal-rule-line">
                          lazy-consent rule
                        </span>
                      {/if}
                      {#if card.showVersion && card.confirmed}
                        <span class="note-meta" data-testid="proposal-confirmed">confirmed</span>
                      {/if}
                    </p>
                  {/if}

                  {#if proposalArtifact !== undefined && card.owner === ownPeerId && choice.revealed}
                    <form
                      class="flex flex-col gap-2"
                      data-testid="proposal-edit-form"
                      data-note={card.noteId}
                      onsubmit={(event) => {
                        event.preventDefault();
                        const text = (editDrafts[card.noteId] ?? card.text).trim();
                        if (text === '' || text === card.text) return;
                        actions.dispatch(
                          build.editNote(proposalArtifact.artifactId, card.noteId, text),
                        );
                        editDrafts[card.noteId] = text;
                      }}
                    >
                      <label class="min-w-0">
                        <span class="sr-only">Amend proposal text for {card.text}</span>
                        <textarea
                          class="textarea textarea-sm w-full"
                          rows="2"
                          maxlength="2000"
                          data-testid="proposal-edit-input"
                          data-note={card.noteId}
                          data-note-edit
                          value={editDrafts[card.noteId] ?? card.text}
                          oninput={(event) => {
                            editDrafts[card.noteId] = event.currentTarget.value;
                          }}></textarea>
                      </label>
                      <button
                        type="submit"
                        class="btn btn-sm btn-outline"
                        data-testid="proposal-edit-save"
                        data-note={card.noteId}
                      >
                        Save amended text
                      </button>
                    </form>
                  {/if}

                  <div
                    class="flex flex-wrap gap-2"
                    role="group"
                    aria-label="Verdict for {card.text}"
                  >
                    {#each consentOptions(choice) as option (option.id)}
                      <button
                        type="button"
                        class="btn btn-sm verdict-option"
                        aria-pressed={card.mine === option.id}
                        disabled={choice.readOnly === true}
                        data-testid="verdict-option"
                        data-option={option.id}
                        data-note={card.noteId}
                        onclick={() =>
                          actions.dispatch(
                            build.choose(
                              choice.artifactId,
                              card.noteId,
                              card.mine === option.id ? null : option.id,
                            ),
                          )}
                      >
                        {option.label}
                      </button>
                    {/each}
                  </div>

                  <p
                    class="verdict-outcome"
                    data-testid="verdict-outcome"
                    data-outcome={card.outcome}
                  >
                    <strong>{card.label}</strong>
                    <span class="opacity-75"> · {card.detail}</span>
                  </p>

                  {#if choice.revealed && choice.hidden !== true}
                    <ul
                      class="flex flex-wrap gap-x-4 gap-y-1 text-sm"
                      data-testid="verdict-tallies"
                    >
                      {#each card.tallies as tally (tally.option)}
                        <li data-testid="verdict-tally" data-option={tally.option}>
                          {consentOptionLabel(tally.option, tally.label)}:
                          <strong>{tally.count}</strong>
                        </li>
                      {/each}
                    </ul>
                    {#if card.lazyConsentNames.length > 0}
                      <p class="text-sm" data-testid="verdict-lazy-consented">
                        Counted as consent by the lazy-consent rule: {card.lazyConsentNames.join(
                          ', ',
                        )}.
                      </p>
                    {/if}
                    {#if card.noAnswerNames.length > 0}
                      <p class="text-sm opacity-80" data-testid="verdict-no-answer">
                        No answer yet: {card.noAnswerNames.join(', ')}.
                      </p>
                    {/if}
                    {#if card.superseded.length > 0}
                      <ul
                        class="flex flex-col gap-0.5 text-sm opacity-75"
                        data-testid="verdict-superseded"
                      >
                        {#each card.superseded as old (old.version)}
                          <li>
                            Version {old.version} tally (superseded): {old.summary || 'no verdicts'}
                          </li>
                        {/each}
                      </ul>
                    {/if}
                  {/if}

                  {#if card.outcome === 'awaiting' && card.owner === ownPeerId && !card.confirmed}
                    <button
                      type="button"
                      class="btn btn-sm btn-outline"
                      data-testid="confirm-proposal"
                      data-note={card.noteId}
                      onclick={() =>
                        actions.dispatch(build.confirmProposal(choice.of, card.noteId))}
                    >
                      Confirm amended text
                    </button>
                  {/if}

                  {#if card.rework}
                    <div
                      class="verdict-rework"
                      data-testid="verdict-rework"
                      data-note={card.noteId}
                    >
                      {#if rework === undefined}
                        <p class="text-sm opacity-75">
                          {card.outcome === 'clarify'
                            ? 'This proposal goes back to clarifying questions.'
                            : 'Resolve it together: someone names what would meet the objection.'}
                        </p>
                      {:else}
                        <p class="text-sm opacity-75">
                          {card.outcome === 'clarify'
                            ? 'This proposal goes back to clarifying questions; an amendment can also change it.'
                            : 'Rework this card: attach an amendment note and choose a strategy.'}
                        </p>
                        {#if reworkNotes.length > 0}
                          <ul class="flex flex-col gap-1" data-testid="rework-notes">
                            {#each reworkNotes as note (note.noteId)}
                              {@const reworkSymbols = symbolsOf(note.text)}
                              <li class="note-unit">
                                <article
                                  class="rework-note note-face panel-note"
                                  data-testid="rework-note"
                                  data-note={note.noteId}
                                  data-note-id={note.noteId}
                                  style:background={inkOfCard(note, view.roster)}
                                  style:--tilt="{tiltOf(note.noteId ?? '')}deg"
                                >
                                  <p class="note-text">
                                    {#if reworkSymbols}
                                      <span class="note-symbol" aria-hidden="true">
                                        {reworkSymbols.join(' ')}
                                      </span>
                                      <span class="sr-only">{note.text}</span>
                                    {:else}
                                      {note.text}
                                    {/if}
                                  </p>
                                  <footer class="note-foot">
                                    <span class="note-author">
                                      {note.ownerName}{#if note.relayedBy}
                                        <RelayedBy name={note.relayedBy} />{/if}
                                    </span>
                                  </footer>
                                </article>
                                {#if strategyChoice !== undefined}
                                  <div
                                    class="note-strip"
                                    role="group"
                                    aria-label="Strategy for {note.text}"
                                    data-testid="strategy-options"
                                    data-note={note.noteId}
                                  >
                                    {#each strategyChoice.options as option (option.id)}
                                      <button
                                        type="button"
                                        class="btn btn-xs"
                                        class:btn-primary={strategyOf(
                                          strategyChoice,
                                          note.noteId ?? '',
                                        ) === option.id}
                                        aria-pressed={strategyOf(
                                          strategyChoice,
                                          note.noteId ?? '',
                                        ) === option.id}
                                        data-testid="strategy-option"
                                        data-option={option.id}
                                        data-note={note.noteId}
                                        onclick={() =>
                                          actions.dispatch(
                                            build.choose(
                                              strategyChoice.artifactId,
                                              note.noteId ?? '',
                                              strategyOf(strategyChoice, note.noteId ?? '') ===
                                                option.id
                                                ? null
                                                : option.id,
                                            ),
                                          )}
                                      >
                                        {option.label}
                                      </button>
                                    {/each}
                                  </div>
                                {/if}
                              </li>
                            {/each}
                          </ul>
                        {/if}
                        <form
                          class="flex items-end gap-2"
                          data-testid="rework-form"
                          data-note={card.noteId}
                          onsubmit={(event) => addRework(event, rework, card.noteId)}
                        >
                          <label class="min-w-0 flex-1">
                            <span class="sr-only">{rework.label} for {card.text}</span>
                            <textarea
                              class="textarea textarea-sm w-full"
                              rows="2"
                              maxlength="2000"
                              placeholder="What would change it?"
                              data-testid="rework-input"
                              data-note={card.noteId}
                              data-note-composer={rework.artifactId}
                              bind:value={drafts[card.noteId]}></textarea>
                          </label>
                          <button
                            type="submit"
                            class="btn btn-primary btn-sm"
                            data-testid="rework-save"
                            disabled={(drafts[card.noteId] ?? '').trim() === ''}
                          >
                            Add amendment note
                          </button>
                        </form>
                      {/if}
                    </div>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </section>
  {/each}
</section>

<style>
  .verdict-write {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(100%, 40rem);
  }
  .verdict-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, min(100%, var(--note-w)));
    align-items: start;
    gap: 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .verdict-board.column-view .verdict-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .verdict-board.column-view .btn {
    min-height: 2.75rem;
  }
  .verdict-option {
    color: var(--color-base-content);
    background: transparent;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 45%, transparent);
    border-radius: var(--radius-field, 0.625rem);
  }
  .verdict-option:hover {
    background: color-mix(in oklab, var(--color-base-content) 8%, transparent);
  }
  .verdict-option[aria-pressed='true'],
  .verdict-option[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .verdict-board.column-view .verdict-option {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .verdict-option {
      min-height: 2.75rem;
    }
  }
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .rework-note {
    min-width: 0;
  }
  .proposal-meta {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.8;
  }
  .note-meta {
    font-size: 0.75rem;
  }
  .verdict-outcome {
    margin: 0;
    font-size: 0.875rem;
  }
  .verdict-rework {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in oklab, var(--color-base-content) 18%, transparent);
  }
</style>
