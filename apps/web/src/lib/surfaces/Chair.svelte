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
      const angle = facingAway ? 180 : 0;
      if (!reducedMotion()) {
        animate(node, { rotateY: angle }, { duration: 0.6, ease: [0.22, 1, 0.36, 1] });
        return;
      }
      node.style.transform = `rotateY(${angle}deg)`;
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
    min-width: 5.5rem;
    padding: 0.35rem 0.6rem;
    border: 1.5px solid var(--color-base-content);
    border-radius: var(--radius-field, 0.625rem);
    background: var(--color-base-200);
    color: var(--color-base-content);
    text-align: center;
    font-family: var(--font-sans);
    font-size: clamp(0.75rem, 2.2cqw, 1rem);
    font-weight: 600;
    white-space: nowrap;
  }
  /* The client is the one "now" at the table: the amber ring, an inverted face. */
  .chair.client {
    background: var(--color-base-content);
    color: var(--color-base-100);
    box-shadow: 0 0 0 3px var(--color-accent);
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
    color: inherit;
  }
  .chair .mark {
    display: block;
    font-size: 0.75rem;
    font-weight: 500;
    /* The mark sits only on the client's inverted chair; an opaque mix keeps its contrast. */
    color: color-mix(in oklab, var(--color-base-100) 80%, transparent);
  }
  .chair.mini {
    min-width: 0;
    padding: 0.15rem 0.4rem;
    border-width: 1px;
    font-size: 0.75rem;
  }
  .chair.mini .mark {
    display: none;
  }
</style>
