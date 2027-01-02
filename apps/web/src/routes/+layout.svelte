<script lang="ts">
  import { onMount } from 'svelte';

  import { beforeNavigate } from '$app/navigation';

  import '../app.css';

  let { children } = $props();

  /** The page being opened from here, until it shows. */
  let opening: string | undefined;

  beforeNavigate(({ to, willUnload, complete }) => {
    if (to === null || willUnload) return;
    const href = to.url.href;
    opening = href;
    const done = (): void => {
      if (opening === href) opening = undefined;
    };
    complete.then(done, done);
  });

  onMount(() => {
    window.libconLoad?.ready();
    // The files of the page being opened did not arrive: load that page whole instead. A file
    // that fails at any other time (a link only hovered, a drawing library) is not a lost page.
    const onPreloadError = (): void => {
      if (opening !== undefined) window.libconLoad?.again(opening);
    };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  });
</script>

<svelte:head>
  <title>Liberating Conversations</title>
  <meta
    name="description"
    content="Structure group conversations with Liberating Structures. Nothing is stored server-side."
  />
</svelte:head>

{@render children()}
