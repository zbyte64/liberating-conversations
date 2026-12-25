import { clampAlpha, over, parseRgbColor } from './color';
import { intersect, isEmptyRect, round, toIssueRect, toRect } from './geometry';
import type {
  IssueRect,
  RGB,
  RGBA,
  Rect,
  VisualCheck,
  VisualIssue,
  VisualProbeInput,
} from './types';

export const INTERACTIVE_SELECTOR =
  'button, a[href], input, select, textarea, [role="button"], summary, [contenteditable="true"]';

export const labelOf = (element: Element): string => {
  const aria = element.getAttribute('aria-label');
  if (aria !== null && aria.trim() !== '') return aria;
  return (element as HTMLElement).innerText ?? element.textContent ?? '';
};

export interface ProbeContext {
  readonly input: VisualProbeInput;
  readonly doc: Document;
  readonly viewW: number;
  readonly viewH: number;
  readonly viewport: Rect;
  readonly stage: HTMLElement;
  readonly issues: VisualIssue[];
  readonly suppressed: Map<VisualCheck, number>;
  contrastSkipped: number;
  iframeBoards: number;

  readonly round: (value: number) => number;
  readonly toIssueRect: (rect: {
    left: number;
    top: number;
    width: number;
    height: number;
  }) => IssueRect;
  readonly toRect: (rect: Rect) => IssueRect;
  readonly clipText: (text: string, max?: number) => string;
  readonly selectorOf: (element: Element | null, depth?: number) => string;
  readonly push: (
    check: VisualCheck,
    element: Element | null,
    text: string,
    rects: readonly IssueRect[],
    detail: string,
  ) => void;
  readonly checkShowing: (element: Element) => boolean;
  readonly rendered: (element: Element) => boolean;
  readonly skipTextParent: (element: Element | null) => boolean;
  readonly resetScroll: () => void;
  readonly noteElementsOf: (noteSelector: string) => HTMLElement[];

  readonly parseColor: (css: string) => RGBA;
  readonly backgroundOf: (element: Element | null) => { rgb: RGB; gradient: boolean };
  readonly cumulativeOpacity: (element: Element) => number;

  readonly intersect: (a: Rect, b: Rect) => Rect;
  readonly rectOf: (element: Element) => Rect;
  readonly clipToScrollport: (element: Element) => Rect;
  readonly clipToAncestors: (element: Element, base: Rect) => Rect;
  readonly isEmptyRect: (rect: Rect) => boolean;

  readonly isTransparentOverlay: (hit: Element, target: Element, x: number, y: number) => boolean;
  readonly chromeScrollClear: (hit: Element, target: Element, line: Rect) => boolean;
}

export function createContext(input: VisualProbeInput): ProbeContext {
  const MAX_PER_CHECK = 15;
  const doc = document;
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const viewport: Rect = { l: 0, t: 0, r: viewW, b: viewH };
  const stage = doc.querySelector<HTMLElement>('.stage') ?? doc.body;
  const issues: VisualIssue[] = [];
  const counts = new Map<VisualCheck, number>();
  const suppressed = new Map<VisualCheck, number>();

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

  const noteElementsOf = (noteSelector: string): HTMLElement[] =>
    [...doc.querySelectorAll<HTMLElement>(noteSelector)].filter(
      (element) =>
        checkShowing(element) &&
        element.getClientRects().length > 0 &&
        element.getBoundingClientRect().width > 0.5 &&
        element.closest('.stage-toast, .stage-overlay') === null &&
        element.parentElement?.closest(noteSelector) === null,
    );

  // --- Colours -----------------------------------------------------------------------------

  const canvas = doc.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map<string, RGBA>();

  const parseColor = (css: string): RGBA => {
    const key = css.trim();
    const cached = colorCache.get(key);
    if (cached) return cached;
    let out: RGBA = [0, 0, 0, 0];
    if (key === '' || key === 'transparent') out = [0, 0, 0, 0];
    else if (key.startsWith('rgb')) out = parseRgbColor(key);
    else if (canvasContext) {
      const slash = /\/\s*([0-9.]+)(%?)\s*\)\s*$/.exec(key);
      const alphaOverride =
        slash === null
          ? null
          : slash[2] === '%'
            ? parseFloat(slash[1] ?? '0') / 100
            : parseFloat(slash[1] ?? '1');
      canvasContext.clearRect(0, 0, 1, 1);
      canvasContext.fillStyle = '#000';
      canvasContext.fillStyle = key;
      canvasContext.fillRect(0, 0, 1, 1);
      const data = canvasContext.getImageData(0, 0, 1, 1).data;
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

  const backgroundCache = new Map<Element, { rgb: RGB; gradient: boolean }>();
  const backgroundOf = (element: Element | null): { rgb: RGB; gradient: boolean } => {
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
    let rgb: RGB = [255, 255, 255];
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

  const rectOf = (element: Element): Rect => {
    const box = element.getBoundingClientRect();
    return { l: box.left, t: box.top, r: box.right, b: box.bottom };
  };
  /** The element's scrollport: the viewport intersected with its clipping ancestors' content boxes. */
  const clipToScrollport = (element: Element): Rect => {
    const rect: Rect = { ...viewport };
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
          (node as HTMLElement).offsetWidth -
            node.clientWidth -
            Math.round(borderLeft + borderRight),
        );
        const scrollbarY = Math.max(
          0,
          (node as HTMLElement).offsetHeight -
            node.clientHeight -
            Math.round(borderTop + borderBottom),
        );
        const content: Rect = {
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
  const clipToAncestors = (element: Element, base: Rect): Rect => {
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
  const chromeScrollClear = (hit: Element, target: Element, line: Rect): boolean => {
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

  return {
    input,
    doc,
    viewW,
    viewH,
    viewport,
    stage,
    issues,
    suppressed,
    contrastSkipped: 0,
    iframeBoards: 0,
    round,
    toIssueRect,
    toRect,
    clipText,
    selectorOf,
    push,
    checkShowing,
    rendered,
    skipTextParent,
    resetScroll,
    noteElementsOf,
    parseColor,
    backgroundOf,
    cumulativeOpacity,
    intersect,
    rectOf,
    clipToScrollport,
    clipToAncestors,
    isEmptyRect,
    isTransparentOverlay,
    chromeScrollClear,
  };
}
