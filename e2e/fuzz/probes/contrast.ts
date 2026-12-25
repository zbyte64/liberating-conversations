import { clampAlpha, contrastBetween, contrastThreshold, over } from './color';
import type { ProbeContext } from './context';

/** Check 3: effective foreground over composited backgrounds meets the WCAG threshold. */
export function checkContrast(ctx: ProbeContext): void {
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
    const background = ctx.backgroundOf(element);
    if (background.gradient) {
      ctx.contrastSkipped += 1;
      return;
    }
    const fg = ctx.parseColor(colorCss);
    const alpha = clampAlpha(fg[3] * opacity);
    if (alpha <= 0.001) return;
    const composite = over([fg[0], fg[1], fg[2], alpha], background.rgb);
    const ratio = contrastBetween(composite, background.rgb);
    const threshold = contrastThreshold(fontSize, fontWeight);
    if (ratio + 0.01 < threshold) {
      const key = `${ctx.selectorOf(element)}\u0000${ctx.clipText(text, 40)}\u0000${Math.round(ratio * 10)}`;
      if (seenContrast.has(key)) return;
      seenContrast.add(key);
      ctx.push(
        'contrast',
        element,
        text,
        rect ? [ctx.toIssueRect(rect)] : [],
        `contrast ${ratio.toFixed(2)}:1 < ${threshold}:1 (${colorCss} at opacity ${opacity.toFixed(2)} over rgb(${background.rgb.map((channel) => Math.round(channel)).join(', ')}); ${Math.round(fontSize)}px weight ${fontWeight})`,
      );
    }
  };
  const contrastRoots = [ctx.stage, ...ctx.doc.querySelectorAll<HTMLElement>('.stage-overlay')];
  const seenContrastRoots = new Set<Element>();
  for (const root of contrastRoots) {
    if (seenContrastRoots.has(root)) continue;
    seenContrastRoots.add(root);
    const walker = ctx.doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      if (raw.trim() === '') continue;
      const element = node.parentElement;
      if (!element || ctx.skipTextParent(element)) continue;
      if (!ctx.checkShowing(element)) continue;
      if (
        element.closest(
          'button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"], [inert], fieldset:disabled',
        ) !== null
      ) {
        continue;
      }
      const range = ctx.doc.createRange();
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
        ctx.cumulativeOpacity(element),
        clientRects[0] ?? null,
      );
    }
  }
  for (const field of ctx.doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!ctx.rendered(field)) continue;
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
      ctx.cumulativeOpacity(field),
      field.getBoundingClientRect(),
    );
  }
}
