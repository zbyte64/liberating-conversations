<script lang="ts">
  import { onMount } from 'svelte';
  import { Moon, Sun, SunMoon } from '@lucide/svelte';

  import { iconClass } from '#lib/icon-roles';
  import { applyThemeChoice, loadThemeChoice, type ThemeChoice } from './theme';

  /**
   * The device's theme as a radio group of glyphs in the top line of every page: Light, Dark, or
   * Auto (follow the system), each with an accessible name and a title. A pin lives in
   * browser storage (`theme.ts`) and never leaves the browser.
   */
  interface Props {
    /** The device's local preferences storage. */
    readonly storage: Storage | undefined;
  }

  let { storage }: Props = $props();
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
    choice = loadThemeChoice(storage);
  });

  function select(value: ThemeChoice): void {
    choice = value;
    applyThemeChoice(value, storage);
  }
</script>

<div
  role="radiogroup"
  aria-label="Theme"
  class="inline-flex w-fit shrink-0 items-center gap-0.5 rounded-full border border-base-content/25 p-0.5"
  data-testid="theme-switch"
>
  {#each options as option (option.id)}
    <label
      class="theme-option relative flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-150"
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
      <option.icon
        size={16}
        strokeWidth={1.5}
        aria-hidden="true"
        class={choice === option.value ? undefined : iconClass('describe')}
      />
      <span class="sr-only">{option.label}</span>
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
