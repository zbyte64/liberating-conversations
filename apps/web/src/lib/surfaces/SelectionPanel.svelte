<script lang="ts">
  // The derived role panel (role-scoped writer and selection, ADR 0050): shows the published
  // rule, the tally from the room's nominations, any tie handling, and the holder the rule
  // proposes. It never offers a pick: a facilitator or agent cannot choose the person.
  import type { FlowView } from '@libcon/agent-peer';

  import PhoneFold from '#lib/ui/PhoneFold.svelte';

  let { view }: { readonly view: FlowView } = $props();

  const selection = $derived(view.selection);

  /** The holder's name, or plain words when there is no meaningful choice yet. */
  const proposed = $derived.by(() => {
    if (selection === undefined) return '';
    if (selection.holder === null) return 'No nomination yet.';
    return selection.holderName ?? selection.holder;
  });

  /** How the holder was chosen, in one line under the tally. */
  const methodLine = $derived.by(() => {
    if (selection === undefined) return '';
    switch (selection.method) {
      case 'most':
        return 'Most nominations.';
      case 'self-nominee':
        return 'Tied on nominations; chosen because they nominated themself.';
      case 'lot': {
        const candidates =
          selection.lot?.candidates
            .map((peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer)
            .join(', ') ?? '';
        const index = (selection.lot?.index ?? 0) + 1;
        return `Tied on nominations; chosen by lot (position ${index} of the tied candidates: ${candidates}).`;
      }
      default:
        return 'No nominations yet.';
    }
  });
</script>

{#snippet holderLine()}
  <p class="selection-holder" data-testid="selection-holder" data-holder={selection?.holder ?? ''}>
    <span class="label-caps selection-muted">Proposed:</span>
    <strong>{proposed}</strong>
  </p>
{/snippet}

{#if selection !== undefined}
  <!-- On a phone the panel folds to the proposed holder; "Show all" opens the rule and tally. -->
  <PhoneFold label="the derived proposal" testId="selection-fold" summary={holderLine}>
    <section
      class="selection-panel"
      aria-labelledby="selection-heading"
      data-testid="selection-panel"
    >
      <header class="selection-head">
        <h2 id="selection-heading" class="label-caps selection-muted">Derived proposal</h2>
        <p class="selection-rule selection-muted text-sm" data-testid="selection-rule">
          {selection.rule}
        </p>
      </header>

      {@render holderLine()}

      {#if selection.counts.length > 0}
        <ul class="selection-tally" aria-label="Nomination tally" data-testid="selection-tally">
          {#each selection.counts as entry (entry.peer)}
            <li
              class="selection-count"
              data-testid="selection-count"
              data-peer={entry.peer}
              data-count={entry.count}
            >
              <span>{entry.name}</span>
              <strong>{entry.count}</strong>
              {#if entry.selfNominee}
                <span class="selection-self selection-muted label-caps">self-nominated</span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <p class="selection-method selection-muted text-sm" data-testid="selection-method">
        {methodLine}
      </p>
    </section>
  </PhoneFold>
{/if}

<style>
  /* A region on the board's field, never a box: the labels and the field set it apart. */
  .selection-panel {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .selection-muted {
    color: color-mix(in oklab, var(--color-base-content) 75%, transparent);
  }
  .selection-head {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .selection-holder {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.4rem;
  }
  .selection-tally {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 0.9rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .selection-count {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3rem;
    font-size: 0.875rem;
  }
  .selection-self {
    font-size: 0.75rem;
  }
  .selection-method {
    margin: 0;
  }
</style>
