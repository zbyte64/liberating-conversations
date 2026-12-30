/**
 * A card's source (ADR 0074 §1): an https link, a short plain-text citation, or both. The state
 * host validates it here; views, exports and readable lines describe it with the same helpers,
 * so the host a link points at is always named beside its citation.
 *
 * Nothing here fetches anything: the only request a source ever causes is a reader's own click.
 */
import type { CardSource } from './model.js';

/** The longest accepted link. */
export const SOURCE_URL_MAX = 500;
/** The longest accepted citation. */
export const SOURCE_CITE_MAX = 120;

/** The refusal for a `sources: 'required'` board without a source. */
export const SOURCE_REQUIRED_DETAIL = 'this board asks where each card comes from';

// Control characters (newlines, tabs, NUL…) have no place in a one-line citation.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * Validate a source a command carries. `url` must parse, use `https:`, carry no credentials and
 * be at most {@link SOURCE_URL_MAX} characters; `cite` is 1–{@link SOURCE_CITE_MAX} characters of
 * one-line plain text. At least one is present. The stored url is the parsed `href`, so every
 * replica renders the same host.
 */
export function readCardSource(
  raw: unknown,
):
  | { readonly ok: true; readonly value: CardSource }
  | { readonly ok: false; readonly detail: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, detail: 'a source is a link, a citation, or both' };
  }
  const record = raw as Record<string, unknown>;
  const rawUrl = record['url'];
  const rawCite = record['cite'];
  if (rawUrl !== undefined && typeof rawUrl !== 'string') {
    return { ok: false, detail: 'a source link is text' };
  }
  if (rawCite !== undefined && typeof rawCite !== 'string') {
    return { ok: false, detail: 'a source citation is text' };
  }
  const urlText = rawUrl?.trim();
  const cite = rawCite?.trim();
  if ((urlText === undefined || urlText === '') && (cite === undefined || cite === '')) {
    return { ok: false, detail: 'a source needs a link, a citation, or both' };
  }
  let url: string | undefined;
  if (urlText !== undefined && urlText !== '') {
    if (urlText.length > SOURCE_URL_MAX) {
      return { ok: false, detail: `a source link is at most ${SOURCE_URL_MAX} characters` };
    }
    let parsed: URL;
    try {
      parsed = new URL(urlText);
    } catch {
      return { ok: false, detail: 'a source link must be a full https address' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, detail: 'a source link must start with https://' };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { ok: false, detail: 'a source link may not carry a user name or password' };
    }
    if (parsed.hostname === '') {
      return { ok: false, detail: 'a source link must name a site' };
    }
    if (parsed.href.length > SOURCE_URL_MAX) {
      return { ok: false, detail: `a source link is at most ${SOURCE_URL_MAX} characters` };
    }
    url = parsed.href;
  }
  if (cite !== undefined && cite !== '') {
    if (cite.length > SOURCE_CITE_MAX) {
      return { ok: false, detail: `a source citation is at most ${SOURCE_CITE_MAX} characters` };
    }
    if (CONTROL.test(cite)) {
      return { ok: false, detail: 'a source citation is one line of plain text' };
    }
  }
  return {
    ok: true,
    value: {
      ...(url !== undefined ? { url } : {}),
      ...(cite !== undefined && cite !== '' ? { cite } : {}),
    },
  };
}

/**
 * The host a source link points at (`example.org`, punycode for an international name), or
 * undefined when the source has no link or the stored link does not parse.
 */
export function sourceHost(source: CardSource): string | undefined {
  if (source.url === undefined) return undefined;
  try {
    return new URL(source.url).host;
  } catch {
    return undefined;
  }
}

/**
 * A source as words: `cite, host`, the cite alone, or the host alone. The host always stands
 * beside a cite, so a citation can never pass off one site as another.
 */
export function sourceLabel(source: CardSource): string {
  const host = sourceHost(source);
  if (source.cite !== undefined && host !== undefined) return `${source.cite}, ${host}`;
  return source.cite ?? host ?? '';
}
