<script module lang="ts">
  import type { PinSeverity as DraftSeverity, PinTag as DraftTag } from './feedback.js';

  /** The pinned form's editable values, for a new pin or an existing one. */
  export interface PinDraft {
    readonly id: string | null;
    readonly screenId: string;
    readonly number: number;
    readonly x: number;
    readonly y: number;
    readonly selector: string;
    readonly text: string;
    readonly comment: string;
    readonly severity: DraftSeverity;
    readonly tag: DraftTag | '';
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';

  import {
    PIN_SEVERITIES,
    PIN_TAGS,
    groupFeedback,
    type FeedbackPin,
    type PinSeverity,
    type PinTag,
  } from './feedback.js';
  import { isPinSeverity, isPinTag } from './pin-store.js';
  import { SEVERITY_CLASS } from './pin-style.js';

  interface Props {
    readonly pins: readonly FeedbackPin[];
    readonly draft: PinDraft | null;
    readonly onsave: (values: {
      readonly comment: string;
      readonly severity: PinSeverity;
      readonly tag: PinTag | null;
    }) => void;
    readonly oncancel: () => void;
    readonly onedit: (pin: FeedbackPin) => void;
    readonly ondelete: (pin: FeedbackPin) => void;
    readonly onjump: (pin: FeedbackPin) => void;
  }

  let { pins, draft, onsave, oncancel, onedit, ondelete, onjump }: Props = $props();

  const groups = $derived(groupFeedback(pins));

  let formEl = $state<HTMLFormElement | null>(null);
  let commentEl = $state<HTMLTextAreaElement | null>(null);
  let comment = $state('');
  let severity = $state<PinSeverity>('major');
  let tag = $state<PinTag | ''>('');
  let lastDraftKey = '';

  $effect(() => {
    const current = draft;
    const key =
      current === null
        ? ''
        : `${current.id ?? 'new'}|${current.screenId}|${current.number}|${current.x},${current.y}`;
    if (key === lastDraftKey) return;
    lastDraftKey = key;
    if (current === null) return;
    comment = current.comment;
    severity = current.severity;
    tag = current.tag;
    void tick().then(() => {
      formEl?.scrollIntoView({ block: 'nearest' });
      commentEl?.focus();
    });
  });

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = comment.trim();
    if (trimmed === '') return;
    onsave({ comment: trimmed, severity, tag: tag === '' ? null : tag });
  }
</script>

<aside
  class="flex min-h-0 flex-col gap-3 overflow-y-auto border-t border-base-300 bg-base-200/40 p-3 md:h-full md:w-80 md:shrink-0 md:border-t-0 md:border-l"
  aria-label="Feedback pins"
  data-testid="pin-panel"
>
  <div class="flex items-center justify-between">
    <h2 class="label-caps opacity-75">Feedback</h2>
    <span class="text-xs tabular opacity-70" data-testid="pin-count">
      {pins.length} pin{pins.length === 1 ? '' : 's'}
    </span>
  </div>

  {#if draft}
    <form
      bind:this={formEl}
      class="flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-3"
      data-testid="pin-form"
      onsubmit={submit}
    >
      <div class="flex items-baseline justify-between gap-2">
        <h3 class="text-sm font-semibold">
          {draft.id === null ? `New pin #${draft.number}` : `Edit pin #${draft.number}`}
        </h3>
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          onclick={oncancel}
          data-testid="pin-cancel"
        >
          Cancel
        </button>
      </div>
      <p class="font-mono text-[11px] break-all opacity-70">{draft.screenId}</p>
      <p class="text-[11px] break-words opacity-70">
        @ {draft.x},{draft.y}
        {#if draft.selector}→ {draft.selector}{/if}
        {#if draft.text}“{draft.text}”{/if}
      </p>

      <label class="flex flex-col gap-1 text-xs">
        Comment
        <textarea
          bind:this={commentEl}
          bind:value={comment}
          required
          rows="3"
          class="textarea textarea-bordered textarea-sm w-full"
          placeholder="What is wrong, and what should it be?"
          data-testid="pin-comment"></textarea>
      </label>

      <div class="flex gap-2">
        <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs">
          Severity
          <select
            class="select select-bordered select-sm w-full"
            value={severity}
            data-testid="pin-severity"
            onchange={(event) => {
              const value = event.currentTarget.value;
              if (isPinSeverity(value)) severity = value;
            }}
          >
            {#each PIN_SEVERITIES as option (option)}
              <option value={option}>{option}</option>
            {/each}
          </select>
        </label>
        <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs">
          Tag
          <select
            class="select select-bordered select-sm w-full"
            value={tag}
            data-testid="pin-tag"
            onchange={(event) => {
              const value = event.currentTarget.value;
              tag = value === '' ? '' : isPinTag(value) ? value : '';
            }}
          >
            <option value="">None</option>
            {#each PIN_TAGS as option (option)}
              <option value={option}>{option}</option>
            {/each}
          </select>
        </label>
      </div>

      <button type="submit" class="btn btn-primary btn-sm" data-testid="pin-save">Save pin</button>
    </form>
  {/if}

  {#if pins.length === 0}
    <p class="text-sm opacity-70">
      No pins yet. Turn on Pin mode and click inside a preview to mark a spot.
    </p>
  {:else}
    {#each groups as group (group.structureId)}
      <section class="flex flex-col gap-2">
        <h3 class="label-caps opacity-60">{group.title}</h3>
        {#each group.screens as screen (screen.screenId)}
          <div class="flex flex-col gap-1.5">
            <p class="font-mono text-[11px] break-all opacity-70">{screen.screenId}</p>
            {#each screen.pins as pin (pin.id)}
              <article
                class="flex flex-col gap-1 rounded-lg border border-base-300 bg-base-100 p-2 text-sm"
                class:border-accent={draft?.id === pin.id}
                data-testid="pin-item"
              >
                <div class="flex items-center gap-1.5">
                  <span class="badge badge-sm {SEVERITY_CLASS[pin.severity]}">
                    #{pin.number}
                    {pin.severity}
                  </span>
                  {#if pin.tag}
                    <span class="badge badge-ghost badge-sm">{pin.tag}</span>
                  {/if}
                  <span class="ml-auto flex items-center gap-0.5">
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      onclick={() => onjump(pin)}
                      data-testid="pin-jump"
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      onclick={() => onedit(pin)}
                      data-testid="pin-edit"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs text-error"
                      onclick={() => ondelete(pin)}
                      data-testid="pin-delete"
                    >
                      Delete
                    </button>
                  </span>
                </div>
                <p data-testid="pin-item-comment">{pin.comment}</p>
                <p class="font-mono text-[11px] break-all opacity-60">
                  @ {pin.x},{pin.y}
                  {#if pin.selector}→ {pin.selector}{/if}
                  {#if pin.text}“{pin.text}”{/if}
                </p>
              </article>
            {/each}
          </div>
        {/each}
      </section>
    {/each}
  {/if}
</aside>
