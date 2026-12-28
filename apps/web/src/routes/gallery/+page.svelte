<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';

  import { findStructure } from '@libcon/structures';
  import type { ExampleVariant } from '@libcon/examples';

  import { categoryOf } from '#lib/categories';
  import { BUILDER_PAGES, builderPage, builderPageOf } from '#lib/gallery/builder-scenarios';
  import { galleryCatalog, stepTitleOf } from '#lib/gallery/catalog';
  import { exampleFor, viewerLabel, viewerOptions, viewerPersona } from '#lib/gallery/frames';
  import {
    DEVICES,
    DEVICE_IDS,
    THEME_IDS,
    THEME_LABELS,
    formatScreenId,
    parseScreenId,
    type DeviceId,
    type ScreenId,
    type ThemeId,
    type ViewerId,
  } from '#lib/gallery/screen-id';
  import {
    feedbackDate,
    formatFeedbackJson,
    formatFeedbackMarkdown,
    nextPinNumber,
    type FeedbackPin,
    type FeedbackReview,
  } from '#lib/gallery/feedback';
  import {
    loadPinMap,
    loadReviewNotes,
    newPinId,
    savePinMap,
    saveReviewNotes,
    type PinMap,
  } from '#lib/gallery/pin-store';
  import GalleryCell from '#lib/gallery/GalleryCell.svelte';
  import PinPanel, { type PinDraft, type PinPlace } from '#lib/gallery/PinPanel.svelte';
  import { browserPreferences } from '#lib/storage-environment';

  /**
   * The design review gallery: every structure's example frames laid out as a grid of screens
   * (step.round × viewer × device × theme), with feedback pins that export as markdown/JSON.
   * Dev-only; `gallery/+layout.server.ts` answers 404 in production builds.
   */

  const PREVIEW_WIDTH: Readonly<Record<DeviceId, number>> = {
    phone: 260,
    tablet: 360,
    desktop: 600,
  };
  const DEFAULT_VIEWERS: readonly ViewerId[] = ['facilitator', 'participant'];
  const DEFAULT_DEVICES: readonly DeviceId[] = ['phone', 'desktop'];
  const DEFAULT_THEMES: readonly ThemeId[] = ['light'];

  const catalog = galleryCatalog();
  const allStructureIds = catalog.flatMap((group) =>
    group.structures.map((structure) => structure.id),
  );
  const firstStructureId = allStructureIds[0] ?? '';
  /** The sidebar selection prefix for a builder page, reserving the `builder/` kind. */
  const BUILDER_PREFIX = 'builder/';

  function defaultViewersFor(valid: readonly ViewerId[]): ViewerId[] {
    const picked = valid.filter((id) => DEFAULT_VIEWERS.includes(id));
    return picked.length > 0 ? picked : [...valid];
  }

  function listFrom<T extends string>(
    raw: string | null,
    allowed: readonly T[],
    fallback: readonly T[],
  ): T[] {
    if (raw === null) return [...fallback];
    const wanted = new Set(raw.split(',').map((value) => value.trim()));
    const picked = allowed.filter((value) => wanted.has(value));
    return picked.length > 0 ? picked : [...fallback];
  }

  function viewerOptionsFor(
    id: string,
    currentVariant: ExampleVariant,
  ): readonly { readonly id: ViewerId; readonly label: string; readonly name: string }[] {
    if (id.startsWith(BUILDER_PREFIX)) {
      return [{ id: 'facilitator', label: 'Builder', name: 'Builder' }];
    }
    return viewerOptions(exampleFor(id, currentVariant)?.example.personas ?? []);
  }

  function initialSelection() {
    const params = page.url.searchParams;
    const requested = params.get('s');
    const structureId =
      requested !== null && requested.startsWith(BUILDER_PREFIX)
        ? builderPage(requested.slice(BUILDER_PREFIX.length)) !== undefined
          ? requested
          : firstStructureId
        : requested !== null && allStructureIds.includes(requested)
          ? requested
          : firstStructureId;
    const variant: ExampleVariant = params.get('variant') === 'stress' ? 'stress' : 'base';
    const validViewers = viewerOptionsFor(structureId, variant).map((option) => option.id);
    return {
      structureId,
      variant,
      viewers: listFrom(params.get('v'), validViewers, defaultViewersFor(validViewers)),
      devices: listFrom(params.get('d'), DEVICE_IDS, DEFAULT_DEVICES),
      themes: listFrom(params.get('t'), THEME_IDS, DEFAULT_THEMES),
    };
  }

  const initial = initialSelection();
  let structureId = $state(initial.structureId);
  let variant = $state<ExampleVariant>(initial.variant);
  let viewers = $state<ViewerId[]>(initial.viewers);
  let devices = $state<DeviceId[]>(initial.devices);
  let themes = $state<ThemeId[]>(initial.themes);

  let query = $state('');
  let pinMode = $state(false);
  const storage = browserPreferences();
  let pinMap = $state<PinMap>({});
  let reviewNotes = $state('');
  let draft = $state<PinDraft | null>(null);
  let copiedId = $state<string | null>(null);
  let highlightedId = $state<string | null>(null);
  let status = $state('');

  const example = $derived(exampleFor(structureId, variant));
  const structure = $derived(findStructure(structureId));
  const builder = $derived(
    structureId.startsWith(BUILDER_PREFIX)
      ? builderPage(structureId.slice(BUILDER_PREFIX.length))
      : undefined,
  );
  const personas = $derived(example?.example.personas ?? []);
  const viewerChoices = $derived(viewerOptionsFor(structureId, variant));
  const validViewerIds = $derived(viewerChoices.map((option) => option.id));
  const selectedViewers = $derived(validViewerIds.filter((id) => viewers.includes(id)));
  const selectedDevices = $derived(DEVICE_IDS.filter((id) => devices.includes(id)));
  const selectedThemes = $derived(THEME_IDS.filter((id) => themes.includes(id)));
  const frames = $derived(example?.frames ?? []);

  interface RowModel {
    readonly key: string;
    /** The row's address line: `step.round` for a room frame, the scenario id for a builder one. */
    readonly code: string;
    readonly stepIndex: number;
    readonly round: number;
    readonly title: string;
    /** What a builder frame shows; room frames have none. */
    readonly summary: string;
    readonly multiRound: boolean;
  }

  const rows = $derived.by<readonly RowModel[]>(() => {
    if (builder !== undefined) {
      return builder.scenarios.map((scenario, index) => ({
        key: scenario.id,
        code: builder.scenarios.length > 1 ? `${index + 1} · ${scenario.id}` : scenario.id,
        stepIndex: index,
        round: 1,
        title: scenario.label,
        summary: scenario.summary,
        multiRound: false,
      }));
    }
    const list = frames;
    return list.map((frame) => {
      const stepRounds = structure?.steps[frame.stepIndex]?.rounds ?? 1;
      const framesForStep = list.filter((candidate) => candidate.stepIndex === frame.stepIndex);
      return {
        key: `${frame.stepIndex}.${frame.round}`,
        code: `${frame.stepIndex}.${frame.round}`,
        stepIndex: frame.stepIndex,
        round: frame.round,
        title: stepTitleOf(structureId, frame.stepIndex) || `Step ${frame.stepIndex + 1}`,
        summary: '',
        multiRound: framesForStep.length > 1 || stepRounds > 1 || frame.round > 1,
      };
    });
  });

  interface ColumnModel {
    readonly key: string;
    readonly viewer: ViewerId;
    readonly device: DeviceId;
    readonly theme: ThemeId;
    readonly label: string;
  }

  const columns = $derived.by<readonly ColumnModel[]>(() => {
    const out: ColumnModel[] = [];
    for (const viewer of selectedViewers) {
      for (const device of selectedDevices) {
        for (const theme of selectedThemes) {
          out.push({
            key: `${viewer}|${device}|${theme}`,
            viewer,
            device,
            theme,
            label: builder !== undefined ? 'Builder' : viewerLabel(viewer, personas),
          });
        }
      }
    }
    return out;
  });

  interface CellModel {
    readonly column: ColumnModel;
    readonly screenId: string;
    readonly frameUrl: string;
  }

  interface LineModel {
    readonly row: RowModel;
    readonly cells: readonly CellModel[];
  }

  const tableLines = $derived.by<readonly LineModel[]>(() => {
    return rows.map((row) => ({
      row,
      cells: columns.map((column) => {
        const screen: ScreenId =
          builder === undefined
            ? {
                kind: 'room',
                structureId,
                stepIndex: row.stepIndex,
                round: row.round,
                viewer: column.viewer,
                device: column.device,
                theme: column.theme,
              }
            : {
                kind: 'builder',
                scenario: row.key,
                viewer: column.viewer,
                device: column.device,
                theme: column.theme,
              };
        const screenId = formatScreenId(screen);
        return {
          column,
          screenId,
          frameUrl:
            variant === 'stress'
              ? `/gallery/frame/${screenId}?variant=stress`
              : `/gallery/frame/${screenId}`,
        };
      }),
    }));
  });

  const filteredCatalog = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return catalog
      .map((group) => ({
        category: group.category,
        structures: group.structures.filter(
          (entry) =>
            needle === '' ||
            entry.title.toLowerCase().includes(needle) ||
            entry.id.toLowerCase().includes(needle),
        ),
      }))
      .filter((group) => group.structures.length > 0);
  });

  const filteredBuilderPages = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return BUILDER_PAGES.filter(
      (shelf) =>
        needle === '' ||
        [shelf, ...shelf.scenarios].some(
          (entry) =>
            entry.label.toLowerCase().includes(needle) ||
            entry.id.toLowerCase().includes(needle) ||
            entry.summary.toLowerCase().includes(needle),
        ),
    );
  });

  const allPins = $derived(Object.values(pinMap).flat());
  const review = $derived<FeedbackReview>({ pins: allPins, notes: reviewNotes });

  function syncUrl(): void {
    // Keep the comma-separated lists readable in the address bar and in shared links.
    const parts = [
      `s=${encodeURIComponent(structureId)}`,
      ...(variant === 'stress' ? ['variant=stress'] : []),
      `v=${viewers.map(encodeURIComponent).join(',')}`,
      `d=${devices.map(encodeURIComponent).join(',')}`,
      `t=${themes.map(encodeURIComponent).join(',')}`,
    ];
    const next = `${window.location.pathname}?${parts.join('&')}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (next === current) return;
    // A shallow replace updates the URL (and page.url) without rerunning load or moving focus.
    void goto(next, { replace: true, shallow: true, reset: false });
  }

  function normalizeViewers(): void {
    const valid = viewerOptionsFor(structureId, variant).map((option) => option.id);
    const kept = valid.filter((id) => viewers.includes(id));
    viewers = kept.length > 0 ? kept : defaultViewersFor(valid);
  }

  function selectStructure(id: string): void {
    if (id === structureId) return;
    structureId = id;
    normalizeViewers();
    draft = null;
    syncUrl();
  }

  function setVariant(next: ExampleVariant): void {
    if (next === variant) return;
    variant = next;
    normalizeViewers();
    draft = null;
    syncUrl();
  }

  function toggleIn<T extends string>(current: readonly T[], value: T, order: readonly T[]): T[] {
    const next = current.includes(value)
      ? current.filter((option) => option !== value)
      : [...current, value];
    // Every preview grid needs at least one viewer, device and theme.
    if (next.length === 0) return [...current];
    return order.filter((option) => next.includes(option));
  }

  function toggleViewer(id: ViewerId): void {
    viewers = toggleIn(
      viewers,
      id,
      viewerChoices.map((option) => option.id),
    );
    draft = null;
    syncUrl();
  }

  function toggleDevice(id: DeviceId): void {
    devices = toggleIn(devices, id, DEVICE_IDS);
    draft = null;
    syncUrl();
  }

  function toggleTheme(id: ThemeId): void {
    themes = toggleIn(themes, id, THEME_IDS);
    draft = null;
    syncUrl();
  }

  function pinsOf(screenId: string): readonly FeedbackPin[] {
    return pinMap[screenId] ?? [];
  }

  function pendingFor(screenId: string): { x: number; y: number; number: number } | null {
    if (draft === null || draft.id !== null || draft.screenId !== screenId) return null;
    const place = draft.place;
    return place.scope === 'screen' ? null : { x: place.x, y: place.y, number: draft.number };
  }

  function startDraft(screenId: string, place: PinPlace): void {
    draft = {
      id: null,
      screenId,
      number: nextPinNumber(pinMap[screenId] ?? []),
      place,
      comment: '',
      severity: 'major',
      tag: '',
    };
    status =
      place.scope === 'screen'
        ? `Screen note #${draft.number} on ${screenId}. Add a comment to save it.`
        : `Pin #${draft.number} at ${place.x},${place.y} on ${screenId}. Add a comment to save it.`;
  }

  function updateNotes(notes: string): void {
    reviewNotes = notes;
    saveReviewNotes(notes, storage);
  }

  function commitPins(next: PinMap): void {
    pinMap = next;
    savePinMap(next, storage);
  }

  function saveDraft(values: {
    readonly comment: string;
    readonly severity: FeedbackPin['severity'];
    readonly tag: FeedbackPin['tag'] | null;
  }): void {
    const current = draft;
    if (current === null) return;
    const pin: FeedbackPin = {
      ...current.place,
      id: current.id ?? newPinId(),
      screenId: current.screenId,
      number: current.number,
      comment: values.comment,
      severity: values.severity,
      ...(values.tag !== null ? { tag: values.tag } : {}),
    };
    const list = pinMap[current.screenId] ?? [];
    const nextList =
      current.id === null
        ? [...list, pin]
        : list.map((entry) => (entry.id === current.id ? pin : entry));
    commitPins({ ...pinMap, [current.screenId]: nextList });
    draft = null;
    status = `Saved pin #${pin.number} on ${pin.screenId}.`;
  }

  function editPin(pin: FeedbackPin): void {
    const { id, screenId, number, comment, severity, tag, ...place } = pin;
    draft = { id, screenId, number, place, comment, severity, tag: tag ?? '' };
  }

  function deletePin(pin: FeedbackPin): void {
    const list = pinMap[pin.screenId] ?? [];
    const nextList = list.filter((entry) => entry.id !== pin.id);
    const next: Record<string, readonly FeedbackPin[]> = { ...pinMap };
    if (nextList.length > 0) next[pin.screenId] = nextList;
    else delete next[pin.screenId];
    commitPins(next);
    if (draft?.id === pin.id) draft = null;
    status = `Deleted pin #${pin.number} from ${pin.screenId}.`;
  }

  async function scrollToPin(pin: FeedbackPin): Promise<void> {
    await tick();
    const cell = [...document.querySelectorAll<HTMLElement>('[data-screen-id]')].find(
      (element) => element.dataset.screenId === pin.screenId,
    );
    cell?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    highlightedId = pin.screenId;
    window.setTimeout(() => {
      if (highlightedId === pin.screenId) highlightedId = null;
    }, 2000);
  }

  async function jumpToPin(pin: FeedbackPin): Promise<void> {
    const screen = parseScreenId(pin.screenId);
    if (screen === null) return;
    if (screen.kind === 'builder') {
      const scenarioPage = builderPageOf(screen.scenario);
      if (scenarioPage === undefined) return;
      structureId = `${BUILDER_PREFIX}${scenarioPage.id}`;
      if (!devices.includes(screen.device)) {
        devices = DEVICE_IDS.filter((id) => devices.includes(id) || id === screen.device);
      }
      if (!themes.includes(screen.theme)) {
        themes = THEME_IDS.filter((id) => themes.includes(id) || id === screen.theme);
      }
      normalizeViewers();
      draft = null;
      syncUrl();
      await scrollToPin(pin);
      return;
    }
    if (!allStructureIds.includes(screen.structureId)) return;
    if (
      viewerPersona(
        screen.viewer,
        exampleFor(screen.structureId, variant)?.example.personas ?? [],
      ) === undefined
    ) {
      const alternate: ExampleVariant = variant === 'base' ? 'stress' : 'base';
      if (
        viewerPersona(
          screen.viewer,
          exampleFor(screen.structureId, alternate)?.example.personas ?? [],
        ) === undefined
      ) {
        return;
      }
      variant = alternate;
    }
    structureId = screen.structureId;
    const valid = viewerOptions(exampleFor(structureId, variant)?.example.personas ?? []).map(
      (option) => option.id,
    );
    if (valid.includes(screen.viewer) && !viewers.includes(screen.viewer)) {
      viewers = valid.filter((id) => viewers.includes(id) || id === screen.viewer);
    } else {
      normalizeViewers();
    }
    if (!devices.includes(screen.device)) {
      devices = DEVICE_IDS.filter((id) => devices.includes(id) || id === screen.device);
    }
    if (!themes.includes(screen.theme)) {
      themes = THEME_IDS.filter((id) => themes.includes(id) || id === screen.theme);
    }
    draft = null;
    syncUrl();
    await scrollToPin(pin);
  }

  function clearFeedback(): void {
    const count = allPins.length;
    if (count === 0 && reviewNotes === '') return;
    if (!window.confirm(`Delete all ${count} pin${count === 1 ? '' : 's'} and the review notes?`))
      return;
    commitPins({});
    updateNotes('');
    draft = null;
    status = `Cleared ${count} pin${count === 1 ? '' : 's'} and the review notes.`;
  }

  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  async function copyScreenId(screenId: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(screenId);
      copiedId = screenId;
      status = `Copied screen ID ${screenId}.`;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        if (copiedId === screenId) copiedId = null;
      }, 1500);
    } catch {
      status = 'Could not copy the screen ID — clipboard permission was refused.';
    }
  }

  async function copyMarkdown(): Promise<void> {
    const markdown = formatFeedbackMarkdown(review, {
      date: feedbackDate(),
      origin: window.location.origin,
    });
    try {
      await navigator.clipboard.writeText(markdown);
      status = `Copied markdown for ${allPins.length} pin${allPins.length === 1 ? '' : 's'}.`;
    } catch {
      status = 'Could not copy markdown — clipboard permission was refused.';
    }
  }

  function download(text: string, filename: string, type: string): void {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function exportFeedback(): void {
    const date = feedbackDate();
    const options = { date, origin: window.location.origin };
    const count = review.pins.length;
    download(formatFeedbackMarkdown(review, options), `feedback-${date}.md`, 'text/markdown');
    download(formatFeedbackJson(review, options), `feedback-${date}.json`, 'application/json');
    status = `Exported ${count} pin${count === 1 ? '' : 's'} as feedback-${date}.md and .json.`;
  }

  onMount(() => {
    pinMap = loadPinMap(storage);
    reviewNotes = loadReviewNotes(storage);
    syncUrl();
  });
</script>

<svelte:head>
  <title>Gallery — Liberating Conversations</title>
</svelte:head>

<div class="flex h-dvh flex-col bg-base-100 text-base-content" data-testid="gallery">
  <header
    class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-base-300 bg-base-200/60 px-3 py-2"
  >
    <h1 class="font-display text-lg">Gallery</h1>
    <span class="text-xs opacity-60">Design review · dev only</span>
    <div class="ml-auto flex flex-wrap items-center gap-2">
      <div class="join" role="group" aria-label="Example variant">
        <button
          type="button"
          class="btn join-item btn-xs"
          class:btn-active={variant === 'base'}
          aria-pressed={variant === 'base'}
          onclick={() => setVariant('base')}
          data-testid="variant-base"
        >
          Base
        </button>
        <button
          type="button"
          class="btn join-item btn-xs"
          class:btn-active={variant === 'stress'}
          aria-pressed={variant === 'stress'}
          onclick={() => setVariant('stress')}
          data-testid="variant-stress"
        >
          Stress
        </button>
      </div>
      <label
        class="flex cursor-pointer items-center gap-1.5 rounded-field border border-base-300 px-2 py-1 text-xs"
      >
        <input
          type="checkbox"
          class="checkbox checkbox-xs"
          bind:checked={pinMode}
          data-testid="pin-mode"
        />
        Pin mode
      </label>
      <button
        type="button"
        class="btn btn-ghost btn-xs text-error"
        onclick={clearFeedback}
        disabled={allPins.length === 0 && reviewNotes === ''}
        data-testid="clear-feedback"
      >
        Clear all
      </button>
      <button type="button" class="btn btn-xs" onclick={copyMarkdown} data-testid="copy-markdown">
        Copy markdown
      </button>
      <button
        type="button"
        class="btn btn-primary btn-xs"
        onclick={exportFeedback}
        data-testid="export-feedback"
      >
        Export
      </button>
    </div>
    <p
      class="w-full truncate text-xs opacity-70"
      role="status"
      title={status}
      data-testid="gallery-status"
    >
      {status}
    </p>
  </header>

  <div class="flex min-h-0 flex-1 flex-col overflow-auto md:flex-row md:overflow-hidden">
    <aside
      class="flex flex-col gap-3 border-b border-base-300 bg-base-200/40 p-3 md:h-full md:w-64 md:shrink-0 md:overflow-y-auto md:border-r md:border-b-0"
      aria-label="Structures and filters"
    >
      <label class="flex flex-col gap-1 text-xs">
        Filter structures
        <input
          type="search"
          class="input input-bordered input-sm w-full"
          placeholder="Name or id"
          bind:value={query}
          data-testid="structure-filter"
        />
      </label>

      <nav aria-label="Structures" class="flex flex-col gap-3" data-testid="structure-list">
        {#if filteredBuilderPages.length > 0}
          <section data-testid="builder-list">
            <h2 class="label-caps mb-1 opacity-70">Builder</h2>
            <ul class="flex flex-col gap-0.5">
              {#each filteredBuilderPages as shelf (shelf.id)}
                {@const selection = `${BUILDER_PREFIX}${shelf.id}`}
                <li>
                  <button
                    type="button"
                    class="w-full rounded-field px-2 py-1 text-left text-sm transition-colors {structureId ===
                    selection
                      ? 'bg-base-content text-base-100'
                      : 'hover:bg-base-300'}"
                    aria-current={structureId === selection ? 'true' : undefined}
                    onclick={() => selectStructure(selection)}
                    data-testid={`builder-${shelf.id}`}
                  >
                    {shelf.label}
                    <span class="block font-mono text-[10px] opacity-60">
                      builder/{shelf.id}{shelf.scenarios.length > 1
                        ? ` · ${shelf.scenarios.length} frames`
                        : ''}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#each filteredCatalog as group (group.category.id)}
          <section>
            <h2 class="label-caps mb-1 opacity-70">{group.category.name}</h2>
            <ul class="flex flex-col gap-0.5">
              {#each group.structures as entry (entry.id)}
                <li>
                  <button
                    type="button"
                    class="w-full rounded-field px-2 py-1 text-left text-sm transition-colors {structureId ===
                    entry.id
                      ? 'bg-base-content text-base-100'
                      : 'hover:bg-base-300'}"
                    aria-current={structureId === entry.id ? 'true' : undefined}
                    onclick={() => selectStructure(entry.id)}
                    data-testid={`structure-${entry.id}`}
                  >
                    {entry.title}
                    <span class="block font-mono text-[10px] opacity-60">{entry.id}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/each}
        {#if filteredCatalog.length === 0 && filteredBuilderPages.length === 0}
          <p class="text-sm opacity-70">No structures match “{query}”.</p>
        {/if}
      </nav>

      <hr class="border-base-300" />

      <div class="flex flex-col gap-3 text-xs" data-testid="filters">
        <fieldset class="flex flex-col gap-1">
          <legend class="label-caps mb-1 opacity-70">Viewers</legend>
          {#each viewerChoices as option (option.id)}
            <label class="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                class="checkbox checkbox-xs"
                checked={selectedViewers.includes(option.id)}
                onchange={() => toggleViewer(option.id)}
                data-testid={`viewer-${option.id}`}
              />
              <span class="truncate">{option.label}</span>
            </label>
          {/each}
        </fieldset>

        <fieldset class="flex flex-col gap-1">
          <legend class="label-caps mb-1 opacity-70">Devices</legend>
          {#each DEVICE_IDS as id (id)}
            <label class="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                class="checkbox checkbox-xs"
                checked={selectedDevices.includes(id)}
                onchange={() => toggleDevice(id)}
                data-testid={`device-${id}`}
              />
              <span>{DEVICES[id].label}</span>
              <span class="opacity-60">{DEVICES[id].width}×{DEVICES[id].height}</span>
            </label>
          {/each}
        </fieldset>

        <fieldset class="flex flex-col gap-1">
          <legend class="label-caps mb-1 opacity-70">Themes</legend>
          {#each THEME_IDS as id (id)}
            <label class="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                class="checkbox checkbox-xs"
                checked={selectedThemes.includes(id)}
                onchange={() => toggleTheme(id)}
                data-testid={`theme-${id}`}
              />
              <span>{THEME_LABELS[id]}</span>
            </label>
          {/each}
        </fieldset>
      </div>
    </aside>

    <main class="min-w-0 flex-1 p-3 md:overflow-auto" data-testid="gallery-main">
      {#if structure || builder}
        <div class="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 class="font-display text-2xl">{builder ? builder.label : structure?.title}</h2>
          <span class="font-mono text-xs opacity-60">
            {builder ? `${BUILDER_PREFIX}${builder.id}` : structureId}
          </span>
          <span class="label-caps opacity-60">
            {builder ? 'Builder' : categoryOf(structureId).name}
          </span>
          <span class="text-xs opacity-60">{rows.length} frame{rows.length === 1 ? '' : 's'}</span>
          {#if pinMode}
            <span class="badge badge-accent badge-sm">Pin mode: click a preview to drop a pin</span>
          {/if}
        </div>

        {#if rows.length === 0}
          <p class="text-sm opacity-70">This structure has no example frames.</p>
        {:else if columns.length === 0}
          <p class="text-sm opacity-70">Select at least one viewer, device and theme.</p>
        {:else}
          <div class="overflow-x-auto pb-2">
            <table class="border-separate border-spacing-2">
              <thead>
                <tr>
                  <th scope="col" class="label-caps min-w-36 text-left align-bottom opacity-70">
                    Step
                  </th>
                  {#each columns as column (column.key)}
                    <th scope="col" class="text-left align-bottom">
                      <span class="block text-xs font-semibold">{column.label}</span>
                      <span class="block text-[11px] font-normal opacity-60">
                        {DEVICES[column.device].label} · {THEME_LABELS[column.theme]}
                      </span>
                    </th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each tableLines as line (line.row.key)}
                  <tr>
                    <th
                      scope="row"
                      class="sticky left-0 z-10 min-w-36 bg-base-100 text-left align-top"
                    >
                      <span class="block font-mono text-xs opacity-60">{line.row.code}</span>
                      <span class="block text-sm font-semibold">{line.row.title}</span>
                      {#if line.row.summary !== ''}
                        <span class="block max-w-48 text-xs font-normal opacity-70">
                          {line.row.summary}
                        </span>
                      {/if}
                      {#if line.row.multiRound}
                        <span class="block text-xs opacity-60">Round {line.row.round}</span>
                      {/if}
                    </th>
                    {#each line.cells as cell (cell.screenId)}
                      <td class="align-top">
                        <GalleryCell
                          screenId={cell.screenId}
                          frameUrl={cell.frameUrl}
                          viewerLabel={cell.column.label}
                          device={cell.column.device}
                          theme={cell.column.theme}
                          previewWidth={PREVIEW_WIDTH[cell.column.device]}
                          {pinMode}
                          pins={pinsOf(cell.screenId)}
                          pending={pendingFor(cell.screenId)}
                          activePinId={draft?.id ?? null}
                          highlighted={highlightedId === cell.screenId}
                          copied={copiedId === cell.screenId}
                          onpin={(point) => startDraft(cell.screenId, point)}
                          onscreenpin={(board) =>
                            startDraft(cell.screenId, { scope: 'screen', board })}
                          oncopy={copyScreenId}
                        />
                      </td>
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      {:else}
        <p class="text-sm opacity-70">Choose a structure from the sidebar.</p>
      {/if}
    </main>

    <PinPanel
      pins={allPins}
      notes={reviewNotes}
      onnotes={updateNotes}
      {draft}
      onsave={saveDraft}
      oncancel={() => (draft = null)}
      onedit={editPin}
      ondelete={deletePin}
      onjump={jumpToPin}
    />
  </div>
</div>
