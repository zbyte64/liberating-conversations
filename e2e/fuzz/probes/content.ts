import type { ProbeContext } from './context';

/** Check 6: no raw/placeholder text, repeated note ids, or an empty step board. */
export function checkContentSanity(ctx: ProbeContext, noteElements: readonly HTMLElement[]): void {
  const ignoreTokens = ctx.input.ignoreText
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
  const contentRoots = [ctx.stage];
  const seenContent = new Set<string>();
  for (const root of contentRoots) {
    const walker = ctx.doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      if (raw.trim() === '') continue;
      const element = node.parentElement;
      if (!element || ctx.skipTextParent(element)) continue;
      if (!ctx.checkShowing(element)) continue;
      const clean = scrub(raw);
      if (clean.trim() === '') continue;
      const range = ctx.doc.createRange();
      range.selectNodeContents(node);
      const firstRect = [...range.getClientRects()].find(
        (rect) => rect.width >= 1 && rect.height >= 1,
      );
      const rects = firstRect ? [ctx.toIssueRect(firstRect)] : [];
      for (const match of clean.matchAll(rawSlotPattern)) {
        const token = match[0];
        const key = `${ctx.selectorOf(element)}\u0000${token}\u0000${ctx.clipText(raw, 40)}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        ctx.push('content-sanity', element, raw, rects, `raw template token ${token} is visible`);
      }
      for (const match of clean.matchAll(badWordPattern)) {
        const token = match[0];
        const key = `${ctx.selectorOf(element)}\u0000${token}\u0000${ctx.clipText(raw, 40)}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        ctx.push('content-sanity', element, raw, rects, `visible placeholder text “${token}”`);
      }
    }
  }
  for (const field of ctx.doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!ctx.rendered(field) || field.value !== '') continue;
    const placeholder = scrub(field.getAttribute('placeholder') ?? '');
    for (const pattern of [rawSlotPattern, badWordPattern]) {
      for (const match of placeholder.matchAll(pattern)) {
        const token = match[0];
        const key = `${ctx.selectorOf(field)}\u0000placeholder\u0000${token}`;
        if (seenContent.has(key)) continue;
        seenContent.add(key);
        ctx.push(
          'content-sanity',
          field,
          `placeholder: ${placeholder}`,
          [ctx.toIssueRect(field.getBoundingClientRect())],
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
    ctx.push(
      'content-sanity',
      list[1] as HTMLElement,
      list.map((face) => ctx.clipText(face.innerText ?? '', 40)).join(' | '),
      list.map((face) => ctx.toIssueRect(face.getBoundingClientRect())),
      `note ${id} is rendered ${list.length} times on the page (first ${ctx.selectorOf(first)})`,
    );
  }

  // A step's board is not empty beyond the prompt card.
  if (ctx.input.step) {
    const board =
      ctx.doc.querySelector<HTMLElement>('.prompt-poster-board') ??
      ctx.doc.querySelector<HTMLElement>('main.stage-board');
    let hasContent = false;
    if (board) {
      const walker = ctx.doc.createTreeWalker(board, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue;
        const element = node.parentElement;
        if (!element || ctx.skipTextParent(element)) continue;
        if (element.closest('[data-testid="prompt-card"], [data-testid="prompt-head"]') !== null) {
          continue;
        }
        if (!ctx.checkShowing(element)) continue;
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
            ctx.rendered(element) &&
            element.closest('[data-testid="prompt-card"], [data-testid="prompt-head"]') === null,
        );
      }
    }
    if (!hasContent) {
      ctx.push(
        'content-sanity',
        board,
        '',
        board ? [ctx.toIssueRect(board.getBoundingClientRect())] : [],
        'the step board has no visible content or control beyond the prompt card',
      );
    }
  }

  ctx.iframeBoards = [...ctx.doc.querySelectorAll<HTMLIFrameElement>('iframe[srcdoc]')].filter(
    ctx.rendered,
  ).length;
}
