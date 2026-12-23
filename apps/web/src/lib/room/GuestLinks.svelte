<script lang="ts">
  import { Check, Copy } from '@lucide/svelte';

  import { longPressTip } from '#lib/ui/tip';

  interface TargetArtifact {
    readonly id: string;
    readonly label: string;
  }

  interface Props {
    readonly artifacts: readonly TargetArtifact[];
    readonly answerStepId: string;
    readonly readBackOptions: readonly {
      readonly stepId: string;
      readonly artifactId: string;
      readonly label: string;
      readonly anonymous?: true;
    }[];
    readonly links: readonly {
      readonly id: number;
      readonly name: string;
      readonly artifactLabel: string;
      readonly url: string;
    }[];
    readonly onInvite: (
      name: string,
      artifactId: string,
      readBack?: { readonly stepId: string; readonly artifactId: string },
    ) => void;
  }

  let { artifacts, answerStepId, readBackOptions, links, onInvite }: Props = $props();

  let name = $state('');
  let artifactId = $state('');
  let readBack = $state('');
  let copied = $state<number | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    if (artifacts.length === 0) {
      artifactId = '';
      return;
    }
    if (!artifacts.some((artifact) => artifact.id === artifactId)) {
      artifactId = artifacts[0]?.id ?? '';
    }
  });

  const availableReadBack = $derived(
    readBackOptions.filter(
      (option) =>
        !(
          option.anonymous === true &&
          option.stepId === answerStepId &&
          option.artifactId === artifactId
        ),
    ),
  );

  const selectedReadBack = $derived(
    availableReadBack.find((option) => `${option.stepId}:${option.artifactId}` === readBack),
  );

  $effect(() => {
    if (readBack !== '' && selectedReadBack === undefined) readBack = '';
  });

  function mint(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '' || artifactId === '') return;
    onInvite(
      trimmed,
      artifactId,
      selectedReadBack === undefined
        ? undefined
        : { stepId: selectedReadBack.stepId, artifactId: selectedReadBack.artifactId },
    );
    name = '';
    readBack = '';
  }

  async function copy(link: { readonly id: number; readonly url: string }): Promise<void> {
    try {
      await navigator.clipboard.writeText(link.url);
    } catch {
      return;
    }
    copied = link.id;
    if (copyTimer !== null) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = null), 2000);
  }
</script>

<section
  class="flex flex-col gap-3"
  aria-labelledby="guest-links-heading"
  data-testid="guest-links"
>
  <h2 id="guest-links-heading" class="label-caps opacity-75">Invite a guest</h2>
  <p class="text-xs leading-relaxed opacity-75">
    One link for someone outside the room to answer one artifact. They see the ask, their own answer
    and any read-back you pick — not the room, its roster or its events.
  </p>
  {#if artifacts.length === 0}
    <p class="text-sm opacity-75" data-testid="guest-links-empty">
      This step has no score, choice or notes artifact a guest can answer.
    </p>
  {:else}
    <form class="flex flex-col gap-2" onsubmit={mint}>
      <label class="flex flex-col gap-1">
        <span class="text-sm font-semibold">Guest name</span>
        <input
          type="text"
          class="input input-sm w-full"
          maxlength="60"
          placeholder="Their name"
          autocomplete="off"
          bind:value={name}
          data-testid="guest-link-name"
        />
      </label>
      <label class="flex flex-col gap-1">
        <span class="text-sm font-semibold">Artifact they answer</span>
        <select
          class="select select-sm w-full"
          bind:value={artifactId}
          data-testid="guest-link-artifact"
        >
          {#each artifacts as artifact (artifact.id)}
            <option value={artifact.id}>{artifact.label}</option>
          {/each}
        </select>
      </label>
      {#if availableReadBack.length > 0}
        <label class="flex flex-col gap-1">
          <span class="text-sm font-semibold">Read back to them (optional)</span>
          <select
            class="select select-sm w-full"
            bind:value={readBack}
            data-testid="guest-link-readback"
          >
            <option value="">Nothing</option>
            {#each availableReadBack as option (`${option.stepId}:${option.artifactId}`)}
              <option value={`${option.stepId}:${option.artifactId}`}>{option.label}</option>
            {/each}
          </select>
        </label>
      {/if}
      <button
        type="submit"
        class="btn btn-outline btn-sm self-start"
        disabled={name.trim() === '' || artifactId === ''}
        data-testid="guest-link-mint"
      >
        Create guest link
      </button>
    </form>
  {/if}

  {#if links.length > 0}
    <ul class="flex flex-col gap-3" data-testid="guest-link-list">
      {#each links as link (link.id)}
        <li class="flex flex-col gap-1.5" data-testid="guest-link" data-name={link.name}>
          <p class="text-sm font-semibold">
            {link.name} — {link.artifactLabel} (guest)
          </p>
          <code
            class="block rounded-field bg-base-200 px-3 py-2 text-xs break-all"
            data-testid="guest-link-url"
          >
            {link.url}
          </code>
          <button
            type="button"
            class="btn btn-outline btn-sm btn-square self-start tip"
            onclick={() => copy(link)}
            data-testid="guest-link-copy"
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
      Each guest link carries the room key and that guest’s secret, after the #. Share it only with
      them.
    </p>
  {/if}
</section>
