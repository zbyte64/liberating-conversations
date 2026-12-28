import { boxesOverlapByMoreThan, subtractSpan, totalSpanLength } from './geometry';
import type { ProbeContext } from './context';
import type { Rect } from './types';

/** Check 2: notes stay legible inside their scrollports and containers do not overflow sideways. */
export function checkContainment(
  ctx: ProbeContext,
  noteSelector: string,
  noteElements: readonly HTMLElement[],
): void {
  const stickyChrome = (): { element: Element; rect: Rect; topBar: boolean }[] => {
    const out: { element: Element; rect: Rect; topBar: boolean }[] = [];
    for (const element of ctx.doc.querySelectorAll<HTMLElement>(
      '.stage-top, .stage-dock, .stage-controls, .stage-board :is(.board-composer, .spec-composer)',
    )) {
      if (!ctx.rendered(element)) continue;
      if (element.closest('.stage-toast, .stage-overlay') !== null) continue;
      const style = getComputedStyle(element);
      const sticky = style.position === 'sticky' || style.position === 'fixed';
      const docked = element.matches(
        '.stage-board :is(.board-composer, .spec-composer)[data-docked], .stage-board :is(.board-composer, .spec-composer)[data-surface-dock]',
      );
      if (!sticky && !docked) continue;
      const rect = ctx.rectOf(element);
      if (rect.b - rect.t < 1) continue;
      out.push({
        element,
        rect,
        topBar: rect.t <= ctx.viewH * 0.35 && rect.r - rect.l >= ctx.viewW * 0.4,
      });
    }
    return out;
  };
  const rootStyle = getComputedStyle(ctx.doc.documentElement);
  const rootFont = parseFloat(rootStyle.fontSize) || 16;
  const resolvePx = (value: string): number => {
    const trimmed = value.trim();
    if (trimmed.endsWith('rem')) return parseFloat(trimmed) * rootFont;
    if (trimmed.endsWith('px')) return parseFloat(trimmed);
    return parseFloat(trimmed) || 0;
  };
  const columnMode =
    ctx.doc.querySelector('.stage[data-column]') !== null ||
    noteElements.some((element) => element.closest('[data-column]') !== null);
  const noteMinH =
    resolvePx(rootStyle.getPropertyValue(columnMode ? '--note-col-min-h' : '--note-min-h')) || 124;

  /** A note's visible height inside its clipping ancestors, minus floating chrome over it. */
  const noteVisibility = (
    note: HTMLElement,
    rect: Rect,
    clipped: Rect,
  ): { visibleHeight: number; chrome: { element: Element; rect: Rect; topBar: boolean }[] } => {
    let intervals: [number, number][] = ctx.isEmptyRect(clipped) ? [] : [[clipped.t, clipped.b]];
    const chrome = stickyChrome().filter(
      (entry) =>
        entry.element !== note &&
        !entry.element.contains(note) &&
        entry.rect.r > Math.max(rect.l, clipped.l) &&
        entry.rect.l < Math.min(rect.r, clipped.r),
    );
    for (const entry of chrome) {
      intervals = subtractSpan(intervals, [entry.rect.t, entry.rect.b]);
    }
    const visibleHeight = totalSpanLength(intervals);
    return { visibleHeight, chrome };
  };

  for (const note of noteElements) {
    // Scroll the note into view when it is either clipped by its ancestors or covered by
    // floating chrome: a note hidden under the docked composer can be scrolled clear.
    const cardBox = ctx.rectOf(note);
    const cardHeight = cardBox.b - cardBox.t;
    const currentClipped = ctx.clipToAncestors(note, cardBox);
    const currentFraction =
      cardHeight <= 0
        ? 0
        : noteVisibility(note, cardBox, currentClipped).visibleHeight / cardHeight;
    if (currentFraction < 0.99) {
      note.scrollIntoView({ block: 'center', inline: 'center' });
    }
    const rect = ctx.rectOf(note);
    const height = rect.b - rect.t;
    if (height <= 0) {
      ctx.push(
        'containment',
        note,
        note.innerText ?? note.textContent ?? '',
        [ctx.toRect(rect)],
        'note has zero visible height after scrollIntoView',
      );
      continue;
    }
    const clipped = ctx.clipToAncestors(note, rect);
    const { visibleHeight, chrome } = noteVisibility(note, rect, clipped);
    // A note taller than its scrollport cannot show itself at once; it is fully legible when
    // the scrollport's unobstructed part is filled (the docked composer covers the same band
    // whichever part of a tall note scrolls under it). Measure against the smaller of the
    // note and that part.
    const scrollport = ctx.clipToScrollport(note);
    let portIntervals: [number, number][] = [[scrollport.t, scrollport.b]];
    for (const entry of chrome) {
      portIntervals = subtractSpan(portIntervals, [entry.rect.t, entry.rect.b]);
    }
    const visibleSpan = Math.max(1, Math.min(height, totalSpanLength(portIntervals)));
    const fraction = visibleHeight / visibleSpan;
    const text = note.innerText ?? note.textContent ?? '';
    const topBar = chrome.find(
      (entry) => entry.topBar && entry.rect.b > rect.t + 1 && entry.rect.t < rect.b - 1,
    );
    if (fraction < 0.8) {
      ctx.push(
        'containment',
        note,
        text,
        [ctx.toRect(rect), ctx.toRect(clipped)],
        `note shows ${Math.round(fraction * 100)}% of its visible scrollport after scrollIntoView (${Math.round(visibleHeight)}/${Math.round(visibleSpan)}px; note ${Math.round(height)}px; clipped ${Math.round(clipped.b - clipped.t)}px${chrome.length > 0 ? `, sticky chrome ${chrome.map((entry) => ctx.selectorOf(entry.element)).join(', ')}` : ''})`,
      );
    } else if (topBar) {
      ctx.push(
        'containment',
        note,
        text,
        [ctx.toRect(rect), ctx.toRect(topBar.rect)],
        `content scrolled into view sits under the sticky top bar ${ctx.selectorOf(topBar.element)}`,
      );
    }
  }
  ctx.resetScroll();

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
  for (const region of ctx.doc.querySelectorAll<HTMLElement>(regionSelector)) {
    if (!ctx.rendered(region)) continue;
    if (region.closest('.stage-toast, .stage-overlay') !== null) continue;
    if (region.querySelector(noteSelector) === null) continue;
    if (region.clientHeight < noteMinH - 0.5) {
      const firstNote = region.querySelector(noteSelector);
      ctx.push(
        'containment',
        region,
        (firstNote as HTMLElement | null)?.innerText ?? region.innerText ?? '',
        [ctx.toIssueRect(region.getBoundingClientRect())],
        `region holding notes is ${region.clientHeight}px tall (< one note ${Math.round(noteMinH)}px)`,
      );
    }
  }

  const scrolling = ctx.doc.scrollingElement as HTMLElement | null;
  if (scrolling && scrolling.scrollWidth > ctx.viewW + 1) {
    ctx.push(
      'containment',
      ctx.doc.documentElement,
      '',
      [{ x: 0, y: 0, width: ctx.viewW, height: ctx.viewH }],
      `document scrolls horizontally: scrollWidth ${scrolling.scrollWidth} > viewport ${ctx.viewW}`,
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
  const overflowing = [...ctx.doc.querySelectorAll<HTMLElement>(overflowSelector)].filter(
    (element) =>
      ctx.rendered(element) &&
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
      if (!ctx.rendered(child)) continue;
      const childBox = child.getBoundingClientRect();
      if (childBox.right > widestRight + 1) {
        widestRight = childBox.right;
        widest = child;
      }
    }
    ctx.push(
      'containment',
      element,
      element.innerText ?? '',
      [ctx.toIssueRect(box)],
      `container scrolls horizontally: scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth}${widest ? ` (widest child ${ctx.selectorOf(widest)})` : ''}`,
    );
  }

  // The phone docks the chosen note composer with `position: sticky; bottom: 0` inside the board
  // scroller ([data-surface-dock]) when its foot is below the fold, and paints its band
  // ([data-docked]) when the content before it runs under the stuck bar. At most one note
  // composer carries the marker; a stuck one without its band must not sit over a note, and a
  // docked one must be sticky, visible, inside the viewport, at the board's bottom edge and
  // uncovered.
  if (ctx.stage.matches('.stage')) {
    const board = ctx.doc.querySelector<HTMLElement>('main.stage-board');
    const dockedNotes = [
      ...ctx.doc.querySelectorAll<HTMLElement>('.board-composer.note-composer[data-surface-dock]'),
    ];
    const tolerance = 4;
    if (dockedNotes.length > 1) {
      ctx.push(
        'containment',
        ctx.stage,
        '',
        [ctx.toIssueRect(ctx.stage.getBoundingClientRect())],
        `docked composer: ${dockedNotes.length} note composers marked [data-surface-dock], expected at most one`,
      );
    }
    for (const docked of dockedNotes) {
      const style = getComputedStyle(docked);
      if (style.position !== 'sticky') {
        ctx.push(
          'containment',
          docked,
          docked.innerText ?? '',
          [ctx.toIssueRect(docked.getBoundingClientRect())],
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
        const under = atBoardEdge
          ? noteElements.find((note) => {
              const noteRect = note.getBoundingClientRect();
              return (
                noteRect.bottom > composerRect.top + 1 &&
                noteRect.top < composerRect.bottom - 1 &&
                noteRect.right > composerRect.left + 1 &&
                noteRect.left < composerRect.right - 1
              );
            })
          : undefined;
        if (under !== undefined) {
          ctx.push(
            'containment',
            docked,
            docked.innerText ?? '',
            [ctx.toIssueRect(composerRect), ctx.toIssueRect(under.getBoundingClientRect())],
            `docked composer: [data-surface-dock] sits over ${ctx.selectorOf(under)} at the board's bottom edge but its band is not painted (data-docked missing)`,
          );
        }
        continue;
      }
      let reason = '';
      if (!ctx.checkShowing(docked) || composerRect.width < 2 || composerRect.height < 2) {
        reason = '[data-surface-dock] is not rendered';
      } else if (
        composerRect.top < -tolerance ||
        composerRect.left < -tolerance ||
        composerRect.right > ctx.viewW + tolerance ||
        composerRect.bottom > ctx.viewH + tolerance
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
        const toast = ctx.doc.querySelector<HTMLElement>('.stage-toast');
        for (const pill of toast?.querySelectorAll<HTMLElement>('p') ?? []) {
          if (!ctx.rendered(pill)) continue;
          const pillRect = pill.getBoundingClientRect();
          if (boxesOverlapByMoreThan(pillRect, composerRect)) {
            reason = `[data-surface-dock] is covered by ${ctx.selectorOf(pill)}`;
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
              if (x < 0 || y < 0 || x > ctx.viewW || y > ctx.viewH) {
                reason = '[data-surface-dock] is outside the viewport';
                break;
              }
              const hit = ctx.doc.elementFromPoint(x, y);
              if (!hit) {
                reason = '[data-surface-dock] is not hit-testable';
                break;
              }
              if (
                hit === docked ||
                docked.contains(hit) ||
                hit.contains(docked) ||
                hit.closest('.stage-overlay') !== null ||
                ctx.isTransparentOverlay(hit, docked, x, y)
              ) {
                continue;
              }
              reason = `[data-surface-dock] is covered by ${ctx.selectorOf(hit)} at (${Math.round(x)}, ${Math.round(y)})`;
              break;
            }
            if (reason !== '') break;
          }
        }
      }
      if (reason !== '') {
        ctx.push(
          'containment',
          docked,
          docked.innerText ?? '',
          [ctx.toIssueRect(composerRect), ...(boardRect ? [ctx.toIssueRect(boardRect)] : [])],
          `docked composer: ${reason}`,
        );
      }
    }
  }
}
