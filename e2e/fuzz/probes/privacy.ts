import type { ProbeContext } from './context';

/** Check 8: an "Only you" step never shows a "Shared with" audience cue. */
export function checkPrivacy(ctx: ProbeContext): void {
  const pictograms = [
    ...ctx.doc.querySelectorAll<HTMLElement>(
      '.pictogram-strip[aria-label="What this step asks"] .pictogram',
    ),
  ];
  const onlyYouPictogram = pictograms.some((pictogram) => {
    const label = pictogram.getAttribute('aria-label') ?? '';
    const caption = pictogram.querySelector('.pictogram-label')?.textContent ?? '';
    return label.trim().startsWith('Only you') || caption.trim().startsWith('Only you');
  });
  if (!onlyYouPictogram) return;
  for (const cue of ctx.doc.querySelectorAll<HTMLElement>('.audience-tag')) {
    if (!ctx.rendered(cue)) continue;
    const text = (cue.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text.startsWith('Shared with')) continue;
    ctx.push(
      'privacy',
      cue,
      text,
      [ctx.toIssueRect(cue.getBoundingClientRect())],
      `the step's pictograms include “Only you”, but an audience cue reads “${text}”`,
    );
  }
}
