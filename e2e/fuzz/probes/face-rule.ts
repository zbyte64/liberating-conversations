import { INTERACTIVE_SELECTOR, labelOf, type ProbeContext } from './context';

/**
 * Check 5 (DESIGN.md The Face Rule): inside a note face, an interactive element is either one
 * of the per-note icons or sits in the card's answer row (`.note-strip`, the face's own child);
 * and no answer row hangs outside a face.
 */
export function checkFaceRule(ctx: ProbeContext, noteElements: readonly HTMLElement[]): void {
  // The per-note icons and what they open in place: the palette's colour popover (`.ink-pop`),
  // the reactions trigger's four choices (`.react-pop`) and the per-note emoji picker's grid
  // belong to their per-note icon, not to the step. A one-answer note written on its face
  // (`OwnAnswerFace`) has its editor as the face's own text (`textarea.note-text[data-participate]`):
  // the same box as the text, not a widget on the face.
  // Every other editable card's face text is its edit button (`.note-body`, `FaceText`), which
  // turns into the edit field on the card (`.note-edit-tools`, `[data-note-edit]`), and its ×
  // is the corner tear glyph (`.note-tear`, `NoteTear`). What the step asks of the card is in
  // its answer row (`.note-strip`).
  const perNoteIcon =
    '[data-note-icon], .ink-pop, .note-body, .note-more, .note-reply, .note-dot, .note-tear, .face-tear, .note-colour, .ink-trigger, .note-edit-tools, .note-edit-controls, .note-edit-field, .note-edit-tools .emoji-pop, .emoji-picker:has(> .emoji-trigger[data-note-icon]) > .emoji-pop, .react-menu:has(> .note-react[data-note-icon]) > .react-pop, [data-testid="note-edit"], [data-testid="reply-input"], [data-testid="reply-save"], .spec-edit, [data-testid="edit-spec-input"], [data-testid="edit-spec-save"], .station-text-own, .station-topic-own, .spec-text-own, [data-note-edit], textarea.note-text[data-participate], .note-strip';
  for (const face of noteElements) {
    for (const control of face.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)) {
      if (!ctx.rendered(control)) continue;
      if (control.matches(perNoteIcon) || control.closest(perNoteIcon) !== null) continue;
      ctx.push(
        'face-rule',
        control,
        labelOf(control),
        [
          ctx.toIssueRect(control.getBoundingClientRect()),
          ctx.toIssueRect(face.getBoundingClientRect()),
        ],
        `interactive ${ctx.selectorOf(control)} sits loose on note face ${ctx.selectorOf(face)}; step widgets belong in the card's answer row (.note-strip)`,
      );
    }
  }
  for (const strip of document.querySelectorAll<HTMLElement>('.note-strip')) {
    if (strip.childElementCount === 0 || !ctx.rendered(strip)) continue;
    if (noteElements.some((face) => face.contains(strip))) continue;
    ctx.push(
      'face-rule',
      strip,
      labelOf(strip),
      [ctx.toIssueRect(strip.getBoundingClientRect())],
      `answer row ${ctx.selectorOf(strip)} hangs outside its card; it belongs inside the face`,
    );
  }
}
