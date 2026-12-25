<script lang="ts">
  import { onMount } from 'svelte';

  import { DEVICES, THEME_LABELS, type DeviceId, type ThemeId } from './screen-id.js';
  import { boardScrollOf, pinTargetAt } from './pin-target.js';
  import { SEVERITY_CLASS } from './pin-style.js';
  import type { BoardScroll, FeedbackPin, PinRect } from './feedback.js';

  interface PinPoint {
    readonly x: number;
    readonly y: number;
    readonly selector: string;
    readonly text: string;
    readonly rect: PinRect | undefined;
    readonly board: BoardScroll | undefined;
  }

  interface PendingPin {
    readonly x: number;
    readonly y: number;
    readonly number: number;
  }

  interface Props {
    readonly screenId: string;
    readonly frameUrl: string;
    readonly viewerLabel: string;
    readonly device: DeviceId;
    readonly theme: ThemeId;
    readonly previewWidth: number;
    readonly pinMode: boolean;
    readonly pins: readonly FeedbackPin[];
    readonly pending: PendingPin | null;
    readonly activePinId: string | null;
    readonly highlighted: boolean;
    readonly copied: boolean;
    readonly onpin: (point: PinPoint) => void;
    /** Start a whole-screen pin, with the frame's board scroll at that moment. */
    readonly onscreenpin: (board: BoardScroll | undefined) => void;
    readonly oncopy: (screenId: string) => void;
  }

  let {
    screenId,
    frameUrl,
    viewerLabel,
    device,
    theme,
    previewWidth,
    pinMode,
    pins,
    pending,
    activePinId,
    highlighted,
    copied,
    onpin,
    onscreenpin,
    oncopy,
  }: Props = $props();

  const screenPins = $derived(pins.filter((pin) => pin.scope === 'screen'));

  const dims = $derived(DEVICES[device]);
  const scale = $derived(previewWidth / dims.width);
  const previewHeight = $derived(dims.height * scale);

  let host = $state<HTMLElement | null>(null);
  let iframeEl = $state<HTMLIFrameElement | null>(null);
  let visible = $state(false);
  let loaded = $state(false);

  onMount(() => {
    if (!host) return;
    if (typeof IntersectionObserver === 'undefined') {
      visible = true;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visible = true;
          observer.disconnect();
        }
      },
      { rootMargin: '500px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  });

  function placePin(event: MouseEvent): void {
    const source = iframeEl ?? host;
    if (!source) return;
    const rect = source.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    // A keyboard activation has no pointer position; a pin still lands at the centre.
    const clientX = event.detail === 0 ? rect.left + rect.width / 2 : event.clientX;
    const clientY = event.detail === 0 ? rect.top + rect.height / 2 : event.clientY;
    const x = Math.min(dims.width - 1, Math.max(0, Math.round((clientX - rect.left) / scale)));
    const y = Math.min(dims.height - 1, Math.max(0, Math.round((clientY - rect.top) / scale)));
    const frameDocument = iframeEl?.contentDocument;
    const target = pinTargetAt(frameDocument, x, y);
    onpin({
      x,
      y,
      selector: target.selector,
      text: target.text,
      rect: target.rect,
      board: boardScrollOf(frameDocument),
    });
  }
</script>

<article
  class="flex flex-col gap-2 rounded-box border border-base-300 bg-base-200/60 p-2"
  data-screen-id={screenId}
  data-highlighted={highlighted ? 'true' : undefined}
  aria-label={`${viewerLabel}, ${dims.label}, ${THEME_LABELS[theme]}`}
>
  <div class="flex flex-col gap-0.5">
    <button
      type="button"
      class="w-fit max-w-full truncate text-left font-mono text-[11px] leading-4 text-base-content/80 underline decoration-dotted underline-offset-2 hover:text-base-content"
      title="Copy screen ID"
      data-testid="screen-id"
      onclick={() => oncopy(screenId)}
    >
      {copied ? 'Copied!' : screenId}
    </button>
    <div class="flex items-center gap-1.5">
      <span class="text-[11px] leading-4 text-base-content/60">
        {viewerLabel} · {dims.label}
        {dims.width}×{dims.height} · {THEME_LABELS[theme]}
      </span>
      {#each screenPins as pin (pin.id)}
        <span
          class="badge badge-xs {SEVERITY_CLASS[pin.severity]}"
          title={`Whole-screen pin #${pin.number} (${pin.severity}): ${pin.comment}`}
        >
          #{pin.number}
        </span>
      {/each}
      <button
        type="button"
        class="btn ml-auto btn-ghost btn-xs"
        title="Comment on this whole screen, with no pin position"
        data-testid="screen-pin-add"
        onclick={() => onscreenpin(boardScrollOf(iframeEl?.contentDocument))}
      >
        Screen note
      </button>
    </div>
  </div>

  <div
    bind:this={host}
    class="relative overflow-hidden rounded-[0.5rem] bg-base-100 {highlighted
      ? 'ring-2 ring-accent'
      : 'ring-1 ring-base-300'}"
    style:width={`${previewWidth}px`}
    style:height={`${previewHeight}px`}
  >
    {#if visible}
      <iframe
        bind:this={iframeEl}
        src={frameUrl}
        title={`${screenId} preview`}
        loading="lazy"
        class="block border-0 bg-base-100"
        style:width={`${dims.width}px`}
        style:height={`${dims.height}px`}
        style:transform={`scale(${scale})`}
        style:transform-origin="top left"
        onload={() => (loaded = true)}
      ></iframe>
    {/if}

    {#if !loaded}
      <div class="pointer-events-none absolute inset-0 grid place-items-center text-xs opacity-60">
        Loading preview…
      </div>
    {/if}

    <div class="pointer-events-none absolute inset-0 z-10">
      {#each pins as pin (pin.id)}
        {#if pin.scope !== 'screen'}
          <span
            class="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[10px] leading-none font-bold ring-2 ring-base-100 {SEVERITY_CLASS[
              pin.severity
            ]} {activePinId === pin.id ? 'outline-2 outline-offset-1 outline-accent' : ''}"
            style:left={`${pin.x * scale}px`}
            style:top={`${pin.y * scale}px`}
            title={`Pin #${pin.number} (${pin.severity})${pin.comment ? `: ${pin.comment}` : ''}`}
            aria-label={`Pin #${pin.number} (${pin.severity})`}
          >
            {pin.number}
          </span>
        {/if}
      {/each}
      {#if pending}
        <span
          class="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-dashed border-accent bg-accent text-[10px] leading-none font-bold text-accent-content"
          style:left={`${pending.x * scale}px`}
          style:top={`${pending.y * scale}px`}
          title={`New pin #${pending.number}`}
        >
          {pending.number}
        </span>
      {/if}
    </div>

    {#if pinMode}
      <button
        type="button"
        class="absolute inset-0 z-[5] cursor-crosshair bg-transparent"
        aria-label={`Drop a pin on ${screenId}`}
        title="Click to drop a pin"
        data-testid="pin-surface"
        onclick={placePin}
      ></button>
    {:else}
      <a
        class="absolute inset-0 z-[5]"
        href={frameUrl}
        target="_blank"
        rel="noopener"
        aria-label={`Open ${screenId} large in a new tab`}
        title="Open this screen in a new tab"
      ></a>
    {/if}
  </div>
</article>
