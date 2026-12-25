/**
 * The `data-text` reference grammar of an SVG board (ADR 0040 §5–§6): the room resolves each
 * reference from the definition or the run, so a board draws every word as a reference and the
 * definition stays the single source of its labels.
 */
import type { Board, Zone } from '@libcon/protocol';

/** Where {@link resolveBoardText} reads its words from: the step's zones, its board and its slots. */
export interface BoardTextContext {
  readonly zones: readonly Zone[];
  readonly board: Board;
  readonly slotText: (slotId: string) => string | undefined;
}

/**
 * Resolve one `data-text` reference: `zone.<id>`, `zone.<id>.prompt`,
 * `axis.<id>.label|low|high` or `slot.<id>`. Returns undefined when the reference is unknown
 * or names a word the definition does not declare, so the board's own markup stays shown.
 */
export function resolveBoardText(ref: string, ctx: BoardTextContext): string | undefined {
  if (ref.startsWith('zone.')) {
    const rest = ref.slice('zone.'.length);
    if (rest.endsWith('.prompt')) {
      const id = rest.slice(0, -'.prompt'.length);
      return ctx.zones.find((zone) => zone.id === id)?.prompt;
    }
    return ctx.zones.find((zone) => zone.id === rest)?.label;
  }
  if (ref.startsWith('axis.')) {
    const rest = ref.slice('axis.'.length);
    const dot = rest.lastIndexOf('.');
    if (dot <= 0) return undefined;
    const id = rest.slice(0, dot);
    const field = rest.slice(dot + 1);
    const axis = ctx.board.axes?.find((candidate) => candidate.id === id);
    if (axis === undefined) return undefined;
    if (field === 'label') return axis.label;
    if (field === 'low') return axis.low;
    if (field === 'high') return axis.high;
    return undefined;
  }
  if (ref.startsWith('slot.')) {
    const id = ref.slice('slot.'.length);
    if (id === '') return undefined;
    return ctx.slotText(id);
  }
  return undefined;
}
