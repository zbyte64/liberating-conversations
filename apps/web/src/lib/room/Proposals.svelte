<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
  import { boardSrcdoc } from '#lib/surfaces/board-frame';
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
  }

  let { proposals, current, canDecide, onDecide }: Props = $props();
</script>

<section
  class="flex flex-col gap-4"
  aria-labelledby="proposal-heading"
  data-testid="proposal-panel"
>
  <h2 id="proposal-heading" class="text-sm font-semibold">Proposed strings</h2>
  <p class="text-xs leading-relaxed opacity-75" data-testid="proposal-help">
    Accept makes this string the draft the session will start; Reject keeps the draft you have.
  </p>
  {#each proposals as proposal (proposal.id)}
    {@const diff = diffStrings(current, proposal.string)}
    <article
      class="flex flex-col gap-2 rounded-box bg-base-200 p-4"
      data-testid="proposal"
      data-proposal={proposal.id}
    >
      <h3 class="font-semibold" data-testid="proposal-title">{proposal.title}</h3>
      <p class="text-sm opacity-70">
        proposed by <span data-testid="proposal-author">{proposal.byName}</span>
        {#if proposal.agent}
          <span class="badge badge-outline badge-sm" data-testid="proposal-agent-badge">agent</span>
        {/if}
      </p>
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
              {#if step.board}
                <iframe
                  class="aspect-[16/9] w-full rounded-field border border-base-300"
                  sandbox="allow-same-origin"
                  title={step.board.title ?? step.board.id ?? 'Board preview'}
                  data-testid="proposal-board-preview"
                  srcdoc={boardSrcdoc(step.board.svg)}
                ></iframe>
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
          disabled={!canDecide}
          onclick={() => onDecide('acceptProposal', proposal.id)}
        >
          Accept
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          data-testid="reject-proposal"
          disabled={!canDecide}
          onclick={() => onDecide('rejectProposal', proposal.id)}
        >
          Reject
        </button>
      </div>
    </article>
  {/each}
</section>
