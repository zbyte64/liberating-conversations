/**
 * Who follows a proposal or decision up (ADR 0079): one line of the room's own words, or the
 * explicit open answer `none yet`.
 */

/** The stored open answer: nobody carries this yet, and the record says so. */
export const FOLLOW_UP_NONE_YET = 'none yet';

/** The longest driver line: the situation a proposal and its decision answer (ADR 0049). */
export const DRIVER_MAX = 280;

/** The longest follow-up line. */
export const FOLLOW_UP_MAX = 120;

/** The refusal for a card or clear that would leave a `required` follow-up blank. */
export const FOLLOW_UP_REQUIRED_DETAIL = `write who follows this up, or ${FOLLOW_UP_NONE_YET}`;

/** A follow-up line as stored, or why it can't be: trimmed, one line, `none yet` normalised. */
export function readFollowUp(
  raw: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly detail: string } {
  const value = raw.trim();
  if (value.length < 1 || value.length > FOLLOW_UP_MAX) {
    return { ok: false, detail: `a follow-up is 1 to ${FOLLOW_UP_MAX} characters` };
  }
  if (/[\r\n]/.test(value)) return { ok: false, detail: 'a follow-up is one line' };
  if (value.toLowerCase() === FOLLOW_UP_NONE_YET) return { ok: true, value: FOLLOW_UP_NONE_YET };
  return { ok: true, value };
}

/**
 * A follow-up as a reader sees it. One set on the board after the decision says by whom: the
 * people who agreed to the decision did not agree to that name.
 */
export function followUpText(followUp: string, setBy?: string): string {
  return setBy === undefined || followUp === FOLLOW_UP_NONE_YET
    ? followUp
    : `${followUp} (set later by ${setBy})`;
}
