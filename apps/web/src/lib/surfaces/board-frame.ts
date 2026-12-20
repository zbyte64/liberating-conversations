/**
 * A board is an SVG drawn exactly as written inside a sandboxed frame (ADR 0040 §4). The app
 * never parses, sanitises or rewrites the markup: scripts do not run, nothing is fetched, and
 * the author's CSS cannot reach the room's controls.
 *
 * The frame document carries its own CSP and the iframe omits `allow-scripts`. Both are
 * needed: the CSP blocks inline scripts, handlers, external images, CSS resources and fonts,
 * while the sandbox keeps a script from running at all.
 */
export const BOARD_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/** The complete document for an `iframe srcdoc`: the board SVG is inserted verbatim. */
export function boardSrcdoc(svg: string): string {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${BOARD_CSP}"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`;
}
