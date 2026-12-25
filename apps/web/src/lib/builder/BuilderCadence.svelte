<script lang="ts">
  import type { Cadence } from '@libcon/structures';

  import { CADENCE_EVERY_OPTIONS } from '#lib/cadence';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();
</script>

<section aria-labelledby="cadence-heading" class="flex flex-col gap-3 px-2">
  <div class="flex flex-col gap-1">
    <h3 id="cadence-heading" class="label-caps opacity-75">Repeat</h3>
    <p class="text-sm opacity-75">
      Kept entries and open commitments carry into the next run. Everything else stays in the
      export.
    </p>
  </div>
  <div class="grid gap-3 md:grid-cols-3" data-testid="builder-cadence">
    <label class="flex flex-col gap-1.5">
      <span class="text-sm font-semibold">Repeat</span>
      <select
        class="select select-sm w-full bg-base-200"
        data-testid="builder-cadence-every"
        value={builder.draft.cadence?.every ?? 'none'}
        onchange={(event) => {
          const value = event.currentTarget.value;
          builder.setCadenceEvery(value === 'none' ? null : (value as Cadence['every']));
        }}
      >
        <option value="none">No</option>
        {#each CADENCE_EVERY_OPTIONS as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
    </label>
    {#if builder.draft.cadence}
      <label class="flex flex-col gap-1.5">
        <span class="text-sm font-semibold">Start the next run</span>
        <select
          class="select select-sm w-full bg-base-200"
          data-testid="builder-cadence-start"
          value={builder.draft.cadence.start}
          onchange={(event) =>
            builder.setCadenceStart(event.currentTarget.value === 'auto' ? 'auto' : 'hand')}
        >
          <option value="hand">By hand</option>
          <option value="auto">By itself when due</option>
        </select>
      </label>
      <label class="flex items-start gap-2 self-end py-1">
        <input
          type="checkbox"
          class="checkbox checkbox-sm mt-0.5"
          data-testid="builder-cadence-asker"
          checked={builder.draft.cadence.asker === 'rotate'}
          onchange={(event) => builder.setCadenceAsker(event.currentTarget.checked)}
        />
        <span class="text-sm">Rotate who asks</span>
      </label>
    {/if}
  </div>
</section>
