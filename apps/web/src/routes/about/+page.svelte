<script lang="ts">
  import PageShell from '#lib/ui/PageShell.svelte';
</script>

<PageShell>
  <article class="flex flex-col gap-4 text-[1.0625rem] leading-7">
    <h1 class="font-display text-5xl md:text-6xl">About</h1>

    <p>
      Liberating Conversations is a companion to the video call you already use. It gives a group a
      sequence of steps, prompts, groupings and timers. It does not carry audio or video, and it
      does not keep a record of the conversation.
    </p>

    <h2 class="font-display mt-8 text-3xl">Privacy</h2>
    <p>
      Nothing about a conversation is stored on the server. The signaling Worker and its Room
      Durable Object keep only opaque peer identifiers in memory; when the room's Durable Object is
      evicted, the room is gone.
    </p>

    <h2 class="font-display mt-8 text-3xl">Licensing</h2>
    <ul class="list-disc space-y-2 pl-6">
      <li>Code: CC BY-SA 4.0 (see <code>LICENSE</code>); the MCP bridge stays GPLv3.</li>
      <li>Public spec in <code>spec/</code>: MIT (see <code>spec/LICENSE</code>).</li>
      <li>
        Liberating Structures text on
        <a class="underline underline-offset-4" href="https://www.liberatingstructures.com/">
          liberatingstructures.com
        </a>
        is CC BY-SA 4.0, the same license, so it is reused and adapted here with attribution.
      </li>
    </ul>
  </article>
</PageShell>
