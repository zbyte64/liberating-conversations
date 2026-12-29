<script lang="ts">
  // Drafting a charter field on a Consent Round proposal card (ADR 0071 §1). The field and its
  // value are closed data (charterSchema); the proposal's words are the working group's own.
  import {
    CHARTER_AGENT_CEILINGS,
    CHARTER_FIELDS,
    CHARTER_IDENTITIES,
    CHARTER_JOIN_RULES,
    CHARTER_NUDGES,
    CHARTER_VISIBILITIES,
    charterSchema,
    type Charter,
    type CharterAgentCeiling,
    type CharterFieldName,
  } from '@libcon/structures';

  interface Props {
    readonly value: Charter | null;
    readonly onChange: (value: Charter | null) => void;
    readonly testIdPrefix?: string;
  }

  let { value, onChange, testIdPrefix = 'charter' }: Props = $props();

  const FIELD_LABELS: Readonly<Record<CharterFieldName, string>> = {
    name: 'Name',
    aim: 'Aim',
    visibility: 'Visibility',
    joinRule: 'Who may join',
    size: 'Group size',
    identity: 'Identity',
    agents: 'Agents’ ceiling',
    languages: 'Languages',
    nudges: 'Private nudge',
    oneSeatPerModel: 'One seat per model',
  };

  function defaultFor(field: CharterFieldName): Charter {
    switch (field) {
      case 'name':
        return { field, value: '' };
      case 'aim':
        return { field, value: '' };
      case 'visibility':
        return { field, value: 'hidden' };
      case 'joinRule':
        return { field, value: 'invite' };
      case 'size':
        return { field, value: 12 };
      case 'identity':
        return { field, value: 'names' };
      case 'agents':
        return { field, value: 'observe' };
      case 'languages':
        return { field, value: ['en'] };
      case 'nudges':
        return { field, value: 'person' };
      case 'oneSeatPerModel':
        return { field, value: true };
    }
  }

  const valid = $derived(value !== null && charterSchema.safeParse(value).success);

  function enable(checked: boolean): void {
    onChange(checked ? defaultFor('joinRule') : null);
  }

  function setField(field: CharterFieldName): void {
    onChange(defaultFor(field));
  }

  function setString(raw: string): void {
    if (value === null) return;
    if (value.field === 'aim' || value.field === 'name')
      onChange({ field: value.field, value: raw });
  }

  function setNumber(raw: string): void {
    if (value?.field !== 'size') return;
    const number = raw.trim() === '' ? NaN : Number(raw);
    onChange({ field: 'size', value: number });
  }

  function setLanguages(raw: string): void {
    if (value?.field !== 'languages') return;
    const tags = raw
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== '');
    onChange({ field: 'languages', value: tags });
  }
</script>

<fieldset class="charter-editor flex min-w-0 flex-col gap-2" data-testid={`${testIdPrefix}-editor`}>
  <legend class="label-caps text-base-content/70">Charter field (optional)</legend>
  <label class="flex items-center gap-2 text-sm">
    <input
      type="checkbox"
      class="checkbox"
      data-testid={`${testIdPrefix}-toggle`}
      checked={value !== null}
      onchange={(event) => enable((event.currentTarget as HTMLInputElement).checked)}
    />
    <span>Propose this as a charter decision the group can consent to</span>
  </label>
  {#if value !== null}
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-end gap-2">
      <label class="flex min-w-0 flex-col gap-1">
        <span class="label-caps text-base-content/70">Field</span>
        <select
          class="select select-sm w-full"
          data-testid={`${testIdPrefix}-field`}
          value={value.field}
          onchange={(event) =>
            setField((event.currentTarget as HTMLSelectElement).value as CharterFieldName)}
        >
          {#each CHARTER_FIELDS as field (field)}
            <option value={field}>{FIELD_LABELS[field]}</option>
          {/each}
        </select>
      </label>
      {#if value.field === 'name'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Name (1–60 characters)</span>
          <input
            type="text"
            class="input input-sm w-full"
            maxlength="60"
            data-testid={`${testIdPrefix}-name`}
            value={value.value}
            oninput={(event) => setString((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.field === 'aim'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Aim (1–280 characters)</span>
          <input
            type="text"
            class="input input-sm w-full"
            maxlength="280"
            data-testid={`${testIdPrefix}-aim`}
            value={value.value}
            oninput={(event) => setString((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.field === 'visibility'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Visibility</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-visibility`}
            value={value.value}
            onchange={(event) =>
              onChange({
                field: 'visibility',
                value: (event.currentTarget as HTMLSelectElement).value as 'hidden' | 'listed',
              })}
          >
            {#each CHARTER_VISIBILITIES as option (option)}
              <option value={option}>{option === 'hidden' ? 'Hidden' : 'Listed publicly'}</option>
            {/each}
          </select>
        </label>
      {:else if value.field === 'joinRule'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Who may join</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-join-rule`}
            value={value.value}
            onchange={(event) =>
              onChange({
                field: 'joinRule',
                value: (event.currentTarget as HTMLSelectElement).value as 'invite' | 'knock',
              })}
          >
            {#each CHARTER_JOIN_RULES as option (option)}
              <option value={option}>
                {option === 'invite' ? 'Invitation only' : 'Anyone with the link may knock'}
              </option>
            {/each}
          </select>
        </label>
      {:else if value.field === 'size'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Human members (2–40)</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="2"
            max="40"
            data-testid={`${testIdPrefix}-size`}
            value={value.value}
            oninput={(event) => setNumber((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.field === 'identity'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Identity</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-identity`}
            value={value.value}
            onchange={(event) =>
              onChange({
                field: 'identity',
                value: (event.currentTarget as HTMLSelectElement).value as 'names' | 'keys',
              })}
          >
            {#each CHARTER_IDENTITIES as option (option)}
              <option value={option}>
                {option === 'names' ? 'Names chosen per session' : 'Per-group keys'}
              </option>
            {/each}
          </select>
        </label>
      {:else if value.field === 'agents'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Agents’ ceiling</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-agents`}
            value={value.value}
            onchange={(event) =>
              onChange({
                field: 'agents',
                value: (event.currentTarget as HTMLSelectElement).value as CharterAgentCeiling,
              })}
          >
            {#each CHARTER_AGENT_CEILINGS as option (option)}
              <option value={option}>{option}</option>
            {/each}
          </select>
        </label>
      {:else if value.field === 'languages'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Languages (1–3 BCP 47 tags)</span>
          <input
            type="text"
            class="input input-sm w-full"
            placeholder="en, fr"
            data-testid={`${testIdPrefix}-languages`}
            value={value.value.join(', ')}
            oninput={(event) => setLanguages((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.field === 'nudges'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Private nudge</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-nudges`}
            value={value.value}
            onchange={(event) =>
              onChange({
                field: 'nudges',
                value: (event.currentTarget as HTMLSelectElement).value as
                  'offer' | 'off' | 'person',
              })}
          >
            {#each CHARTER_NUDGES as option (option)}
              <option value={option}>
                {option === 'offer'
                  ? 'Offer it once'
                  : option === 'off'
                    ? 'Off in this room'
                    : 'Each person’s choice'}
              </option>
            {/each}
          </select>
        </label>
      {:else if value.field === 'oneSeatPerModel'}
        <p class="text-xs opacity-75" data-testid={`${testIdPrefix}-one-seat-note`}>
          One seat per declared model (agent assemblies only).
        </p>
      {/if}
    </div>
    {#if !valid}
      <p class="text-xs text-error" data-testid={`${testIdPrefix}-incomplete`}>
        Complete the field’s value to attach it to the proposal.
      </p>
    {/if}
  {/if}
</fieldset>
