<script lang="ts">
  import PageShell from '#lib/ui/PageShell.svelte';
</script>

<PageShell>
  <article class="flex flex-col gap-4 text-[1.125rem] leading-7">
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

    <h2 class="font-display mt-8 text-3xl">Public catalogue</h2>
    <p>
      The public catalogue is the one place the operator can read plaintext. When a group agrees to
      be listed, its browser publishes its name, aim, languages, member count, size, join rule and
      how many members are online; the catalogue holds those fields in memory only while a member is
      online, and drops an entry after 120 seconds without a refresh. Nothing else from the room,
      and no member names, roster or history, is in the listing.
    </p>
    <p>
      Any member is asked for a Cloudflare Turnstile check on a listing's first publish, when
      knocking on a listed group's door and when reporting a listing. Report counts are kept in
      memory too, and five distinct Turnstile sessions hide an entry for 24 hours.
    </p>
    <p>
      The signaling Worker's logs exclude message bodies, as they do for signalling. Turnstile is
      Cloudflare's service, and Cloudflare says it does not store form data.
    </p>

    <h2 class="font-display mt-8 text-3xl">Moderation</h2>
    <p>
      Moderation happens inside the room, not on our servers, and it is reversible by default. A
      card can be withheld for the group when the group's own consented room rules match it, or when
      enough people name the same need (<code>safety</code>, <code>respect</code>,
      <code>on-topic</code> or <code>privacy</code>; the threshold is the group's
      <code>flags</code> rule, two people by default). Its author still sees the card, the reason and
      a revision action; everyone else sees a placeholder, agents never see it, and ledgers and shared
      exports leave it out. Views never name flaggers, and no flag count is shown on a card before the
      threshold. The room's facilitator console and the agent step view show counts only, never names.
    </p>
    <p>
      The intended path is graduated, repair before removal: a withheld card with the group's
      reason; a revision; a slower step or replies turned off for the rest of the step; a repair
      structure when one is available; and removal only by the group's own consent. The engine
      enforces each step's own rules, not the order, so a spam flood can go straight to removal, and
      the removal record notes that repair was not offered. Signs of escalation (reply exchanges,
      withheld cards, flags by need, repeated objections, time overrun and departures) are counts
      only, and nothing changes without the room's agreement.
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
