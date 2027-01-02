<script lang="ts">
  // Who follows a proposal or decision up (ADR 0079). "none yet" is an answer the room gave,
  // shown as open rather than hidden, so an untaken decision reads as untaken.
  import { FOLLOW_UP_NONE_YET, followUpText } from '@libcon/engine';

  interface Props {
    readonly followUp: string;
    /** Who set it on the board after the decision; absent when it came with the proposal. */
    readonly setBy?: string | undefined;
    readonly testid?: string;
  }

  let { followUp, setBy, testid = 'proposal-follow-up-line' }: Props = $props();
  const open = $derived(followUp === FOLLOW_UP_NONE_YET);
</script>

<p class="proposal-meta" data-testid={testid} data-open={open ? 'true' : undefined}>
  <span class="font-semibold">Follow-up:</span>
  {#if open}
    <span class="italic">none yet</span>
  {:else}
    {followUpText(followUp, setBy)}
  {/if}
</p>
