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
      ? 'block text-xs font-normal tracking-normal'
      : 'text-xs font-normal tracking-normal'}
    data-testid="relayed-by"
  >
    relayed by {name}
  </span>
{/if}
