/**
 * The small state every SVG-board surface repeats: the imperative `SvgBoardApi` once the frame
 * document loads, and a tick that changes with each load so derived geometry re-measures. A
 * board's frame is an iframe, so a value derived before its document is ready must recompute
 * when `onready` fires; reading `epoch` in a `$derived` is how it asks.
 */
import type { SvgBoardApi } from '../svg-board';

export interface BoardApiHandle {
  /** The board's imperative API, or null before the frame document loads. */
  readonly api: SvgBoardApi | null;
  /** Bumped each time the frame document loads; read it to subscribe to readiness. */
  readonly epoch: number;
  /** Pass to `SvgBoard`'s `onapi`. */
  readonly onapi: (api: SvgBoardApi) => void;
  /** Pass to `SvgBoard`'s `onready`. */
  readonly onready: () => void;
}

export function createBoardApi(): BoardApiHandle {
  let api = $state<SvgBoardApi | null>(null);
  let epoch = $state(0);
  function receive(value: SvgBoardApi): void {
    api = value;
  }
  function ready(): void {
    epoch += 1;
  }
  return {
    get api() {
      return api;
    },
    get epoch() {
      return epoch;
    },
    onapi: receive,
    onready: ready,
  };
}
