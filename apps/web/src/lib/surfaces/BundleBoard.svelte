<script lang="ts">
  // The bundle board (ADR 0074 §2): one notes artifact split into two lanes by its links
  // artifact's `wholes` zone. Parts (cards outside the zone) show how many bundles they sit
  // in; bundles (cards inside it) list their parts as chips. Dragging a part onto a bundle, or
  // selecting a part and choosing it from "Add to bundle…", sends a `part-of` link; a chip's ×
  // deletes that link card. The composer adds a card to either lane via the card's stored zone.
  import { DragDropProvider } from '@dnd-kit/svelte';
  import type { DragEndEvent } from '@dnd-kit/dom';
  import { untrack } from 'svelte';
  import { Plus } from '@lucide/svelte';

  import { BUNDLE_PART_MAX, build, type Command } from '@libcon/engine';
  import ZonePrompt from '#lib/ZonePrompt.svelte';
  import EmojiPicker from '#lib/notes/EmojiPicker.svelte';
  import InkMenu from '#lib/notes/InkMenu.svelte';
  import CardSourceView from '#lib/notes/CardSource.svelte';
  import { chooseInk, preferredInk } from '#lib/notes/ink-choice.svelte';
  import { composerWriterState } from '#lib/room/composer';
  import { refusalSentence } from '#lib/room/refusal';
  import { useRoomActions } from '#lib/room-actions';
  import { viewPrefs } from '#lib/ui/view-prefs.svelte';

  import BundlePart from './BundlePart.svelte';
  import DropZone from './DropZone.svelte';
  import { inkOfCard, tiltOf } from './board';
  import {
    bundleBoardOf,
    partInBundle,
    type BundleAddTarget,
    type BundleCard,
    type BundleLane,
    type BundleLinkRow,
    type BundlePartChip,
  } from './bundle-board';
  import { pressSensor } from './interaction/dnd';
  import { asCard, type SurfaceProps } from './props';
  import { briefly } from './template';

  const actions = useRoomActions();

  let { view, ownPeerId }: SurfaceProps = $props();

  const column = $derived(viewPrefs.column);
  const declared = $derived(view.surface?.artifacts);
  const declares = (artifactId: string): boolean =>
    declared === undefined || declared.length === 0 || declared.includes(artifactId);

  /** The links artifact declaring the bundles, and the notes artifact it joins. */
  const linksDecl = $derived(
    view.artifacts.find((artifact) => artifact.kind === 'links' && declares(artifact.artifactId)),
  );
  const linksId = $derived(linksDecl?.artifactId);
  const notesId = $derived(linksDecl?.between);
  const wholes = $derived(linksDecl?.wholes);
  const notesDecl = $derived(
    notesId === undefined
      ? undefined
      : view.artifacts.find(
          (artifact) => artifact.kind === 'notes' && artifact.artifactId === notesId,
        ),
  );
  const notesZones = $derived(notesDecl?.zones ?? []);
  const partZone = $derived(notesZones.find((zone) => zone.id !== wholes));
  const wholesZone = $derived(notesZones.find((zone) => zone.id === wholes));

  /** The live notes cards visible to this reader, with their sources. */
  const cards = $derived.by((): BundleCard[] => {
    if (notesId === undefined) return [];
    const found: BundleCard[] = [];
    for (const artifact of view.artifacts) {
      if (artifact.kind !== 'notes' || artifact.artifactId !== notesId) continue;
      const card = asCard(artifact);
      if (card === null) continue;
      found.push(artifact.source === undefined ? card : { ...card, source: artifact.source });
    }
    return found;
  });

  /** The link cards of the links artifact, as the view model reads them. */
  const linkRows = $derived.by((): BundleLinkRow[] => {
    if (linksId === undefined) return [];
    const rows: BundleLinkRow[] = [];
    for (const artifact of view.artifacts) {
      if (
        artifact.kind !== 'links' ||
        artifact.artifactId !== linksId ||
        artifact.noteId === undefined ||
        artifact.ends === undefined ||
        artifact.relation === undefined
      ) {
        continue;
      }
      rows.push({
        noteId: artifact.noteId,
        from: artifact.ends[0],
        to: artifact.ends[1],
        relation: artifact.relation,
        owner: artifact.owner,
      });
    }
    return rows;
  });

  const model = $derived(
    linksId === undefined || notesId === undefined || wholes === undefined
      ? null
      : bundleBoardOf(cards, linkRows, wholes),
  );
  const parts = $derived<readonly BundleCard[]>(model?.parts ?? []);
  const bundles = $derived<readonly BundleLane<BundleCard>[]>(model?.bundles ?? []);
  const bundleCounts = $derived.by(
    (): ReadonlyMap<string, number> => model?.bundleCountOf ?? new Map<string, number>(),
  );

  const nameOf = (peer: string): string =>
    view.roster.find((member) => member.peer === peer)?.name ?? peer;

  /** Who may write the links artifact (anyone who may also bundle) and the notes artifact. */
  const linksWriter = $derived(
    linksDecl === undefined
      ? { disabled: true, hide: true }
      : composerWriterState({
          artifact: linksDecl,
          ownPeerId,
          roleHolders: view.roleHolders,
          canFacilitate: view.canFacilitate,
          nameOf,
          openSeat: view.openSeats !== undefined,
        }),
  );
  const notesWriter = $derived(
    notesDecl === undefined
      ? { disabled: true, hide: true }
      : composerWriterState({
          artifact: notesDecl,
          ownPeerId,
          roleHolders: view.roleHolders,
          canFacilitate: view.canFacilitate,
          nameOf,
          openSeat: view.openSeats !== undefined,
        }),
  );
  const canBundle = $derived(linksDecl !== undefined && !linksWriter.disabled && !linksWriter.hide);

  /** A link card may be unlinked by its author, or by a facilitator on a facilitator artifact. */
  function canUnlink(owner: string | undefined): boolean {
    if (!canBundle || linksDecl === undefined) return false;
    if (linksDecl.writer === 'facilitator') return view.canFacilitate;
    return owner === ownPeerId;
  }

  /** The part the reader selected for the keyboard path, and the bundles it may join. */
  let selectedPartId = $state<string | null>(null);
  const selectedPart = $derived(
    selectedPartId === null ? undefined : parts.find((card) => card.noteId === selectedPartId),
  );
  const addTargets = $derived.by((): BundleAddTarget[] => {
    const partId = selectedPart?.noteId;
    if (partId === undefined) return [];
    return bundles.map((lane) => {
      const already = partInBundle(lane, partId);
      return {
        noteId: lane.card.noteId,
        label: `${briefly(lane.card.text)} (${lane.parts.length}/${BUNDLE_PART_MAX})${lane.full ? ' · full' : ''}${already ? ' · already in' : ''}`,
        disabled: already || lane.full,
      };
    });
  });

  let notice = $state<string | null>(null);
  let lastLinkAttempt = $state<{ readonly partId: string; readonly wholeId: string } | null>(null);

  function toggleSelect(noteId: string): void {
    if (!canBundle) return;
    selectedPartId = selectedPartId === noteId ? null : noteId;
    notice = null;
  }

  function linkPart(partId: string, wholeId: string): void {
    if (model === null || linksId === undefined || wholes === undefined) return;
    if (!canBundle) {
      notice = linksWriter.label ?? 'You cannot change the bundles here.';
      return;
    }
    if (partId === wholeId) return;
    const part = cards.find((card) => card.noteId === partId);
    const lane = bundles.find((candidate) => candidate.card.noteId === wholeId);
    if (part === undefined || lane === undefined) return;
    if (part.zone === wholes) {
      notice = 'A bundle cannot be part of another bundle.';
      return;
    }
    if (partInBundle(lane, partId)) {
      notice = `“${briefly(part.text)}” is already in “${briefly(lane.card.text)}”.`;
      return;
    }
    if (lane.full) {
      notice = `“${briefly(lane.card.text)}” holds at most ${BUNDLE_PART_MAX} parts.`;
      return;
    }
    lastLinkAttempt = { partId, wholeId };
    notice = null;
    actions.dispatch(build.link(linksId, partId, wholeId, 'part-of'));
  }

  function unlink(chip: BundlePartChip<BundleCard>): void {
    if (linksId === undefined) return;
    if (!canUnlink(chip.linkOwner)) {
      notice = 'Only the person who added that link can remove it.';
      return;
    }
    lastLinkAttempt = null;
    notice = null;
    actions.dispatch(build.deleteNote(linksId, chip.linkId));
  }

  /** The engine refused an addition: say which known rule it hit, else show its sentence. */
  function linkRefusal(): string {
    const attempt = lastLinkAttempt;
    if (attempt !== null) {
      const part = cards.find((card) => card.noteId === attempt.partId);
      const lane = bundles.find((candidate) => candidate.card.noteId === attempt.wholeId);
      if (lane?.full) return `“${briefly(lane.card.text)}” holds at most ${BUNDLE_PART_MAX} parts.`;
      if (lane !== undefined && partInBundle(lane, attempt.partId)) {
        return `“${briefly(part?.text ?? 'That part')}” is already in “${briefly(lane.card.text)}”.`;
      }
    }
    return refusalSentence(view.refusal);
  }

  let seenRefusalId = untrack(() => view.refusalId);
  $effect(() => {
    const id = view.refusalId;
    if (id === seenRefusalId) return;
    seenRefusalId = id;
    const refused = view.refusedCommand;
    if (refused === null) return;
    if (refused.artifactId !== linksId && refused.artifactId !== notesId) return;
    if (refused.type === 'link') notice = linkRefusal();
    else if (refused.type === 'deleteNote' || refused.type === 'postNote') {
      notice = refusalSentence(view.refusal);
    }
  });

  const SENSORS = [
    pressSensor({
      // A part card is a button (the selection path); the add menu and the composer keep
      // their native press gestures and never start a drag.
      preventActivation: (event) => {
        const target = event.target instanceof Element ? event.target : null;
        return target?.closest('select, input, textarea, a[href]') != null;
      },
    }),
  ];

  function dragEnded(event: DragEndEvent): void {
    if (event.canceled) return;
    const sourceId = String(event.operation.source?.id ?? '');
    const targetId = String(event.operation.target?.id ?? '');
    if (!sourceId.startsWith('part:') || !targetId.startsWith('bundle:')) return;
    linkPart(sourceId.slice('part:'.length), targetId.slice('bundle:'.length));
  }

  /** The composer writes to one lane: its zone is the wholes zone, or a parts zone/none. */
  let draft = $state('');
  let laneChoice = $state<'parts' | 'bundles'>('parts');
  let composerEl = $state<HTMLTextAreaElement | null>(null);
  const sitting = $derived(`${view.structureIndex}:${view.stepId}:${view.round}`);
  let previousSitting = untrack(() => sitting);
  $effect(() => {
    if (sitting === previousSitting) return;
    previousSitting = sitting;
    draft = '';
    laneChoice = 'parts';
    selectedPartId = null;
    lastLinkAttempt = null;
    notice = null;
  });

  function composerKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    const target = event.currentTarget;
    if (target instanceof HTMLTextAreaElement) target.form?.requestSubmit();
  }

  function postCard(event?: SubmitEvent): void {
    event?.preventDefault();
    if (notesId === undefined || notesWriter.disabled) return;
    const text = draft.trim();
    if (text === '') return;
    const zone = laneChoice === 'bundles' ? wholes : partZone?.id;
    const command: Command = {
      type: 'postNote',
      artifactId: notesId,
      text,
      ...(zone !== undefined ? { zone } : {}),
      ink: $preferredInk,
    };
    lastLinkAttempt = null;
    notice = null;
    actions.dispatch(command);
    draft = '';
  }
</script>

<DragDropProvider sensors={SENSORS} onDragEnd={dragEnded}>
  <section
    class="surface bundle-board"
    class:column-view={column}
    data-testid="bundle-board"
    aria-labelledby="bundle-board-heading"
  >
    <h2 id="bundle-board-heading" class="sr-only">Parts and bundles</h2>

    {#if linksId === undefined || notesId === undefined || wholes === undefined}
      <p class="bundle-missing" data-testid="bundle-board-missing">
        This step has no bundle board: it needs a links artifact with a wholes zone.
      </p>
    {:else}
      {#if notice !== null}
        <p class="bundle-notice" role="status" data-testid="bundle-refusal">{notice}</p>
      {/if}
      {#if !canBundle}
        <p class="bundle-readonly" role="status" data-testid="bundle-readonly">
          {linksWriter.label ?? 'Bundles are read-only here.'}
        </p>
      {/if}

      <div class="bundle-lanes zone-columns">
        <section class="prompt-stack bundle-lane" data-testid="bundle-parts-lane">
          <ZonePrompt
            structureId={view.structureId}
            groupId="bundle-parts"
            label="Parts"
            prompt="Cards outside the bundles. A part can join any number of bundles."
            count={parts.length}
            noun="part"
          />
          {#if parts.length === 0}
            <p class="bundle-empty" data-testid="bundle-parts-empty">No parts yet.</p>
          {:else}
            <ul class="bundle-cards" data-testid="bundle-parts">
              {#each parts as card (card.noteId)}
                <li>
                  <BundlePart
                    {card}
                    roster={view.roster}
                    bundleCount={bundleCounts.get(card.noteId) ?? 0}
                    selected={selectedPartId === card.noteId}
                    movable={canBundle}
                    targets={selectedPartId === card.noteId ? addTargets : []}
                    onselect={() => toggleSelect(card.noteId)}
                    onadd={(wholeId) => linkPart(card.noteId, wholeId)}
                  />
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        <section class="prompt-stack bundle-lane" data-testid="bundle-bundles-lane">
          <ZonePrompt
            structureId={view.structureId}
            groupId="bundle-bundles"
            label="Bundles"
            prompt="Each bundle gathers parts. Drag a part here, or select a part and choose Add to bundle…"
            count={bundles.length}
            noun="bundle"
            nouns="bundles"
          />
          {#if bundles.length === 0}
            <p class="bundle-empty" data-testid="bundle-bundles-empty">No bundles yet.</p>
          {:else}
            <ul class="bundle-cards" data-testid="bundle-bundles">
              {#each bundles as lane (lane.card.noteId)}
                <li>
                  <DropZone
                    id={`bundle:${lane.card.noteId}`}
                    class="bundle-drop"
                    data-testid="bundle-drop"
                    data-note={lane.card.noteId}
                  >
                    <article
                      class="note-face panel-note bundle-card"
                      data-testid="bundle-card"
                      data-note={lane.card.noteId}
                      data-owner={lane.card.owner}
                      style:background={inkOfCard(lane.card, view.roster)}
                      style:--tilt="{tiltOf(lane.card.noteId)}deg"
                    >
                      <p class="note-text" data-testid="bundle-text">{lane.card.text}</p>
                      <CardSourceView source={lane.card.source} />
                      {#if lane.parts.length === 0}
                        <p class="bundle-empty-parts" data-testid="bundle-empty-parts">
                          Drag a part here, or select a part and choose Add to bundle…
                        </p>
                      {:else}
                        <ul class="bundle-chips" data-testid="bundle-chips">
                          {#each lane.parts as chip (chip.linkId)}
                            <li
                              class="bundle-chip"
                              data-testid="bundle-chip"
                              data-note={chip.card.noteId}
                            >
                              <span class="bundle-chip-text">{chip.card.text}</span>
                              <CardSourceView source={chip.card.source} />
                              {#if canUnlink(chip.linkOwner)}
                                <button
                                  type="button"
                                  class="bundle-chip-remove"
                                  data-testid="bundle-unlink"
                                  aria-label={`Remove ${briefly(chip.card.text)} from ${briefly(lane.card.text)}`}
                                  onclick={() => unlink(chip)}
                                >
                                  ×
                                </button>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      {/if}
                      <footer class="note-foot">
                        <span class="note-author">{lane.card.ownerName}</span>
                        <span
                          class="bundle-cap"
                          data-testid="bundle-cap"
                          data-full={lane.full ? 'true' : undefined}
                        >
                          {lane.parts.length} / {BUNDLE_PART_MAX} parts{lane.full ? ' · full' : ''}
                        </span>
                      </footer>
                    </article>
                  </DropZone>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>

      {#if notesId !== undefined && !notesWriter.hide}
        {@const noteLabel = laneChoice === 'bundles' ? 'bundle' : 'part'}
        <form
          class="board-composer note-composer bundle-composer"
          data-testid="bundle-composer"
          onsubmit={postCard}
        >
          {#if notesWriter.disabled && notesWriter.label !== undefined}
            <p class="composer-writer-note" role="status" data-testid="composer-writer-only">
              {notesWriter.label}
            </p>
          {/if}
          <fieldset class="contents" disabled={notesWriter.disabled}>
            <label class="bundle-lane-pick">
              <span class="label-caps">Add to</span>
              <select
                class="select select-sm"
                data-testid="bundle-lane-pick"
                aria-label="Lane for the new card"
                value={laneChoice}
                onchange={(event) => {
                  laneChoice = event.currentTarget.value === 'bundles' ? 'bundles' : 'parts';
                }}
              >
                <option value="parts">
                  Parts{partZone === undefined ? '' : ` — ${partZone.label.replace(/\n/g, ' ')}`}
                </option>
                <option value="bundles">
                  Bundles{wholesZone === undefined
                    ? ''
                    : ` — ${wholesZone.label.replace(/\n/g, ' ')}`}
                </option>
              </select>
            </label>
            <InkMenu ink={$preferredInk} onPick={chooseInk} />
            <div class="composer-field">
              <textarea
                class="textarea max-h-32 min-h-12 [field-sizing:content] text-base"
                data-testid="note-input"
                data-artifact={notesId}
                data-note-composer={notesId}
                bind:this={composerEl}
                bind:value={draft}
                onkeydown={composerKey}
                placeholder="Write a {noteLabel}…"
                aria-label="Write a {noteLabel}"
                maxlength="2000"
                rows="1"></textarea>
              <EmojiPicker
                target={() => composerEl}
                onInput={(value) => {
                  draft = value;
                }}
              />
            </div>
            <button
              type="submit"
              class="btn btn-primary btn-circle"
              data-testid="save-note"
              aria-label="Post note"
            >
              <Plus size={20} aria-hidden="true" />
            </button>
          </fieldset>
        </form>
      {/if}
    {/if}
  </section>
</DragDropProvider>

<style>
  .bundle-lanes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
    align-items: start;
    gap: 0.75rem 1.25rem;
    min-width: 0;
  }
  .bundle-cards {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bundle-empty-parts {
    margin: 0;
    font-size: 0.8rem;
    opacity: 0.75;
  }
  .bundle-card {
    width: 100%;
  }
  .bundle-cap {
    margin-left: auto;
    padding: 0.1rem 0.45rem;
    border-radius: 999px;
    background: color-mix(in oklab, var(--color-ink-text) 12%, transparent);
    white-space: nowrap;
  }
  .bundle-cap[data-full='true'] {
    background: color-mix(in oklab, var(--color-ink-text) 24%, transparent);
    font-weight: 600;
  }
  .bundle-chips {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bundle-chip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.5rem;
    border-radius: 0.6rem;
    border: 1px solid color-mix(in oklab, var(--color-ink-text) 28%, transparent);
    background: color-mix(in oklab, var(--color-base-100) 35%, transparent);
    font-size: 0.85rem;
    line-height: 1.3;
  }
  .bundle-chip-text {
    flex: 1 1 8rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .bundle-chip-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 1.75rem;
    height: 1.75rem;
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font-size: 1.15rem;
    line-height: 1;
    cursor: pointer;
  }
  .bundle-chip-remove:hover,
  .bundle-chip-remove:focus-visible {
    background: color-mix(in oklab, var(--color-ink-text) 16%, transparent);
  }
  .bundle-missing,
  .bundle-readonly,
  .bundle-notice,
  .bundle-empty {
    margin: 0;
    font-size: 0.875rem;
  }
  .bundle-notice {
    color: var(--color-error);
  }
  :global(.bundle-drop) {
    border-radius: 0.9rem;
    transition: outline-color 120ms ease;
    outline: 2px solid transparent;
    outline-offset: 3px;
  }
  :global(.bundle-drop.over) {
    outline-color: var(--color-primary);
  }
  .bundle-composer {
    flex-wrap: wrap;
    align-items: flex-end;
  }
  .bundle-composer .bundle-lane-pick {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .bundle-composer .bundle-lane-pick .select {
    max-width: 16rem;
    min-width: 0;
  }
  .bundle-composer .composer-field {
    display: flex;
    flex: 1 1 14rem;
    align-items: flex-end;
    gap: 0.35rem;
    min-width: 0;
  }
  .bundle-composer .composer-field :global(.textarea) {
    min-width: 0;
  }
  .bundle-composer .composer-writer-note {
    flex: 1 0 100%;
    margin: 0;
    font-size: 0.875rem;
    color: color-mix(in oklab, var(--color-base-content) 75%, transparent);
  }
</style>
