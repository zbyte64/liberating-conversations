<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  import { page } from '$app/state';

  import { browserPreferences } from '#lib/storage-environment';
  import ThemeSwitch from './ThemeSwitch.svelte';

  /**
   * The shell of the Read pages (history, about, errors): a thin top line that links home, a
   * reading column of 65–75ch, and the attribution footer. The room and the home page draw
   * their own full-bleed field instead.
   */
  let { children }: { children: Snippet } = $props();

  // The Read pages are prerendered, so the build has no origin to write: the footer names the
  // origin the reader is actually on, once the page runs in the browser.
  let browserOrigin = $state('');
  onMount(() => {
    browserOrigin = window.location.origin;
  });
  const storage = browserPreferences();
  const current = $derived(page.url.pathname);
</script>

<div class="flex min-h-dvh flex-col bg-base-100 text-base-content">
  <header class="flex items-center gap-2 px-4 py-3 md:px-6">
    <a href="/" class="font-display text-base underline-offset-4 hover:underline">
      Liberating Conversations
    </a>
    <nav aria-label="Pages" class="ml-auto flex items-center gap-1">
      <a
        href="/groups"
        class="btn btn-ghost btn-sm"
        aria-current={current === '/groups' ? 'page' : undefined}
      >
        Groups
      </a>
      <a
        href="/history"
        class="btn btn-ghost btn-sm"
        aria-current={current === '/history' ? 'page' : undefined}
      >
        History
      </a>
      <a
        href="/about"
        class="btn btn-ghost btn-sm"
        aria-current={current === '/about' ? 'page' : undefined}
      >
        About
      </a>
      <ThemeSwitch {storage} />
    </nav>
  </header>

  <main class="mx-auto w-full max-w-[72ch] flex-1 px-4 pt-6 pb-12 md:px-6 md:pt-10">
    {@render children()}
  </main>

  <footer class="border-t border-base-300 px-4 py-6 md:px-6">
    <div class="mx-auto flex max-w-[72ch] flex-col gap-2 text-sm text-base-content/75">
      <p>
        Free to host on Cloudflare's free tier. Code under CC BY-SA 4.0, spec under MIT. Liberating
        Structures text is CC BY-SA 4.0 too, so it is reused here with attribution; see
        <a class="underline underline-offset-4" href="https://www.liberatingstructures.com/">
          liberatingstructures.com
        </a> for the source.
      </p>
      {#if browserOrigin}
        <p data-testid="public-origin">This instance: {browserOrigin}</p>
      {/if}
    </div>
  </footer>
</div>
