<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { boardFontFace, boardSrcdoc, loadBoardFont } from '#lib/surfaces/board-frame';
  import { boardAspect } from '#lib/surfaces/svg-board';
  import { diffStrings, type DiffableString } from '#lib/proposal-diff';

  /**
   * Strings other people (or an agent) proposed for the room before it starts. Each is diffed
   * against the string the host is building; the host accepts or rejects it.
   */
  interface Props {
    readonly proposals: FlowView['proposals'];
    readonly current: DiffableString | null;
    readonly canDecide: boolean;
    readonly onDecide: (type: 'acceptProposal' | 'rejectProposal', proposalId: string) => void;
    /** Answer an agenda expansion proposal (ADR 0053); null clears this person's answer. */
    readonly onAnswer?: (proposalId: string, option: 'agree' | 'not-yet' | 'object' | null) => void;
    /** The room kind fixed at creation (ADR 0073 §1): nouns follow the deciding members. */
    readonly assembly?: 'agents' | null;
  }

  let { proposals, current, canDecide, onDecide, onAnswer, assembly = null }: Props = $props();

  function consentSummary(consent: NonNullable<FlowView['proposals'][number]['consent']>): string {
    const parts = [
      `${consent.agree} agree`,
      `${consent.notYet} not yet`,
      `${consent.objects} object`,
      `${consent.noAnswer} no answer`,
    ];
    const noun =
      assembly === 'agents'
        ? consent.eligible === 1
          ? 'agent'
          : 'agents'
        : consent.eligible === 1
          ? 'person'
          : 'people';
    return `${parts.join(' · ')} of ${consent.eligible} ${noun}`;
  }

  const expansion = $derived(
    proposals.length > 0 && proposals.every((proposal) => proposal.kind === 'agenda-expansion'),
  );

  // Board previews use the same embedded-Archivo frame as the room's boards.
  // Undefined until loaded; '' when the font could not be fetched (the fallback stack draws).
  let fontCss = $state<string | undefined>(boardFontFace() || undefined);
  $effect(() => {
    if (fontCss !== undefined) return;
    let active = true;
    void loadBoardFont().then((css) => {
      if (active) fontCss = css;
    });
    return () => {
      active = false;
    };
  });
</script>

<section
  class="flex flex-col gap-4"
  aria-labelledby="proposal-heading"
  data-testid="proposal-panel"
>
  <h2 id="proposal-heading" class="text-sm font-semibold">
    {expansion ? 'Agenda expansion' : 'Proposed strings'}
  </h2>
  <p class="text-xs leading-relaxed opacity-75" data-testid="proposal-help">
    {#if expansion}
      The agreed agenda expands into one structure per topic, in the order the topics were written.
      Every eligible {assembly === 'agents' ? 'agent' : 'person'} answers Agree, Not yet or Object; it
      runs only once the room agrees. Return to agenda leaves the string as it was and no item runs.
    {:else}
      Accept makes this string the draft the session will start; Reject keeps the draft you have.
    {/if}
  </p>
  {#each proposals as proposal (proposal.id)}
    {@const diff = diffStrings(proposal.base ?? current, proposal.string)}
    <article
      class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
      data-testid="proposal"
      data-proposal={proposal.id}
    >
      <h3 class="font-semibold" data-testid="proposal-title">{proposal.title}</h3>
      <p class="text-sm text-base-content/70">
        proposed by <span data-testid="proposal-author">{proposal.byName}</span>
        {#if proposal.agent}
          <span class="badge badge-outline badge-sm" data-testid="proposal-agent-badge">agent</span>
        {/if}
      </p>
      {#if proposal.detail}
        <p class="text-sm opacity-80" data-testid="proposal-detail">{proposal.detail}</p>
      {/if}
      {#if proposal.kind === 'agenda-expansion' && proposal.consent}
        <div
          class="flex flex-col gap-2 rounded-field bg-base-100 p-3"
          data-testid="expansion-consent"
        >
          <p class="text-sm" data-testid="expansion-consent-status">
            {consentSummary(proposal.consent)}
          </p>
          {#if onAnswer}
            <div class="flex flex-wrap gap-2">
              {#each [['agree', 'Agree'], ['not-yet', 'Not yet'], ['object', 'Object']] as [option, label] (option)}
                <button
                  type="button"
                  class="btn btn-sm {proposal.consent.mine === option
                    ? 'btn-primary'
                    : 'btn-outline'}"
                  data-testid="expansion-answer-{option}"
                  aria-pressed={proposal.consent.mine === option}
                  onclick={() =>
                    onAnswer(
                      proposal.id,
                      proposal.consent?.mine === option
                        ? null
                        : (option as 'agree' | 'not-yet' | 'object'),
                    )}
                >
                  {label}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
      <ul class="font-mono text-sm" data-testid="proposal-diff">
        {#each diff.lines as line, index (index)}
          <li data-kind={line.kind} class:opacity-75={line.kind === 'detail'}>{line.text}</li>
        {/each}
      </ul>
      {#each diff.custom as customStructure, customIndex (customIndex)}
        <section
          class="flex flex-col gap-3 rounded-field bg-base-100 p-3 text-sm"
          data-testid="proposal-custom"
          data-structure={customStructure.structureId}
        >
          <header class="flex flex-wrap items-baseline gap-2">
            <h4 class="font-semibold" data-testid="proposal-custom-title">
              {customStructure.title}
            </h4>
            <span class="badge badge-outline badge-sm" data-testid="proposal-custom-badge">
              Custom
            </span>
            {#if customStructure.attribution?.authors}
              <span class="opacity-75">
                by {customStructure.attribution.authors}
                {#if customStructure.attribution.note}
                  — {customStructure.attribution.note}
                {/if}
              </span>
            {/if}
          </header>
          {#each customStructure.steps as step, index (step.id + ':' + index)}
            <article class="flex flex-col gap-2" data-testid="proposal-custom-step">
              <h5 class="font-semibold" data-testid="proposal-custom-step-title">
                {index + 1}. {step.title}
              </h5>
              <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                <dt class="font-semibold">Grouping</dt>
                <dd data-testid="proposal-custom-grouping">{step.grouping}</dd>
                <dt class="font-semibold">Rounds</dt>
                <dd data-testid="proposal-custom-rounds">{step.rounds}</dd>
                <dt class="font-semibold">Tempo</dt>
                <dd data-testid="proposal-custom-tempo">{step.tempo}</dd>
                <dt class="font-semibold">Roles</dt>
                <dd data-testid="proposal-custom-roles">{step.roles}</dd>
                <dt class="font-semibold">Routing</dt>
                <dd data-testid="proposal-custom-routing">{step.routing}</dd>
                <dt class="font-semibold">Visibility</dt>
                <dd data-testid="proposal-custom-visibility">{step.visibility}</dd>
              </dl>
              {#if step.artifacts.length > 0}
                <ul class="flex flex-col gap-1 text-xs" data-testid="proposal-custom-artifacts">
                  {#each step.artifacts as artifact, artifactIndex (artifact.label + ':' + artifactIndex)}
                    <li data-testid="proposal-custom-artifact">
                      <strong class="font-semibold">{artifact.label}</strong> ({artifact.kind}) —
                      scope
                      {artifact.scope}, carry {artifact.carry}, held {artifact.held}, reveal
                      {artifact.reveal}
                    </li>
                  {/each}
                </ul>
              {/if}
              {#if step.board && fontCss !== undefined}
                <div class="proposal-board-scroll" data-scroll-x>
                  <iframe
                    class="proposal-board-preview"
                    style:aspect-ratio={boardAspect(step.board.svg)}
                    sandbox="allow-same-origin"
                    title={step.board.title ?? step.board.id ?? 'Board preview'}
                    data-testid="proposal-board-preview"
                    srcdoc={boardSrcdoc(step.board.svg, fontCss)}
                  ></iframe>
                </div>
              {/if}
            </article>
          {/each}
        </section>
      {/each}
      <div class="flex gap-2">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          data-testid="accept-proposal"
          disabled={!canDecide ||
            (proposal.kind === 'agenda-expansion' && proposal.consent?.status !== 'agreed')}
          onclick={() => onDecide('acceptProposal', proposal.id)}
        >
          {proposal.kind === 'agenda-expansion' ? 'Run this agenda' : 'Accept'}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          data-testid="reject-proposal"
          disabled={!canDecide}
          onclick={() => onDecide('rejectProposal', proposal.id)}
        >
          {proposal.kind === 'agenda-expansion' ? 'Return to agenda' : 'Reject'}
        </button>
      </div>
    </article>
  {/each}
</section>

<style>
  /* Keep a board preview wide enough that its authored labels stay legible on a phone; the
     preview scrolls sideways inside its own card instead of shrinking the diagram. */
  .proposal-board-scroll {
    overflow-x: auto;
    border: 1px solid var(--color-base-300);
    border-radius: var(--radius-field);
  }
  .proposal-board-preview {
    display: block;
    width: 100%;
    min-width: 34rem;
    border: 0;
    background: transparent;
  }
</style>
