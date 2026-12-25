import { channelDiff, over } from './color';
import { INTERACTIVE_SELECTOR, labelOf, type ProbeContext } from './context';
import { spacingConflict } from './geometry';

/** Check 4: visible enabled targets meet the 24px floor (44px for phone board buttons) and buttons show a boundary. */
export function checkTargetsAndAffordance(ctx: ProbeContext): void {
  const isEnabled = (element: Element): boolean => {
    const field = element as HTMLButtonElement & { disabled?: boolean };
    if (field.disabled === true) return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;
    if (element.closest('[inert], fieldset:disabled') !== null) return false;
    return true;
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
  for (const element of ctx.doc.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)) {
    if (element.matches('input[type="hidden"]')) continue;
    if (!ctx.rendered(element)) continue;
    if (!isEnabled(element)) continue;
    if (element.closest('.stage-toast') !== null) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    targetList.push({ element, rect });
  }
  for (const { element, rect } of targetList) {
    if (rect.width >= 23.5 && rect.height >= 23.5) continue;
    if (isInlineProse(element, rect)) continue;
    let blockedBy: Element | null = null;
    for (const other of targetList) {
      if (other.element === element) continue;
      if (spacingConflict(rect, other.rect)) {
        blockedBy = other.element;
        break;
      }
    }
    if (blockedBy !== null) {
      ctx.push(
        'targets',
        element,
        labelOf(element),
        [ctx.toIssueRect(rect)],
        `target ${Math.round(rect.width)}×${Math.round(rect.height)}px is below 24×24 and fails the 24px spacing exception (too close to ${ctx.selectorOf(blockedBy)})`,
      );
    }
  }
  if (ctx.input.phone && ctx.input.step) {
    for (const element of ctx.doc.querySelectorAll<HTMLElement>(
      'main.stage-board .btn, section.stage-composer .btn',
    )) {
      if (!ctx.rendered(element) || !isEnabled(element)) continue;
      // The summary's export tools are not a step's board actions (the phone 44px rule is for
      // in-board step actions).
      if (element.closest('[data-testid="summary-screen"]') !== null) continue;
      const rect = element.getBoundingClientRect();
      if (rect.height < 43.5) {
        ctx.push(
          'targets',
          element,
          labelOf(element),
          [ctx.toIssueRect(rect)],
          `phone .btn is ${Math.round(rect.height)}px tall (<44px)`,
        );
      }
    }
  }

  const boundaryOf = (element: Element): { visible: boolean; detail: string } => {
    const style = getComputedStyle(element);
    const parent = element.parentElement;
    const behind = ctx.backgroundOf(parent);
    if (behind.gradient) return { visible: true, detail: 'over gradient' };
    const fill = ctx.parseColor(style.backgroundColor);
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
      const parsed = ctx.parseColor(color);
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
  for (const element of ctx.doc.querySelectorAll<HTMLElement>('.btn')) {
    if (!ctx.rendered(element) || !isEnabled(element)) continue;
    if (element.closest('.stage-toast') !== null) continue;
    if (element.matches(affordanceExempt) || element.closest(affordanceExempt) !== null) continue;
    const boundary = boundaryOf(element);
    if (boundary.visible) continue;
    if (groupedBoundary(element)) continue;
    ctx.push(
      'affordance',
      element,
      labelOf(element),
      [ctx.toIssueRect(element.getBoundingClientRect())],
      `control has no visible boundary: ${boundary.detail}`,
    );
  }
}
