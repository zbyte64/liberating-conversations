<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { FlowView } from '@libcon/agent-peer';

  import { colorIndexOf, NOTE_COLORS } from '#lib/surfaces/board';
  import { skipNotice } from '#lib/room/skip-notice';

  /**
   * The words of a running step, anchored low beside the board (below it on a phone): who I
   * am with, the step's name, the round, the prompt, and the writing the step asks for (the
   * composer) — the only prose on screen. The facilitator's collapsed controls sit under it,
   * tied to the step they drive.
   *
   * Where the step sits in the string is the top line's job; the same facts are kept here as
   * text for screen readers only, so the screen never says them twice.
   */
  interface Props {
    readonly view: FlowView;
    readonly ownPeerId: string;
    /** Opens the Instructions sheet (the full prompt, the structure, the attribution). */
    readonly onMore: () => void;
    /** The step's own writing, set under the prompt so the words and the box read as one. */
    readonly composer?: Snippet;
    readonly controls?: Snippet;
  }

  let { view, ownPeerId, onMore, composer, controls }: Props = $props();

  /** The people this person is with, themselves excluded, each with their ink. */
  const company = $derived(
    view.myGroup
      ? view.myGroup.members
          .map((peer, index) => ({ peer, name: view.myGroup?.names[index] ?? '' }))
          .filter((member) => member.peer !== ownPeerId)
      : [],
  );

  const inkOf = (peer: string): string => NOTE_COLORS[colorIndexOf(peer)] ?? NOTE_COLORS[0];

  /** The steps the room went past to land on this one. */
  const skippedHere = $derived(view.skippedSteps.filter((skip) => skip.landedOn === view.stepId));
</script>

<div class="flex flex-col gap-3 px-4 pt-3 pb-3 md:gap-5 md:px-7 md:pt-6 md:pb-7">
  <p class="sr-only" data-testid="flow-step">
    <span data-testid="flow-structure">{view.structureTitle}</span>, structure
    <span data-testid="structure-index">{view.structureIndex + 1}</span> of
    <span data-testid="structure-count">{view.structureCount}</span>, step
    <span data-testid="step-index">{view.stepIndex + 1}</span> of
    <span data-testid="step-count">{view.stepCount}</span>
  </p>

  {#if company.length > 0}
    <p class="flex flex-wrap items-center gap-1.5" data-testid="my-group">
      <span class="sr-only">With </span>
      {#each company as member, index (member.peer)}
        <span
          class="inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-1 text-sm font-semibold"
          style:background-color="color-mix(in oklab, {inkOf(member.peer)} 28%, transparent)"
        >
          <span
            class="size-4 rounded-full"
            style:background-color={inkOf(member.peer)}
            aria-hidden="true"
          ></span>
          {member.name}{#if index < company.length - 1}<span class="sr-only">,</span>{/if}
        </span>
      {/each}
    </p>
  {/if}

  <div class="flex flex-col gap-2 md:gap-3">
    <h1
      class="font-display text-[2rem] text-balance outline-none md:text-[clamp(2.5rem,4.2vw,4rem)]"
      data-testid="step-title"
      tabindex="-1"
    >
      {view.stepTitle}
    </h1>
    {#if view.rounds > 1}
      <p class="label-caps opacity-75" data-testid="round">round {view.round} of {view.rounds}</p>
    {/if}
  </div>

  <div class="flex flex-col items-start gap-1">
    <p
      class="line-clamp-3 max-w-[40ch] text-lg leading-snug text-pretty md:line-clamp-none md:text-[clamp(1.125rem,1.45vw,1.5rem)] md:leading-[1.4]"
      data-testid="step-prompt"
    >
      {view.prompt}
    </p>
    <button type="button" class="link text-sm font-semibold md:hidden" onclick={onMore}>
      Read all of it
    </button>
    {#if skippedHere.length > 0}
      <p class="text-sm" data-testid="skipped-note">{skipNotice('Skipped', skippedHere)}</p>
    {/if}
  </div>

  {#if composer}
    {@render composer()}
  {/if}

  {#if controls}
    <div class="pt-1">{@render controls()}</div>
  {/if}
</div>
