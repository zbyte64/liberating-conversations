<script lang="ts">
  // Drafting a room rule on a Consent Round proposal card (ADR 0063 §2, §5). The text is the
  // group's own words; the fields are the deterministic check the host will run.
  import {
    ROOM_RULE_ACTIONS,
    ROOM_RULE_KINDS,
    ROOM_RULE_REPLY_MODES,
    ROOM_RULE_WORD_MATCHES,
    roomRuleSchema,
    type RoomRule,
    type RoomRuleAction,
    type RoomRuleKind,
    type RoomRuleReplyMode,
    type RoomRuleWordsMatch,
  } from '@libcon/structures';

  interface Props {
    readonly value: RoomRule | null;
    readonly onChange: (value: RoomRule | null) => void;
    readonly testIdPrefix?: string;
  }

  let { value, onChange, testIdPrefix = 'room-rule' }: Props = $props();

  const KIND_LABELS: Readonly<Record<RoomRuleKind, string>> = {
    length: 'Note length',
    links: 'Number of links',
    repeat: 'No repeated notes',
    words: 'Words or phrases to avoid',
    replies: 'Replies',
    rate: 'Posting rate',
    'slow-mode': 'Slow mode for new members',
    flags: 'Need flags',
    removal: 'Removal by consent',
  };

  function defaultFor(kind: RoomRuleKind, text = ''): RoomRule {
    const id = `${kind}-rule`;
    switch (kind) {
      case 'length':
        return { id, kind, text, max: 600, action: 'refuse' };
      case 'links':
        return { id, kind, text, max: 1, action: 'refuse' };
      case 'repeat':
        return { id, kind, text, within: 3, action: 'refuse' };
      case 'words':
        return { id, kind, text, list: [], match: 'word', action: 'refuse' };
      case 'replies':
        return { id, kind, text, mode: 'reflect', action: 'refuse' };
      case 'rate':
        return { id, kind, text, perMinute: 5 };
      case 'slow-mode':
        return { id, kind, text, minutes: 30, perMinute: 2 };
      case 'flags':
        return { id, kind, text, min: 2 };
      case 'removal':
        return { id, kind, text, mode: 'by-consent', hearingHours: 24 };
    }
  }

  const valid = $derived(value !== null && roomRuleSchema.safeParse(value).success);
  const isContent = $derived(
    value !== null &&
      (value.kind === 'length' ||
        value.kind === 'links' ||
        value.kind === 'repeat' ||
        value.kind === 'words' ||
        value.kind === 'replies'),
  );

  function enable(checked: boolean): void {
    onChange(checked ? defaultFor('length', '') : null);
  }

  function setKind(kind: RoomRuleKind): void {
    if (value === null) return;
    onChange(defaultFor(kind, value.text));
  }

  function setText(text: string): void {
    if (value === null) return;
    onChange({ ...value, text } as RoomRule);
  }

  function setNumber(field: string, raw: string): void {
    if (value === null) return;
    const number = raw.trim() === '' ? undefined : Number(raw);
    onChange({ ...value, [field]: number } as RoomRule);
  }

  function setAction(action: RoomRuleAction): void {
    if (value === null || !isContent) return;
    onChange({ ...value, action } as RoomRule);
  }

  function setMode(mode: RoomRuleReplyMode): void {
    if (value?.kind !== 'replies') return;
    onChange({ ...value, mode });
  }

  function setMatch(match: RoomRuleWordsMatch): void {
    if (value?.kind !== 'words') return;
    onChange({ ...value, match });
  }

  function setList(raw: string): void {
    if (value?.kind !== 'words') return;
    const list = raw
      .split('\n')
      .map((item) => item.trim())
      .filter((item) => item !== '');
    onChange({ ...value, list });
  }
</script>

<fieldset
  class="room-rule-editor flex min-w-0 flex-col gap-2"
  data-testid={`${testIdPrefix}-editor`}
>
  <legend class="label-caps text-base-content/70">Room rule (optional)</legend>
  <label class="flex items-center gap-2 text-sm">
    <input
      type="checkbox"
      class="checkbox"
      data-testid={`${testIdPrefix}-toggle`}
      checked={value !== null}
      onchange={(event) => enable((event.currentTarget as HTMLInputElement).checked)}
    />
    <span>Propose this as a room rule the group can consent to</span>
  </label>
  {#if value !== null}
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] items-end gap-2">
      <label class="flex min-w-0 flex-col gap-1">
        <span class="label-caps text-base-content/70">Rule kind</span>
        <select
          class="select select-sm w-full"
          data-testid={`${testIdPrefix}-kind`}
          value={value.kind}
          onchange={(event) =>
            setKind((event.currentTarget as HTMLSelectElement).value as RoomRuleKind)}
        >
          {#each ROOM_RULE_KINDS as kind (kind)}
            <option value={kind}>{KIND_LABELS[kind]}</option>
          {/each}
        </select>
      </label>
      {#if isContent}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">When it matches</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-action`}
            value={'action' in value ? value.action : 'refuse'}
            onchange={(event) =>
              setAction((event.currentTarget as HTMLSelectElement).value as RoomRuleAction)}
          >
            {#each ROOM_RULE_ACTIONS as action (action)}
              <option value={action}>
                {action === 'refuse' ? 'Refuse the write' : 'Withhold the card'}
              </option>
            {/each}
          </select>
        </label>
      {/if}
      {#if value.kind === 'length'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Most characters</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="20"
            max="2000"
            data-testid={`${testIdPrefix}-max`}
            value={value.max}
            oninput={(event) => setNumber('max', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'links'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Most links</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="0"
            max="10"
            data-testid={`${testIdPrefix}-max`}
            value={value.max}
            oninput={(event) => setNumber('max', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'repeat'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Within the author’s last cards</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="1"
            max="20"
            data-testid={`${testIdPrefix}-within`}
            value={value.within}
            oninput={(event) =>
              setNumber('within', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'words'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Match</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-match`}
            value={value.match}
            onchange={(event) =>
              setMatch((event.currentTarget as HTMLSelectElement).value as RoomRuleWordsMatch)}
          >
            {#each ROOM_RULE_WORD_MATCHES as match (match)}
              <option value={match}>{match === 'word' ? 'Whole words' : 'Phrases'}</option>
            {/each}
          </select>
        </label>
      {:else if value.kind === 'replies'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Replies</span>
          <select
            class="select select-sm w-full"
            data-testid={`${testIdPrefix}-mode`}
            value={value.mode}
            onchange={(event) =>
              setMode((event.currentTarget as HTMLSelectElement).value as RoomRuleReplyMode)}
          >
            {#each ROOM_RULE_REPLY_MODES as mode (mode)}
              <option value={mode}>
                {mode === 'on' ? 'On' : mode === 'reflect' ? 'Only “What I heard”' : 'Off'}
              </option>
            {/each}
          </select>
        </label>
      {:else if value.kind === 'rate'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Content writes per minute</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="1"
            max="30"
            data-testid={`${testIdPrefix}-per-minute`}
            value={value.perMinute}
            oninput={(event) =>
              setNumber('perMinute', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'slow-mode'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">First minutes</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="1"
            max="60"
            data-testid={`${testIdPrefix}-minutes`}
            value={value.minutes}
            oninput={(event) =>
              setNumber('minutes', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Writes per minute</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="1"
            max="10"
            data-testid={`${testIdPrefix}-per-minute`}
            value={value.perMinute}
            oninput={(event) =>
              setNumber('perMinute', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'flags'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Flags needed</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="2"
            max="10"
            data-testid={`${testIdPrefix}-min`}
            value={value.min}
            oninput={(event) => setNumber('min', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {:else if value.kind === 'removal'}
        <label class="flex min-w-0 flex-col gap-1">
          <span class="label-caps text-base-content/70">Hearing hours</span>
          <input
            type="number"
            class="input input-sm w-full"
            min="1"
            max="168"
            data-testid={`${testIdPrefix}-hearing-hours`}
            value={value.hearingHours ?? 24}
            oninput={(event) =>
              setNumber('hearingHours', (event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      {/if}
    </div>
    {#if value.kind === 'words'}
      <label class="flex min-w-0 flex-col gap-1">
        <span class="label-caps text-base-content/70">
          One phrase per line (plain text, no patterns)
        </span>
        <textarea
          class="textarea textarea-sm w-full"
          rows="2"
          data-testid={`${testIdPrefix}-list`}
          value={value.list.join('\n')}
          oninput={(event) => setList((event.currentTarget as HTMLTextAreaElement).value)}
        ></textarea>
      </label>
    {/if}
    <label class="flex min-w-0 flex-col gap-1">
      <span class="label-caps text-base-content/70">The group’s words for this rule</span>
      <input
        type="text"
        class="input input-sm w-full"
        maxlength="280"
        placeholder="Say why this rule is here, as the room would."
        data-testid={`${testIdPrefix}-text`}
        value={value.text}
        oninput={(event) => setText((event.currentTarget as HTMLInputElement).value)}
      />
    </label>
    {#if !valid}
      <p class="text-xs text-error" data-testid={`${testIdPrefix}-incomplete`}>
        Complete the rule (kind, text and its values) to attach it to the proposal.
      </p>
    {/if}
  {/if}
</fieldset>
