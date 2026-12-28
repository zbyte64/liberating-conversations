<script lang="ts">
  import { onMount, tick } from 'svelte';

  import LsBuilder from '#lib/LsBuilder.svelte';
  import {
    builderScenario,
    memoryBuilderStorage,
    type BuilderScenario,
  } from '#lib/gallery/builder-scenarios';
  import { resolveScreenFrame } from '#lib/gallery/frames';
  import {
    createGalleryRuntime,
    type GalleryRuntime,
    type GallerySnapshot,
  } from '#lib/gallery/frame-runtime';
  import { formatScreenId, themeName } from '#lib/gallery/screen-id';
  import RoomScreen from '#lib/room-screen/RoomScreen.svelte';

  import type { PageData } from './$types';

  /**
   * One gallery frame: the real room screen, full-bleed, for a single screen ID. The example
   * runs in-process and the local SessionHost adopts that frame's state; clicking around
   * dispatches commands as the screen ID's persona. Reloading resets to the authored frame.
   *
   * A builder screen renders the real LsBuilder on its scenario's draft, with in-memory storage
   * so the gallery never touches the reviewer's own builder draft. A walk scenario then replays
   * its taps on the real controls and scrolls its focus to the top, so a phone frame opens on
   * the move it shows rather than on the top of the builder.
   */
  let { data }: { data: PageData } = $props();

  const scenario = $derived(
    data.screen.kind === 'builder' ? builderScenario(data.screen.scenario) : undefined,
  );
  const storage = memoryBuilderStorage();

  let snapshot = $state<GallerySnapshot | null>(null);
  let runtime = $state.raw<GalleryRuntime | null>(null);
  let currentKey = '';

  $effect(() => {
    const key = `${formatScreenId(data.screen)}|${data.variant}`;
    if (key === currentKey) return;
    currentKey = key;
    if (data.screen.kind !== 'room') {
      runtime = null;
      snapshot = null;
      return;
    }
    const resolved = resolveScreenFrame(data.screen, data.variant);
    if (resolved === undefined) {
      runtime = null;
      snapshot = null;
      return;
    }
    const next = createGalleryRuntime({
      example: resolved.example,
      frame: resolved.frame,
      persona: resolved.persona,
      readView: () => snapshot?.view ?? null,
      readPreferredInk: () => snapshot?.preferredInk ?? null,
      onChange: () => {
        if (runtime === next) snapshot = next.snapshot();
      },
    });
    runtime = next;
    snapshot = next.snapshot();
  });

  // The gallery supplies the frame's theme; it must not touch the parent page's storage.
  $effect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme', themeName(data.screen.theme));
  });

  onMount(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', themeName(data.screen.theme));
    return () => {
      root.removeAttribute('data-gallery-ready');
    };
  });

  /**
   * Replay a builder scenario's taps (each flushed before the next), then scroll to its focus.
   * A selector that finds nothing throws, so the frame never reports ready on the wrong screen.
   */
  async function replay(shown: BuilderScenario): Promise<void> {
    const find = (selector: string): HTMLElement => {
      const element = document.querySelector<HTMLElement>(selector);
      if (element === null) throw new Error(`Builder scenario ${shown.id}: nothing at ${selector}`);
      return element;
    };
    for (const tap of shown.taps ?? []) {
      find(tap).click();
      await tick();
    }
    if (shown.focus === undefined) return;
    window.scrollTo(0, find(shown.focus).getBoundingClientRect().top + window.scrollY - 12);
  }

  // Screenshot clients wait for this attribute: set once the room screen (or the builder
  // scenario, replayed) has painted with its fonts loaded, rather than on iframe `load` when
  // the first paint may still be settling.
  let readyMarked = false;
  $effect(() => {
    const ready = data.screen.kind === 'builder' ? scenario !== undefined : snapshot !== null;
    if (!ready || readyMarked || typeof document === 'undefined') return;
    readyMarked = true;
    const root = document.documentElement;
    const fonts = document.fonts?.ready ?? Promise.resolve();
    const shown = scenario;
    void Promise.all([tick(), fonts])
      .then(() => (shown === undefined ? undefined : replay(shown)))
      .then(() => {
        requestAnimationFrame(() => root.setAttribute('data-gallery-ready', ''));
      });
  });
</script>

<svelte:head>
  <title>{formatScreenId(data.screen)} — Gallery</title>
</svelte:head>

{#if data.screen.kind === 'builder'}
  {#if scenario}
    <!-- The room's pre-start screen, reduced to its builder column: the same page heading the
         host reads beside the builder, and the same main landmark and padding around it. -->
    <main class="flex min-h-full flex-col gap-6 p-3 md:p-5">
      <h1 class="font-display px-2 text-[2rem]">Set up the room</h1>
      <LsBuilder {storage} roomId={`gallery-${scenario.id}`} initial={scenario.draft} />
    </main>
  {/if}
{:else if snapshot && runtime}
  <RoomScreen
    view={snapshot.view}
    room={snapshot.room}
    actions={runtime.actions}
    controls={runtime.controls}
    clock={runtime.clock}
    environment={snapshot.environment}
    sessionState={snapshot.state}
    exportEvents={runtime.events}
    roles={snapshot.roles}
    isHost={snapshot.room.isHost}
    name={runtime.persona.name}
  />
{/if}

<style>
  /* A frame opens on a step with no pointer history, so the browser's focus-visible heuristic
   * rings the step title the room focuses on entry. A reviewer reads that ring as part of the
   * design; the live room shows it only to keyboard users. */
  :global(.step-title:focus-visible) {
    outline: none;
  }
</style>
