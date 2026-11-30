<script lang="ts">
  import '../app.css';

  let { data, children } = $props();
</script>

<svelte:head>
  <title>Liberating Conversations</title>
  <meta
    name="description"
    content="Structure group conversations with Liberating Structures. Nothing is stored server-side."
  />
</svelte:head>

<header class="site-header">
  <a class="brand" href="/">Liberating Conversations</a>
  <nav aria-label="Main">
    <a href="/">Home</a>
    <a href="/build">Build a string</a>
    <a href="/history">History</a>
    <a href="/about">About</a>
  </nav>
</header>

<main>
  {@render children()}
</main>

<footer class="site-footer">
  <p>
    Free to host on Cloudflare's free tier. Code under GPLv3, spec under MIT. Descriptions of
    Liberating Structures are in our own words; see
    <a href="https://www.liberatingstructures.com/">liberatingstructures.com</a> for the canon.
  </p>
  <p data-testid="public-origin">This instance: {data.publicOrigin}</p>
</footer>
