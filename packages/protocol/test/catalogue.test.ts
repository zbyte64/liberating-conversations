import { describe, expect, it } from 'vitest';

import {
  CATALOGUE_SIGNING_DOMAIN,
  b64urlDecode,
  b64urlEncode,
  canonicalCatalogueEntryBytes,
  catalogueEntryId,
  catalogueKnockLink,
  catalogueLanguageMatches,
  catalogueListing,
  cataloguePublishViolation,
  catalogueTextMatchesWordList,
  containsUrlOrEmail,
  generateCatalogueKeypair,
  normalizeCatalogueText,
  parseBlockedFingerprints,
  parseCatalogueEntryInput,
  parseCatalogueWordList,
  signCatalogueEntry,
  verifyCatalogueEntry,
  type CatalogueEntry,
  type CatalogueEntryInput,
} from '../src/index.js';

const ROOM_ID = 'rAbCdEfGhIjKlMnOpQrStUv';
const KNOCK_KEY = b64urlEncode(new Uint8Array(32).fill(7));

function input(overrides: Partial<CatalogueEntryInput> = {}): CatalogueEntryInput {
  return {
    name: 'Neighbourhood Circle',
    aim: 'Decide how the shared garden is looked after.',
    assembly: false,
    languages: ['en'],
    members: 4,
    cap: 12,
    joinRule: 'invite',
    online: 2,
    ...overrides,
  };
}

describe('catalogue entry validation', () => {
  it('accepts the exact ADR shape and limits', () => {
    expect(parseCatalogueEntryInput(input())).toEqual(input());
    expect(parseCatalogueEntryInput(input({ name: 'x'.repeat(60) }))).not.toBeNull();
    expect(parseCatalogueEntryInput(input({ aim: 'x'.repeat(280) }))).not.toBeNull();
    expect(
      parseCatalogueEntryInput(input({ languages: ['en', 'fr-CA', 'zh-Hans'] })),
    ).not.toBeNull();
    expect(parseCatalogueEntryInput(input({ members: 40, cap: 40, online: 40 }))).not.toBeNull();
    expect(
      parseCatalogueEntryInput(
        input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
      ),
    ).toEqual(input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }));
  });

  it('labels agent assemblies and rejects a non-boolean assembly flag', () => {
    expect(parseCatalogueEntryInput(input({ assembly: true }))).toEqual(
      input({ assembly: true }),
    );
    expect(parseCatalogueEntryInput(input({ assembly: 'yes' as unknown as boolean }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ assembly: 1 as unknown as boolean }))).toBeNull();
  });

  it('rejects length, language and numeric limit violations', () => {
    expect(parseCatalogueEntryInput(input({ name: '' }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ name: '   ' }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ name: 'x'.repeat(61) }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ aim: '' }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ aim: 'x'.repeat(281) }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ languages: [] }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ languages: ['en', 'fr', 'de', 'es'] }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ languages: ['en_US'] }))).toBeNull();
    expect(parseCatalogueEntryInput(input({ languages: ['e'] }))).toBeNull();
    for (const field of ['members', 'cap', 'online'] as const) {
      expect(parseCatalogueEntryInput(input({ [field]: 41 }))).toBeNull();
      expect(parseCatalogueEntryInput(input({ [field]: -1 }))).toBeNull();
      expect(parseCatalogueEntryInput(input({ [field]: 1.5 }))).toBeNull();
      expect(parseCatalogueEntryInput(input({ [field]: '4' as unknown as number }))).toBeNull();
    }
  });

  it('requires a valid knock field for knock groups and forbids it for invite groups', () => {
    expect(parseCatalogueEntryInput(input({ joinRule: 'knock' }))).toBeNull();
    expect(
      parseCatalogueEntryInput(
        input({ joinRule: 'knock', knock: { roomId: 'short', knockKey: KNOCK_KEY } }),
      ),
    ).toBeNull();
    expect(
      parseCatalogueEntryInput(
        input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: 'short' } }),
      ),
    ).toBeNull();
    expect(
      parseCatalogueEntryInput(
        input({ joinRule: 'invite', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
      ),
    ).toBeNull();
    expect(parseCatalogueEntryInput(input({ joinRule: 'public' as 'invite' }))).toBeNull();
  });

  it('rejects unknown fields on the entry and on knock', () => {
    expect(parseCatalogueEntryInput({ ...input(), extra: true })).toBeNull();
    expect(
      parseCatalogueEntryInput(
        input({
          joinRule: 'knock',
          knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY, extra: 'no' } as never,
        }),
      ),
    ).toBeNull();
  });
});

describe('catalogue signing', () => {
  it('signs and verifies an entry, with the id as the public-key fingerprint', async () => {
    const keys = await generateCatalogueKeypair();
    expect(b64urlDecode(keys.publicKey)).toHaveLength(32);
    expect(b64urlDecode(keys.privateKey)).toHaveLength(32);
    const signed = await signCatalogueEntry(
      input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
      keys,
    );
    const verified = await verifyCatalogueEntry(signed);
    expect(verified).not.toBeNull();
    expect(verified?.id).toBe(await catalogueEntryId(keys.publicKey));
    expect(verified?.publicKey).toBe(keys.publicKey);
    expect(verified?.entry).toEqual(
      input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
    );
  });

  it('uses a domain-separated canonical encoding', () => {
    const bytes = new TextDecoder().decode(canonicalCatalogueEntryBytes(input(), 'id'));
    expect(bytes.startsWith(`${CATALOGUE_SIGNING_DOMAIN}\n`)).toBe(true);
    expect(canonicalCatalogueEntryBytes(input(), 'id')).toEqual(
      canonicalCatalogueEntryBytes(input(), 'id'),
    );
  });

  it('rejects a tampered field, knock, signature or key', async () => {
    const keys = await generateCatalogueKeypair();
    const other = await generateCatalogueKeypair();
    const signed = await signCatalogueEntry(
      input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
      keys,
    );
    expect(
      await verifyCatalogueEntry({ ...signed, entry: input({ name: 'Other name' }) }),
    ).toBeNull();
    expect(
      await verifyCatalogueEntry({
        ...signed,
        entry: input({
          joinRule: 'knock',
          knock: { roomId: ROOM_ID, knockKey: b64urlEncode(new Uint8Array(32).fill(9)) },
        }),
      }),
    ).toBeNull();
    const signatureBytes = b64urlDecode(signed.signature);
    signatureBytes[0] = (signatureBytes[0] ?? 0) ^ 0xff;
    expect(
      await verifyCatalogueEntry({ ...signed, signature: b64urlEncode(signatureBytes) }),
    ).toBeNull();
    expect(await verifyCatalogueEntry({ ...signed, publicKey: other.publicKey })).toBeNull();
  });

  it('accepts the full entry shape for signing and verification, deriving the id', async () => {
    const keys = await generateCatalogueKeypair();
    const id = await catalogueEntryId(keys.publicKey);
    const full: CatalogueEntry = { ...input(), id, refreshedAt: 1234 };
    const signed = await signCatalogueEntry(full, keys);
    expect(signed.entry).not.toHaveProperty('id');
    expect(signed.entry).not.toHaveProperty('refreshedAt');
    expect(await verifyCatalogueEntry({ ...signed, entry: full })).not.toBeNull();
    expect(
      await verifyCatalogueEntry({ ...signed, entry: { ...full, id: 'B'.repeat(43) } }),
    ).toBeNull();
  });

  it('ignores outer request fields such as a Turnstile token and rejects malformed input', async () => {
    const keys = await generateCatalogueKeypair();
    const signed = await signCatalogueEntry(input(), keys);
    expect(await verifyCatalogueEntry({ ...signed, turnstileToken: 'token' })).not.toBeNull();
    expect(await verifyCatalogueEntry(null)).toBeNull();
    expect(await verifyCatalogueEntry({ ...signed, publicKey: 'not-a-key' })).toBeNull();
    expect(
      await verifyCatalogueEntry({ ...signed, entry: { ...signed.entry, members: 41 } }),
    ).toBeNull();
  });

  it('exposes a listing without the knock field', () => {
    const entry: CatalogueEntry = {
      ...input({ joinRule: 'knock', knock: { roomId: ROOM_ID, knockKey: KNOCK_KEY } }),
      id: 'entry-id',
      refreshedAt: 1234,
    };
    const listing = catalogueListing(entry);
    expect(listing).not.toHaveProperty('knock');
    expect(listing).toMatchObject({
      id: 'entry-id',
      refreshedAt: 1234,
      joinRule: 'knock',
      assembly: false,
    });
  });

  it('builds the knock-only link (ADR 0070)', () => {
    expect(
      catalogueKnockLink('https://example.test/', { roomId: ROOM_ID, knockKey: KNOCK_KEY }),
    ).toBe(`https://example.test/r/${ROOM_ID}#n=${KNOCK_KEY}`);
  });
});

describe('catalogue publish rules', () => {
  it('rejects URLs and email addresses in name or aim', () => {
    for (const text of [
      'Join at https://example.test/group',
      'visit www.example.test',
      'mail me at ada@example.test',
      'our site is example.org',
      'mailto:ada@example.test',
      'ｅｘａｍｐｌｅ．ｃｏｍ',
      'ｍｅ＠ｅｘａｍｐｌｅ．ｃｏｍ',
      'ｈｔｔｐｓ：／／ｅｘａｍｐｌｅ．ｃｏｍ',
      'ｗｗｗ．ｅｘａｍｐｌｅ．ｃｏｍ',
    ]) {
      expect(containsUrlOrEmail(text), text).toBe(true);
    }
    for (const text of [
      'Neighbourhood Circle',
      'We meet at 10 and decide together.',
      'e.g. a shared garden',
      'Version 2.0 of the plan',
    ]) {
      expect(containsUrlOrEmail(text), text).toBe(false);
    }
    expect(cataloguePublishViolation(input({ name: 'https://spam.test' }))).toEqual({
      code: 'url-or-email',
      field: 'name',
    });
    expect(cataloguePublishViolation(input({ aim: 'email ada@example.test' }))).toEqual({
      code: 'url-or-email',
      field: 'aim',
    });
    expect(cataloguePublishViolation(input({ name: 'ｅｘａｍｐｌｅ．ｃｏｍ' }))).toEqual({
      code: 'url-or-email',
      field: 'name',
    });
    expect(cataloguePublishViolation(input({ aim: 'ｍｅ＠ｅｘａｍｐｌｅ．ｃｏｍ' }))).toEqual({
      code: 'url-or-email',
      field: 'aim',
    });
  });

  it('enforces length limits in the pure publish check', () => {
    expect(cataloguePublishViolation(input({ name: 'x'.repeat(61) }))).toEqual({
      code: 'name-length',
      field: 'name',
    });
    expect(cataloguePublishViolation(input({ aim: 'x'.repeat(281) }))).toEqual({
      code: 'aim-length',
      field: 'aim',
    });
  });

  it('matches words and phrases case-folded and Unicode-normalised, never as regexes', () => {
    const wordList = { match: 'word' as const, list: ['Spam'] };
    expect(catalogueTextMatchesWordList('SPAM', wordList)).toBe(true);
    expect(catalogueTextMatchesWordList('spam!', wordList)).toBe(true);
    expect(catalogueTextMatchesWordList('ｓｐａｍ', wordList)).toBe(true);
    expect(catalogueTextMatchesWordList('spammy', wordList)).toBe(false);
    expect(normalizeCatalogueText('CAFÉ')).toBe('café');
    expect(normalizeCatalogueText('Buy\n\n  Now\tplease')).toBe('buy now please');

    const phraseList = { match: 'phrase' as const, list: ['buy now'] };
    expect(catalogueTextMatchesWordList('Please BUY NOW today', phraseList)).toBe(true);
    expect(catalogueTextMatchesWordList('Please BUY\n\n  NOW today', phraseList)).toBe(true);
    expect(catalogueTextMatchesWordList('buy something now', phraseList)).toBe(false);

    const wordPhraseList = { match: 'word' as const, list: ['buy now'] };
    expect(catalogueTextMatchesWordList('please buy\n now!', wordPhraseList)).toBe(true);
    expect(catalogueTextMatchesWordList('rebuy now', wordPhraseList)).toBe(false);

    const literal = { match: 'phrase' as const, list: ['a.c', '.*'] };
    expect(catalogueTextMatchesWordList('a.c', literal)).toBe(true);
    expect(catalogueTextMatchesWordList('abc', literal)).toBe(false);
    expect(catalogueTextMatchesWordList('anything', literal)).toBe(false);
    expect(catalogueTextMatchesWordList('literal .* here', literal)).toBe(true);
  });

  it('refuses an entry matching the operator word list', () => {
    const wordList = parseCatalogueWordList(
      JSON.stringify({ match: 'word', list: ['badword', 'buy now'] }),
    );
    expect(cataloguePublishViolation(input({ name: 'A badword circle' }), wordList)).toEqual({
      code: 'word-list',
      field: 'name',
    });
    expect(cataloguePublishViolation(input({ aim: 'We buy now every week' }), wordList)).toEqual({
      code: 'word-list',
      field: 'aim',
    });
    expect(cataloguePublishViolation(input(), wordList)).toBeNull();
  });

  it('parses deploy word lists and blocked fingerprints', () => {
    expect(parseCatalogueWordList('')).toEqual({ match: 'word', list: [] });
    expect(parseCatalogueWordList('{"match":"phrase","list":[" one ","two"]}')).toEqual({
      match: 'phrase',
      list: ['one', 'two'],
    });
    expect(() => parseCatalogueWordList('not json')).toThrow();
    expect(() => parseCatalogueWordList('{"match":"regex","list":["x"]}')).toThrow();
    expect(parseBlockedFingerprints('abc, def\nghi')).toEqual(new Set(['abc', 'def', 'ghi']));
    expect(parseBlockedFingerprints('')).toEqual(new Set());
  });

  it('filters languages by exact tag or prefix', () => {
    expect(catalogueLanguageMatches('en', 'en')).toBe(true);
    expect(catalogueLanguageMatches('en-GB', 'en')).toBe(true);
    expect(catalogueLanguageMatches('en-GB', 'EN')).toBe(true);
    expect(catalogueLanguageMatches('en', 'en-GB')).toBe(false);
    expect(catalogueLanguageMatches('fr', 'en')).toBe(false);
  });
});
