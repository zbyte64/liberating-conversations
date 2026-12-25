<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';

  import StepComposer from '#lib/room/StepComposer.svelte';

  import type { StageModel } from './stage-model.js';

  /**
   * The running step's writing dock: the step composer for whichever declared artifacts take
   * words, with a pinned card excluded because it takes no anchor composer, and one-answer
   * notes excluded because each person writes those on their own sticky (`ArtifactPanels`).
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    readonly stage: StageModel;
  }

  let { view, ownPeerId, stage }: Props = $props();
</script>

<StepComposer
  artifacts={view.artifacts}
  {ownPeerId}
  visibility={stage.stepVisibility}
  groupingKind={view.groupingKind}
  stepKey={stage.promptKey}
  routing={view.routing}
  myCard={view.myCard}
  roleHolders={view.roleHolders}
  canFacilitate={view.canFacilitate}
  openSeat={view.openSeats !== undefined}
  nameOf={(peer) => view.roster.find((member) => member.peer === peer)?.name ?? peer}
  excludeArtifacts={[
    ...(stage.pinnedRole ? [stage.pinnedRole.artifactId] : []),
    ...stage.inlineAnswers,
  ]}
/>
