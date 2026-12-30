<script lang="ts">
  // Who follows a proposal up (ADR 0079): a name, or the explicit "none yet". The one-tap
  // answer keeps an untaken decision honest without making anyone invent a name.
  import { FOLLOW_UP_MAX, FOLLOW_UP_NONE_YET } from '@libcon/engine';

  interface Props {
    readonly value: string;
    readonly required: boolean;
    /** `proposal` in the composer, `proposal-edit` in the card editor. */
    readonly testidPrefix: string;
    readonly dataKey: string;
    readonly onChange: (next: string) => void;
  }

  let { value, required, testidPrefix, dataKey, onChange }: Props = $props();
  const noneYet = $derived(value.trim().toLowerCase() === FOLLOW_UP_NONE_YET);
</script>

<div class="flex min-w-0 flex-col gap-1" data-testid="{testidPrefix}-follow-up-field">
  <label
    class="label-caps whitespace-nowrap text-base-content/70"
    for="{testidPrefix}-follow-up-{dataKey}"
  >
    Who follows it up{required ? '' : ' (optional)'}
  </label>
  <div class="flex min-w-0 items-center gap-1">
    <input
      id="{testidPrefix}-follow-up-{dataKey}"
      type="text"
      class="input input-sm min-w-0 flex-1"
      maxlength={FOLLOW_UP_MAX}
      placeholder="A name, or none yet"
      data-testid="{testidPrefix}-follow-up-input"
      {required}
      {value}
      oninput={(event) => onChange((event.currentTarget as HTMLInputElement).value)}
    />
    <button
      type="button"
      class="btn btn-ghost btn-xs"
      aria-pressed={noneYet}
      data-testid="{testidPrefix}-follow-up-none"
      onclick={() => onChange(FOLLOW_UP_NONE_YET)}
    >
      None yet
    </button>
  </div>
</div>
