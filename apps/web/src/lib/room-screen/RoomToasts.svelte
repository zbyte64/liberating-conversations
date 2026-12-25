<script lang="ts">
  /**
   * The floating notices: a rejoin just claimed, and the newest decision worth announcing.
   */
  interface Props {
    readonly rejoinToast: boolean;
    readonly announcementShown: boolean;
    readonly announcementText: string;
  }

  let { rejoinToast, announcementShown, announcementText }: Props = $props();
</script>

<div role="status" class="flex flex-col items-center gap-2">
  {#if rejoinToast}
    <p
      class="rounded-full border border-base-300 bg-base-200 px-3 py-1 text-center text-sm"
      data-testid="rejoin-note"
    >
      Welcome back: this tab rejoined as the person it was, with their group and notes.
    </p>
  {/if}
  {#if announcementShown && announcementText !== ''}
    <p
      class="inline-flex items-center gap-2 rounded-full border border-base-300 bg-base-200 py-1 pr-3 pl-2 text-sm"
      data-testid="announcement"
    >
      <span class="size-2 rounded-full bg-accent" aria-hidden="true"></span>
      {announcementText}
    </p>
  {/if}
</div>
