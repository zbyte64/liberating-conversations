<script lang="ts">
  /** The subtle "relayed by <name>" line on a value or card a proxy wrote for its author. */
  interface Props {
    readonly name?: string | undefined;
    readonly block?: boolean;
  }

  let { name, block = false }: Props = $props();
</script>

{#if name}
  <span
    class={block
      ? 'block text-xs font-normal tracking-normal opacity-60'
      : 'text-[0.7rem] font-normal tracking-normal opacity-60'}
    data-testid="relayed-by"
  >
    relayed by {name}
  </span>
{/if}
