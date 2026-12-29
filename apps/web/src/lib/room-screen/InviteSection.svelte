<script lang="ts">
  import { Check, Copy } from '@lucide/svelte';

  /** The room's invite link: shown once per place that invites, with copy to clipboard. */
  interface Props {
    readonly inviteUrl: string;
    /** The knock-only link (`#n=`, ADR 0070), offered beside the full invite link. */
    readonly knockUrl?: string;
    /** Copying the knock-only link needs `host:admit` (ADR 0070 §5). */
    readonly canAdmit?: boolean;
  }

  let { inviteUrl, knockUrl = '', canAdmit = false }: Props = $props();

  let inviteCopied = $state(false);
  let knockCopied = $state(false);

  async function copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      inviteCopied = true;
      setTimeout(() => (inviteCopied = false), 2000);
    } catch {
      // Clipboard refused (permissions): the link stays selectable on screen.
    }
  }

  async function copyKnock(): Promise<void> {
    try {
      await navigator.clipboard.writeText(knockUrl);
      knockCopied = true;
      setTimeout(() => (knockCopied = false), 2000);
    } catch {
      // Clipboard refused: the link stays selectable on screen.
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

{#if canAdmit && knockUrl}
  <section
    class="flex flex-col gap-2"
    aria-labelledby="knock-invite-heading"
    data-testid="knock-invite"
  >
    <h2 id="knock-invite-heading" class="label-caps opacity-75">Knock-only link</h2>
    <code
      class="block truncate rounded-field bg-base-200 px-3 py-2 text-xs md:max-h-20 md:overflow-y-auto md:break-all md:whitespace-normal"
      data-testid="knock-invite-url"
    >
      {knockUrl}
    </code>
    <button
      type="button"
      class="btn btn-outline btn-sm self-start"
      data-testid="copy-knock-link"
      onclick={copyKnock}
    >
      {#if knockCopied}
        <Check size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" /> Copied
      {:else}
        <Copy size={16} strokeWidth={1.5} aria-hidden="true" class="icon-action" /> Copy knock-only link
      {/if}
    </button>
    <p class="text-xs leading-relaxed opacity-75" data-testid="knock-invite-note">
      Anyone with this link can ask to join. They read nothing until someone admits them.
    </p>
  </section>
{/if}
