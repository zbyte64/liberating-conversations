<script lang="ts">
  import { onMount } from 'svelte';

  import LsBuilder from '#lib/LsBuilder.svelte';

  // The builder page (ROADMAP Phase 3, bullet 3): compose an LS string and keep it in this
  // browser. There is no server side; the exported JSON is the string, and the room page can
  // be opened on any of its structures.
  //
  // `LsBuilder` reads and writes `localStorage` itself, so this page only has to wait until the
  // page has mounted (the site is prerendered, so `localStorage` does not exist until then).

  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<svelte:head>
  <title>Build an LS string — Liberating Conversations</title>
</svelte:head>

<section class="card">
  <h1>Build an LS string</h1>
  <p class="muted">
    Pick Liberating Structures, put them in order, give each one its time and its invitation, and
    decide what travels from one to the next. The string is saved in this browser and can be
    exported as JSON to keep or share.
  </p>
</section>

{#if mounted}
  <LsBuilder storage={localStorage} />
{:else}
  <p class="muted" data-testid="builder-loading">Loading the builder…</p>
{/if}
