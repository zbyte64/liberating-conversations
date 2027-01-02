<script lang="ts">
  // Why a proposal or decision is made: the situation it answers (ADR 0049), said as a reason so
  // it isn't read as part of the decision's own words.
  import WholeDates from '#lib/notes/WholeDates.svelte';

  interface Props {
    readonly driver: string;
    readonly testid?: string;
  }

  let { driver, testid = 'proposal-driver-line' }: Props = $props();
</script>

<p class="proposal-meta" data-testid={testid}>
  <span class="font-semibold">Why:</span>
  <WholeDates text={driver} />
</p>
