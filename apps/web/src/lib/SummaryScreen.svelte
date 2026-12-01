<script lang="ts">
  import type { SummaryView } from '@libcon/agent-peer';

  // The screen shown between two structures of an LS string (ROADMAP Phase 3, bullet 5).
  //
  // The engine puts the summary up when the facilitator finishes a structure (`summarized`),
  // with the artifacts that structure left behind; `nextStructure` starts the next entry, with
  // the string's carry-overs applied. The last structure's summary is the string's closing
  // screen, so there is no "next structure" button then. The prompt comes from the structure's
  // own summary screen (its `summaryScreen` text, `{structure}` and `{next}` filled in).

  interface Props {
    readonly summary: SummaryView;
    readonly canFacilitate: boolean;
    readonly onNext: () => void;
  }

  let { summary, canFacilitate, onNext }: Props = $props();
</script>

<section class="card summary" aria-labelledby="summary-heading" data-testid="summary-screen">
  <h2 id="summary-heading" data-testid="summary-title">{summary.title}</h2>
  <p class="muted" data-testid="summary-structure">{summary.structureTitle}</p>
  <p data-testid="summary-prompt">{summary.prompt}</p>

  {#if summary.artifacts.length > 0}
    <section aria-labelledby="summary-artifacts-heading">
      <h3 id="summary-artifacts-heading">What came out</h3>
      <ul data-testid="summary-artifacts">
        {#each summary.artifacts as artifact, index (index)}
          <li data-testid="summary-artifact">
            <strong data-testid="summary-artifact-owner">{artifact.ownerName}</strong>
            <span class="muted">({artifact.label})</span>:
            <span data-testid="summary-artifact-text">{artifact.text}</span>
          </li>
        {/each}
      </ul>
    </section>
  {:else}
    <p class="muted" data-testid="summary-artifacts-empty">This structure collected nothing.</p>
  {/if}

  {#if canFacilitate}
    {#if summary.last}
      <p class="muted" data-testid="summary-last">
        That was the last structure of the string. The session is over.
      </p>
    {:else}
      <button type="button" data-testid="next-structure" onclick={onNext}>
        Go on to the next structure
      </button>
    {/if}
  {:else}
    <p class="muted" data-testid="summary-waiting">Waiting for the facilitator to go on.</p>
  {/if}
</section>
