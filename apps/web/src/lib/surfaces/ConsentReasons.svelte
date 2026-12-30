<script lang="ts">
  // The reasons given with a proposal's open not yet and object answers, once the consent
  // ballot is open: what the proposer and the room work from on questions and resolve.
  import type { ArtifactView } from '@libcon/agent-peer';

  interface Props {
    readonly reasons: NonNullable<ArtifactView['consentReasons']>;
  }

  let { reasons }: Props = $props();
</script>

<ul class="flex flex-col gap-0.5 text-sm" data-testid="proposal-reasons">
  {#each reasons as given (given.name)}
    <li data-testid="proposal-reason" data-option={given.option}>
      <strong>{given.name}</strong>
      ({given.option === 'object' ? 'Object' : 'Not yet'}): {given.reason}
    </li>
  {/each}
</ul>
