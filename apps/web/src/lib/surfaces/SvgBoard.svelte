<script lang="ts">
  // An SVG board drawn exactly as written in a sandboxed frame (ADR 0040 §4–§6). The iframe has
  // no `allow-scripts` and carries its own CSP (`boardSrcdoc`), so the authored markup can paint,
  // animate and style itself but runs nothing and fetches nothing. The page reads the same-origin
  // document to fill `[data-text]`, set the zone state attributes and `--libcon-*` theme values,
  // and to hit-test drops and measure axes. Cards sit in the layer above the frame.

  import type { Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';

  import type { Board, Zone } from '@libcon/protocol';

  import { boardFontFace, boardSrcdoc, loadBoardFont } from './board-frame';
  import {
    applyBoardState,
    applyBoardText,
    applyBoardTheme,
    axisPointAtValue,
    axisValueAtPage,
    boardAspect,
    boardIssues,
    readBoardTheme,
    textBounds as textBoundsInFrame,
    zoneBounds as zoneBoundsInFrame,
    zoneCentre as zoneCentreInFrame,
    zoneRole as zoneRoleInFrame,
    zoneSpot as zoneSpotInFrame,
    zonesAtFraction,
    zonesAtPage,
    type BoardPoint,
    type BoardRect,
    type BoardText,
    type SvgBoardApi,
    type ZoneRole,
  } from './svg-board';

  interface Props {
    readonly board: Board;
    /** The step's declared zones (its notes artifact), used to resolve `zone.*` texts. */
    readonly zones?: readonly Zone[];
    /** Runtime text for `slot.<id>`: fixed board text or an earlier vote's ranked card. */
    readonly slotText?: (slotId: string) => string | undefined;
    /** The prompt step's one active zone (`surface.activeZone`). */
    readonly activeZone?: string;
    /** The step's highlighted zones (`surface.highlight`). */
    readonly highlight?: readonly string[];
    /** Zones holding a card (stored zones, or hit-tested for older placed cards). */
    readonly occupied?: readonly string[];
    /** Called once after the frame document is loaded and its state applied. */
    readonly onready?: () => void;
    /** Receives the imperative API once the component mounts (a bind:this-free alternative). */
    readonly onapi?: (api: SvgBoardApi) => void;
    /**
     * The page colour token (e.g. `--color-base-200`) the frame paints as its ground instead of
     * the board paper, for a board drawn straight onto its surface with no sheet of its own.
     */
    readonly ground?: string;
    /** The card layer above the frame. */
    readonly children?: Snippet;
  }

  let {
    board,
    zones = [],
    slotText = () => undefined,
    activeZone,
    highlight = [],
    occupied = [],
    onready,
    onapi,
    ground,
    children,
  }: Props = $props();

  const dev = (import.meta.env as { readonly DEV?: boolean }).DEV === true;
  const warned = new SvelteSet<string>();
  const aspect = $derived(boardAspect(board.svg));

  let frame = $state<HTMLIFrameElement | null>(null);
  let doc = $state.raw<Document | null>(null);
  let issues = $state.raw<readonly string[]>([]);
  let readyDoc: Document | null = null;
  let issueKey = '';
  /**
   * Archivo's data URL `@font-face`, loaded once for every board frame on the page. Undefined
   * until loaded; '' when the font could not be fetched (the fallback stack draws).
   */
  let fontCss = $state<string | undefined>(boardFontFace() || undefined);

  $effect(() => {
    if (fontCss !== undefined) return;
    let active = true;
    void loadBoardFont().then((css) => {
      if (active) fontCss = css;
    });
    return () => {
      active = false;
    };
  });

  function handleLoad(): void {
    doc = frame?.contentDocument ?? null;
  }

  /**
   * Only the zones the definition declares count (ADR 0040 §6): a `data-zone` the markup has
   * but the step does not declare is drawing, and the engine would refuse a move into it.
   */
  function declared(ids: string[]): string[] {
    return ids.filter((id) => zones.some((zone) => zone.id === id));
  }

  /** Declared zone ids under a page point (for a pointer drag on the board). */
  export function zonesAt(clientX: number, clientY: number): string[] {
    return frame === null ? [] : declared(zonesAtPage(frame, clientX, clientY));
  }

  /** Declared zone ids under a board fraction (the card centre's place, 0–1). */
  export function zonesAtPlace(point: BoardPoint): string[] {
    return frame === null ? [] : declared(zonesAtFraction(frame, point));
  }

  /** A zone's bounding box as a board fraction (0–1), or null before the frame loads. */
  export function zoneBounds(zoneId: string): BoardRect | null {
    return frame === null ? null : zoneBoundsInFrame(frame, zoneId);
  }

  /** The drawn words' boxes as board fractions; empty before the frame loads. */
  export function textBounds(): BoardText[] {
    return frame === null ? [] : textBoundsInFrame(frame);
  }

  /** The centre of a zone's bounding box, as a board fraction; null before the frame loads. */
  export function zoneCentre(zoneId: string): BoardPoint | null {
    return frame === null ? null : zoneCentreInFrame(frame, zoneId);
  }

  /** A deterministic card place (top-left fraction) inside a zone, chosen from the note id. */
  export function zoneSpot(zoneId: string, noteId: string): BoardPoint | null {
    return frame === null ? null : zoneSpotInFrame(frame, zoneId, noteId);
  }

  /** Whether the markup marks a zone as a region or as a spot laid over regions. */
  export function zoneRole(zoneId: string): ZoneRole | null {
    return frame === null ? null : zoneRoleInFrame(frame, zoneId);
  }

  /** The axis value (0–1) nearest a page point; null before the frame loads or with no axis. */
  export function axisValueAt(axisId: string, clientX: number, clientY: number): number | null {
    return frame === null ? null : axisValueAtPage(frame, axisId, clientX, clientY);
  }

  /** The board fraction (0–1) a value (0–1) sits at on an axis. */
  export function axisPointAt(axisId: string, value: number): BoardPoint | null {
    return frame === null ? null : axisPointAtValue(frame, axisId, value);
  }

  $effect(() => {
    onapi?.({
      zonesAt,
      zonesAtPlace,
      zoneBounds,
      textBounds,
      zoneCentre,
      zoneSpot,
      zoneRole,
      axisValueAt,
      axisPointAt,
    });
  });

  /** A slot's text: the surface's runtime value, else the board's own fixed text. */
  function slotValue(slotId: string): string | undefined {
    const supplied = slotText(slotId);
    if (supplied !== undefined) return supplied;
    const slot = board.slots?.find((candidate) => candidate.id === slotId);
    return slot !== undefined && 'text' in slot ? slot.text : undefined;
  }

  // Fill the words and set the zone state whenever the frame document or a prop changes.
  $effect(() => {
    const current = doc;
    if (current === null) return;
    const source = { zones, board, slotText: slotValue };
    applyBoardText(current, source);
    applyBoardState(current, { active: activeZone, highlight, occupied });
    const report = boardIssues(current, source);
    const lines = [
      ...report.missingZones.map(
        (id) => `zone "${id}" is declared but missing from the board markup`,
      ),
      ...report.unresolvedTexts.map((ref) => `data-text "${ref}" resolves to nothing`),
    ];
    const key = lines.join('\n');
    if (key !== issueKey) {
      issueKey = key;
      issues = lines;
    }
    for (const line of lines) {
      if (warned.has(line)) continue;
      warned.add(line);
      console.warn(`[board ${board.id}] ${line}`);
    }
    if (readyDoc !== current) {
      readyDoc = current;
      onready?.();
    }
  });

  // The theme reaches the board only through custom properties, updated when the app's theme
  // changes (a pinned data-theme attribute or the system's prefers-color-scheme).
  $effect(() => {
    const current = doc;
    if (current === null || typeof window === 'undefined') return;
    const groundToken = ground;
    const write = (): void => {
      applyBoardTheme(current, readBoardTheme(window));
      if (groundToken === undefined) return;
      const colour = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue(groundToken)
        .trim();
      if (colour !== '') current.documentElement.style.setProperty('--libcon-ground', colour);
    };
    write();
    const observer = new MutationObserver(write);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', write);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', write);
    };
  });
</script>

<div class="svg-board" style:--svg-board-aspect={aspect}>
  {#if fontCss !== undefined}
    <!-- The drawing is the board's backdrop: nothing in it takes a key or a pointer, and focus
         inside a frame never reaches the page's :focus-visible ring, so it is no tab stop.
         Screen readers still read it by its title. -->
    <iframe
      bind:this={frame}
      class="svg-board-frame"
      title={board.title}
      sandbox="allow-same-origin"
      srcdoc={boardSrcdoc(board.svg, fontCss)}
      style="pointer-events:none"
      tabindex="-1"
      onload={handleLoad}
      data-testid="svg-board-frame"
    ></iframe>
  {/if}
  <div class="svg-board-cards">{@render children?.()}</div>
  {#if dev && issues.length > 0}
    <ul class="svg-board-issues" data-testid="board-issues" aria-label="Board markup issues">
      {#each issues as issue (issue)}
        <li>{issue}</li>
      {/each}
    </ul>
  {/if}
</div>
