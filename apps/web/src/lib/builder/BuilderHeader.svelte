<script lang="ts">
  import type { BuilderDraftState } from '#lib/builder/state.svelte';

  interface Props {
    readonly builder: BuilderDraftState;
  }

  let { builder }: Props = $props();
</script>

<header class="flex flex-col gap-3">
  <h2 id="builder-heading" class="sr-only">Build the string</h2>
  <label class="flex flex-col gap-1">
    <span class="sr-only">Title</span>
    <input
      type="text"
      class="font-display w-full rounded-field border border-transparent bg-transparent px-2 py-1 text-[clamp(2rem,4vw,3.5rem)] transition-colors outline-none hover:border-base-300 focus-visible:border-base-content"
      data-testid="builder-title"
      value={builder.draft.title}
      placeholder="Name this session"
      oninput={(event) => builder.setTitle(event.currentTarget.value)}
      maxlength="80"
    />
  </label>
  <label class="flex flex-col gap-1 px-2">
    <span class="text-sm font-semibold">Invitation (what the room works on)</span>
    <textarea
      class="textarea textarea-lg w-full max-w-[60rem] bg-base-200"
      data-testid="builder-invitation"
      rows="2"
      maxlength="600"
      value={builder.draft.invitation}
      oninput={(event) => builder.setStringInvitation(event.currentTarget.value)}></textarea>
  </label>
</header>

<p class="px-2 text-sm opacity-75" role="status" data-testid="builder-status">{builder.status}</p>
