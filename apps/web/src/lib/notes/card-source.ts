/**
 * How a card's source reads on its face (ADR 0074 §1): a safe https link with the cite as its
 * text, or the URL's host when there is no cite, with the host always standing beside a cite;
 * a cite-only source is plain text. Pure data for `CardSource.svelte` and its tests.
 */
import { readCardSource, sourceHost, type CardSource } from '@libcon/engine';

/** A source as a card face shows it: a link (with its host), or a citation alone. */
export type CardSourceDisplay =
  | {
      readonly kind: 'link';
      readonly href: string;
      readonly host: string;
      /** The link text: the cite when present, else the host. */
      readonly text: string;
      /** Present when the link text is a citation and the host stands beside it. */
      readonly cite?: string;
    }
  | {
      readonly kind: 'cite';
      readonly text: string;
    };

/**
 * Resolve a stored source into what a card renders. The stored source is re-read through the
 * engine's own validator, so a tampered or malformed value can never become an anchor; a
 * source with no valid link reads as its citation (or nothing).
 */
export function cardSourceDisplay(source: CardSource | undefined): CardSourceDisplay | null {
  if (source === undefined) return null;
  const read = readCardSource(source);
  if (!read.ok) return null;
  const value = read.value;
  const host = sourceHost(value);
  if (value.url !== undefined && host !== undefined) {
    return {
      kind: 'link',
      href: value.url,
      host,
      ...(value.cite !== undefined ? { cite: value.cite, text: value.cite } : { text: host }),
    };
  }
  return value.cite !== undefined ? { kind: 'cite', text: value.cite } : null;
}

/** The Markdown sub-line under a sourced card: the cite and the full URL (ADR 0074 §1). */
export function sourceMarkdownLine(source: CardSource | undefined, indent = '  '): string | null {
  if (source === undefined) return null;
  const read = readCardSource(source);
  if (!read.ok) return null;
  const parts = [read.value.cite, read.value.url].filter(
    (part): part is string => part !== undefined && part !== '',
  );
  return parts.length === 0 ? null : `${indent}- Source: ${parts.join(' — ')}`;
}
