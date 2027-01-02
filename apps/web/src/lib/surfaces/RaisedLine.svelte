<script lang="ts">
  // What was raised against a decision before it was agreed (ADR 0081 §4): "agreed by everyone"
  // alone would hide the not yet that changed it.
  import { raisedEntryText, raisedOutcomeText, type DecisionRaised } from '@libcon/engine';

  interface Props {
    readonly raised: DecisionRaised;
    readonly testid?: string;
  }

  let { raised, testid = 'decision-raised' }: Props = $props();
</script>

<div class="raised-line" data-testid={testid}>
  <p><span class="font-semibold">Raised before it was agreed:</span></p>
  <ul>
    {#each raised.by as entry, index (index)}
      <li>{raisedEntryText(entry)}</li>
    {/each}
  </ul>
  <p>{raisedOutcomeText(raised)}</p>
</div>

<style>
  .raised-line {
    font-size: 0.8125rem;
    opacity: 0.85;
  }
  .raised-line p {
    margin: 0;
  }
  .raised-line ul {
    margin: 0;
    padding-left: 1rem;
    list-style: disc;
  }
</style>
