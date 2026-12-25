<script lang="ts">
  import type { StructureDefinition } from '@libcon/structures';

  import type { DraftEntry } from '#lib/builder/model';
  import type { BuilderDraftState } from '#lib/builder/state.svelte';

  interface Props {
    readonly builder: BuilderDraftState;
    readonly entry: DraftEntry;
    readonly index: number;
    readonly structure: StructureDefinition | undefined;
  }

  let { builder, entry, index, structure }: Props = $props();
</script>

<label class="flex flex-col gap-1.5">
  <span class="flex flex-col gap-0.5">
    <span class="text-sm font-semibold">Invitation (your suggestion)</span>
    <span class="text-xs opacity-75">
      Optional wording for this run. Leave it blank to use the structure’s own invitation.
    </span>
  </span>
  <textarea
    class="textarea w-full bg-base-100"
    data-testid="builder-entry-invitation"
    data-entry={index}
    rows="2"
    maxlength="600"
    value={entry.invitation ?? ''}
    placeholder={structure === undefined
      ? 'Suggested wording for this structure'
      : `Suggested: ${structure.invitation}`}
    oninput={(event) => builder.setEntryInvitation(index, event.currentTarget.value)}></textarea>
</label>
