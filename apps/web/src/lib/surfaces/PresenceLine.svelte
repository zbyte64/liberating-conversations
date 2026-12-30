<script lang="ts">
  // Who was there when a decision was recorded (ADR 0081), so a thin yes reads as one.
  import type { DecisionPresence } from '@libcon/engine';

  interface Props {
    readonly presence: DecisionPresence;
    readonly testid?: string;
  }

  let { presence, testid = 'decision-presence' }: Props = $props();
</script>

<ul class="presence-line" data-testid={testid}>
  <li data-testid="presence-agreed">
    <span class="font-semibold">Agreed:</span>
    {presence.agreed.join(', ') || 'nobody'}
  </li>
  {#if presence.silent !== undefined}
    <li data-testid="presence-silent">
      <span class="font-semibold">Silent under the lazy-consent rule:</span>
      {presence.silent.join(', ')}
    </li>
  {/if}
  {#if presence.left !== undefined}
    <li data-testid="presence-left">
      <span class="font-semibold">Left before the decision:</span>
      {presence.left.join(', ')}
    </li>
  {/if}
  {#if presence.notDeciding !== undefined}
    <li data-testid="presence-not-deciding">
      <span class="font-semibold">In the room without a say:</span>
      {presence.notDeciding.join(', ')}
    </li>
  {/if}
</ul>

<style>
  .presence-line {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.8125rem;
    opacity: 0.85;
  }
</style>
