/**
 * A board is an SVG drawn exactly as written inside a sandboxed frame (ADR 0040 §4). The app
 * never parses, sanitises or rewrites the markup: scripts do not run, nothing is fetched, and
 * the author's CSS cannot reach the room's controls.
 *
 * The frame document carries its own CSP and the iframe omits `allow-scripts`. Both are
 * needed: the CSP blocks inline scripts, handlers, external images, CSS resources and fonts,
 * while the sandbox keeps a script from running at all. Archivo is therefore embedded as a
 * `data:` `@font-face` (`font-src data:`), cached once per page.
 */
export const BOARD_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/**
 * The app ships Archivo's Latin variable subset (wght 100–900, wdth 62–125%), at the same
 * absolute path app.css loads it from (a relative path would resolve under `/r/…`).
 */
const BOARD_FONT_URL = '/fonts/archivo-latin.woff2';

/** The encoded `@font-face`, shared by every frame on the page. */
let boardFontCss = '';
let boardFontRequest: Promise<string> | null = null;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Load the app's Archivo into a data URL `@font-face` for the sandboxed frames. The CSP keeps
 * `font-src data:` so the frame still fetches nothing; the font is encoded once per page and
 * every frame reuses the same cached string. Resolves to `''` when it cannot be loaded, so a
 * board still renders in the fallback stack.
 */
export function loadBoardFont(): Promise<string> {
  if (boardFontCss !== '') return Promise.resolve(boardFontCss);
  if (boardFontRequest !== null) return boardFontRequest;
  if (typeof fetch !== 'function') return Promise.resolve('');
  boardFontRequest = fetch(BOARD_FONT_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`board font ${response.status}`);
      return response.arrayBuffer();
    })
    .then((buffer) => {
      const data = toBase64(new Uint8Array(buffer));
      boardFontCss = `@font-face{font-family:'Archivo';font-style:normal;font-weight:100 900;font-stretch:62% 125%;font-display:swap;src:url(data:font/woff2;base64,${data}) format('woff2')}`;
      return boardFontCss;
    })
    .catch(() => '');
  return boardFontRequest;
}

/** The cached `@font-face` rule, or `''` before {@link loadBoardFont} has resolved. */
export function boardFontFace(): string {
  return boardFontCss;
}

/**
 * The board palette, matching the room's day and night fields, for a frame the page has not
 * themed yet (or never themes, such as a proposal preview). The page's live theme values are
 * written onto the frame root as inline `--libcon-*` properties and win over these.
 */
const BOARD_PALETTE =
  '--libcon-ink:light-dark(#12141c,#f4f5fa);--libcon-paper:light-dark(#eef0f5,#14161f);--libcon-accent:light-dark(#ffc21a,#ffcf3f)';

/**
 * The colour scheme the frame declares. Matching the parent's used scheme keeps the frame's
 * canvas transparent over the room's field; when it differs, browsers paint an opaque base
 * behind the frame. The root then paints the room's own paper (the field colour, kept live by
 * the frame's theme properties) over that base, so a theme switched after mount stays legible.
 * A board laid straight onto its surface's ground (the topic queue) paints that ground instead
 * (`--libcon-ground`, also kept live), so the frame shows no sheet of its own.
 * With no parent to read (server render, tests) it follows the system.
 */
function frameColorScheme(): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return 'light dark';
  }
  const raw: unknown = getComputedStyle(document.documentElement).colorScheme;
  const scheme = typeof raw === 'string' ? raw.trim() : '';
  return scheme === 'dark' || scheme === 'light' ? scheme : 'light dark';
}

/** The complete document for an `iframe srcdoc`: the board SVG is inserted verbatim. */
export function boardSrcdoc(svg: string, fontCss: string = boardFontCss): string {
  const fontStyle = fontCss === '' ? '' : `<style>${fontCss}</style>`;
  const scheme = frameColorScheme();
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="${scheme}"><meta http-equiv="Content-Security-Policy" content="${BOARD_CSP}">${fontStyle}<style>:root{color-scheme:${scheme};${BOARD_PALETTE}}html,body{margin:0;height:100%;overflow:hidden;background:transparent}html{background:var(--libcon-ground,var(--libcon-paper))}svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`;
}
