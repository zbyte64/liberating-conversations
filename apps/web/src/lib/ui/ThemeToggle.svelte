<script lang="ts">
  import { onMount } from 'svelte';
  import { Moon, Sun, SunMoon } from '@lucide/svelte';

  import { applyThemeChoice, loadThemeChoice, nextThemeChoice, type ThemeChoice } from './theme';

  let { class: className = '' }: { class?: string } = $props();

  let choice = $state<ThemeChoice>('system');
  onMount(() => {
    choice = loadThemeChoice();
  });

  const label = $derived(
    choice === 'system' ? 'Theme: system' : choice === 'libcon-day' ? 'Theme: day' : 'Theme: night',
  );

  function cycle(): void {
    choice = nextThemeChoice(choice);
    applyThemeChoice(choice);
  }
</script>

<button
  type="button"
  class="btn btn-ghost btn-circle {className}"
  onclick={cycle}
  aria-label={label}
  title={label}
  data-testid="theme-toggle"
>
  {#if choice === 'system'}
    <SunMoon size={20} strokeWidth={1.5} aria-hidden="true" />
  {:else if choice === 'libcon-day'}
    <Sun size={20} strokeWidth={1.5} aria-hidden="true" />
  {:else}
    <Moon size={20} strokeWidth={1.5} aria-hidden="true" />
  {/if}
</button>
