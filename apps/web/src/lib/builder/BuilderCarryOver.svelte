<script lang="ts">
  import type { CarryOver } from '@libcon/structures';
  import { ArrowRight, Plus, X } from '@lucide/svelte';

  import type { DraftEntry } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';
  import { longPressTip } from '#lib/ui/tip';

  interface ArtifactOption {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
  }

  interface Props {
    readonly builder: BuilderDraftState;
    readonly entry: DraftEntry;
    readonly index: number;
    readonly previousSources: readonly ArtifactOption[];
    readonly carryTargets: readonly ArtifactOption[];
    readonly mapping: CarryOver | undefined;
    readonly noTargets: string | undefined;
  }

  let { builder, entry, index, previousSources, carryTargets, mapping, noTargets }: Props =
    $props();
</script>

<fieldset class="flex min-w-0 flex-col gap-2">
  <legend class="mb-1.5 text-sm font-semibold">Passed on from the step before</legend>
  <p class="text-sm opacity-75">
    Passing on copies what the previous structure collected into this one, so the room can keep
    working on it.
  </p>
  {#if entry.carryOver.length === 0}
    <p class="text-sm opacity-75" data-testid="builder-carry-empty">
      Nothing travels into this structure yet.
    </p>
  {/if}
  {#each entry.carryOver as carry, position (carry.fromArtifact + ':' + carry.toArtifact)}
    <div
      class="flex flex-wrap items-center gap-1.5 rounded-field bg-base-100 p-2"
      data-testid="builder-carry"
    >
      <select
        class="select select-sm w-auto min-w-0"
        aria-label="From"
        data-testid="builder-carry-from"
        data-position={position}
        value={carry.fromArtifact}
        onchange={(event) =>
          builder.setCarryOver(index, { ...carry, fromArtifact: event.currentTarget.value }, true)}
      >
        {#each previousSources as artifact (artifact.id)}
          <option value={artifact.id}>{artifact.label}</option>
        {/each}
      </select>
      <ArrowRight size={16} strokeWidth={1.5} aria-label="into" class="icon-action" />
      <select
        class="select select-sm w-auto min-w-0"
        aria-label="Into"
        data-testid="builder-carry-to"
        data-position={position}
        value={carry.toArtifact}
        onchange={(event) =>
          builder.setCarryOver(index, { ...carry, toArtifact: event.currentTarget.value }, true)}
      >
        {#each carryTargets as artifact (artifact.id)}
          <option value={artifact.id}>{artifact.label}</option>
        {/each}
      </select>
      <span class="text-sm opacity-75">as</span>
      <select
        class="select select-sm w-auto min-w-0"
        aria-label="Whose"
        data-testid="builder-carry-scope"
        data-position={position}
        value={carry.scope}
        onchange={(event) =>
          builder.setCarryOver(
            index,
            { ...carry, scope: event.currentTarget.value as 'own' | 'group' },
            true,
          )}
      >
        <option value="own">Each person's own</option>
        <option value="group">The whole group's</option>
      </select>
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-square ml-auto tip"
        aria-label="Remove this mapping"
        data-tip="Remove this mapping"
        data-testid="builder-carry-remove"
        data-position={position}
        {@attach longPressTip}
        onclick={() => builder.setCarryOver(index, carry, false)}
      >
        <X size={16} strokeWidth={1.75} aria-hidden="true" class="icon-negate" />
      </button>
    </div>
  {/each}
  {#if mapping}
    <button
      type="button"
      class="btn btn-ghost btn-sm btn-square self-start tip"
      data-testid="builder-carry-add"
      aria-label="Add a mapping"
      data-tip="Add a mapping"
      {@attach longPressTip}
      onclick={() => mapping && builder.setCarryOver(index, mapping, true)}
    >
      <Plus size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
    </button>
  {:else if previousSources.length > 0 && noTargets}
    <p class="text-sm opacity-75" data-testid="builder-carry-no-target">
      {noTargets}
    </p>
  {/if}
</fieldset>
