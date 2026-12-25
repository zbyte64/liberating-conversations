<script lang="ts">
  import { Check, Copy } from '@lucide/svelte';

  /** The room's invite link: shown once per place that invites, with copy to clipboard. */
  interface Props {
    readonly inviteUrl: string;
  }

  let { inviteUrl }: Props = $props();

  let inviteCopied = $state(false);

  async function copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      inviteCopied = true;
      setTimeout(() => (inviteCopied = false), 2000);
    } catch {
      // Clipboard refused (permissions): the link stays selectable on screen.
    }
  }
</script>

{#if inviteUrl}
  <section class="flex flex-col gap-2" aria-labelledby="invite-heading">
    <h2 id="invite-heading" class="label-caps opacity-75">Invite</h2>
    <code
      class="block truncate rounded-field bg-base-200 px-3 py-2 text-xs md:max-h-20 md:overflow-y-auto md:break-all md:whitespace-normal"
      data-testid="invite-url"
    >
      {inviteUrl}
    </code>
    <button type="button" class="btn btn-outline btn-sm self-start" onclick={copyInvite}>
      {#if inviteCopied}
        <Check size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" /> Copied
      {:else}
        <Copy size={16} strokeWidth={1.5} aria-hidden="true" class="icon-action" /> Copy the invite link
      {/if}
    </button>
    <p class="text-xs leading-relaxed opacity-75">
      The key is in the link, after the #. It never reaches a server.
    </p>
  </section>
{/if}
