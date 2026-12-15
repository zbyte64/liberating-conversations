<script lang="ts">
  import '../app.css';

  let { children } = $props();
</script>

<svelte:head>
  <title>Liberating Conversations</title>
  <meta
    name="description"
    content="Structure group conversations with Liberating Structures. Nothing is stored server-side."
  />
</svelte:head>

{@render children()}
