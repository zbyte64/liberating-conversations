import type { ArtifactView } from '@libcon/agent-peer';
import { SOURCE_CITE_MAX, SOURCE_REQUIRED_DETAIL, SOURCE_URL_MAX } from '@libcon/engine';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';

import CardSource from '../src/lib/notes/CardSource.svelte';
import { cardSourceDisplay, sourceMarkdownLine } from '#lib/notes/card-source';
import {
  EMPTY_SOURCE_DRAFT,
  readSourceDraft,
  sourceAddOptions,
  sourceDraftChanged,
  sourceDraftIssue,
  sourceDraftOf,
  sourceEditOptions,
} from '#lib/room/composer';
import { prefillComposerDrafts } from '#lib/room/step-composer-model';

const REPORT = 'https://example.org/report';

describe('card source display', () => {
  it('links a cite with the host shown beside it, and the host alone without a cite', () => {
    expect(cardSourceDisplay({ url: REPORT, cite: 'their 2026 annual report' })).toEqual({
      kind: 'link',
      href: REPORT,
      host: 'example.org',
      text: 'their 2026 annual report',
      cite: 'their 2026 annual report',
    });
    expect(cardSourceDisplay({ url: REPORT })).toEqual({
      kind: 'link',
      href: REPORT,
      host: 'example.org',
      text: 'example.org',
    });
    expect(cardSourceDisplay({ cite: 'a phone call' })).toEqual({
      kind: 'cite',
      text: 'a phone call',
    });
    expect(cardSourceDisplay(undefined)).toBeNull();
    // A malformed or non-https value never becomes an anchor.
    expect(cardSourceDisplay({ url: 'javascript:alert(1)', cite: 'bad' })).toBeNull();
    expect(cardSourceDisplay({ url: 'http://example.org/report' })).toBeNull();
  });

  it('renders the anchor as safe attributes with the host always beside the cite', () => {
    const withCite = render(CardSource, {
      props: { source: { url: REPORT, cite: 'their 2026 annual report' } },
    }).body;
    const anchor = /<a\b[^>]*>/.exec(withCite)?.[0] ?? '';
    expect(anchor).toContain('href="https://example.org/report"');
    expect(anchor).toContain('target="_blank"');
    expect(anchor).toContain('rel="noopener noreferrer nofollow"');
    expect(anchor).toContain('referrerpolicy="no-referrer"');
    expect(withCite).toContain('>their 2026 annual report</a>');
    expect(withCite).toContain('example.org');
    expect(withCite).not.toContain('javascript:');

    const hostOnly = render(CardSource, { props: { source: { url: REPORT } } }).body;
    expect(hostOnly).toContain('href="https://example.org/report"');
    expect(hostOnly).toContain('>example.org</a>');

    const citeOnly = render(CardSource, {
      props: { source: { cite: 'tenant interview, 12 Dec' } },
    }).body;
    expect(citeOnly).toContain('tenant interview, 12 Dec');
    expect(citeOnly).not.toContain('<a');
  });

  it('formats the Markdown source sub-line with the cite and the full URL', () => {
    expect(sourceMarkdownLine({ url: REPORT, cite: 'their 2026 annual report' })).toBe(
      '  - Source: their 2026 annual report — https://example.org/report',
    );
    expect(sourceMarkdownLine({ cite: 'a phone call' })).toBe('  - Source: a phone call');
    expect(sourceMarkdownLine({ url: REPORT })).toBe('  - Source: https://example.org/report');
    expect(sourceMarkdownLine(undefined)).toBeNull();
  });
});

describe('composer source fields', () => {
  it('keeps the source fields only when the artifact declares sources', () => {
    const plain = { sources: undefined } as const;
    expect(sourceAddOptions(plain, { url: REPORT, cite: 'ignored' })).toEqual({ ok: true });
    expect(sourceEditOptions(plain, { url: REPORT, cite: '' }, undefined)).toEqual({
      ok: true,
      changed: false,
    });

    expect(sourceAddOptions({ sources: 'optional' }, EMPTY_SOURCE_DRAFT)).toEqual({ ok: true });
    expect(
      sourceAddOptions(
        { sources: 'optional' },
        { url: ' https://example.org/r ', cite: ' report ' },
      ),
    ).toEqual({
      ok: true,
      source: { url: 'https://example.org/r', cite: 'report' },
    });
    expect(readSourceDraft({ url: '', cite: 'a phone call' }, { required: false })).toEqual({
      ok: true,
      source: { cite: 'a phone call' },
    });
  });

  it('refuses a missing source on a required board with the engine refusal text', () => {
    expect(sourceAddOptions({ sources: 'required' }, EMPTY_SOURCE_DRAFT)).toEqual({
      ok: false,
      detail: SOURCE_REQUIRED_DETAIL,
    });
    expect(sourceAddOptions({ sources: 'required' }, { url: '', cite: 'a phone call' })).toEqual({
      ok: true,
      source: { cite: 'a phone call' },
    });
    expect(sourceAddOptions({ sources: 'required' }, { url: REPORT, cite: '' })).toEqual({
      ok: true,
      source: { url: REPORT },
    });
  });

  it('refuses an insecure, credentialed, over-long or empty-value source early', () => {
    expect(sourceDraftIssue(EMPTY_SOURCE_DRAFT)).toBeNull();
    expect(sourceDraftIssue({ url: 'http://example.org', cite: '' })).toBe(
      'a source link must start with https://',
    );
    expect(sourceDraftIssue({ url: 'https://user:pass@example.org', cite: '' })).toBe(
      'a source link may not carry a user name or password',
    );
    expect(
      sourceDraftIssue({ url: `https://example.org/${'a'.repeat(SOURCE_URL_MAX)}`, cite: '' }),
    ).toMatch(/at most 500 characters/);
    expect(sourceDraftIssue({ url: '', cite: 'x'.repeat(SOURCE_CITE_MAX + 1) })).toBe(
      'a source citation is at most 120 characters',
    );
    expect(readSourceDraft({ url: '', cite: 'a\nb' }, { required: false })).toEqual({
      ok: false,
      detail: 'a source citation is one line of plain text',
    });
  });

  it('edits and clears a source, blocking a required board from clearing it', () => {
    const draft = sourceDraftOf({ url: REPORT, cite: 'their 2026 annual report' });
    expect(draft).toEqual({ url: REPORT, cite: 'their 2026 annual report' });
    expect(sourceDraftChanged(draft, { url: REPORT, cite: 'their 2026 annual report' })).toBe(
      false,
    );
    expect(
      sourceEditOptions({ sources: 'optional' }, draft, {
        url: REPORT,
        cite: 'their 2026 annual report',
      }),
    ).toEqual({ ok: true, changed: false });
    expect(sourceEditOptions({ sources: 'optional' }, EMPTY_SOURCE_DRAFT, { url: REPORT })).toEqual(
      { ok: true, changed: true, source: null },
    );
    expect(sourceEditOptions({ sources: 'required' }, EMPTY_SOURCE_DRAFT, { url: REPORT })).toEqual(
      { ok: false, detail: SOURCE_REQUIRED_DETAIL },
    );
    expect(
      sourceEditOptions(
        { sources: 'optional' },
        { url: REPORT, cite: 'new cite' },
        { url: REPORT },
      ),
    ).toEqual({
      ok: true,
      changed: true,
      source: { url: REPORT, cite: 'new cite' },
    });
  });

  it('prefills a born-here card’s source into the composer', () => {
    const declaration = artifact({ sources: 'optional' });
    const born = card({
      noteId: 'n1',
      text: 'a sourced card',
      source: { url: REPORT, cite: 'their 2026 annual report' },
      bornStepId: 'step',
    });
    const result = prefillComposerDrafts({
      declared: [declaration],
      context: {
        artifacts: [declaration, born],
        ownPeerId: 'ada',
        routing: undefined,
        myCard: undefined,
      },
      drafts: {},
      dueDrafts: {},
      chosenSlots: {},
      extras: {},
    });
    expect(result.changed).toBe(true);
    expect(result.sourceDrafts['notes\u0000']).toEqual({
      url: REPORT,
      cite: 'their 2026 annual report',
    });
  });
});

const artifact = (overrides: Partial<ArtifactView> = {}): ArtifactView => ({
  artifactId: 'notes',
  kind: 'notes',
  scope: 'participant',
  label: 'My answer',
  declarationLabel: 'My answer',
  held: false,
  owner: 'ada',
  text: '',
  entries: [],
  ownerName: 'Ada',
  stepId: 'step',
  ...overrides,
});

const card = (overrides: Partial<ArtifactView> = {}): ArtifactView =>
  artifact({ noteId: 'n1', text: 'a card', ...overrides });
