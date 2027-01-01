<script lang="ts">
  import type { ArtifactView, FlowView } from '@libcon/agent-peer';
  import type { StepVisibility } from '@libcon/protocol';

  import AudienceTag from '#lib/surfaces/AudienceTag.svelte';
  import { composerAudience } from '#lib/surfaces/audience';
  import { getRoomActions } from '#lib/room-actions';

  import { answerSavedOf } from './step-composer-model.js';

  /**
   * The composer's footer: whether the answer is saved, and who will see it.
   */
  interface Props {
    readonly artifact: ArtifactView;
    readonly draft: string | undefined;
    readonly slotId: string | undefined;
    readonly mine: ArtifactView | undefined;
    readonly savedKey: string | null;
    readonly key: string;
    readonly visibility: StepVisibility;
    readonly groupingKind: FlowView['groupingKind'];
  }

  let { artifact, draft, slotId, mine, savedKey, key, visibility, groupingKind }: Props = $props();

  const audienceLine = $derived(
    composerAudience({
      ...(artifact.reveal !== undefined ? { reveal: artifact.reveal } : {}),
      held: mine?.held === true,
      visibility,
      assembly: getRoomActions()?.assembly,
      ...(groupingKind !== undefined ? { groupingKind } : {}),
    }),
  );
  const saved = $derived(answerSavedOf({ artifact, draft, slotId, mine, savedKey, key }));
</script>

<div
  class="flex flex-wrap items-center gap-2 text-sm text-base-content/75"
  data-testid="step-audience"
>
  {#if saved}
    <span data-testid="answer-saved">Saved.</span>
  {:else if mine}
    <span>Enter saves the change.</span>
  {/if}
  <AudienceTag audience={audienceLine.audience} label={audienceLine.label} plain />
</div>
