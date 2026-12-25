<script lang="ts">
  import type { ArtifactView } from '@libcon/agent-peer';

  /**
   * The composer's heading: a segmented choice when a step asks for more than one kind of
   * writing, else the artifact's label, then any note about who may write here.
   */
  interface Props {
    readonly artifact: ArtifactView;
    readonly declared: readonly ArtifactView[];
    readonly writerLabel: string | undefined;
    chosen: string | null;
  }

  let { artifact, declared, writerLabel, chosen = $bindable() }: Props = $props();
</script>

{#if declared.length > 1}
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
{:else}
  <h3 class="label-caps opacity-80">{artifact.label}</h3>
{/if}
{#if writerLabel !== undefined}
  <p class="text-sm opacity-75" role="status" data-testid="composer-writer-only">
    {writerLabel}
  </p>
{/if}
