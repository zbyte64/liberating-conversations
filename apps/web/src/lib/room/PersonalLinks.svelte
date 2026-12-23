<script lang="ts">
  import { Check, Copy } from '@lucide/svelte';

  import { longPressTip } from '#lib/ui/tip';

  import { newSeatSecret } from '#lib/rejoin';

  /**
   * The host's personal links: type a name, mint a member secret in this browser, and give the
   * person their own link. The secret travels only in the link (its hash goes into the room);
   * opening the link puts the person in the room as that member, without the lobby.
   */
  interface Props {
    /** Links minted on this host page, newest first. */
    readonly links: readonly {
      readonly id: number;
      readonly name: string;
      readonly url: string;
    }[];
    readonly onInvite: (name: string, secret: string) => void;
  }

  let { links, onInvite }: Props = $props();

  let name = $state('');
  let copied = $state<number | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  function mint(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') return;
    onInvite(trimmed, newSeatSecret());
    name = '';
  }

  async function copy(link: { readonly id: number; readonly url: string }): Promise<void> {
    try {
      await navigator.clipboard.writeText(link.url);
    } catch {
      // Clipboard refused: the link stays selectable on screen.
      return;
    }
    copied = link.id;
    if (copyTimer !== null) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = null), 2000);
  }
</script>

<section
  class="flex flex-col gap-3"
  aria-labelledby="personal-links-heading"
  data-testid="personal-links"
>
  <h2 id="personal-links-heading" class="label-caps opacity-75">Personal links</h2>
  <p class="text-xs leading-relaxed opacity-75">
    Give each person their own link. Opening it joins the room as that member, without waiting at
    the door.
  </p>
  <form class="flex flex-wrap items-end gap-2" onsubmit={mint}>
    <label class="flex min-w-[12rem] flex-1 flex-col gap-1">
      <span class="text-sm font-semibold">Name</span>
      <input
        type="text"
        class="input input-sm w-full"
        maxlength="60"
        placeholder="Their name"
        autocomplete="off"
        bind:value={name}
        data-testid="personal-link-name"
      />
    </label>
    <button
      type="submit"
      class="btn btn-outline btn-sm"
      disabled={name.trim() === ''}
      data-testid="personal-link-mint"
    >
      Create link
    </button>
  </form>
  {#if links.length > 0}
    <ul class="flex flex-col gap-3" data-testid="personal-link-list">
      {#each links as link (link.id)}
        <li class="flex flex-col gap-1.5" data-testid="personal-link" data-name={link.name}>
          <p class="text-sm font-semibold">{link.name}</p>
          <code
            class="block rounded-field bg-base-200 px-3 py-2 text-xs break-all"
            data-testid="personal-link-url"
          >
            {link.url}
          </code>
          <button
            type="button"
            class="btn btn-outline btn-sm btn-square self-start tip"
            onclick={() => copy(link)}
            data-testid="personal-link-copy"
            aria-label={copied === link.id ? 'Copied' : `Copy ${link.name}’s link`}
            data-tip={copied === link.id ? 'Copied' : `Copy ${link.name}’s link`}
            {@attach longPressTip}
          >
            {#if copied === link.id}
              <Check size={16} strokeWidth={1.75} aria-hidden="true" class="icon-action" />
            {:else}
              <Copy size={16} strokeWidth={1.5} aria-hidden="true" class="icon-action" />
            {/if}
          </button>
        </li>
      {/each}
    </ul>
    <p class="text-xs leading-relaxed opacity-75">
      Each link holds that person’s secret, after the #. It never reaches a server; share it only
      with them.
    </p>
  {/if}
</section>
