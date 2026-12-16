<script lang="ts">
  import { onMount } from 'svelte';
  import { Moon, Sun, SunMoon } from '@lucide/svelte';

  import { applyThemeChoice, loadThemeChoice, type ThemeChoice } from './theme';

  /**
   * The device's theme as a radio group: Light, Dark, or Auto (follow the system). The compact
   * variant shows glyphs only for the page chrome; the labelled variant names every option for
   * the room's History sheet. A pin lives in localStorage (`theme.ts`) and never leaves the
   * browser.
   */
  interface Props {
    /** Glyphs only, with an accessible name and title on each option. */
    readonly compact?: boolean;
  }

  let { compact = false }: Props = $props();

  const groupName = $props.id();
  const options = [
    { value: 'libcon-day' as const, id: 'day', label: 'Light', hint: 'Light', icon: Sun },
    { value: 'libcon-night' as const, id: 'night', label: 'Dark', hint: 'Dark', icon: Moon },
    {
      value: 'system' as const,
      id: 'system',
      label: 'Auto',
      hint: 'Auto (follow your system)',
      icon: SunMoon,
    },
  ];

  let choice = $state<ThemeChoice>('system');
  onMount(() => {
    choice = loadThemeChoice();
  });

  function select(value: ThemeChoice): void {
    choice = value;
    applyThemeChoice(value);
  }
</script>

<div
  role="radiogroup"
  aria-label="Theme"
  class="inline-flex w-fit items-center border border-base-content/25 {compact
    ? 'gap-0.5 rounded-full p-0.5'
    : 'gap-0.5 rounded-field p-0.5'}"
  data-testid="theme-switch"
>
  {#each options as option (option.id)}
    <label
      class="theme-option relative flex cursor-pointer items-center justify-center transition-colors duration-150 {compact
        ? 'size-8 rounded-full'
        : 'gap-1.5 rounded-field px-2.5 py-1 text-sm font-semibold'}"
      class:is-selected={choice === option.value}
      title={option.hint}
    >
      <input
        type="radio"
        class="absolute inset-0 size-full cursor-pointer opacity-0"
        name={groupName}
        value={option.value}
        checked={choice === option.value}
        title={option.hint}
        onchange={() => select(option.value)}
        data-testid={`theme-${option.id}`}
      />
      <option.icon size={compact ? 16 : 15} strokeWidth={1.5} aria-hidden="true" />
      <span class={compact ? 'sr-only' : ''}>{option.label}</span>
    </label>
  {/each}
</div>

<style>
  .theme-option.is-selected {
    background: var(--color-base-content);
    color: var(--color-base-100);
  }

  .theme-option:not(.is-selected):hover {
    background: color-mix(in oklab, var(--color-base-content) 10%, transparent);
  }

  .theme-option:has(:focus-visible) {
    outline: 2px solid var(--color-base-content);
    outline-offset: 2px;
  }
</style>
