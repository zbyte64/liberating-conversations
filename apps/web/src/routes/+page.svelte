<script lang="ts">
  import { PROTOCOL_VERSION } from '@libcon/protocol';

  let { data } = $props();
</script>

<svelte:head>
  <title>Liberating Conversations</title>
</svelte:head>

<h1>Conversations with structure</h1>

<p>
  A browser-first meeting space that walks a group through
  <a href="https://www.liberatingstructures.com/">Liberating Structures</a>. Conversation state
  lives in participants' browsers; the server only introduces peers to each other.
</p>

<section class="card" aria-labelledby="room-heading">
  <h2 id="room-heading">This instance</h2>
  <p>
    Public origin (from the instance's own request or deploy-time <code>PUBLIC_ORIGIN</code>):
    <code data-testid="origin-value">{data.publicOrigin}</code>
  </p>
  <p class="muted">
    Rooms arrive in Phase 1. The skeleton below proves the app, the Worker and the room Durable
    Object are wired together.
  </p>
  <p class="muted">Protocol version: {PROTOCOL_VERSION}</p>
</section>

<h2>What works today</h2>
<ul>
  <li>Phase 0 foundations: monorepo, strict TypeScript, lint, unit and e2e tests, CI.</li>
  <li>One build artifact that runs unchanged on any domain (set <code>PUBLIC_ORIGIN</code>).</li>
  <li>Signaling Worker with a memory-only Room Durable Object.</li>
</ul>
