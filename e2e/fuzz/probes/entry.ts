import { createContext } from './context';
import { checkContainment } from './containment';
import { checkContentSanity } from './content';
import { checkContrast } from './contrast';
import { checkFaceRule } from './face-rule';
import { checkOcclusion } from './occlusion';
import { checkPrivacy } from './privacy';
import { checkStaleDrafts } from './stale-drafts';
import { checkTargetsAndAffordance } from './targets';
import { PROBE_GLOBAL, type VisualProbeInput, type VisualProbeResult } from './types';

/**
 * The fuzzer's visual invariants, run once per settled state and page. Bundled into a single
 * script by `bundle.ts` and called through the `PROBE_GLOBAL` function it installs.
 */
export function visualProbe(input: VisualProbeInput): VisualProbeResult {
  const ctx = createContext(input);
  ctx.resetScroll();

  // A sheet, timer popover or picker open over the page is intentional modal chrome.
  const dialogOpen = [...ctx.doc.querySelectorAll('[role="dialog"]')].some(ctx.rendered);

  checkOcclusion(ctx, dialogOpen);

  const noteSelector = '.sticky-note, .note-face';
  const noteElements = ctx.noteElementsOf(noteSelector);
  checkContainment(ctx, noteSelector, noteElements);
  checkContrast(ctx);
  checkTargetsAndAffordance(ctx);
  checkFaceRule(ctx, noteElements);
  checkContentSanity(ctx, noteElements);
  checkStaleDrafts(ctx);
  checkPrivacy(ctx);

  for (const [check, omitted] of ctx.suppressed) {
    if (omitted > 0) {
      ctx.issues.push({
        check,
        selector: 'document',
        text: '',
        rects: [],
        detail: `${omitted} more ${check} issue(s) not listed`,
      });
    }
  }

  return {
    issues: ctx.issues,
    iframeBoards: ctx.iframeBoards,
    contrastSkipped: ctx.contrastSkipped,
  };
}

(globalThis as unknown as Record<string, unknown>)[PROBE_GLOBAL] = visualProbe;
