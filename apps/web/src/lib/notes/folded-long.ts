/** A folded card says much the same as the one it joined: past a line or two, it opens on a tap. */
const LONG = 90;

export function foldedIsLong(text: string): boolean {
  return text.length > LONG;
}
