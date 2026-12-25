<script lang="ts">
  import { Columns2, Palette, Wind } from '@lucide/svelte';

  import { iconClass } from '#lib/icon-roles';
  import type { SimpleChoice } from '#lib/ui/view-prefs';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import ThemeSwitch from '#lib/ui/ThemeSwitch.svelte';

  /**
   * The View sheet's body: how this device shows a room. The route mounts this inside its own
   * Sheet, so the sheet owns the title and the close control; this renders the three controls
   * only. Simple view and calm mode are kept in browser storage on this device and never sent
   * anywhere. The optional `open` prop is accepted so a host can bind the sheet's state here.
   */
  interface Props {
    readonly open?: boolean;
    /** The device's local preferences storage. */
    readonly storage: Storage | undefined;
  }

  let { open = $bindable(false), storage }: Props = $props();

  const groupName = $props.id();
  const SIMPLE_OPTIONS: readonly {
    readonly value: SimpleChoice;
    readonly label: string;
    readonly hint: string;
  }[] = [
    { value: 'auto', label: 'Auto', hint: 'Column on narrow screens' },
    { value: 'on', label: 'On', hint: 'One column, everywhere' },
    { value: 'off', label: 'Off', hint: 'The full board' },
  ];
</script>

<div class="flex flex-col gap-7" data-testid="view-sheet" data-open={open}>
  <fieldset class="flex flex-col gap-2">
    <legend class="flex items-center gap-2 text-sm font-semibold">
      <Columns2 size={16} strokeWidth={1.5} aria-hidden="true" class={iconClass('describe')} />
      Simple view
    </legend>
    <p class="text-sm opacity-75">
      Each prompt card followed by its notes, full width, in one column.
    </p>
    <div class="flex flex-col gap-1">
      {#each SIMPLE_OPTIONS as option (option.value)}
        <label
          class="flex cursor-pointer items-start gap-3 rounded-field px-2 py-2 transition-colors hover:bg-base-100"
        >
          <input
            type="radio"
            class="radio radio-sm mt-1"
            name={groupName}
            value={option.value}
            checked={viewPrefs.simple === option.value}
            onchange={() => viewPrefs.setSimple(option.value)}
            data-testid={`view-simple-${option.value}`}
          />
          <span class="flex flex-col gap-0.5">
            <span class="text-base font-semibold">{option.label}</span>
            <span class="text-sm opacity-75">{option.hint}</span>
          </span>
        </label>
      {/each}
    </div>
  </fieldset>

  <fieldset class="flex flex-col gap-2">
    <legend class="flex items-center gap-2 text-sm font-semibold">
      <Wind size={16} strokeWidth={1.5} aria-hidden="true" class={iconClass('describe')} />
      Calm mode
    </legend>
    <label
      class="flex cursor-pointer items-center justify-between gap-3 rounded-field px-2 py-2 transition-colors hover:bg-base-100"
    >
      <span class="text-base">No tilt, no motion, no pulse</span>
      <input
        type="checkbox"
        class="toggle"
        checked={viewPrefs.calm}
        onchange={(event) => viewPrefs.setCalm(event.currentTarget.checked)}
        data-testid="view-calm"
      />
    </label>
  </fieldset>

  <fieldset class="flex flex-col gap-2">
    <legend class="flex items-center gap-2 text-sm font-semibold">
      <Palette size={16} strokeWidth={1.5} aria-hidden="true" class={iconClass('describe')} />
      Theme
    </legend>
    <ThemeSwitch {storage} />
  </fieldset>
</div>
