/** A piece of a text: a date to keep on one line, or the words around it. */
export interface DatePiece {
  readonly text: string;
  readonly date: boolean;
}

/** A text cut at its `YYYY-MM-DD` dates: a browser breaks a line at a date's hyphens. */
export function datePieces(text: string): readonly DatePiece[] {
  return text
    .split(/(?<![\d-])(\d{4}-\d{2}-\d{2})(?![\d-])/)
    .map((piece, index) => ({ text: piece, date: index % 2 === 1 }))
    .filter((piece) => piece.text !== '');
}
