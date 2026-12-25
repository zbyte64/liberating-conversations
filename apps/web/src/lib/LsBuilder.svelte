<script lang="ts">
  import { onMount } from 'svelte';

  import BuilderBoards from '#lib/builder/BuilderBoards.svelte';
  import BuilderCadence from '#lib/builder/BuilderCadence.svelte';
  import BuilderFile from '#lib/builder/BuilderFile.svelte';
  import BuilderHeader from '#lib/builder/BuilderHeader.svelte';
  import BuilderString from '#lib/builder/BuilderString.svelte';
  import BuilderTemplates from '#lib/builder/BuilderTemplates.svelte';
  import type { BuilderDraft } from '#lib/builder/model';
  import type { BuilderStorage } from '#lib/builder/storage';
  import { BuilderDraftState } from '#lib/builder/state.svelte';

  // The LS string builder (ROADMAP Phase 3, bullet 3).
  //
  // The draft, its edits and its autosave live in `BuilderDraftState`; each section below is
  // one piece of the screen (header, templates, string strip, cadence, side boards, file).
  // This component only wires the storage and the outside draft in.

  interface Props {
    /** The storage to autosave into (a page passes its local store). */
    readonly storage: BuilderStorage;
    /** The room whose draft is kept; each room has its own browser draft. */
    readonly roomId: string;
    /** Start on a draft (a page may open the builder on one); defaults to the saved draft. */
    readonly initial?: BuilderDraft;
    /** A draft handed in from outside (an accepted proposal) and the line to show for it. */
    readonly adopt?: { readonly draft: BuilderDraft; readonly message: string } | null;
  }

  const props: Props = $props();

  const builder = new BuilderDraftState({
    get storage() {
      return props.storage;
    },
    get roomId() {
      return props.roomId;
    },
    get initial() {
      return props.initial;
    },
  });

  onMount(() => builder.load());

  $effect(() => {
    builder.adopt(props.adopt ?? null);
  });
</script>

<section
  class="flex min-h-full flex-col gap-8 pb-6"
  aria-labelledby="builder-heading"
  data-testid="builder"
>
  <BuilderHeader {builder} />
  <BuilderTemplates {builder} />
  <BuilderString {builder} />
  <BuilderCadence {builder} />
  <BuilderBoards {builder} />
  <BuilderFile {builder} />
</section>
