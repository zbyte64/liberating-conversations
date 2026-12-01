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
    Free to host on Cloudflare's free tier. Code under CC BY-SA 4.0, spec under MIT. Liberating
    Structures text is CC BY-SA 4.0 too, so it is reused here with attribution; see
    <a href="https://www.liberatingstructures.com/">liberatingstructures.com</a> for the source.
  </p>
  <p data-testid="public-origin">This instance: {data.publicOrigin}</p>
</footer>
