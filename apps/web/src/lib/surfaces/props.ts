import type { FlowView } from '@libcon/agent-peer';
import type { BoardCard } from '#lib/surfaces/board';

/**
 * What every structure surface receives (Phase 7).
 *
 * One shape for all of them, so the dispatcher (`surfaces/index.ts`) can render whichever
 * component a step declared without a per-component prop list. A surface reads `view` for its
 * data and sends the gestures a person makes through the room's `RoomActions` context.
 */
export interface SurfaceProps {
  readonly view: FlowView;
  /** The countdown to render now, measured by the page between flow events. */
  readonly timeLeft: string;
  /** This browser's own peer id, so a surface can say "mine" without guessing. */
  readonly ownPeerId: string;
}

/** An artifact value of the current step as a board card (notes values only). */
export function asCard(value: FlowView['artifacts'][number]): BoardCard | null {
  if (value.noteId === undefined || (value.text === '' && value.withheld === undefined))
    return null;
  return {
    artifactId: value.artifactId,
    noteId: value.noteId,
    owner: value.owner,
    ownerName: value.ownerName,
    text: value.text,
    ...(value.source !== undefined ? { source: value.source } : {}),
    stepId: value.stepId,
    bornStepId: value.bornStepId ?? value.stepId,
    ...(value.bornStructure !== undefined ? { bornStructure: value.bornStructure } : {}),
    held: value.held,
    ...(value.earlierVote !== undefined ? { earlierVote: value.earlierVote } : {}),
    ...(value.zone !== undefined ? { zone: value.zone } : {}),
    ...(value.status !== undefined ? { status: value.status } : {}),
    ...(value.statusBy !== undefined ? { statusBy: value.statusBy } : {}),
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
    ...(value.relayedBy ? { relayedBy: value.relayedBy } : {}),
    ...(value.withheld !== undefined ? { withheld: value.withheld } : {}),
    ...(value.myFlag !== undefined ? { myFlag: value.myFlag } : {}),
    ...(value.canFlag === false ? { canFlag: false as const } : {}),
    ...(value.reflection === true ? { reflection: true as const } : {}),
    ...(value.ink !== undefined ? { ink: value.ink } : {}),
    ...(value.replyTo !== undefined ? { replyTo: value.replyTo } : {}),
    ...(value.answers !== undefined ? { answersName: value.answers.ownerName } : {}),
    ...(value.outcome !== undefined ? { outcome: value.outcome } : {}),
    ...(value.timeBoxMinutes !== undefined ? { timeBoxMinutes: value.timeBoxMinutes } : {}),
  };
}

/**
 * An artifact value as a card that keeps its shared place and what it hangs on: a template
 * board overlays everybody's cards where their authors put them, so placement disagreement is
 * visible (catalog Ecocycle Planning).
 */
export function asPlacedCard(value: FlowView['artifacts'][number]): BoardCard | null {
  const card = asCard(value);
  if (card === null) return null;
  return {
    ...card,
    ...(value.pos ? { pos: { x: value.pos.x, y: value.pos.y } } : {}),
    ...(value.zone !== undefined ? { zone: value.zone } : {}),
    ...(value.attachedTo !== undefined ? { attachedTo: value.attachedTo } : {}),
  };
}
