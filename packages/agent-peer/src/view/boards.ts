/** Copying a board declaration so a session or view shares nothing mutable with a plan. */
import type { SvgBoardPlan } from '@libcon/engine';

/** A board plan with its own axis and slot objects, so a session shares nothing mutable. */
export function copyBoardPlan(board: SvgBoardPlan): SvgBoardPlan {
  return {
    id: board.id,
    title: board.title,
    svg: board.svg,
    ...(board.axes ? { axes: board.axes.map((axis) => ({ ...axis })) } : {}),
    ...(board.slots
      ? {
          slots: board.slots.map((slot) =>
            'text' in slot ? { ...slot } : { id: slot.id, from: { ...slot.from } },
          ),
        }
      : {}),
  };
}
