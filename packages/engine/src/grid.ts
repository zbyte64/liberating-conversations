/**
 * The cells of a `grid` artifact (ADR 0043, ADR 0050): each author's value is JSON
 * `{ [rowId]: { [columnId]: value } }`, where a cell is a tick (boolean), a short text, a
 * score (number) or a person's peer id (string). Parsing lives here so the command path, the
 * readable output and the role tally read the same cells.
 */
import type { Artifact } from './model.js';

/** One cell value: a tick, a text, a score, or a person's peer id. */
export type GridCellValue = boolean | number | string;

/** One author's grid cells: `{ [rowId]: { [columnId]: value } }` (ADR 0043). */
export type GridCells = Readonly<Record<string, Readonly<Record<string, GridCellValue>>>>;

/** The cells one value carries, parsed (absent or malformed: none). */
export function cellsOf(artifact: Artifact | undefined): GridCells {
  if (artifact === undefined) return {};
  try {
    const parsed = JSON.parse(artifact.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const cells: Record<string, Record<string, GridCellValue>> = {};
    for (const [row, value] of Object.entries(parsed)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const columns: Record<string, GridCellValue> = {};
      for (const [column, cell] of Object.entries(value)) {
        if (typeof cell === 'boolean' || typeof cell === 'number' || typeof cell === 'string') {
          columns[column] = cell;
        }
      }
      if (Object.keys(columns).length > 0) cells[row] = columns;
    }
    return cells;
  } catch {
    return {};
  }
}
