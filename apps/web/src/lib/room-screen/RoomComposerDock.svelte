<script lang="ts">
  import type { FlowView } from '@libcon/agent-peer';

  import { artifactGroups } from '#lib/artifact-panels/helpers';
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

  /** The artifacts the board heads with their own prompt card (`ArtifactPanels`). */
  const headed = $derived(
    new Set(
      artifactGroups(
        view.artifacts,
        new Set(view.choices.map((choice) => choice.of)),
        stage.inlineAnswers,
        { peer: ownPeerId, name: '' },
      ).map((group) => group.artifactId),
    ),
  );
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
  headedArtifacts={headed}
  excludeArtifacts={[
    ...(stage.pinnedRole ? [stage.pinnedRole.artifactId] : []),
    ...stage.inlineAnswers,
  ]}
/>
