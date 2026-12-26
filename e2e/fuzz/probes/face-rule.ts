import { INTERACTIVE_SELECTOR, labelOf, type ProbeContext } from './context';

/** Check 5: no interactive element sits inside a note face except the per-note icon set. */
export function checkFaceRule(ctx: ProbeContext, noteElements: readonly HTMLElement[]): void {
  // The per-note icons and what they open in place: the palette's colour popover (`.ink-pop`)
  // and the per-note emoji picker's grid belong to their per-note icon, not to the step. A
  // one-answer note written on its face (`OwnAnswerFace`) has its editor as the face's own text
  // (`textarea.note-text[data-participate]`): the same box as the text, not a widget on the face.
  // Every other editable card's face text is its edit button (`.note-body`, `FaceText`), which
  // turns into the edit field on the card (`.note-edit-tools`, `[data-note-edit]`), and its ×
  // is the tear glyph (`.note-tear`, `NoteTear`): none of them is a boxed step widget.
  const perNoteIcon =
    '[data-note-icon], .ink-pop, .note-body, .note-more, .note-reply, .note-dot, .note-tear, .note-colour, .ink-trigger, .note-edit-tools, .note-edit-controls, .note-edit-field, .note-edit-tools .emoji-pop, .emoji-picker:has(> .emoji-trigger[data-note-icon]) > .emoji-pop, [data-testid="note-edit"], [data-testid="reply-input"], [data-testid="reply-save"], .spec-tear, .spec-edit, [data-testid="edit-spec-input"], [data-testid="edit-spec-save"], .station-tear, .station-slip-tear, .station-text-own, .station-topic-own, .spec-text-own, [data-note-edit], textarea.note-text[data-participate]';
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
        `interactive ${ctx.selectorOf(control)} sits inside note face ${ctx.selectorOf(face)}; step widgets belong in the strip under the face`,
      );
    }
  }
}
