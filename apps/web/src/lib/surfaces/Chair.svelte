<script lang="ts">
  // A seat at a round table (Troika Consulting, Wise Crowds). The client's chair turns its back
  // in consult and turns round again in takeaways: the chair flips like a card, and its rear face
  // reads "listening", so no name is ever upside down. Motion turns it; reduced motion flashes it.
  import { animate } from 'motion';
  import type { Attachment } from 'svelte/attachments';
  import { reducedMotion } from './motion';

  let {
    label,
    isClient,
    turned = false,
    mini = false,
    x,
    y,
    testId = 'chair',
  }: {
    readonly label: string;
    readonly isClient: boolean;
    /** The client's chair faces away (consult); the rear face reads "listening". */
    readonly turned?: boolean;
    readonly mini?: boolean;
    /** Place on the table, 0–1 of its width and height. */
    readonly x: number;
    readonly y: number;
    readonly testId?: string;
  } = $props();

  function turn(facingAway: boolean): Attachment<HTMLElement> {
    return (node) => {
      const still = reducedMotion();
      animate(
        node,
        { rotateY: facingAway ? 180 : 0 },
        { duration: still ? 0 : 0.6, ease: [0.22, 1, 0.36, 1] },
      );
      if (!still) return;
      node.dataset['flash'] = '';
      setTimeout(() => delete node.dataset['flash'], 600);
    };
  }
</script>

<div
  class="chair"
  class:client={isClient}
  class:mini
  data-testid={testId}
  data-client={isClient}
  style:left="{x * 100}%"
  style:top="{y * 100}%"
>
  <span class="turn" data-testid="{testId}-flip" {@attach turn(isClient && turned)}>
    <span class="side">{label}</span>
    {#if isClient}
      <span class="side rear">{label}<span class="mark">listening</span></span>
    {/if}
  </span>
</div>

<style>
  .chair {
    position: absolute;
    translate: -50% -50%;
    min-width: 5rem;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--muted);
    border-radius: 0.5rem;
    background: var(--surface);
    text-align: center;
    font-size: 0.9rem;
    white-space: nowrap;
  }
  .chair.client {
    border: 2px solid var(--accent);
  }
  /* A chair flips like a card; its rear face is the turned back. */
  .chair .turn {
    display: grid;
    transform-style: preserve-3d;
  }
  .chair .side {
    grid-area: 1 / 1;
    backface-visibility: hidden;
  }
  .chair .side.rear {
    transform: rotateY(180deg);
    color: var(--muted);
  }
  .chair .mark {
    display: block;
    color: var(--muted);
    font-size: 0.75rem;
  }
  .chair.mini {
    min-width: 0;
    padding: 0.1rem 0.3rem;
    font-size: 0.6rem;
  }
  .chair.mini .mark {
    display: none;
  }
</style>
