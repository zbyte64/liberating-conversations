<script lang="ts">
  // The "Our agreements" prompt card (ADR 0063 §4): on the first step of each structure it
  // lists the room rules in force. It can be folded but not removed; each person sees it open
  // once per session and can open it again.
  import type { ActiveRoomRule } from '@libcon/engine';
  import { ChevronDown, ChevronRight, Scale } from '@lucide/svelte';
  import { agreementsSeenKey, agreementsStartsOpen } from '#lib/room/room-rules';

  interface Props {
    readonly rules: readonly ActiveRoomRule[];
    readonly ownPeerId: string;
    readonly roomId: string;
    readonly storage: Storage;
  }

  let { rules, ownPeerId, roomId, storage }: Props = $props();

  // svelte-ignore state_referenced_locally
  const SEEN_KEY = agreementsSeenKey(roomId, ownPeerId);

  function loadSeen(): boolean {
    try {
      return storage.getItem(SEEN_KEY) === '1';
    } catch {
      return false;
    }
  }

  const alreadySeen = loadSeen();
  let open = $state(agreementsStartsOpen(alreadySeen));
  // svelte-ignore state_referenced_locally
  let rulesKey = $state(rules.map((rule) => rule.id).join('\u0000'));

  $effect(() => {
    if (alreadySeen) return;
    try {
      storage.setItem(SEEN_KEY, '1');
    } catch {
      // Storage may be unavailable: the card still starts open for this visit.
    }
  });

  // A rule change reopens the card for the people already in the room.
  $effect(() => {
    const next = rules.map((rule) => rule.id).join('\u0000');
    if (next !== rulesKey) {
      rulesKey = next;
      open = true;
    }
  });

  function toggle(): void {
    open = !open;
  }
</script>

{#if rules.length > 0}
  <section class="agreements-card" data-testid="agreements-card" aria-labelledby="agreements-title">
    <button
      type="button"
      class="agreements-toggle"
      data-testid="agreements-toggle"
      aria-expanded={open}
      onclick={toggle}
    >
      {#if open}
        <ChevronDown size={16} aria-hidden="true" />
      {:else}
        <ChevronRight size={16} aria-hidden="true" />
      {/if}
      <Scale size={16} aria-hidden="true" />
      <span id="agreements-title" class="label-caps">Our agreements</span>
      <span class="agreements-count">{rules.length}</span>
    </button>
    {#if open}
      <ul class="agreements-list" data-testid="agreements-rules">
        {#each rules as rule (rule.id)}
          <li data-testid="agreements-rule" data-rule-kind={rule.kind}>
            <span>{rule.text}</span>
            {#if rule.by !== undefined || rule.review !== undefined}
              <span class="agreements-meta">
                {rule.by !== undefined ? `agreed by ${rule.by}` : ''}{rule.by !== undefined &&
                rule.review !== undefined
                  ? ' · '
                  : ''}{rule.review !== undefined ? `review ${rule.review}` : ''}
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .agreements-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.6rem 0.75rem;
    border: 1px solid color-mix(in oklab, var(--color-base-content) 18%, transparent);
    border-radius: var(--radius-box);
    background: var(--color-base-100);
  }
  .agreements-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    min-height: 2rem;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0;
    color: inherit;
    cursor: pointer;
  }
  .agreements-count {
    margin-left: auto;
    font-size: 0.85rem;
    opacity: 0.75;
  }
  .agreements-list {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: 0;
    padding-left: 1.1rem;
    list-style: disc;
    font-size: 0.9rem;
  }
  .agreements-meta {
    display: block;
    font-size: 0.78rem;
    opacity: 0.7;
  }
</style>
