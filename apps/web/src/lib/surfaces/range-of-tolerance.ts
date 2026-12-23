/**
 * The range-of-tolerance figure shown with a consent `choice` step (ADR 0054). A preference is a
 * small region inside a person's larger tolerance; several people's tolerance regions overlap,
 * and the overlap is where the group can agree. It is a functional diagram, drawn in tokens
 * (`currentColor` and the field/sheet neutrals), never an illustration.
 */
export const RANGE_OF_TOLERANCE_SUMMARY = 'What can I live with?';

export const RANGE_OF_TOLERANCE_TEXT =
  "What I'd choose sits inside “What I can live with”. Several people's tolerance regions overlap; where they overlap is “Where we can agree”. Object only when a proposal would harm the aim.";

export const RANGE_OF_TOLERANCE_ARIA_LABEL =
  "Range of tolerance: three people's tolerance regions overlap; each person's preference sits inside their tolerance, and the overlap is marked “Where we can agree”.";

export const RANGE_OF_TOLERANCE_LABELS = {
  preference: "What I'd choose",
  tolerance: 'What I can live with',
  agreement: 'Where we can agree',
} as const;

/** The figure belongs only to steps with a consent `choice`. */
export function rangeOfToleranceFor(choice: { readonly consent?: boolean }): boolean {
  return choice.consent === true;
}

/** The disclosure the component renders: summary, text and accessible name. */
export interface RangeOfToleranceView {
  readonly summary: string;
  readonly text: string;
  readonly ariaLabel: string;
}

export const RANGE_OF_TOLERANCE_VIEW: RangeOfToleranceView = {
  summary: RANGE_OF_TOLERANCE_SUMMARY,
  text: RANGE_OF_TOLERANCE_TEXT,
  ariaLabel: RANGE_OF_TOLERANCE_ARIA_LABEL,
};
