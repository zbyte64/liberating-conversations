import type { ActiveRoomRule } from '@libcon/engine';

export const WITHHELD_PLACEHOLDER = 'Withheld for the group';

/** One row of the frame step's "How we work" section (ADR 0063 §4). */
export interface FrameRuleRow {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly meta: string;
}

/** The rules in force as the frame's "How we work" rows. */
export function frameRuleRows(rules: readonly ActiveRoomRule[]): FrameRuleRow[] {
  return rules.map((rule) => {
    const parts: string[] = [rule.kind];
    if (rule.by !== undefined) parts.push(`agreed by ${rule.by}`);
    if (rule.review !== undefined) parts.push(`review ${rule.review}`);
    return { id: rule.id, kind: rule.kind, text: rule.text, meta: parts.join('; ') };
  });
}

/** The localStorage key remembering that this person saw "Our agreements" this session. */
export function agreementsSeenKey(roomId: string, peerId: string): string {
  return `libcon.agreementsSeen.${roomId}.${peerId}`;
}

/** Whether the card starts open: once per session per person, then folded but reopenable. */
export function agreementsStartsOpen(seenAlready: boolean): boolean {
  return !seenAlready;
}

/** Whether the first step of a running structure shows the "Our agreements" prompt card. */
export function agreementsCardShown(view: {
  readonly stepIndex: number;
  readonly round: number;
  readonly roomRules: readonly ActiveRoomRule[];
  readonly summary: unknown;
  readonly stopped: boolean;
}): boolean {
  return (
    !view.stopped &&
    view.summary === null &&
    view.stepIndex === 0 &&
    view.round === 1 &&
    view.roomRules.length > 0
  );
}
