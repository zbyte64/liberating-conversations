<script lang="ts">
  import { onMount, tick } from 'svelte';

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
   */
  let { data }: { data: PageData } = $props();

  let snapshot = $state<GallerySnapshot | null>(null);
  let runtime = $state.raw<GalleryRuntime | null>(null);
  let currentKey = '';

  $effect(() => {
    const key = `${formatScreenId(data.screen)}|${data.variant}`;
    if (key === currentKey) return;
    currentKey = key;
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

  // The gallery supplies the frame's theme; it must not touch the parent page's localStorage.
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

  // Screenshot clients wait for this attribute: set once the room screen has painted with its
  // fonts loaded, rather than on iframe `load` when the first paint may still be settling.
  let readyMarked = false;
  $effect(() => {
    if (snapshot === null || readyMarked || typeof document === 'undefined') return;
    readyMarked = true;
    const root = document.documentElement;
    const fonts = document.fonts?.ready ?? Promise.resolve();
    void Promise.all([tick(), fonts]).then(() => {
      requestAnimationFrame(() => root.setAttribute('data-gallery-ready', ''));
    });
  });
</script>

<svelte:head>
  <title>{formatScreenId(data.screen)} — Gallery</title>
</svelte:head>

{#if snapshot && runtime}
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
