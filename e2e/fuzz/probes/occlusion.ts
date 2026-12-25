import type { ProbeContext } from './context';
import type { Rect } from './types';

/** Check 1: every visible line of text in the stage must be hit-testable at sample points. */
export function checkOcclusion(ctx: ProbeContext, dialogOpen: boolean): void {
  if (dialogOpen) return;
  const occlusionRoots = [
    ctx.doc.querySelector<HTMLElement>('main.stage-board'),
    ctx.doc.querySelector<HTMLElement>('section.stage-composer'),
    ctx.doc.querySelector<HTMLElement>('.stage-controls'),
  ].filter((root): root is HTMLElement => root !== null);
  const seenElements = new Set<Element>();
  for (const root of occlusionRoots) {
    if (!ctx.rendered(root)) continue;
    const walker = ctx.doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      if (raw.trim() === '') continue;
      const element = node.parentElement;
      if (!element || ctx.skipTextParent(element)) continue;
      if (element.closest('.stage-toast') !== null) continue;
      if (seenElements.has(element)) continue;
      if (!ctx.checkShowing(element)) continue;
      const rects = (() => {
        const range = ctx.doc.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()];
      })();
      let failed = false;
      for (const rawRect of rects) {
        if (rawRect.width < 1 || rawRect.height < 3) continue;
        const base: Rect = {
          l: rawRect.left,
          t: rawRect.top,
          r: rawRect.right,
          b: rawRect.bottom,
        };
        const visible = ctx.clipToAncestors(element, base);
        if (ctx.isEmptyRect(visible) || visible.r - visible.l < 2 || visible.b - visible.t < 2) {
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
          if (x < 0 || y < 0 || x > ctx.viewW || y > ctx.viewH) continue;
          const hit = ctx.doc.elementFromPoint(x, y);
          if (!hit) continue;
          if (hit.closest('.stage-toast') !== null) continue;
          if (hit === element || element.contains(hit) || hit.contains(element)) continue;
          if (ctx.isTransparentOverlay(hit, element, x, y)) continue;
          if (ctx.chromeScrollClear(hit, element, base)) continue;
          ctx.push(
            'occlusion',
            element,
            raw,
            [ctx.toRect(visible)],
            `text line covered by ${ctx.selectorOf(hit)} at (${Math.round(x)}, ${Math.round(y)})`,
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
