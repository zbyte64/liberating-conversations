/**
 * One pointer drag for the whole surface layer: pointer down records the grip, the pointer is
 * captured on the element that started the drag, and only the same pointer id's move/up/cancel
 * events drive it. A mouse may need to travel a few pixels first (`distance`), a finger may
 * have to hold (`longPressMs`), and a finger that moves past `slop` during the hold is scrolling,
 * not dragging. With both thresholds unset the drag begins on press, which is what a dot on a
 * board that already has `touch-action: none` wants.
 */
import { pastDistance, withinSlop } from './pointer';

/** What a press needs before it is a drag. */
export interface PointerThresholds {
  /** How far a mouse travels before the drag begins, px. 0 begins on press. */
  readonly distance?: number;
  /** How long a finger holds before the drag begins, ms. Unset begins on press. */
  readonly longPressMs?: number;
  /** How far a finger may wander during the hold before it is a scroll, px. */
  readonly slop?: number;
}

export interface PointerDragOptions<Grip, Payload> extends PointerThresholds {
  /** Begin the gesture with the press carried by the element. Null ignores the press. */
  readonly begin: (event: PointerEvent, grip: Grip) => Payload | null;
  readonly move: (event: PointerEvent, payload: Payload) => void;
  readonly end: (event: PointerEvent, payload: Payload) => void;
  readonly cancel: (event: PointerEvent, payload: Payload) => void;
}

export interface PointerDrag<Grip, Payload> {
  /** The payload of the drag in progress, reactive so a class can follow it. */
  readonly dragging: Payload | null;
  /** A pointerdown on `element`: records the grip and begins once its threshold is met. */
  start(event: PointerEvent, grip: Grip): void;
  /** Move of the captured pointer; ignored for any other pointer. */
  move(event: PointerEvent): void;
  /** Lift of the captured pointer: finishes an active drag, cancels a pending press. */
  end(event: PointerEvent): void;
  /** Pointer capture lost: drops an active drag without committing it. */
  cancel(event: PointerEvent): void;
  /** Drop any pending or active drag and release capture (a step change starts silent). */
  reset(): void;
}

interface Pending<Grip> {
  readonly pointerId: number;
  readonly grip: Grip;
  readonly startX: number;
  readonly startY: number;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
}

export function createPointerDrag<Grip, Payload>(
  options: PointerDragOptions<Grip, Payload>,
): PointerDrag<Grip, Payload> {
  const distance = options.distance ?? 0;
  const longPress = options.longPressMs ?? 0;
  const slop = options.slop ?? 5;
  let dragging = $state<Payload | null>(null);
  let element: Element | null = null;
  let active: { readonly pointerId: number; readonly payload: Payload } | null = null;
  let pending: Pending<Grip> | null = null;
  let last: PointerEvent | null = null;

  function capture(event: PointerEvent): void {
    if (element !== null && !element.hasPointerCapture(event.pointerId)) {
      element.setPointerCapture(event.pointerId);
    }
  }

  function release(pointerId: number): void {
    if (element !== null && element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  }

  function clearTimer(entry: typeof pending): void {
    if (entry?.timer !== undefined) clearTimeout(entry.timer);
  }

  function begin(event: PointerEvent, grip: Grip, pointerId: number): void {
    const payload = options.begin(event, grip);
    if (payload === null) {
      last = null;
      return;
    }
    active = { pointerId, payload };
    dragging = payload;
    capture(event);
  }

  function start(event: PointerEvent, grip: Grip): void {
    if (event.button !== 0 || !(event.currentTarget instanceof Element)) return;
    if (active !== null || pending !== null) return;
    element = event.currentTarget;
    last = event;
    const touch = event.pointerType === 'touch';
    if (touch && longPress > 0) {
      const held: Pending<Grip> = {
        pointerId: event.pointerId,
        grip,
        startX: event.clientX,
        startY: event.clientY,
        timer: setTimeout(() => {
          const waiting = pending;
          if (waiting === null || waiting.timer === undefined) return;
          pending = null;
          const at = last;
          if (at !== null) begin(at, waiting.grip, waiting.pointerId);
        }, longPress),
      };
      pending = held;
      return;
    }
    if (!touch && distance > 0) {
      pending = {
        pointerId: event.pointerId,
        grip,
        startX: event.clientX,
        startY: event.clientY,
        timer: undefined,
      };
      return;
    }
    begin(event, grip, event.pointerId);
  }

  function move(event: PointerEvent): void {
    if (pending !== null && pending.pointerId === event.pointerId) {
      last = event;
      const moved = { x: event.clientX, y: event.clientY };
      if (pending.timer !== undefined) {
        if (!withinSlop({ x: pending.startX, y: pending.startY }, moved, slop)) {
          clearTimer(pending);
          pending = null;
          last = null;
        }
        return;
      }
      if (pastDistance({ x: pending.startX, y: pending.startY }, moved, distance)) {
        const waiting = pending;
        pending = null;
        begin(event, waiting.grip, waiting.pointerId);
        const payload = active?.payload;
        if (payload !== null && payload !== undefined) options.move(event, payload);
      }
      return;
    }
    if (active === null || active.pointerId !== event.pointerId) return;
    options.move(event, active.payload);
  }

  function end(event: PointerEvent): void {
    if (pending !== null && pending.pointerId === event.pointerId) {
      clearTimer(pending);
      pending = null;
      last = null;
      return;
    }
    if (active === null || active.pointerId !== event.pointerId) return;
    const { payload } = active;
    active = null;
    dragging = null;
    last = null;
    release(event.pointerId);
    options.end(event, payload);
  }

  function cancel(event: PointerEvent): void {
    if (pending !== null && pending.pointerId === event.pointerId) {
      clearTimer(pending);
      pending = null;
      last = null;
      return;
    }
    if (active === null || active.pointerId !== event.pointerId) return;
    const { payload } = active;
    active = null;
    dragging = null;
    last = null;
    release(event.pointerId);
    options.cancel(event, payload);
  }

  function reset(): void {
    if (pending !== null) clearTimer(pending);
    pending = null;
    if (active !== null) release(active.pointerId);
    active = null;
    dragging = null;
    last = null;
  }

  return {
    get dragging() {
      return dragging;
    },
    start,
    move,
    end,
    cancel,
    reset,
  };
}
