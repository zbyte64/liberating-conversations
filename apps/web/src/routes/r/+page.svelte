<script lang="ts">
  /**
   * `/r/` is not a room: it means the invite lost its ID (often a truncated link). Send the
   * visitor back to the start instead of rendering an empty room.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';

  onMount(() => {
    void goto('/', { replaceState: true });
  });
</script>

<p class="text-base-content/70">This invite link is incomplete. Returning to the start…</p>
