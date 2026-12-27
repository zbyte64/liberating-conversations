<script lang="ts">
  import type { ArtifactView } from '@libcon/agent-peer';

  /**
   * The composer's heading: a segmented choice when a step asks for more than one kind of
   * writing, else the artifact's label unless the board already heads it (the field keeps it as
   * its name), then any note about who may write here. The choice is drawn on its own
   * (`part="choice"`) inside the writing bar, so it docks with the field (DESIGN.md The Dock
   * Rule); the rest (`part="rest"`) stays in flow above the bar.
   */
  interface Props {
    readonly artifact: ArtifactView;
    readonly declared: readonly ArtifactView[];
    readonly writerLabel: string | undefined;
    /** True when the artifact's own head on the board already shows its label. */
    readonly headed: boolean;
    chosen: string | null;
    readonly part: 'choice' | 'rest';
  }

  let { artifact, declared, writerLabel, headed, chosen = $bindable(), part }: Props = $props();
</script>

{#if part === 'rest'}
  {#if declared.length <= 1 && !headed}
    <h3 class="label-caps opacity-80">{artifact.label}</h3>
  {/if}
  {#if writerLabel !== undefined}
    <p class="text-sm opacity-75" role="status" data-testid="composer-writer-only">
      {writerLabel}
    </p>
  {/if}
{:else if declared.length > 1}
  <div
    class="composer-choice flex flex-wrap items-center gap-1"
    role="group"
    aria-label="What to write"
    data-testid="composer-choice-group"
  >
    {#each declared as option (option.artifactId)}
      <button
        type="button"
        class="btn btn-sm"
        aria-pressed={option.artifactId === artifact.artifactId}
        data-testid="composer-choice"
        data-artifact={option.artifactId}
        onclick={() => {
          chosen = option.artifactId;
        }}
      >
        {option.label}
      </button>
    {/each}
  </div>
{/if}

<style>
  /* Inside the writing bar the choice takes its own row above the field. */
  .composer-choice {
    flex: 1 1 100%;
  }
</style>
