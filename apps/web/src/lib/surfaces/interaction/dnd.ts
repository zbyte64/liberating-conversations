/**
 * The boards' pointer sensor for dnd-kit (VISUAL_LIBRARIES.md §4.3): a mouse lifts a card after
 * 4px of travel and a finger after a 250ms hold, so a plain click or tap stays a click. Shared
 * by every `DragDropProvider` so no board invents a different activation feel.
 */
import { PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom';

/** Mouse travel before a card lifts (px). */
export const MOUSE_LIFT_DISTANCE = 4;
/** Finger hold before a card lifts (ms). */
export const TOUCH_LIFT_MS = 250;
/** Finger movement allowed during the hold before the gesture becomes a scroll (px). */
export const TOUCH_LIFT_TOLERANCE = 5;

export interface PressSensorOptions {
  /**
   * Refuse a press as the start of a drag (for example a press on a card's own controls). The
   * default accepts every press; a card's body that doubles as a drag surface opts in itself.
   */
  readonly preventActivation?: (event: PointerEvent) => boolean;
}

export function pressSensor(options: PressSensorOptions = {}) {
  return PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === 'touch'
        ? [
            new PointerActivationConstraints.Delay({
              value: TOUCH_LIFT_MS,
              tolerance: TOUCH_LIFT_TOLERANCE,
            }),
          ]
        : [new PointerActivationConstraints.Distance({ value: MOUSE_LIFT_DISTANCE })],
    preventActivation: (event) => options.preventActivation?.(event) ?? false,
  });
}
