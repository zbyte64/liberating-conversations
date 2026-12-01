<script lang="ts">
  /**
   * The session's activity log (Phase 6): the room's decisions, newest first, derived from the
   * numbered events every peer already applies. An agent's acts carry a badge, so a room can
   * see at a glance what the machine did and what the people did.
   *
   * One component for the room page and nothing else: the sentences themselves come from
   * `lib/activity.ts`, which the bridge serves over MCP too.
   */
  import type { ActivityEntry } from '@libcon/agent-peer';

  let { entries }: { entries: readonly ActivityEntry[] } = $props();
</script>

/** * The session's activity log (Phase 6): the room's decisions, newest first, derived from the *
numbered events every peer already applies. An agent's acts carry a badge, so a room can * see at a
glance what the machine did and what the people did. * * One component for the room page and nothing
else: the sentences themselves come from * `lib/activity.ts`, which the bridge serves over MCP too.
*/

{#if entries.length > 0}
  <section data-testid="activity-log" aria-labelledby="activity-heading">
    <h2 id="activity-heading">What happened</h2>
    <ul>
      {#each entries as entry (entry.seq)}
        <li data-testid="activity-entry" data-kind={entry.kind} data-agent={entry.agent}>
          {#if entry.agent}
            <span class="badge" data-testid="activity-agent-badge">agent</span>
          {/if}
          {entry.text}
        </li>
      {/each}
    </ul>
  </section>
{/if}
