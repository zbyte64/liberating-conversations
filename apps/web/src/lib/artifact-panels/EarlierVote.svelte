<script lang="ts">
  import { Dot } from '@lucide/svelte';

  import { iconClass } from '#lib/icon-roles';
  import { formatPoints } from '#lib/surfaces/budget';

  /** What an earlier vote gave this card, as a fact in its answer row. */
  interface Props {
    readonly vote: { readonly dots: number; readonly points?: number };
  }

  let { vote }: Props = $props();
</script>

<span class="note-fact" data-testid="earlier-vote">
  <Dot size={14} class={iconClass('thing')} aria-hidden="true" />
  {vote.points !== undefined
    ? `${formatPoints(vote.points)} in the last vote`
    : `${vote.dots} ${vote.dots === 1 ? 'dot' : 'dots'} in the last vote`}
</span>
