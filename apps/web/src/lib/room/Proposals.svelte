<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';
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
          <li data-kind={line.kind}>{line.text}</li>
        {/each}
      </ul>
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
