<script lang="ts">
  // The verdict board (per-card consent; ADR 0035 §7, ADR 0049). Steps of a consent round share
  // this surface: proposals with optional driver/review/rule, clarifying questions and replies,
  // held reactions, the held consent verdict (agree / not yet / object), amendments with a
  // strategy choice and the proposer's confirmation, re-consent on unresolved proposals only,
  // and the recorded decisions. "No answer yet" is never shown as a not-yet verdict.
  import type { ArtifactView, ChoiceView } from '@libcon/agent-peer';
  import { consentOptionLabel, reworkArtifactOf } from '@libcon/agent-peer';
  import RangeOfTolerance from './RangeOfTolerance.svelte';
  import { verdictBoardModel } from './verdict-view';
  import { effectiveTopicMeta } from './topics';

  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import CardSource from '#lib/notes/CardSource.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import PhoneFold from '#lib/ui/PhoneFold.svelte';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { inkOfCard, tiltOf } from './board';
  import type { SurfaceProps } from './props';
  import { revealOpenPhrase } from './sealed';
  import { takingPart } from '#lib/room/watching';
  import StepComposer from '../room/StepComposer.svelte';
  import OwnCardEditor from '../room/OwnCardEditor.svelte';
  import ConsentReasons from './ConsentReasons.svelte';
  import VerdictAttached from './VerdictAttached.svelte';
  import VerdictDecisions from './VerdictDecisions.svelte';
  import DriverLine from './DriverLine.svelte';
  import FollowUpLine from './FollowUpLine.svelte';
  import FoldPanel from '#lib/notes/FoldPanel.svelte';
  import FoldedLines from '#lib/notes/FoldedLines.svelte';
  import VerdictProposalCard from './VerdictProposalCard.svelte';
  import { canEditOwnCard } from '../room/composer';
  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  /** On a phone a consent panel's status, rule and range fold into one line (PhoneFold). */
  const phone = new MediaQuery('(max-width: 47.99rem)');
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
        : `${takingPart(view, cast)} ${cast === 1 ? 'has' : 'have'} responded.`;
    return `${who} The tallies open ${revealOpenPhrase(reveal, 'them')}.`;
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

  function labelOf(choice: ChoiceView): string {
    return (
      view.artifacts.find(
        (artifact) => artifact.artifactId === choice.artifactId && artifact.kind === 'choice',
      )?.label ?? 'Consent'
    );
  }
</script>

<section
  class="spec-sieve verdict-board"
  class:column-view={column}
  data-testid="verdict-board"
  aria-labelledby="verdict-heading"
>
  <h2 id="verdict-heading" class="sr-only">Verdicts</h2>

  {#snippet loopRule(loop: NonNullable<typeof view.consentLoop>)}
    <p class="text-sm opacity-80" data-testid="verdict-loop-rule">
      This consent loop runs at most {loop.max}
      {loop.max === 1 ? 'pass' : 'passes'} by rule (pass {loop.passes} of
      {loop.max}); after that unresolved items stay unresolved and the round moves on.
    </p>
  {/snippet}

  <!-- On a phone with consent panels the rule moves into each panel's fold. -->
  {#if view.consentLoop !== undefined && !(phone.current && consentChoices.length > 0)}
    {@const loop = view.consentLoop}
    {#snippet loopSummary()}
      {@render loopRule(loop)}
    {/snippet}
    <PhoneFold label="the consent loop rule" testId="verdict-loop-fold" summary={loopSummary}>
      {@render loopRule(loop)}
    </PhoneFold>
  {/if}

  {#if consentChoices.length === 0 && attachedId !== null && proposalCards.length > 1}
    <!-- Clarifying questions / reactions: an author may fold a duplicate proposal (ADR 0080). -->
    <FoldPanel
      artifactId={proposalCards[0]?.artifactId ?? ''}
      cards={proposalCards.flatMap((card) =>
        card.noteId !== undefined && card.withheld === undefined
          ? [
              {
                noteId: card.noteId,
                owner: card.owner,
                ownerName: card.ownerName,
                text: card.text,
                folded: card.folded,
              },
            ]
          : [],
      )}
      {ownPeerId}
      noun="proposal"
    />
  {/if}
  {#if consentChoices.length === 0 && isDecisionsStep}
    <!-- Record decisions step: agreed decisions are recorded from the tally. -->
    <VerdictDecisions {view} {ownPeerId} {proposalCards} {isResolveStep} {column} />
  {:else if consentChoices.length === 0 && attachedId !== null}
    <!-- Clarifying questions / quick reactions: attached notes on each proposal. -->
    <VerdictAttached
      {view}
      {ownPeerId}
      {proposalCards}
      {attachedId}
      {isReactions}
      {attachedHeld}
      {column}
    />
  {:else if consentChoices.length === 0}
    {#if proposalCards.length > 0}
      <ul class="verdict-list note-grid" data-testid="proposal-cards">
        {#each proposalCards as card (card.noteId)}
          {@const cardSymbols = symbolsOf(card.text)}
          {@const topicMeta = topicMetaOf(card)}
          <li class="verdict-card" data-testid="proposal-card" data-note={card.noteId}>
            <article
              class="proposal-sheet note-face panel-note"
              data-note-id={card.noteId}
              style:background={card.withheld?.placeholder === true
                ? 'var(--color-base-200)'
                : inkOfCard(card, view.roster)}
              style:--tilt="{tiltOf(card.noteId ?? '')}deg"
            >
              {#if card.withheld?.placeholder === true}
                <p class="proposal-text note-text" data-testid="withheld-placeholder">
                  Withheld for the group
                </p>
              {:else if canEditOwnCard(card, ownPeerId)}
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
              {#if card.withheld?.placeholder !== true && card.source !== undefined}
                <CardSource source={card.source} />
              {/if}
              {#if card.withheld?.placeholder !== true}
                <footer class="note-foot">
                  <span class="note-author">{card.ownerName}</span>
                </footer>
              {/if}
              <div class="note-strip">
                {#if topicMeta !== undefined}
                  <p class="proposal-meta" data-testid="proposal-topic-meta">{topicMeta}</p>
                {/if}
                {#if card.driver !== undefined}
                  <DriverLine driver={card.driver} />
                {/if}
                {#if card.followUp !== undefined}
                  <FollowUpLine followUp={card.followUp} />
                {/if}
                {#if card.review !== undefined || card.rule === 'lazy-consent'}
                  <p class="flex basis-full flex-wrap gap-x-2 text-xs opacity-80">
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
                <FoldedLines folded={card.folded} />
                {#if card.consentReasons !== undefined && consentChoices.length === 0}
                  <ConsentReasons reasons={card.consentReasons} />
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
            </article>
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
          level={3}
        />
        {#snippet status()}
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
        {/snippet}
        <!-- On a phone the status, the loop rule and the range fold to the status's one line
             above the proposals; "Show all" opens them. -->
        <PhoneFold label="how this round works" testId="verdict-intro-fold" summary={status}>
          <header class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            {@render status()}
          </header>
          {#if phone.current && view.consentLoop !== undefined}
            {@render loopRule(view.consentLoop)}
          {/if}
          {#if model.rangeLine !== null}
            <p class="text-sm opacity-80" data-testid="verdict-range">
              {model.rangeLine}
            </p>
          {/if}
          {#if model.rangeOfTolerance !== null}
            <RangeOfTolerance />
          {/if}
        </PhoneFold>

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
          <ul class="verdict-list note-grid consent-list">
            {#each model.cards as card (card.noteId)}
              <VerdictProposalCard {view} {ownPeerId} {choice} {card} {strategyChoice} />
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
  /* While the stage docks (the column view, or a phone) the proposal writer's row docks at the board's lower edge (ComposerForm): its
     box would start after the proposals and hold the sticky row below the fold, so the row
     joins the board's own column instead. */
  :global(.stage[data-dock] .stage-board) .verdict-write {
    display: contents;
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
  .verdict-card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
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
</style>
