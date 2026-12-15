<script lang="ts">
  import { page } from '$app/state';

  import PageShell from '#lib/ui/PageShell.svelte';
</script>

<svelte:head>
  <title>{page.status} — Liberating Conversations</title>
</svelte:head>

<PageShell>
  <section class="flex flex-col gap-4">
    <p class="font-display text-7xl tabular" data-testid="error-status">{page.status}</p>
    <h1 class="font-display text-4xl md:text-5xl">{page.error?.message}</h1>
    <div>
      <a href="/" class="btn btn-primary">Back to home</a>
    </div>
  </section>
</PageShell>
