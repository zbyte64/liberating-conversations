/**
 * The fuzzer's visual invariants, run as one in-page probe per settled state and page:
 *
 * - occlusion: every visible line of text in the stage (prompt card, board, notes, zone
 *   prompts, empty states, audience cues, disclosure summaries, composer meta) is hit-testable
 *   at sample points across its client rects. An embedded drawing counts as covering the point
 *   only where it paints there: media whose box holds the point, or an svg with a painted shape
 *   hit at the point (or a background). Text under fixed/sticky chrome (top bar, dock, console,
 *   docked composer) is normal scrolled content when its scroll container can still move it
 *   clear. The transient toast layer (`.stage-toast`, 6s join/rejoin announcements) is excluded:
 *   it floats over content for a few seconds and is not part of the step's layout. An open
 *   dialog/popover (sheet, timer popover, emoji picker) is intentional modal chrome and skips
 *   the family for that page.
 * - containment: each note card, scrolled into view, keeps >=80% of its height inside its
 *   clipping ancestors and the viewport, minus sticky/fixed chrome (top bar, sticky composer);
 *   note regions are at least one note tall; the document and board/column containers do not
 *   scroll horizontally (an intentional scroller carries `data-scroll-x` explicitly).
 * - contrast: effective foreground (colour x ancestor opacity) over the composited ancestor
 *   backgrounds meets 4.5:1 (3:1 for >=24px or >=18.66px bold), placeholders included. Text
 *   over a gradient/image is counted and skipped.
 * - targets & affordance: visible enabled targets are >=24x24 or meet the 24px spacing
 *   exception; phone `.btn` controls inside the board/composer are >=44px tall; buttons have a
 *   visible boundary (a fill differing from the effective parent background, or a visible
 *   border), except per-note icons, composer toolbar glyphs, and controls inside an explicitly
 *   bordered group (`.join`, `[role=group]`, `.stage-controls`).
 * - face rule: no interactive element inside a note face except the per-note icon set
 *   (`[data-note-icon]` or the known per-note controls).
 * - content sanity: no raw `{slot}` tokens or "undefined"/"null"/"NaN"/"[object Object]" in
 *   visible text (fuzzer-authored text is stripped first, so the fuzzer's own hostile strings
 *   do not count as bugs), a note id renders at most once, and a step's board is not empty.
 * - stale draft: composer fields hold no text at the start of a step (the settled-state probe
 *   runs before that state's random gestures).
 * - privacy: a step whose poster shows the "Only you" pictogram has no audience cue starting
 *   "Shared with".
 *
 * Everything is defined inside `visualProbe` so Playwright can serialise it into a single
 * `page.evaluate` call; it must not reference module scope.
 */

export type VisualCheck =
  | 'occlusion'
  | 'containment'
  | 'contrast'
  | 'targets'
  | 'affordance'
  | 'face-rule'
  | 'content-sanity'
  | 'stale-draft'
  | 'privacy';

export interface IssueRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface VisualIssue {
  readonly check: VisualCheck;
  readonly selector: string;
  readonly text: string;
  readonly rects: readonly IssueRect[];
  readonly detail: string;
}

export interface VisualProbeInput {
  readonly phone: boolean;
  readonly step: boolean;
  readonly staleDrafts: boolean;
  /** Strings the fuzzer itself authored (markers, notes, names); stripped before content scans. */
  readonly ignoreText: readonly string[];
}

export interface VisualProbeResult {
  readonly issues: readonly VisualIssue[];
  readonly iframeBoards: number;
  readonly contrastSkipped: number;
}

export function visualProbe(input: VisualProbeInput): VisualProbeResult {
  type R = { l: number; t: number; r: number; b: number };
  type RGBA = [number, number, number, number];

  const MAX_PER_CHECK = 15;
  const doc = document;
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const viewport: R = { l: 0, t: 0, r: viewW, b: viewH };
  const stage = doc.querySelector<HTMLElement>('.stage') ?? doc.body;
  const issues: VisualIssue[] = [];
  const counts = new Map<VisualCheck, number>();
  const suppressed = new Map<VisualCheck, number>();

  const round = (value: number): number => Math.round(value * 10) / 10;
  const toIssueRect = (rect: {
    left: number;
    top: number;
    width: number;
    height: number;
  }): IssueRect => ({
    x: round(rect.left),
    y: round(rect.top),
    width: round(rect.width),
    height: round(rect.height),
  });
  const clipText = (text: string, max = 120): string => {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
  };

  const selectorOf = (element: Element | null, depth = 0): string => {
    if (!element || element === doc.documentElement) return 'html';
    const tag = element.tagName.toLowerCase();
    const testid = element.getAttribute('data-testid');
    if (testid) return `${tag}[data-testid="${testid}"]`;
    const classes = [...element.classList]
      .filter((name) => !name.startsWith('svelte-') && name.length < 34)
      .slice(0, 2)
      .join('.');
    if (classes) return `${tag}.${classes}`;
    if (element.id) return `${tag}#${element.id}`;
    if (depth >= 2 || !element.parentElement) return tag;
    return `${selectorOf(element.parentElement, depth + 1)} > ${tag}`;
  };

  const push = (
    check: VisualCheck,
    element: Element | null,
    text: string,
    rects: readonly IssueRect[],
    detail: string,
  ): void => {
    const count = counts.get(check) ?? 0;
    if (count >= MAX_PER_CHECK) {
      suppressed.set(check, (suppressed.get(check) ?? 0) + 1);
      return;
    }
    counts.set(check, count + 1);
    issues.push({ check, selector: selectorOf(element), text: clipText(text), rects, detail });
  };

  const checkShowing = (element: Element): boolean => {
    const candidate = element as Element & {
      checkVisibility?: (options?: Record<string, boolean>) => boolean;
    };
    if (typeof candidate.checkVisibility === 'function') {
      if (
        !candidate.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
          contentVisibilityAuto: true,
        })
      ) {
        return false;
      }
    } else {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    return true;
  };
  const rendered = (element: Element): boolean => {
    if (!checkShowing(element)) return false;
    const rect = element.getBoundingClientRect();
    return rect.width >= 0.5 && rect.height >= 0.5;
  };
  const skipTextParent = (element: Element | null): boolean =>
    element === null ||
    element.closest('.sr-only, script, style, noscript, option, select, textarea, input') !== null;

  const resetScroll = (): void => {
    for (const element of doc.querySelectorAll<HTMLElement>(
      '.stage-board, .stage-board *, .stage-anchor, .stage-composer',
    )) {
      if (element.scrollTop !== 0) element.scrollTop = 0;
      if (element.scrollLeft !== 0) element.scrollLeft = 0;
    }
    const scrolling = doc.scrollingElement as HTMLElement | null;
    if (scrolling) {
      if (scrolling.scrollTop !== 0) scrolling.scrollTop = 0;
      if (scrolling.scrollLeft !== 0) scrolling.scrollLeft = 0;
    }
  };

  // --- Colours -----------------------------------------------------------------------------

  const canvas = doc.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map<string, RGBA>();
  const clampChannel = (value: number): number => Math.max(0, Math.min(255, value));
  const clampAlpha = (value: number): number => Math.max(0, Math.min(1, value));

  const parseColor = (css: string): RGBA => {
    const key = css.trim();
    const cached = colorCache.get(key);
    if (cached) return cached;
    let out: RGBA = [0, 0, 0, 0];
    if (key === '' || key === 'transparent') out = [0, 0, 0, 0];
    else if (key.startsWith('rgb')) {
      const inner = /^rgba?\(([^)]+)\)$/.exec(key)?.[1] ?? '';
      const parts = inner.split(/[\s,/]+/).filter(Boolean);
      const r = parseFloat(parts[0] ?? '0');
      const g = parseFloat(parts[1] ?? '0');
      const b = parseFloat(parts[2] ?? '0');
      const rawAlpha = parts[3];
      const a =
        rawAlpha === undefined
          ? 1
          : rawAlpha.endsWith('%')
            ? parseFloat(rawAlpha) / 100
            : parseFloat(rawAlpha);
      out = [clampChannel(r), clampChannel(g), clampChannel(b), clampAlpha(a)];
    } else if (context) {
      const slash = /\/\s*([0-9.]+)(%?)\s*\)\s*$/.exec(key);
      const alphaOverride =
        slash === null
          ? null
          : slash[2] === '%'
            ? parseFloat(slash[1] ?? '0') / 100
            : parseFloat(slash[1] ?? '1');
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#000';
      context.fillStyle = key;
      context.fillRect(0, 0, 1, 1);
      const data = context.getImageData(0, 0, 1, 1).data;
      out = [
        data[0] ?? 0,
        data[1] ?? 0,
        data[2] ?? 0,
        alphaOverride === null ? (data[3] ?? 0) / 255 : clampAlpha(alphaOverride),
      ];
    }
    colorCache.set(key, out);
    return out;
  };
  const over = (fg: RGBA, bg: [number, number, number]): [number, number, number] => {
    const a = clampAlpha(fg[3]);
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
  };
  const luminance = (rgb: [number, number, number]): number => {
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  };
  const contrastBetween = (
    left: [number, number, number],
    right: [number, number, number],
  ): number => {
    const a = luminance(left);
    const b = luminance(right);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const channelDiff = (left: [number, number, number], right: [number, number, number]): number =>
    Math.max(
      Math.abs(left[0] - right[0]),
      Math.abs(left[1] - right[1]),
      Math.abs(left[2] - right[2]),
    );

  const backgroundCache = new Map<Element, { rgb: [number, number, number]; gradient: boolean }>();
  const backgroundOf = (
    element: Element | null,
  ): { rgb: [number, number, number]; gradient: boolean } => {
    if (!element) return { rgb: [255, 255, 255], gradient: false };
    const cached = backgroundCache.get(element);
    if (cached) return cached;
    const layers: RGBA[] = [];
    let gradient = false;
    let node: Element | null = element;
    while (node) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none' && node !== doc.body && node !== doc.documentElement) {
        gradient = true;
      }
      const layer = parseColor(style.backgroundColor);
      if (layer[3] > 0.001) layers.push(layer);
      if (node === doc.documentElement) break;
      node = node.parentElement;
    }
    let rgb: [number, number, number] = [255, 255, 255];
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      rgb = over(layers[index] as RGBA, rgb);
    }
    const result = { rgb, gradient };
    backgroundCache.set(element, result);
    return result;
  };

  const cumulativeOpacity = (element: Element): number => {
    let opacity = 1;
    let node: Element | null = element;
    while (node) {
      const value = parseFloat(getComputedStyle(node).opacity || '1');
      if (Number.isFinite(value)) opacity *= value;
      node = node.parentElement;
    }
    return clampAlpha(opacity);
  };

  // --- Geometry ----------------------------------------------------------------------------

  const intersect = (a: R, b: R): R => ({
    l: Math.max(a.l, b.l),
    t: Math.max(a.t, b.t),
    r: Math.min(a.r, b.r),
    b: Math.min(a.b, b.b),
  });
  const rectOf = (element: Element): R => {
    const box = element.getBoundingClientRect();
    return { l: box.left, t: box.top, r: box.right, b: box.bottom };
  };
  /** The element's scrollport: the viewport intersected with its clipping ancestors' content boxes. */
  const clipToScrollport = (element: Element): R => {
    const rect: R = { ...viewport };
    let node: Element | null = element.parentElement;
    while (node && node !== doc.documentElement) {
      const style = getComputedStyle(node);
      const clipX = /hidden|clip|scroll|auto|mask/.test(style.overflowX);
      const clipY = /hidden|clip|scroll|auto|mask/.test(style.overflowY);
      if (clipX || clipY) {
        const box = node.getBoundingClientRect();
        // Use the layout box (fractional) rather than the integer clientWidth/clientHeight:
        // rounding those up lets a line clipped at a scrollport edge be sampled a pixel into
        // the neighbouring chrome. Dashed borders and scrollbars are excluded exactly.
        const borderLeft = parseFloat(style.borderLeftWidth) || 0;
        const borderRight = parseFloat(style.borderRightWidth) || 0;
        const borderTop = parseFloat(style.borderTopWidth) || 0;
        const borderBottom = parseFloat(style.borderBottomWidth) || 0;
        const scrollbarX = Math.max(
          0,
          node.offsetWidth - node.clientWidth - Math.round(borderLeft + borderRight),
        );
        const scrollbarY = Math.max(
          0,
          node.offsetHeight - node.clientHeight - Math.round(borderTop + borderBottom),
        );
        const content: R = {
          l: box.left + borderLeft,
          t: box.top + borderTop,
          r: box.right - borderRight - scrollbarX,
          b: box.bottom - borderBottom - scrollbarY,
        };
        if (clipX) {
          rect.l = Math.max(rect.l, content.l);
          rect.r = Math.min(rect.r, content.r);
        }
        if (clipY) {
          rect.t = Math.max(rect.t, content.t);
          rect.b = Math.min(rect.b, content.b);
        }
      }
      node = node.parentElement;
    }
    return rect;
  };
  const clipToAncestors = (element: Element, base: R): R => {
    const rect = intersect(base, clipToScrollport(element));
    // The element's own box clips its text too: a line-clamped prompt keeps layout rects for
    // lines it hides, and those hidden lines must not be sampled as visible text.
    const ownBox = element.getBoundingClientRect();
    if (ownBox.width > 0 && ownBox.height > 0) {
      rect.l = Math.max(rect.l, ownBox.left);
      rect.t = Math.max(rect.t, ownBox.top);
      rect.r = Math.min(rect.r, ownBox.right);
      rect.b = Math.min(rect.b, ownBox.bottom);
    }
    return rect;
  };
  const isEmptyRect = (rect: R): boolean => rect.r - rect.l <= 0.5 || rect.b - rect.t <= 0.5;
  const toRect = (rect: R): IssueRect => ({
    x: round(rect.l),
    y: round(rect.t),
    width: round(rect.r - rect.l),
    height: round(rect.b - rect.t),
  });

  const MEDIA_SELECTOR = 'iframe, canvas, img, video, object, embed';
  const SVG_SHAPE_SELECTOR =
    'path, rect, circle, ellipse, line, polyline, polygon, text, image, use, foreignObject';

  /** Whether a shape hit at the point actually paints: visible fill or stroke, or content. */
  const svgShapePaints = (shape: Element): boolean => {
    if (!checkShowing(shape)) return false;
    const tag = shape.tagName.toLowerCase();
    if (tag === 'image') {
      const box = shape.getBoundingClientRect();
      return box.width >= 1 && box.height >= 1;
    }
    if (tag === 'foreignobject') {
      if ((shape.textContent ?? '').trim() !== '') return true;
      return [...shape.children].some(rendered);
    }
    const style = getComputedStyle(shape);
    const paints = (paint: string, opacity: string, strokeWidth?: string): boolean => {
      if (paint === 'none' || paint === 'transparent') return false;
      if (!paint.startsWith('url(') && parseColor(paint)[3] <= 0.02) return false;
      const alpha = parseFloat(opacity);
      if (Number.isFinite(alpha) && alpha <= 0.02) return false;
      if (strokeWidth !== undefined) {
        const width = parseFloat(strokeWidth);
        if (Number.isFinite(width) && width <= 0) return false;
      }
      return true;
    };
    return (
      paints(style.fill, style.fillOpacity || '1') ||
      paints(style.stroke, style.strokeOpacity || '1', style.strokeWidth || '1')
    );
  };

  const mediaPaintsAt = (
    media: Element,
    x: number,
    y: number,
    stack: readonly Element[],
  ): boolean => {
    if (!checkShowing(media)) return false;
    if (media.matches('svg')) {
      const style = getComputedStyle(media);
      if (style.backgroundImage !== 'none' || parseColor(style.backgroundColor)[3] > 0.02) {
        return true;
      }
      return stack.some(
        (element) =>
          element !== media &&
          media.contains(element) &&
          element.matches(SVG_SHAPE_SELECTOR) &&
          svgShapePaints(element),
      );
    }
    const box = media.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };

  const isTransparentOverlay = (hit: Element, target: Element, x: number, y: number): boolean => {
    // A CSS 3D card (Chair) stacks two faces on the same grid cell and hides the turned-away
    // one with `backface-visibility: hidden`; hit-testing still returns it. It paints nothing.
    if (
      hit.parentElement !== null &&
      getComputedStyle(hit).backfaceVisibility === 'hidden' &&
      hit !== target
    ) {
      let flip: Element | null = hit.parentElement;
      while (flip) {
        if (getComputedStyle(flip).transformStyle === 'preserve-3d') {
          if (flip.contains(target)) return true;
          break;
        }
        flip = flip.parentElement;
      }
    }
    const stack = doc.elementsFromPoint(x, y);
    let node: Element | null = hit;
    while (node && !node.contains(target)) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        node = node.parentElement;
        continue;
      }
      // Embedded content paints its own document/drawing without a CSS background. The loop
      // stops at the common ancestor, so this only sees layers stacked over the text, not the
      // stage or board that holds both. Media paints here only if its box holds the sampled
      // point, or (for svg) a painted shape inside it is hit there or it has a background: a
      // transparent wrapper around an off-point drawing (the Svelte Flow pane over the network
      // map's ring labels) covers nothing at the point.
      if (node.matches(MEDIA_SELECTOR) && mediaPaintsAt(node, x, y, stack)) return false;
      for (const child of node.querySelectorAll(MEDIA_SELECTOR)) {
        if (mediaPaintsAt(child, x, y, stack)) return false;
      }
      const bg = parseColor(style.backgroundColor);
      if (bg[3] > 0.02) return false;
      if (style.backgroundImage !== 'none') return false;
      if (style.boxShadow !== 'none') return false;
      const sides = [
        [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
        [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
        [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
        [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
      ] as const;
      for (const [width, kind, color] of sides) {
        if (
          parseFloat(width) > 0 &&
          kind !== 'none' &&
          kind !== 'hidden' &&
          parseColor(color)[3] > 0.02
        ) {
          return false;
        }
      }
      if (
        style.outlineStyle !== 'none' &&
        parseFloat(style.outlineWidth) > 0 &&
        parseColor(style.outlineColor)[3] > 0.02
      ) {
        return false;
      }
      for (const child of node.childNodes) {
        if (child.nodeType === 3 && (child.textContent ?? '').trim() !== '') return false;
      }
      node = node.parentElement;
    }
    return true;
  };

  // Fixed chrome does not scroll with the content beneath it, so text legitimately passes under
  // it at an intermediate scroll position. A chrome hit is an occlusion only when the line's
  // nearest scroll container (or the document scroller) cannot scroll it clear: remaining scroll
  // in the direction that moves the line out from under the chrome is less than the distance
  // the line must travel to clear the chrome edge facing it.
  const CHROME_SELECTOR =
    '.stage-top, .stage-dock, .stage-controls, .stage-board :is(.board-composer, .spec-composer)';
  const chromeOverlayOf = (hit: Element, target: Element): Element | null => {
    const chrome = hit.closest(CHROME_SELECTOR);
    if (!chrome || !rendered(chrome) || chrome.contains(target)) return null;
    if (chrome.matches('.stage-top, .stage-dock, .stage-controls')) return chrome;
    const position = getComputedStyle(chrome).position;
    return position === 'sticky' || position === 'fixed' ? chrome : null;
  };
  /**
   * Every ancestor that can actually scroll, nearest first, ending with the document scroller.
   * A container that declares overflow but cannot scroll cannot move a line, so it is skipped.
   */
  const scrollersOf = (element: Element): HTMLElement[] => {
    const out: HTMLElement[] = [];
    let node: Element | null = element.parentElement;
    while (node && node !== doc.body && node !== doc.documentElement) {
      const style = getComputedStyle(node);
      if (
        /(auto|scroll|overlay)/.test(style.overflowY) &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        out.push(node as HTMLElement);
      }
      node = node.parentElement;
    }
    out.push((doc.scrollingElement as HTMLElement | null) ?? doc.documentElement);
    return out;
  };
  const chromeScrollClear = (hit: Element, target: Element, line: R): boolean => {
    const chrome = chromeOverlayOf(hit, target);
    if (!chrome) return false;
    const box = rectOf(chrome);
    // The chrome is anchored in its own scrollport; any scroller around the line (a nested list
    // as well as the board that holds the chrome) can carry the line out from under it.
    const scrollerBox = rectOf(scrollersOf(chrome)[0] ?? doc.documentElement);
    const scrollers = scrollersOf(target);
    // Which way must the scroller move to carry the line out from under the chrome: down when
    // the chrome is docked at the scrollport's bottom edge, up when it is at the top, and away
    // from the chrome's centre otherwise.
    const anchoredBottom = box.b >= scrollerBox.b - 8;
    const anchoredTop = box.t <= scrollerBox.t + 8;
    const above = anchoredBottom
      ? false
      : anchoredTop
        ? true
        : (box.t + box.b) / 2 < (line.t + line.b) / 2;
    const needed = above ? box.b - line.t : line.b - box.t;
    if (needed <= 0) return true;
    let remaining = 0;
    for (const scroller of scrollers) {
      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      remaining += above
        ? Math.max(0, scroller.scrollTop)
        : Math.max(0, maxScrollTop - scroller.scrollTop);
    }
    return remaining >= needed;
  };

  resetScroll();

  // A sheet, timer popover or picker open over the page is intentional modal chrome.
  const dialogOpen = [...doc.querySelectorAll('[role="dialog"]')].some(rendered);

  // --- 1. Occlusion ------------------------------------------------------------------------

  if (!dialogOpen) {
    const occlusionRoots = [
      doc.querySelector<HTMLElement>('main.stage-board'),
      doc.querySelector<HTMLElement>('section.stage-composer'),
      doc.querySelector<HTMLElement>('.stage-controls'),
    ].filter((root): root is HTMLElement => root !== null);
    const seenElements = new Set<Element>();
    for (const root of occlusionRoots) {
      if (!rendered(root)) continue;
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const raw = node.textContent ?? '';
        if (raw.trim() === '') continue;
        const element = node.parentElement;
        if (!element || skipTextParent(element)) continue;
        if (element.closest('.stage-toast') !== null) continue;
        if (seenElements.has(element)) continue;
        if (!checkShowing(element)) continue;
        const rects = (() => {
          const range = doc.createRange();
          range.selectNodeContents(node);
          return [...range.getClientRects()];
        })();
        let failed = false;
        for (const rawRect of rects) {
          if (rawRect.width < 1 || rawRect.height < 3) continue;
          const base: R = {
            l: rawRect.left,
            t: rawRect.top,
            r: rawRect.right,
            b: rawRect.bottom,
          };
          const visible = clipToAncestors(element, base);
          if (isEmptyRect(visible) || visible.r - visible.l < 2 || visible.b - visible.t < 2) {
            continue;
          }
          // A line mostly clipped by its own scroll container is not visible text: skip the
          // sliver at a scrollport edge, whose midpoint would sit on the boundary chrome.
          const lineHeight = base.b - base.t;
          if (visible.b - visible.t < Math.min(8, lineHeight * 0.5)) continue;
          const width = visible.r - visible.l;
          const fractions = width >= 24 ? [0.15, 0.5, 0.85] : width >= 8 ? [0.3, 0.7] : [0.5];
          for (const fraction of fractions) {
            const x = visible.l + width * fraction;
            const y = (visible.t + visible.b) / 2;
            if (x < 0 || y < 0 || x > viewW || y > viewH) continue;
            const hit = doc.elementFromPoint(x, y);
            if (!hit) continue;
            if (hit.closest('.stage-toast') !== null) continue;
            if (hit === element || element.contains(hit) || hit.contains(element)) continue;
            if (isTransparentOverlay(hit, element, x, y)) continue;
            if (chromeScrollClear(hit, element, base)) continue;
            push(
              'occlusion',
              element,
              raw,
              [toRect(visible)],
              `text line covered by ${selectorOf(hit)} at (${Math.round(x)}, ${Math.round(y)})`,
            );
            seenElements.add(element);
            failed = true;
            break;
          }
          if (failed) break;
        }
      }
    }
  }

  // --- 2. Containment ----------------------------------------------------------------------

  const noteSelector = '.sticky-note, .note-face';
  const noteElements = [...doc.querySelectorAll<HTMLElement>(noteSelector)].filter(
    (element) =>
      checkShowing(element) &&
      element.getClientRects().length > 0 &&
      element.getBoundingClientRect().width > 0.5 &&
      element.closest('.stage-toast, .stage-overlay') === null &&
      element.parentElement?.closest(noteSelector) === null,
  );
  const stickyChrome = (): { element: Element; rect: R; topBar: boolean }[] => {
    const out: { element: Element; rect: R; topBar: boolean }[] = [];
    for (const element of doc.querySelectorAll<HTMLElement>(
      '.stage-top, .stage-dock, .stage-controls, .stage-board :is(.board-composer, .spec-composer)',
    )) {
      if (!rendered(element)) continue;
      if (element.closest('.stage-toast, .stage-overlay') !== null) continue;
      const style = getComputedStyle(element);
      const sticky = style.position === 'sticky' || style.position === 'fixed';
      const docked = element.matches(
        '.stage-board :is(.board-composer, .spec-composer)[data-docked], .stage-board :is(.board-composer, .spec-composer)[data-surface-dock]',
      );
      if (!sticky && !docked) continue;
      const rect = rectOf(element);
      if (rect.b - rect.t < 1) continue;
      out.push({
        element,
        rect,
        topBar: rect.t <= viewH * 0.35 && rect.r - rect.l >= viewW * 0.4,
      });
    }
    return out;
  };
  const rootStyle = getComputedStyle(doc.documentElement);
  const rootFont = parseFloat(rootStyle.fontSize) || 16;
  const resolvePx = (value: string): number => {
    const trimmed = value.trim();
    if (trimmed.endsWith('rem')) return parseFloat(trimmed) * rootFont;
    if (trimmed.endsWith('px')) return parseFloat(trimmed);
    return parseFloat(trimmed) || 0;
  };
  const columnMode =
    doc.querySelector('.stage[data-column]') !== null ||
    noteElements.some((element) => element.closest('[data-column]') !== null);
  const noteMinH =
    resolvePx(rootStyle.getPropertyValue(columnMode ? '--note-col-min-h' : '--note-min-h')) || 124;

  /** A note's visible height inside its clipping ancestors, minus floating chrome over it. */
  const noteVisibility = (
    note: HTMLElement,
    rect: R,
    clipped: R,
  ): { visibleHeight: number; chrome: { element: Element; rect: R; topBar: boolean }[] } => {
    let intervals: [number, number][] = isEmptyRect(clipped) ? [] : [[clipped.t, clipped.b]];
    const chrome = stickyChrome().filter(
      (entry) =>
        entry.element !== note &&
        !entry.element.contains(note) &&
        entry.rect.r > Math.max(rect.l, clipped.l) &&
        entry.rect.l < Math.min(rect.r, clipped.r),
    );
    for (const entry of chrome) {
      const next: [number, number][] = [];
      for (const [top, bottom] of intervals) {
        if (entry.rect.b <= top || entry.rect.t >= bottom) {
          next.push([top, bottom]);
          continue;
        }
        if (entry.rect.t > top) next.push([top, entry.rect.t]);
        if (entry.rect.b < bottom) next.push([entry.rect.b, bottom]);
      }
      intervals = next;
    }
    const visibleHeight = intervals.reduce(
      (sum, [top, bottom]) => sum + Math.max(0, bottom - top),
      0,
    );
    return { visibleHeight, chrome };
  };

  for (const note of noteElements) {
    // Scroll the note into view when it is either clipped by its ancestors or covered by
    // floating chrome: a note hidden under the docked composer can be scrolled clear.
    const cardBox = rectOf(note);
    const cardHeight = cardBox.b - cardBox.t;
    const currentClipped = clipToAncestors(note, cardBox);
    const currentFraction =
      cardHeight <= 0
        ? 0
        : noteVisibility(note, cardBox, currentClipped).visibleHeight / cardHeight;
    if (currentFraction < 0.99) {
      note.scrollIntoView({ block: 'center', inline: 'center' });
    }
    const rect = rectOf(note);
    const height = rect.b - rect.t;
    if (height <= 0) {
      push(
        'containment',
        note,
        note.innerText ?? note.textContent ?? '',
        [toRect(rect)],
        'note has zero visible height after scrollIntoView',
      );
      continue;
    }
    const clipped = clipToAncestors(note, rect);
    const { visibleHeight, chrome } = noteVisibility(note, rect, clipped);
    // A note taller than its scrollport cannot show itself at once; it is fully legible when
    // the scrollport is filled. Measure against the smaller of the note and the scrollport.
    const scrollport = clipToScrollport(note);
    const visibleSpan = Math.max(1, Math.min(height, scrollport.b - scrollport.t));
    const fraction = visibleHeight / visibleSpan;
    const text = note.innerText ?? note.textContent ?? '';
    const topBar = chrome.find(
      (entry) => entry.topBar && entry.rect.b > rect.t + 1 && entry.rect.t < rect.b - 1,
    );
    if (fraction < 0.8) {
      push(
        'containment',
        note,
        text,
        [toRect(rect), toRect(clipped)],
        `note shows ${Math.round(fraction * 100)}% of its visible scrollport after scrollIntoView (${Math.round(visibleHeight)}/${Math.round(visibleSpan)}px; note ${Math.round(height)}px; clipped ${Math.round(clipped.b - clipped.t)}px${chrome.length > 0 ? `, sticky chrome ${chrome.map((entry) => selectorOf(entry.element)).join(', ')}` : ''})`,
      );
    } else if (topBar) {
      push(
        'containment',
        note,
        text,
        [toRect(rect), toRect(topBar.rect)],
        `content scrolled into view sits under the sticky top bar ${selectorOf(topBar.element)}`,
      );
    }
  }
  resetScroll();

  const regionSelector = [
    '.note-board',
    '.board-wrap',
    '.board-frame',
    '.artifacts-column',
    '.template-frame',
    '.template-surface',
    '.statement-columns',
    '.statement-cards',
    '.spec-list',
    '.station-stack',
    '.chain-ladder',
    '.troika',
    '.spot',
    '.fifteen-card',
    '.w3-ladder',
    '.chatterfall',
    '.placement-board',
    '.side-boards',
    '.grid-board',
    '.score-board',
    '.surface',
    '.prompt-poster-board',
    '.earlier-notes',
  ].join(',');
  for (const region of doc.querySelectorAll<HTMLElement>(regionSelector)) {
    if (!rendered(region)) continue;
    if (region.closest('.stage-toast, .stage-overlay') !== null) continue;
    if (region.querySelector(noteSelector) === null) continue;
    if (region.clientHeight < noteMinH - 0.5) {
      const firstNote = region.querySelector(noteSelector);
      push(
        'containment',
        region,
        (firstNote as HTMLElement | null)?.innerText ?? region.innerText ?? '',
        [toIssueRect(region.getBoundingClientRect())],
        `region holding notes is ${region.clientHeight}px tall (< one note ${Math.round(noteMinH)}px)`,
      );
    }
  }

  const scrolling = doc.scrollingElement as HTMLElement | null;
  if (scrolling && scrolling.scrollWidth > viewW + 1) {
    push(
      'containment',
      doc.documentElement,
      '',
      [{ x: 0, y: 0, width: viewW, height: viewH }],
      `document scrolls horizontally: scrollWidth ${scrolling.scrollWidth} > viewport ${viewW}`,
    );
  }
  const overflowSelector = [
    'main.stage-board',
    '.note-board',
    '.board-wrap',
    '.board-frame',
    '.diagram-scroll',
    '.artifacts-column',
    '.template-frame',
    '.template-surface',
    '.statement-columns',
    '.statement-cards',
    '.spec-list',
    '.station-stack',
    '.chain-ladder',
    '.troika',
    '.spot',
    '.fifteen-card',
    '.w3-ladder',
    '.chatterfall',
    '.placement-board',
    '.side-boards',
    '.grid-board',
    '.score-board',
    '.surface',
    '.prompt-poster-board',
    '.prompt-poster',
  ].join(',');
  const overflowing = [...doc.querySelectorAll<HTMLElement>(overflowSelector)].filter(
    (element) =>
      rendered(element) &&
      element.closest('.stage-toast, .stage-overlay') === null &&
      element.closest('[data-scroll-x]') === null &&
      !element.hasAttribute('data-scroll-x') &&
      element.clientWidth > 0 &&
      element.scrollWidth > element.clientWidth + 1,
  );
  const innermost = overflowing.filter(
    (element) => !overflowing.some((other) => other !== element && element.contains(other)),
  );
  for (const element of innermost) {
    const box = element.getBoundingClientRect();
    let widest: Element | null = null;
    let widestRight = box.left + element.clientWidth;
    for (const child of element.querySelectorAll<HTMLElement>('*')) {
      if (!rendered(child)) continue;
      const childBox = child.getBoundingClientRect();
      if (childBox.right > widestRight + 1) {
        widestRight = childBox.right;
        widest = child;
      }
    }
    push(
      'containment',
      element,
      element.innerText ?? '',
      [toIssueRect(box)],
      `container scrolls horizontally: scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth}${widest ? ` (widest child ${selectorOf(widest)})` : ''}`,
    );
  }

  // The phone docks the chosen note composer with `position: sticky; bottom: 0` inside the board
  // scroller ([data-surface-dock]) and paints its band only while it is stuck at the board's
  // lower edge ([data-docked]). At most one note composer carries the marker; when it is docked
  // it must be sticky, visible, inside the viewport, at the board's bottom edge and uncovered.
  if (stage.matches('.stage')) {
    const board = doc.querySelector<HTMLElement>('main.stage-board');
    const dockedNotes = [
      ...doc.querySelectorAll<HTMLElement>('.board-composer.note-composer[data-surface-dock]'),
    ];
    const tolerance = 4;
    if (dockedNotes.length > 1) {
      push(
        'containment',
        stage,
        '',
        [toIssueRect(stage.getBoundingClientRect())],
        `docked composer: ${dockedNotes.length} note composers marked [data-surface-dock], expected at most one`,
      );
    }
    for (const docked of dockedNotes) {
      const style = getComputedStyle(docked);
      if (style.position !== 'sticky') {
        push(
          'containment',
          docked,
          docked.innerText ?? '',
          [toIssueRect(docked.getBoundingClientRect())],
          `docked composer: [data-surface-dock] position is ${style.position}, expected sticky`,
        );
        continue;
      }
      const composerRect = docked.getBoundingClientRect();
      const boardRect = board?.getBoundingClientRect();
      const bottomGap =
        boardRect === undefined ? Number.NaN : boardRect.bottom - composerRect.bottom;
      const atBoardEdge = bottomGap >= -2 && bottomGap <= 4;
      if (!docked.hasAttribute('data-docked')) {
        if (atBoardEdge) {
          push(
            'containment',
            docked,
            docked.innerText ?? '',
            [toIssueRect(composerRect), ...(boardRect ? [toIssueRect(boardRect)] : [])],
            `docked composer: [data-surface-dock] is at the board's bottom edge but its band is not painted (data-docked missing)`,
          );
        }
        continue;
      }
      let reason = '';
      if (!checkShowing(docked) || composerRect.width < 2 || composerRect.height < 2) {
        reason = '[data-surface-dock] is not rendered';
      } else if (
        composerRect.top < -tolerance ||
        composerRect.left < -tolerance ||
        composerRect.right > viewW + tolerance ||
        composerRect.bottom > viewH + tolerance
      ) {
        reason = '[data-surface-dock] is outside the viewport';
      } else if (boardRect === undefined) {
        reason = 'there is no main.stage-board to dock against';
      } else if (
        composerRect.bottom < boardRect.bottom - tolerance ||
        composerRect.bottom > boardRect.bottom + tolerance
      ) {
        reason = `[data-surface-dock] bottom ${Math.round(composerRect.bottom)}px is not at the board's bottom edge ${Math.round(boardRect.bottom)}px`;
      } else {
        const toast = doc.querySelector<HTMLElement>('.stage-toast');
        for (const pill of toast?.querySelectorAll<HTMLElement>('p') ?? []) {
          if (!rendered(pill)) continue;
          const pillRect = pill.getBoundingClientRect();
          if (
            Math.min(pillRect.bottom, composerRect.bottom) -
              Math.max(pillRect.top, composerRect.top) >
              1 &&
            Math.min(pillRect.right, composerRect.right) -
              Math.max(pillRect.left, composerRect.left) >
              1
          ) {
            reason = `[data-surface-dock] is covered by ${selectorOf(pill)}`;
            break;
          }
        }
        const xs = [
          composerRect.left + composerRect.width * 0.25,
          composerRect.left + composerRect.width * 0.5,
          composerRect.left + composerRect.width * 0.75,
        ];
        const ys = [
          composerRect.top + composerRect.height * 0.25,
          composerRect.top + composerRect.height * 0.5,
        ];
        if (reason === '') {
          for (const x of xs) {
            for (const y of ys) {
              if (x < 0 || y < 0 || x > viewW || y > viewH) {
                reason = '[data-surface-dock] is outside the viewport';
                break;
              }
              const hit = doc.elementFromPoint(x, y);
              if (!hit) {
                reason = '[data-surface-dock] is not hit-testable';
                break;
              }
              if (
                hit === docked ||
                docked.contains(hit) ||
                hit.contains(docked) ||
                hit.closest('.stage-overlay') !== null ||
                isTransparentOverlay(hit, docked, x, y)
              ) {
                continue;
              }
              reason = `[data-surface-dock] is covered by ${selectorOf(hit)} at (${Math.round(x)}, ${Math.round(y)})`;
              break;
            }
            if (reason !== '') break;
          }
        }
      }
      if (reason !== '') {
        push(
          'containment',
          docked,
          docked.innerText ?? '',
          [toIssueRect(composerRect), ...(boardRect ? [toIssueRect(boardRect)] : [])],
          `docked composer: ${reason}`,
        );
      }
    }
  }

  // --- 3. Contrast -------------------------------------------------------------------------

  let contrastSkipped = 0;
  const seenContrast = new Set<string>();
  const checkTextContrast = (
    element: Element,
    text: string,
    colorCss: string,
    fontSize: number,
    fontWeight: number,
    opacity: number,
    rect: { left: number; top: number; width: number; height: number } | null,
  ): void => {
    const background = backgroundOf(element);
    if (background.gradient) {
      contrastSkipped += 1;
      return;
    }
    const fg = parseColor(colorCss);
    const alpha = clampAlpha(fg[3] * opacity);
    if (alpha <= 0.001) return;
    const composite = over([fg[0], fg[1], fg[2], alpha], background.rgb);
    const ratio = contrastBetween(composite, background.rgb);
    const large = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
    const threshold = large ? 3 : 4.5;
    if (ratio + 0.01 < threshold) {
      const key = `${selectorOf(element)}\u0000${clipText(text, 40)}\u0000${Math.round(ratio * 10)}`;
      if (seenContrast.has(key)) return;
      seenContrast.add(key);
      push(
        'contrast',
        element,
        text,
        rect ? [toIssueRect(rect)] : [],
        `contrast ${ratio.toFixed(2)}:1 < ${threshold}:1 (${colorCss} at opacity ${opacity.toFixed(2)} over rgb(${background.rgb.map((channel) => Math.round(channel)).join(', ')}); ${Math.round(fontSize)}px weight ${fontWeight})`,
      );
    }
  };
  const contrastRoots = [stage, ...doc.querySelectorAll<HTMLElement>('.stage-overlay')];
  const seenContrastRoots = new Set<Element>();
  for (const root of contrastRoots) {
    if (seenContrastRoots.has(root)) continue;
    seenContrastRoots.add(root);
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      if (raw.trim() === '') continue;
      const element = node.parentElement;
      if (!element || skipTextParent(element)) continue;
      if (!checkShowing(element)) continue;
      if (
        element.closest(
          'button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"], [inert], fieldset:disabled',
        ) !== null
      ) {
        continue;
      }
      const range = doc.createRange();
      range.selectNodeContents(node);
      const clientRects = [...range.getClientRects()].filter(
        (rect) => rect.width >= 2 && rect.height >= 2,
      );
      if (clientRects.length === 0) continue;
      const style = getComputedStyle(element);
      checkTextContrast(
        element,
        raw,
        style.color,
        parseFloat(style.fontSize) || 16,
        parseInt(style.fontWeight, 10) || 400,
        cumulativeOpacity(element),
        clientRects[0] ?? null,
      );
    }
  }
  for (const field of doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!rendered(field)) continue;
    if (field.value !== '') continue;
    const placeholder = field.getAttribute('placeholder') ?? '';
    if (placeholder.trim() === '') continue;
    if (field.disabled) continue;
    const pseudo = getComputedStyle(field, '::placeholder');
    checkTextContrast(
      field,
      `placeholder: ${placeholder}`,
      pseudo.color,
      parseFloat(pseudo.fontSize) || parseFloat(getComputedStyle(field).fontSize) || 16,
      parseInt(pseudo.fontWeight, 10) || parseInt(getComputedStyle(field).fontWeight, 10) || 400,
      cumulativeOpacity(field),
      field.getBoundingClientRect(),
    );
  }

  // --- 4. Targets and affordance -----------------------------------------------------------

  const interactiveSelector =
    'button, a[href], input, select, textarea, [role="button"], summary, [contenteditable="true"]';
  const isEnabled = (element: Element): boolean => {
    const field = element as HTMLButtonElement & { disabled?: boolean };
    if (field.disabled === true) return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;
    if (element.closest('[inert], fieldset:disabled') !== null) return false;
    return true;
  };
  const labelOf = (element: Element): string => {
    const aria = element.getAttribute('aria-label');
    if (aria !== null && aria.trim() !== '') return aria;
    return (element as HTMLElement).innerText ?? element.textContent ?? '';
  };
  const isInlineProse = (element: Element, rect: DOMRect): boolean => {
    const style = getComputedStyle(element);
    const tag = element.tagName.toLowerCase();
    if (element.matches('.link, .read-more, .note-more') && !element.classList.contains('btn')) {
      return true;
    }
    if (tag === 'a' && style.display === 'inline') return true;
    if (tag === 'button' && style.display === 'inline' && rect.height <= 32) return true;
    return false;
  };
  const targetList: { element: Element; rect: DOMRect }[] = [];
  for (const element of doc.querySelectorAll<HTMLElement>(interactiveSelector)) {
    if (element.matches('input[type="hidden"]')) continue;
    if (!rendered(element)) continue;
    if (!isEnabled(element)) continue;
    if (element.closest('.stage-toast') !== null) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    targetList.push({ element, rect });
  }
  for (const { element, rect } of targetList) {
    if (rect.width >= 23.5 && rect.height >= 23.5) continue;
    if (isInlineProse(element, rect)) continue;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let blockedBy: Element | null = null;
    for (const other of targetList) {
      if (other.element === element) continue;
      const ocx = other.rect.left + other.rect.width / 2;
      const ocy = other.rect.top + other.rect.height / 2;
      if (Math.hypot(cx - ocx, cy - ocy) < 23.5) {
        blockedBy = other.element;
        break;
      }
      const nearestX = Math.max(other.rect.left, Math.min(cx, other.rect.right));
      const nearestY = Math.max(other.rect.top, Math.min(cy, other.rect.bottom));
      if (Math.hypot(cx - nearestX, cy - nearestY) < 11.5) {
        blockedBy = other.element;
        break;
      }
    }
    if (blockedBy !== null) {
      push(
        'targets',
        element,
        labelOf(element),
        [toIssueRect(rect)],
        `target ${Math.round(rect.width)}×${Math.round(rect.height)}px is below 24×24 and fails the 24px spacing exception (too close to ${selectorOf(blockedBy)})`,
      );
    }
  }
  if (input.phone && input.step) {
    for (const element of doc.querySelectorAll<HTMLElement>(
      'main.stage-board .btn, section.stage-composer .btn',
    )) {
      if (!rendered(element) || !isEnabled(element)) continue;
      // The summary's export tools are not a step's board actions (the phone 44px rule is for
      // in-board step actions).
      if (element.closest('[data-testid="summary-screen"]') !== null) continue;
      const rect = element.getBoundingClientRect();
      if (rect.height < 43.5) {
        push(
          'targets',
          element,
          labelOf(element),
          [toIssueRect(rect)],
          `phone .btn is ${Math.round(rect.height)}px tall (<44px)`,
        );
      }
    }
  }

  const boundaryOf = (element: Element): { visible: boolean; detail: string } => {
    const style = getComputedStyle(element);
    const parent = element.parentElement;
    const behind = backgroundOf(parent);
    if (behind.gradient) return { visible: true, detail: 'over gradient' };
    const fill = parseColor(style.backgroundColor);
    const own = over(fill, behind.rgb);
    const fillDiff = channelDiff(own, behind.rgb);
    if (fill[3] > 0.02 && fillDiff >= 8) {
      return { visible: true, detail: `fill differs from parent by ${Math.round(fillDiff)}` };
    }
    const sides = [
      [style.borderTopWidth, style.borderTopStyle, style.borderTopColor],
      [style.borderRightWidth, style.borderRightStyle, style.borderRightColor],
      [style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor],
      [style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor],
    ] as const;
    for (const [width, kind, color] of sides) {
      if (parseFloat(width) < 0.75 || kind === 'none' || kind === 'hidden') continue;
      const parsed = parseColor(color);
      if (parsed[3] <= 0.05) continue;
      const seen = over(parsed, behind.rgb);
      if (channelDiff(seen, behind.rgb) >= 8) {
        return { visible: true, detail: `border ${width} ${color}` };
      }
    }
    return {
      visible: false,
      detail: `background rgb(${own.map((channel) => Math.round(channel)).join(', ')}) matches parent rgb(${behind.rgb.map((channel) => Math.round(channel)).join(', ')}); no visible border`,
    };
  };
  const groupedBoundary = (element: Element): boolean => {
    let node: Element | null = element.parentElement;
    for (let depth = 0; node && depth < 4; depth += 1) {
      if (
        node.matches(
          '.join, [role="group"], .stage-controls, .note-edit-tools, .note-edit-controls',
        )
      ) {
        if (boundaryOf(node).visible) return true;
      }
      node = node.parentElement;
    }
    return false;
  };
  // Quiet link-style variants (`btn-link`, `btn-ghost`) are text links by design; default,
  // primary and outlined `.btn`s must show a boundary (the audit's white-on-white controls
  // were all default `.btn`). Per-note icons and composer toolbar glyphs are icon-only.
  const affordanceExempt =
    '.btn-link, .btn-ghost, .link, .emoji-trigger, .symbol-trigger, .ink-trigger, [data-note-icon], .note-reply, .note-dot, .note-tear, .note-colour, .note-more, .note-body, .spec-tear, .station-tear, .station-slip-tear, .note-edit-tools button';
  for (const element of doc.querySelectorAll<HTMLElement>('.btn')) {
    if (!rendered(element) || !isEnabled(element)) continue;
    if (element.closest('.stage-toast') !== null) continue;
    if (element.matches(affordanceExempt) || element.closest(affordanceExempt) !== null) continue;
    const boundary = boundaryOf(element);
    if (boundary.visible) continue;
    if (groupedBoundary(element)) continue;
    push(
      'affordance',
      element,
      labelOf(element),
      [toIssueRect(element.getBoundingClientRect())],
      `control has no visible boundary: ${boundary.detail}`,
    );
  }

  // --- 5. Face rule ------------------------------------------------------------------------

  // The per-note icons and what they open in place: the palette's colour popover (`.ink-pop`)
  // and the per-note emoji picker's grid belong to their per-note icon, not to the step.
  const perNoteIcon =
    '[data-note-icon], .ink-pop, .note-body, .note-more, .note-reply, .note-dot, .note-tear, .note-colour, .ink-trigger, .note-edit-tools, .note-edit-controls, .note-edit-field, .note-edit-tools .emoji-pop, .emoji-picker:has(> .emoji-trigger[data-note-icon]) > .emoji-pop, [data-testid="note-edit"], [data-testid="reply-input"], [data-testid="reply-save"], .spec-tear, .spec-edit, [data-testid="edit-spec-input"], [data-testid="edit-spec-save"], .station-tear, .station-slip-tear, .station-text-own, .station-topic-own, .spec-text-own, [data-note-edit]';
  for (const face of noteElements) {
    for (const control of face.querySelectorAll<HTMLElement>(interactiveSelector)) {
      if (!rendered(control)) continue;
      if (control.matches(perNoteIcon) || control.closest(perNoteIcon) !== null) continue;
      push(
        'face-rule',
        control,
        labelOf(control),
        [toIssueRect(control.getBoundingClientRect()), toIssueRect(face.getBoundingClientRect())],
        `interactive ${selectorOf(control)} sits inside note face ${selectorOf(face)}; step widgets belong in the strip under the face`,
      );
    }
  }

  // --- 6. Content sanity -------------------------------------------------------------------

  const ignoreTokens = input.ignoreText
    .filter((token) => typeof token === 'string' && token.length >= 3)
    .sort((left, right) => right.length - left.length);
  const scrub = (text: string): string => {
    let out = text;
    for (const token of ignoreTokens) {
      if (out.includes(token)) out = out.split(token).join(' ');
    }
    return out;
  };
  const rawSlotPattern = /\{[a-z][\w-]*\}/g;
  const badWordPattern = /\b(?:undefined|null|NaN)\b|\[object Object\]/g;
  const contentRoots = [stage];
  const seenContent = new Set<string>();
  for (const root of contentRoots) {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      if (raw.trim() === '') continue;
      const element = node.parentElement;
      if (!element || skipTextParent(element)) continue;
      if (!checkShowing(element)) continue;
      const clean = scrub(raw);
      if (clean.trim() === '') continue;
      const range = doc.createRange();
      range.selectNodeContents(node);
      const firstRect = [...range.getClientRects()].find(
        (rect) => rect.width >= 1 && rect.height >= 1,
      );
      const rects = firstRect ? [toIssueRect(firstRect)] : [];
      for (const match of clean.matchAll(rawSlotPattern)) {
        const token = match[0];
        const key = `${selectorOf(element)}\u0000${token}\u0000${clipText(raw, 40)}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        push('content-sanity', element, raw, rects, `raw template token ${token} is visible`);
      }
      for (const match of clean.matchAll(badWordPattern)) {
        const token = match[0];
        const key = `${selectorOf(element)}\u0000${token}\u0000${clipText(raw, 40)}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        push('content-sanity', element, raw, rects, `visible placeholder text “${token}”`);
      }
    }
  }
  for (const field of doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!rendered(field) || field.value !== '') continue;
    const placeholder = scrub(field.getAttribute('placeholder') ?? '');
    for (const pattern of [rawSlotPattern, badWordPattern]) {
      for (const match of placeholder.matchAll(pattern)) {
        const token = match[0];
        const key = `${selectorOf(field)}\u0000placeholder\u0000${token}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        push(
          'content-sanity',
          field,
          `placeholder: ${placeholder}`,
          [toIssueRect(field.getBoundingClientRect())],
          `placeholder shows ${pattern === rawSlotPattern ? 'raw template token' : 'placeholder text'} ${token}`,
        );
      }
    }
  }

  // A note id renders at most once per page.
  const noteIds = new Map<string, HTMLElement[]>();
  for (const face of noteElements) {
    const id =
      face.getAttribute('data-note-id') ??
      face.closest('[data-note-id]')?.getAttribute('data-note-id') ??
      face.getAttribute('data-note') ??
      face.closest('[data-note]')?.getAttribute('data-note') ??
      '';
    if (id === '') continue;
    const list = noteIds.get(id) ?? [];
    list.push(face);
    noteIds.set(id, list);
  }
  for (const [id, list] of noteIds) {
    if (list.length < 2) continue;
    const first = list[0] as HTMLElement;
    push(
      'content-sanity',
      list[1] as HTMLElement,
      list.map((face) => clipText(face.innerText ?? '', 40)).join(' | '),
      list.map((face) => toIssueRect(face.getBoundingClientRect())),
      `note ${id} is rendered ${list.length} times on the page (first ${selectorOf(first)})`,
    );
  }

  // A step's board is not empty beyond the prompt card.
  if (input.step) {
    const board =
      doc.querySelector<HTMLElement>('.prompt-poster-board') ??
      doc.querySelector<HTMLElement>('main.stage-board');
    let hasContent = false;
    if (board) {
      const walker = doc.createTreeWalker(board, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue;
        const element = node.parentElement;
        if (!element || skipTextParent(element)) continue;
        if (element.closest('[data-testid="prompt-card"], [data-testid="prompt-head"]') !== null) {
          continue;
        }
        if (!checkShowing(element)) continue;
        const rect = element.getBoundingClientRect();
        if (rect.width >= 2 && rect.height >= 2) {
          hasContent = true;
          break;
        }
      }
      if (!hasContent) {
        hasContent = [
          ...board.querySelectorAll<HTMLElement>(
            'button, input, select, textarea, canvas, iframe, svg, [role="button"], .sticky-note, .note-face, [contenteditable="true"]',
          ),
        ].some(
          (element) =>
            rendered(element) &&
            element.closest('[data-testid="prompt-card"], [data-testid="prompt-head"]') === null,
        );
      }
    }
    if (!hasContent) {
      push(
        'content-sanity',
        board,
        '',
        board ? [toIssueRect(board.getBoundingClientRect())] : [],
        'the step board has no visible content or control beyond the prompt card',
      );
    }
  }

  const iframeBoards = [...doc.querySelectorAll<HTMLIFrameElement>('iframe[srcdoc]')].filter(
    rendered,
  ).length;

  // --- 7. Stale drafts ---------------------------------------------------------------------

  if (input.staleDrafts) {
    const composerFields = [
      ...doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        [
          'main.stage-board [data-note-composer]:not([data-note-edit])',
          'main.stage-board .board-composer textarea',
          'main.stage-board .board-composer input[type="text"]',
          'main.stage-board .spec-composer textarea',
          'main.stage-board [data-testid="slot-input"]',
          'main.stage-board [data-testid="chain-why-input"]',
          'main.stage-board [data-testid="station-input"]',
          'main.stage-board [data-testid="reply-input"]',
          'main.stage-board [data-testid="reason-input"]',
          'main.stage-board [data-testid="first-step-input"]',
          'main.stage-board [data-testid="proposal-driver-input"]',
          'main.stage-board [data-testid="artifact-input"]',
          'section.stage-composer textarea',
          'section.stage-composer input:not([type]), section.stage-composer input[type="text"], section.stage-composer input[type="search"], section.stage-composer input[type="email"], section.stage-composer input[type="url"], section.stage-composer input[type="tel"]',
        ].join(','),
      ),
    ];
    const seenFields = new Set<Element>();
    for (const field of composerFields) {
      if (seenFields.has(field)) continue;
      seenFields.add(field);
      if (!rendered(field)) continue;
      if (field.disabled || field.readOnly) continue;
      if (field.closest('[inert], fieldset:disabled') !== null) continue;
      if (field.hasAttribute('data-note-edit') || field.matches('.note-edit-field')) continue;
      if (field.tagName.toLowerCase() === 'input') {
        const type = (field.getAttribute('type') ?? 'text').toLowerCase();
        if (!['', 'text', 'search', 'email', 'url', 'tel'].includes(type)) continue;
      }
      const value = field.value ?? '';
      if (value.trim() === '') continue;
      push(
        'stale-draft',
        field,
        value,
        [toIssueRect(field.getBoundingClientRect())],
        `composer field still holds “${clipText(value, 80)}” at the start of the state`,
      );
    }
  }

  // --- 8. Privacy consistency --------------------------------------------------------------

  const pictograms = [
    ...doc.querySelectorAll<HTMLElement>(
      '.pictogram-strip[aria-label="What this step asks"] .pictogram',
    ),
  ];
  const onlyYouPictogram = pictograms.some((pictogram) => {
    const label = pictogram.getAttribute('aria-label') ?? '';
    const caption = pictogram.querySelector('.pictogram-label')?.textContent ?? '';
    return label.trim().startsWith('Only you') || caption.trim().startsWith('Only you');
  });
  if (onlyYouPictogram) {
    for (const cue of doc.querySelectorAll<HTMLElement>('.audience-tag')) {
      if (!rendered(cue)) continue;
      const text = (cue.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text.startsWith('Shared with')) continue;
      push(
        'privacy',
        cue,
        text,
        [toIssueRect(cue.getBoundingClientRect())],
        `the step's pictograms include “Only you”, but an audience cue reads “${text}”`,
      );
    }
  }

  for (const [check, omitted] of suppressed) {
    if (omitted > 0) {
      issues.push({
        check,
        selector: 'document',
        text: '',
        rects: [],
        detail: `${omitted} more ${check} issue(s) not listed`,
      });
    }
  }

  return { issues, iframeBoards, contrastSkipped };
}
