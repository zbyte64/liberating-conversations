import type { ProbeContext } from './context';

/** Check 7: composer fields hold no text at the start of a step. */
export function checkStaleDrafts(ctx: ProbeContext): void {
  if (!ctx.input.staleDrafts) return;
  const composerFields = [
    ...ctx.doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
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
    if (!ctx.rendered(field)) continue;
    if (field.disabled || field.readOnly) continue;
    if (field.closest('[inert], fieldset:disabled') !== null) continue;
    if (field.hasAttribute('data-note-edit') || field.matches('.note-edit-field')) continue;
    if (field.tagName.toLowerCase() === 'input') {
      const type = (field.getAttribute('type') ?? 'text').toLowerCase();
      if (!['', 'text', 'search', 'email', 'url', 'tel'].includes(type)) continue;
    }
    const value = field.value ?? '';
    if (value.trim() === '') continue;
    ctx.push(
      'stale-draft',
      field,
      value,
      [ctx.toIssueRect(field.getBoundingClientRect())],
      `composer field still holds “${ctx.clipText(value, 80)}” at the start of the state`,
    );
  }
}
