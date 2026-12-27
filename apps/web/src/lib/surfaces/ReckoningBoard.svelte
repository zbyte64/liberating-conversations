<script lang="ts">
  // The reckoning board (Creative Destruction; catalog §Creative Destruction, contract §2). The
  // worst result is pinned at the top; the ways to fail are sticky notes in up to three columns
  // (guarantees failure · we do this · stop doing), moved by corner icons. A stopped way takes
  // first steps: small pinned slips in their author's ink. The columns and their rules live
  // in `reckoning.ts`; a mark moves its card with a glide (`motion.ts`), or a flash under reduced
  // motion.
  import { Plus } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { inkOfCard, tiltOf, type BoardCard } from './board';
  import { submitOnEnter } from './interaction/keyboard';
  import { glideMoved, layoutRects } from './motion';
  import NoteReactions from '#lib/notes/NoteReactions.svelte';
  import { symbolsOf } from '#lib/notes/symbol';
  import { noteTarget } from '#lib/prompt-answers';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';
  import RelayedBy from '#lib/RelayedBy.svelte';
  import PurposeBanner from './PurposeBanner.svelte';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import { asCard, asPlacedCard, type SurfaceProps } from './props';
  import { shownTo } from './sieve';
  import { briefly } from './template';
  import {
    columnOf,
    columnsDrawn,
    FIRST_STEPS_ID,
    firstStepsByWay,
    STOP,
    WAYS_ID,
    WE_DO,
    WORST_ID,
    writable,
    type Column,
  } from './reckoning';
  import { getUndoContext } from '../ui/undo.svelte';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const TITLES: Record<Column, string> = {
    left: 'Guarantees failure',
    middle: 'We do this',
    right: 'Stop doing',
  };
  const COLUMN_ORDER: readonly Column[] = ['left', 'middle', 'right'];
  const EMPTY_TEXT: Record<Column, string> = {
    left: 'No ways to fail yet.',
    middle: 'Nothing marked as something we do yet.',
    right: 'Nothing marked to stop yet.',
  };

  const column = $derived(viewPrefs.column);
  const everyone = $derived(view.visibility === 'all');
  const members = $derived(view.myGroup?.members ?? []);
  const declared = $derived(new Set(view.surface?.artifacts ?? []));
  const stack = getUndoContext();

  const wayValues = $derived(view.artifacts.filter((a) => a.artifactId === WAYS_ID));
  const wayStatuses = $derived(wayValues.find((a) => a.statuses !== undefined)?.statuses);
  const declaredStatuses = $derived(wayStatuses ?? []);
  const wayCarried = $derived(
    wayValues.find((a) => a.carryStatus !== undefined)?.carryStatus ?? [],
  );
  const marker = $derived(wayValues.find((a) => a.marker !== undefined)?.marker ?? 'author');
  const ways = $derived(
    wayValues.flatMap((value) => {
      const card = asCard(value);
      return card !== null && shownTo(card.owner, ownPeerId, members, everyone) ? [card] : [];
    }),
  );
  const steps = $derived(
    view.artifacts.flatMap((value) => {
      if (value.artifactId !== FIRST_STEPS_ID) return [];
      const card = asPlacedCard(value);
      return card !== null && shownTo(card.owner, ownPeerId, members, everyone) ? [card] : [];
    }),
  );

  const writableWays = $derived(writable(wayStatuses, view.groupingKind));
  const writableSteps = $derived(writable(undefined, view.groupingKind));
  const composerShown = $derived(declared.has(WAYS_ID) && writableWays);

  const drawn = $derived(columnsDrawn(declaredStatuses, ways, wayCarried));
  const visibleColumns = $derived(COLUMN_ORDER.filter((column) => drawn[column]));
  const byColumn = $derived.by(() => {
    const out: Record<Column, BoardCard[]> = { left: [], middle: [], right: [] };
    for (const card of ways) out[columnOf(card.status, drawn)].push(card);
    return out;
  });
  const stopped = $derived(ways.filter((card) => card.status === STOP));
  const stepsOf = $derived(firstStepsByWay(stopped, steps));

  let draft = $state('');
  let editingWay = $state<string | null>(null);
  let wayEdit = $state('');
  let addingStep = $state<string | null>(null);
  let stepDraft = $state('');
  let editingStep = $state<string | null>(null);
  let stepEdit = $state('');
  let root = $state<HTMLElement | null>(null);
  // A mark is focused once the room's echo lands; this is the card and toggle waiting for it.
  let focusWanted = $state<{ noteId: string; status: string | null; toggle: string } | null>(null);

  const focusNow: Attachment<HTMLElement> = (node) => {
    node.focus();
  };

  // The mark a person may set on a card: the group's (`marker: 'group'`) or the author's own.
  function canMark(card: BoardCard): boolean {
    return marker === 'group' || card.owner === ownPeerId;
  }
  function weDoShown(card: BoardCard): boolean {
    return declaredStatuses.includes(WE_DO) && canMark(card);
  }
  function stopShown(card: BoardCard): boolean {
    return declaredStatuses.includes(STOP) && canMark(card);
  }
  function ownWay(card: BoardCard): boolean {
    return writableWays && card.owner === ownPeerId;
  }
  function ownStep(step: BoardCard): boolean {
    return writableSteps && step.owner === ownPeerId;
  }
  function stepAddable(card: BoardCard): boolean {
    return declared.has(FIRST_STEPS_ID) && writableSteps && card.status === STOP;
  }

  function addShown(card: BoardCard): boolean {
    return stepAddable(card) && addingStep !== card.noteId;
  }

  function addWay(event: SubmitEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    actions.saveNote(WAYS_ID, text);
    draft = '';
  }

  function saveWayEdit(event: SubmitEvent, card: BoardCard): void {
    event.preventDefault();
    const text = wayEdit.trim();
    if (text !== '' && text !== card.text) {
      const before = card.text;
      actions.dispatch(build.editNote(WAYS_ID, card.noteId, text));
      stack?.push({
        label: `Undo: edit "${briefly(before)}"`,
        undo: () => actions.dispatch(build.editNote(WAYS_ID, card.noteId, before)),
      });
    }
    editingWay = null;
  }

  /** A mark sets the status, or clears it when the card already carries it. */
  function mark(card: BoardCard, status: string, toggle: string): void {
    const before = card.status ?? null;
    const next = card.status === status ? null : status;
    focusWanted = { noteId: card.noteId, status: next, toggle };
    actions.dispatch(build.markNote(WAYS_ID, card.noteId, next));
    stack?.push({
      label: `Undo: ${status === WE_DO ? 'we do' : 'stop'} on "${briefly(card.text)}"`,
      undo: () => actions.dispatch(build.markNote(WAYS_ID, card.noteId, before)),
    });
  }

  function openStep(card: BoardCard): void {
    addingStep = card.noteId;
    stepDraft = '';
  }

  function saveStep(card: BoardCard): void {
    const text = stepDraft.trim();
    if (text !== '') actions.saveNote(FIRST_STEPS_ID, text, card.noteId);
    addingStep = null;
    stepDraft = '';
    void focusIn(card.noteId, 'first-step-add');
  }

  /** Enter saves a first step, Shift+Enter starts a new line, Escape cancels. */
  function stepKey(event: KeyboardEvent, card: BoardCard): void {
    if (submitOnEnter(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      addingStep = null;
      stepDraft = '';
      void focusIn(card.noteId, 'first-step-add');
    }
  }

  function saveStepEdit(event: SubmitEvent, step: BoardCard): void {
    event.preventDefault();
    const text = stepEdit.trim();
    if (text !== '' && text !== step.text) {
      const before = step.text;
      actions.dispatch(build.editNote(FIRST_STEPS_ID, step.noteId, text, step.attachedTo));
      stack?.push({
        label: `Undo: edit "${briefly(before)}"`,
        undo: () =>
          actions.dispatch(build.editNote(FIRST_STEPS_ID, step.noteId, before, step.attachedTo)),
      });
    }
    editingStep = null;
  }

  /** Focus a card's control once it has rendered (after the echo, not before). */
  async function focusIn(noteId: string, testid: string): Promise<void> {
    await tick();
    root
      ?.querySelector<HTMLElement>(`[data-testid="${testid}"][data-note="${CSS.escape(noteId)}"]`)
      ?.focus();
  }

  $effect(() => {
    const card = ways.find((c) => c.noteId === focusWanted?.noteId);
    const wanted = focusWanted;
    if (wanted === null || card === undefined || (card.status ?? null) !== wanted.status) return;
    focusWanted = null;
    void focusIn(wanted.noteId, wanted.toggle);
  });

  // A mark moves a card to another column inside one step: the cards that moved glide from where
  // they were. A step change is the page's to carry, so the snapshot is skipped on a new step.
  const placement = $derived(
    ways.map((card) => `${card.noteId}:${columnOf(card.status, drawn)}`).join('|'),
  );
  let seenStep: string | null = null;
  let snapshot: Map<string, DOMRect> | null = null;
  $effect.pre(() => {
    void placement;
    void view.stepId;
    if (root === null) return;
    if (view.stepId !== seenStep) {
      seenStep = view.stepId;
      snapshot = null;
      return;
    }
    snapshot = layoutRects(root);
  });
  $effect(() => {
    void placement;
    if (root === null || snapshot === null) return;
    glideMoved(root, snapshot);
    snapshot = null;
  });
</script>

<section
  class="spec-sieve reckoning-board"
  class:column-view={column}
  data-testid="reckoning-board"
  bind:this={root}
>
  <PurposeBanner
    {view}
    artifactId={WORST_ID}
    prefix="worst"
    label="Worst result:"
    prompt="Worst result: what would guarantee failure?"
    waiting="No worst result set yet."
    saveLabel="Set worst result"
  />

  {#if declared.has(WAYS_ID)}
    {#if composerShown}
      <form class="board-composer spec-composer" data-testid="way-composer" onsubmit={addWay}>
        <label class="sr-only" for="way-input">My ways to fail</label>
        <textarea
          id="way-input"
          class="textarea max-h-32 min-h-12 min-w-0 [field-sizing:content] text-base"
          data-testid="way-input"
          data-note-composer={WAYS_ID}
          data-participate
          rows="1"
          maxlength="2000"
          placeholder={column ? 'Write a way to fail…' : 'Write a way to fail… Enter to add'}
          bind:value={draft}
          onkeydown={submitOnEnter}></textarea>
        <button
          type="submit"
          class="btn btn-primary btn-circle"
          data-testid="way-save"
          aria-label="Add way to fail"
          disabled={draft.trim() === ''}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
      </form>
    {/if}

    <div
      class="reckoning-columns"
      data-testid="reckoning-columns"
      style:--columns={visibleColumns.length}
    >
      {#each visibleColumns as column (column)}
        <section
          class="reckoning-column"
          data-testid="reckoning-column"
          data-column={column}
          aria-labelledby={`zone-prompt-${column}`}
        >
          <div class="prompt-stack">
            <ZonePrompt
              structureId={view.structureId}
              groupId={column}
              label={TITLES[column]}
              count={byColumn[column].length}
            />
            {#if byColumn[column].length === 0}
              <p class="reckoning-empty" data-testid="reckoning-empty">{EMPTY_TEXT[column]}</p>
            {/if}
            <ul class="spec-list" data-testid={column === 'right' ? 'stop-list' : undefined}>
              {#each byColumn[column] as card (card.noteId)}
                {@const symbols = symbolsOf(card.text)}
                <li
                  class="reckoning-card"
                  data-testid="reckoning-card"
                  data-note={card.noteId}
                  data-column={column}
                  data-status={card.status ?? 'unmarked'}
                  data-layout-id={card.noteId}
                >
                  <div
                    class="spec-card reckoning-note note-face"
                    style:background={inkOfCard(card, view.roster)}
                    style:--tilt="{tiltOf(card.noteId)}deg"
                  >
                    {#if ownWay(card) && editingWay !== card.noteId}
                      <button
                        type="button"
                        class="spec-tear btn btn-xs btn-circle btn-outline"
                        data-testid="tear-way"
                        aria-label="Set this note aside: {card.text}"
                        onclick={() => actions.dispatch(build.deleteNote(WAYS_ID, card.noteId))}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    {/if}

                    {#if editingWay === card.noteId}
                      <form class="spec-edit" onsubmit={(event) => saveWayEdit(event, card)}>
                        <textarea
                          class="textarea w-full"
                          data-testid="edit-way-input"
                          data-note-edit
                          rows="2"
                          maxlength="2000"
                          bind:value={wayEdit}
                          {@attach focusNow}></textarea>
                        <button
                          type="submit"
                          class="btn btn-primary btn-sm"
                          data-testid="edit-way-save"
                        >
                          Save
                        </button>
                      </form>
                    {:else if ownWay(card)}
                      <button
                        type="button"
                        class="spec-text spec-text-own note-text"
                        data-testid="way-text"
                        aria-label="Edit: {card.text}"
                        onclick={() => {
                          editingWay = card.noteId;
                          wayEdit = card.text;
                        }}
                      >
                        {#if symbols}
                          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                          <span class="sr-only">{card.text}</span>
                        {:else}
                          {card.text}
                        {/if}
                      </button>
                    {:else}
                      <p class="spec-text note-text">
                        {#if symbols}
                          <span class="note-symbol" aria-hidden="true">{symbols.join(' ')}</span>
                          <span class="sr-only">{card.text}</span>
                        {:else}
                          {card.text}
                        {/if}
                      </p>
                    {/if}

                    <footer class="note-foot">
                      <span class="note-author" title={card.ownerName}>{card.ownerName}</span>
                      <RelayedBy name={card.relayedBy} />
                      <NoteReactions
                        target={noteTarget(card.noteId)}
                        about={`${card.ownerName}'s note`}
                      />
                    </footer>
                  </div>

                  {#if weDoShown(card) || stopShown(card) || addShown(card)}
                    <div class="note-strip reckoning-strip">
                      <div class="spec-corner reckoning-actions">
                        {#if addShown(card)}
                          <button
                            type="button"
                            class="btn btn-sm reckoning-action"
                            data-testid="first-step-add"
                            data-note={card.noteId}
                            aria-label="Add a first step: {card.text}"
                            onclick={() => openStep(card)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                            <span>Add a first step</span>
                          </button>
                        {/if}
                        {#if weDoShown(card)}
                          <button
                            type="button"
                            class="btn btn-sm reckoning-action"
                            data-testid="we-do-toggle"
                            data-note={card.noteId}
                            data-participate
                            aria-label="We do this: {card.text}"
                            aria-pressed={card.status === WE_DO}
                            onclick={() => mark(card, WE_DO, 'we-do-toggle')}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M5 12h13M13 6l6 6-6 6" />
                            </svg>
                            <span>We do this</span>
                          </button>
                        {/if}
                        {#if stopShown(card)}
                          <button
                            type="button"
                            class="btn btn-sm reckoning-action"
                            data-testid="stop-toggle"
                            data-note={card.noteId}
                            data-participate
                            aria-label="Stop doing: {card.text}"
                            aria-pressed={card.status === STOP}
                            onclick={() => mark(card, STOP, 'stop-toggle')}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <circle cx="12" cy="12" r="8.5" /><path d="M8 12h8" />
                            </svg>
                            <span>Stop doing</span>
                          </button>
                        {/if}
                      </div>
                    </div>
                  {/if}

                  {#if card.status === STOP}
                    <ul class="reckoning-slips">
                      {#each stepsOf.get(card.noteId) ?? [] as step (step.noteId)}
                        {@const stepSymbols = symbolsOf(step.text)}
                        <li
                          class="reckoning-slip note-face"
                          data-testid="first-step-slip"
                          data-note={step.noteId}
                          data-note-id={step.noteId}
                          style:background={inkOfCard(step, view.roster)}
                          style:--tilt="{tiltOf(step.noteId)}deg"
                        >
                          {#if editingStep === step.noteId}
                            <form class="spec-edit" onsubmit={(event) => saveStepEdit(event, step)}>
                              <textarea
                                class="textarea w-full"
                                data-testid="first-step-edit-input"
                                data-note-edit
                                rows="2"
                                maxlength="240"
                                bind:value={stepEdit}
                                {@attach focusNow}></textarea>
                              <button
                                type="submit"
                                class="btn btn-primary btn-sm"
                                data-testid="first-step-edit-save"
                              >
                                Save
                              </button>
                            </form>
                          {:else if ownStep(step)}
                            <button
                              type="button"
                              class="spec-text spec-text-own note-text"
                              data-testid="first-step-edit"
                              aria-label="Edit first step: {step.text}"
                              onclick={() => {
                                editingStep = step.noteId;
                                stepEdit = step.text;
                              }}
                            >
                              {#if stepSymbols}
                                <span class="note-symbol" aria-hidden="true">
                                  {stepSymbols.join(' ')}
                                </span>
                                <span class="sr-only">{step.text}</span>
                              {:else}
                                {step.text}
                              {/if}
                            </button>
                          {:else}
                            <p class="spec-text note-text">
                              {#if stepSymbols}
                                <span class="note-symbol" aria-hidden="true">
                                  {stepSymbols.join(' ')}
                                </span>
                                <span class="sr-only">{step.text}</span>
                              {:else}
                                {step.text}
                              {/if}
                            </p>
                          {/if}
                          {#if ownStep(step) && editingStep !== step.noteId}
                            <button
                              type="button"
                              class="spec-tear btn btn-xs btn-circle btn-outline"
                              data-testid="first-step-tear"
                              aria-label="Set this first step aside: {step.text}"
                              onclick={() =>
                                actions.dispatch(build.deleteNote(FIRST_STEPS_ID, step.noteId))}
                            >
                              <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M6 6l12 12M18 6L6 18" />
                              </svg>
                            </button>
                          {/if}
                          <footer class="note-foot">
                            <span class="note-author" title={step.ownerName}>{step.ownerName}</span>
                            <NoteReactions
                              target={noteTarget(step.noteId)}
                              about={`${step.ownerName}'s first step`}
                            />
                          </footer>
                        </li>
                      {/each}
                    </ul>
                    {#if addingStep === card.noteId}
                      <form
                        class="spec-edit reckoning-step-form"
                        data-testid="first-step-form"
                        onsubmit={(event) => {
                          event.preventDefault();
                          saveStep(card);
                        }}
                      >
                        <textarea
                          class="textarea w-full"
                          data-testid="first-step-field"
                          data-note-composer={FIRST_STEPS_ID}
                          rows="2"
                          maxlength="240"
                          aria-label="First step for: {card.text}"
                          bind:value={stepDraft}
                          {@attach focusNow}
                          onkeydown={(event) => stepKey(event, card)}></textarea>
                        <button
                          type="submit"
                          class="btn btn-primary btn-sm btn-square"
                          data-testid="first-step-save"
                          aria-label="Save first step"
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M5 12.5l4.5 4.5L19 7" />
                          </svg>
                        </button>
                      </form>
                    {/if}
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        </section>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* A first step hangs indented under its stop card and never reaches past the card's edge:
     the end inset leaves room for the slip's tilt, so the list never scrolls sideways. */
  .reckoning-slips {
    padding-inline-end: 0.5rem;
  }
  .reckoning-empty {
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 70%, transparent);
  }
  .reckoning-actions .btn {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 2rem;
    padding-inline: 0.55rem;
  }
  .reckoning-actions .btn svg {
    flex: none;
  }
  .reckoning-actions .btn[aria-pressed='true'],
  .reckoning-actions .btn[aria-pressed='true']:hover {
    color: var(--color-base-100);
    background: var(--color-base-content);
    border-color: var(--color-base-content);
  }
  .reckoning-board.column-view .reckoning-actions .btn {
    min-height: 2.75rem;
  }
  @media (pointer: coarse) {
    .reckoning-actions .btn {
      min-height: 2.75rem;
    }
  }
  /* The Dock Rule: while the stage docks (the column view, or a phone) the stage grows the way composer's top margin to land it on the
     board's lower edge; the columns keep their content height (neither take the free space nor
     give it back) so that margin moves the composer. */
  :global(.stage[data-dock]) .reckoning-columns {
    flex: none;
  }
</style>
