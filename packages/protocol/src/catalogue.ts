/**
 * Public catalogue (ADR 0072): the signed listing a listed working group publishes, and the
 * pure publish rules the client and the signaling Worker share.
 *
 * Dependency-free on purpose: the signaling Worker imports this module alone
 * (`@libcon/protocol/catalogue`) so it never pulls in the Zod schemas. Web Crypto Ed25519 is
 * available in Workers, browsers and Node 22+, so signatures need no extra dependency.
 *
 * An entry carries only what the group consented to publish from its charter (ADR 0071):
 * name, aim, languages, member count, size, join rule and online count. A `knock` group also
 * carries a knock-only link target (`roomId`, `knockKey`), which is signed with the entry but
 * is never returned by the public listing.
 */
import { b64urlDecode, b64urlEncode, getCrypto, utf8, type WebCryptoKey } from './bytes.js';

/** Field limits from ADR 0072 §1. */
export const CATALOGUE_NAME_MAX = 60;
export const CATALOGUE_AIM_MAX = 280;
export const CATALOGUE_LANGUAGES_MAX = 3;
export const CATALOGUE_MEMBERS_MAX = 40;
export const CATALOGUE_CAP_MAX = 40;
export const CATALOGUE_ONLINE_MAX = 40;
export const CATALOGUE_WORD_LIST_MAX = 200;
export const CATALOGUE_PHRASE_MAX = 60;

/** Presence and listing bounds from ADR 0072 §2–§3. */
export const CATALOGUE_REFRESH_MS = 60_000;
export const CATALOGUE_TTL_MS = 120_000;
export const CATALOGUE_PAGE_MAX = 50;
export const CATALOGUE_PAGE_DEFAULT = 20;

/** Reports from distinct Turnstile sessions needed to hide an entry, and for how long. */
export const CATALOGUE_REPORT_LIMIT = 5;
export const CATALOGUE_REPORT_HIDE_MS = 24 * 60 * 60 * 1000;

/** Ed25519 key and signature sizes. */
export const CATALOGUE_PUBLIC_KEY_BYTES = 32;
export const CATALOGUE_PRIVATE_KEY_BYTES = 32;
export const CATALOGUE_SIGNATURE_BYTES = 64;

/** Prefix mixed into every signed entry so a signature cannot be reused in another context. */
export const CATALOGUE_SIGNING_DOMAIN = 'libcon.catalogue.entry.v1';

/** PKCS#8 wrapper for a raw 32-byte Ed25519 seed (RFC 8410). */
const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

export type CatalogueJoinRule = 'knock' | 'invite';

/** The never-listed door of a `knock` group (ADR 0070). */
export interface CatalogueKnock {
  readonly roomId: string;
  readonly knockKey: string;
}

/** The fields a group signs and publishes. */
export interface CatalogueEntryInput {
  readonly name: string;
  readonly aim: string;
  /** True for an agent assembly (ADR 0073 §6): listed with a label, never ranked with people rooms. */
  readonly assembly: boolean;
  readonly languages: readonly string[];
  readonly members: number;
  readonly cap: number;
  readonly joinRule: CatalogueJoinRule;
  readonly online: number;
  readonly knock?: CatalogueKnock;
}

/** The public listing: the entry without its `knock` field. */
export interface CatalogueListing {
  readonly id: string;
  readonly name: string;
  readonly aim: string;
  readonly assembly: boolean;
  readonly languages: readonly string[];
  readonly members: number;
  readonly cap: number;
  readonly joinRule: CatalogueJoinRule;
  readonly online: number;
  readonly refreshedAt: number;
}

/** An entry held by the Directory: the listing plus the signed room field and its presence stamp. */
export interface CatalogueEntry extends CatalogueListing {
  readonly knock?: CatalogueKnock;
}

/** The signed wire form of a publish or withdraw request. */
export interface SignedCatalogueEntry {
  readonly publicKey: string;
  readonly entry: CatalogueEntryInput;
  readonly signature: string;
}

/** An entry whose signature and fields have been checked. */
export interface VerifiedCatalogueEntry {
  readonly id: string;
  readonly publicKey: string;
  readonly entry: CatalogueEntryInput;
}

/** A generated Ed25519 catalogue keypair, base64url raw keys (private = 32-byte seed). */
export interface CatalogueKeypair {
  readonly publicKey: string;
  readonly privateKey: string;
}

/** The word-list shape of ADR 0063: a closed match mode and literal phrases, never regexes. */
export interface CatalogueWordList {
  readonly match: 'word' | 'phrase';
  readonly list: readonly string[];
}

export const EMPTY_CATALOGUE_WORD_LIST: CatalogueWordList = { match: 'word', list: [] };

/** A publish rule refusal, with the field it applies to. */
export interface CataloguePublishViolation {
  readonly code: 'name-length' | 'aim-length' | 'url-or-email' | 'word-list';
  readonly field: 'name' | 'aim';
}

/** The Web Crypto surface catalogue signing needs. */
interface CatalogueSubtleCrypto {
  readonly subtle: {
    generateKey(
      algorithm: { readonly name: 'Ed25519' },
      extractable: boolean,
      usages: readonly string[],
    ): Promise<{ readonly publicKey: WebCryptoKey; readonly privateKey: WebCryptoKey }>;
    exportKey(format: 'raw' | 'pkcs8', key: WebCryptoKey): Promise<ArrayBuffer>;
    importKey(
      format: 'raw' | 'pkcs8',
      keyData: Uint8Array,
      algorithm: { readonly name: 'Ed25519' },
      extractable: boolean,
      usages: readonly string[],
    ): Promise<WebCryptoKey>;
    sign(
      algorithm: { readonly name: 'Ed25519' },
      key: WebCryptoKey,
      data: Uint8Array,
    ): Promise<ArrayBuffer>;
    verify(
      algorithm: { readonly name: 'Ed25519' },
      key: WebCryptoKey,
      signature: Uint8Array,
      data: Uint8Array,
    ): Promise<boolean>;
    digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
  };
  getRandomValues<T extends ArrayBufferView | null>(array: T): T;
}

function catalogueCrypto(): CatalogueSubtleCrypto {
  return getCrypto() as unknown as CatalogueSubtleCrypto;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function codePointLength(text: string): number {
  return [...text].length;
}

function assertNoExtraKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) return false;
  }
  return true;
}

const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PRIVATE_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/;
const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const KNOCK_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** BCP 47 subset: language, optional script, optional region, optional variants. */
const BCP47_PATTERN =
  /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z0-9]{5,8}|\d[A-Za-z0-9]{3}))*$/;

function isBcp47Tag(value: string): boolean {
  return value.length > 0 && value.length <= 35 && BCP47_PATTERN.test(value);
}

/**
 * The unsigned fields of an entry, accepting the full ADR entry shape (`id` and
 * `refreshedAt` are derived/envelope fields and are not part of the signed payload).
 */
function unsignedEntryInput(raw: unknown): CatalogueEntryInput | null {
  if (!isRecord(raw)) return null;
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== 'id' && key !== 'refreshedAt') fields[key] = value;
  }
  return parseCatalogueEntryInput(fields);
}

/** Parse and validate an entry's wire fields. Returns null on any field or limit violation. */
export function parseCatalogueEntryInput(raw: unknown): CatalogueEntryInput | null {
  if (!isRecord(raw)) return null;
  if (
    !assertNoExtraKeys(raw, [
      'name',
      'aim',
      'assembly',
      'languages',
      'members',
      'cap',
      'joinRule',
      'online',
      'knock',
    ])
  ) {
    return null;
  }
  const { name, aim, assembly, languages, members, cap, joinRule, online, knock } = raw;
  if (typeof name !== 'string' || name.trim() === '') return null;
  if (typeof aim !== 'string' || aim.trim() === '') return null;
  if (typeof assembly !== 'boolean') return null;
  if (codePointLength(name) > CATALOGUE_NAME_MAX) return null;
  if (codePointLength(aim) > CATALOGUE_AIM_MAX) return null;
  if (!Array.isArray(languages)) return null;
  if (languages.length < 1 || languages.length > CATALOGUE_LANGUAGES_MAX) return null;
  const parsedLanguages: string[] = [];
  for (const language of languages) {
    if (typeof language !== 'string' || !isBcp47Tag(language)) return null;
    parsedLanguages.push(language);
  }
  if (
    typeof members !== 'number' ||
    !Number.isInteger(members) ||
    members < 0 ||
    members > CATALOGUE_MEMBERS_MAX
  ) {
    return null;
  }
  if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 0 || cap > CATALOGUE_CAP_MAX) {
    return null;
  }
  if (
    typeof online !== 'number' ||
    !Number.isInteger(online) ||
    online < 0 ||
    online > CATALOGUE_ONLINE_MAX
  ) {
    return null;
  }
  if (joinRule !== 'knock' && joinRule !== 'invite') return null;

  let parsedKnock: CatalogueKnock | undefined;
  if (joinRule === 'knock') {
    if (!isRecord(knock) || !assertNoExtraKeys(knock, ['roomId', 'knockKey'])) return null;
    const { roomId, knockKey } = knock;
    if (typeof roomId !== 'string' || !ROOM_ID_PATTERN.test(roomId)) return null;
    if (typeof knockKey !== 'string' || !KNOCK_KEY_PATTERN.test(knockKey)) return null;
    try {
      if (b64urlDecode(knockKey).length !== 32) return null;
    } catch {
      return null;
    }
    parsedKnock = { roomId, knockKey };
  } else if (knock !== undefined) {
    // `knock` is only meaningful for a `knock` group.
    return null;
  }

  return {
    name,
    aim,
    assembly,
    languages: parsedLanguages,
    members,
    cap,
    joinRule,
    online,
    ...(parsedKnock ? { knock: parsedKnock } : {}),
  };
}

/** Strip the never-listed `knock` field for a public listing. */
export function catalogueListing(entry: CatalogueEntry): CatalogueListing {
  return {
    id: entry.id,
    name: entry.name,
    aim: entry.aim,
    assembly: entry.assembly,
    languages: [...entry.languages],
    members: entry.members,
    cap: entry.cap,
    joinRule: entry.joinRule,
    online: entry.online,
    refreshedAt: entry.refreshedAt,
  };
}

/** SHA-256 of UTF-8 text, base64url. Used for entry fingerprints and Turnstile session hashes. */
export async function sha256Base64url(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === 'string' ? utf8(value) : value;
  const digest = await catalogueCrypto().subtle.digest('SHA-256', bytes);
  return b64urlEncode(new Uint8Array(digest));
}

/** The entry id: the SHA-256 fingerprint of the catalogue public key (base64url). */
export async function catalogueEntryId(publicKey: string): Promise<string> {
  if (!PUBLIC_KEY_PATTERN.test(publicKey)) {
    throw new Error('Invalid catalogue public key');
  }
  return sha256Base64url(b64urlDecode(publicKey));
}

/**
 * Canonical bytes of a signed entry: a domain-separation prefix followed by a JSON object
 * with a fixed field order. `refreshedAt` is stamped by the server and is not signed.
 */
export function canonicalCatalogueEntryBytes(entry: CatalogueEntryInput, id: string): Uint8Array {
  const ordered = {
    id,
    name: entry.name,
    aim: entry.aim,
    assembly: entry.assembly,
    languages: [...entry.languages],
    members: entry.members,
    cap: entry.cap,
    joinRule: entry.joinRule,
    online: entry.online,
    knock: entry.knock ? { roomId: entry.knock.roomId, knockKey: entry.knock.knockKey } : null,
  };
  return utf8(`${CATALOGUE_SIGNING_DOMAIN}\n${JSON.stringify(ordered)}`);
}

function pkcs8FromSeed(seed: Uint8Array): Uint8Array {
  const key = new Uint8Array(ED25519_PKCS8_PREFIX.length + seed.length);
  key.set(ED25519_PKCS8_PREFIX, 0);
  key.set(seed, ED25519_PKCS8_PREFIX.length);
  return key;
}

function seedFromPkcs8(pkcs8: Uint8Array): Uint8Array {
  if (
    pkcs8.length !== ED25519_PKCS8_PREFIX.length + CATALOGUE_PRIVATE_KEY_BYTES ||
    !ED25519_PKCS8_PREFIX.every((byte, index) => pkcs8[index] === byte)
  ) {
    throw new Error('Unexpected Ed25519 private key encoding');
  }
  return pkcs8.slice(ED25519_PKCS8_PREFIX.length);
}

/** Generate a new Ed25519 catalogue keypair. */
export async function generateCatalogueKeypair(): Promise<CatalogueKeypair> {
  const subtle = catalogueCrypto().subtle;
  const pair = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const privatePkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey));
  const seed = seedFromPkcs8(privatePkcs8);
  if (publicRaw.length !== CATALOGUE_PUBLIC_KEY_BYTES) {
    throw new Error('Unexpected Ed25519 public key length');
  }
  return {
    publicKey: b64urlEncode(publicRaw),
    privateKey: b64urlEncode(seed),
  };
}

/** Sign an entry (without `refreshedAt`); the server stamps `refreshedAt` on receipt. */
export async function signCatalogueEntry(
  entry: CatalogueEntryInput,
  keys: CatalogueKeypair,
): Promise<SignedCatalogueEntry> {
  const parsed = unsignedEntryInput(entry);
  if (!parsed) throw new Error('Invalid catalogue entry');
  if (!PUBLIC_KEY_PATTERN.test(keys.publicKey)) {
    throw new Error('Invalid catalogue public key');
  }
  if (!PRIVATE_KEY_PATTERN.test(keys.privateKey)) {
    throw new Error('Invalid catalogue private key');
  }
  const seed = b64urlDecode(keys.privateKey);
  if (seed.length !== CATALOGUE_PRIVATE_KEY_BYTES) {
    throw new Error('Invalid catalogue private key');
  }
  const id = await catalogueEntryId(keys.publicKey);
  const bytes = canonicalCatalogueEntryBytes(parsed, id);
  const subtle = catalogueCrypto().subtle;
  const privateKey = await subtle.importKey(
    'pkcs8',
    pkcs8FromSeed(seed),
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await subtle.sign({ name: 'Ed25519' }, privateKey, bytes));
  if (signature.length !== CATALOGUE_SIGNATURE_BYTES) {
    throw new Error('Unexpected Ed25519 signature length');
  }
  return {
    publicKey: keys.publicKey,
    entry: parsed,
    signature: b64urlEncode(signature),
  };
}

/**
 * Verify an entry's shape, field limits, id and Ed25519 signature. Returns the verified entry
 * or null; never throws on malformed input.
 */
export async function verifyCatalogueEntry(raw: unknown): Promise<VerifiedCatalogueEntry | null> {
  try {
    if (!isRecord(raw)) return null;
    const { publicKey, signature, entry } = raw;
    if (typeof publicKey !== 'string' || !PUBLIC_KEY_PATTERN.test(publicKey)) return null;
    if (typeof signature !== 'string' || !SIGNATURE_PATTERN.test(signature)) return null;
    const parsed = unsignedEntryInput(entry);
    if (!parsed) return null;

    const publicBytes = b64urlDecode(publicKey);
    if (publicBytes.length !== CATALOGUE_PUBLIC_KEY_BYTES) return null;
    const signatureBytes = b64urlDecode(signature);
    if (signatureBytes.length !== CATALOGUE_SIGNATURE_BYTES) return null;

    const id = await catalogueEntryId(publicKey);
    if (isRecord(entry) && entry['id'] !== undefined && entry['id'] !== id) return null;
    const bytes = canonicalCatalogueEntryBytes(parsed, id);
    const subtle = catalogueCrypto().subtle;
    const key = await subtle.importKey('raw', publicBytes, { name: 'Ed25519' }, false, ['verify']);
    const valid = await subtle.verify({ name: 'Ed25519' }, key, signatureBytes, bytes);
    if (!valid) return null;
    return { id, publicKey, entry: parsed };
  } catch {
    return null;
  }
}

/** Parse the operator word list deploy variable (ADR 0063's `words` rule shape, JSON). */
export function parseCatalogueWordList(value: string | undefined): CatalogueWordList {
  const text = value?.trim() ?? '';
  if (text === '') return EMPTY_CATALOGUE_WORD_LIST;
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !assertNoExtraKeys(parsed, ['match', 'list'])) {
    throw new Error('CATALOGUE_WORD_LIST must be {"match":"word"|"phrase","list":[...]}');
  }
  const { match, list } = parsed;
  if (match !== 'word' && match !== 'phrase') {
    throw new Error('CATALOGUE_WORD_LIST match must be "word" or "phrase"');
  }
  if (!Array.isArray(list) || list.length > CATALOGUE_WORD_LIST_MAX) {
    throw new Error('CATALOGUE_WORD_LIST list must hold at most 200 phrases');
  }
  const phrases: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') throw new Error('CATALOGUE_WORD_LIST phrases must be text');
    const phrase = entry.trim();
    if (phrase === '' || codePointLength(phrase) > CATALOGUE_PHRASE_MAX) {
      throw new Error('CATALOGUE_WORD_LIST phrases must be 1–60 characters');
    }
    phrases.push(phrase);
  }
  return { match, list: phrases };
}

/** Parse a comma- or whitespace-separated list of blocked entry ids. */
export function parseBlockedFingerprints(value: string | undefined): Set<string> {
  const blocked = new Set<string>();
  for (const entry of (value ?? '').split(/[,\s]+/u)) {
    const id = entry.trim();
    if (id !== '') blocked.add(id);
  }
  return blocked;
}

/** Case-folded, Unicode-normalised text for literal phrase matching (ADR 0063's form). */
export function normalizeCatalogueText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

function charBefore(text: string, index: number): string {
  if (index <= 0) return '';
  const code = text.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && index >= 2) return text.slice(index - 2, index);
  return text.slice(index - 1, index);
}

function charAt(text: string, index: number): string {
  if (index >= text.length) return '';
  const codePoint = text.codePointAt(index);
  return codePoint === undefined ? '' : String.fromCodePoint(codePoint);
}

function isWordChar(char: string): boolean {
  return char !== '' && WORD_CHAR.test(char);
}

function phraseMatches(text: string, phrase: string, match: 'word' | 'phrase'): boolean {
  if (phrase === '') return false;
  if (match === 'phrase') return text.includes(phrase);
  let from = 0;
  for (;;) {
    const at = text.indexOf(phrase, from);
    if (at === -1) return false;
    const before = charBefore(text, at);
    const after = charAt(text, at + phrase.length);
    if (!isWordChar(before) && !isWordChar(after)) return true;
    from = at + 1;
  }
}

/** True when the text contains any phrase in the list (literal matching, no regular expressions). */
export function catalogueTextMatchesWordList(text: string, wordList: CatalogueWordList): boolean {
  const normalizedText = normalizeCatalogueText(text);
  for (const phrase of wordList.list) {
    if (phraseMatches(normalizedText, normalizeCatalogueText(phrase), wordList.match)) return true;
  }
  return false;
}

const SCHEME_URL = /[a-z][a-z0-9+.-]*:\/\//i;
const SCHEME_ONLY = /\b(?:mailto|tel):/i;
const WWW_HOST = /(?:^|[^a-z0-9])www\./i;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}\b/;
const BARE_DOMAIN =
  /\b(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})\b/;

/** True when text looks like it carries a URL or email address (after NFKC normalisation). */
export function containsUrlOrEmail(text: string): boolean {
  const normalized = text.normalize('NFKC');
  return (
    SCHEME_URL.test(normalized) ||
    SCHEME_ONLY.test(normalized) ||
    WWW_HOST.test(normalized) ||
    EMAIL.test(normalized) ||
    BARE_DOMAIN.test(normalized)
  );
}

/**
 * The pure publish rules (ADR 0072 §4): length limits, no URLs or email in name/aim, and the
 * operator word list. The client calls the same function to pre-check before signing.
 */
export function cataloguePublishViolation(
  entry: Pick<CatalogueEntryInput, 'name' | 'aim'>,
  wordList: CatalogueWordList = EMPTY_CATALOGUE_WORD_LIST,
): CataloguePublishViolation | null {
  if (entry.name.trim() === '' || codePointLength(entry.name) > CATALOGUE_NAME_MAX) {
    return { code: 'name-length', field: 'name' };
  }
  if (entry.aim.trim() === '' || codePointLength(entry.aim) > CATALOGUE_AIM_MAX) {
    return { code: 'aim-length', field: 'aim' };
  }
  if (containsUrlOrEmail(entry.name)) return { code: 'url-or-email', field: 'name' };
  if (containsUrlOrEmail(entry.aim)) return { code: 'url-or-email', field: 'aim' };
  if (catalogueTextMatchesWordList(entry.name, wordList)) {
    return { code: 'word-list', field: 'name' };
  }
  if (catalogueTextMatchesWordList(entry.aim, wordList)) {
    return { code: 'word-list', field: 'aim' };
  }
  return null;
}

/** Whether an entry's language tag satisfies a language filter (exact or prefix match). */
export function catalogueLanguageMatches(tag: string, filter: string): boolean {
  const normalizedTag = tag.toLowerCase();
  const normalizedFilter = filter.trim().toLowerCase();
  if (normalizedFilter === '') return true;
  return normalizedTag === normalizedFilter || normalizedTag.startsWith(`${normalizedFilter}-`);
}

/** Build the knock-only link (ADR 0070): `/r/<roomId>#n=<knockKey>`. */
export function catalogueKnockLink(origin: string, knock: CatalogueKnock): string {
  const url = new URL(`r/${encodeURIComponent(knock.roomId)}`, `${origin.replace(/\/$/, '')}/`);
  url.hash = `n=${knock.knockKey}`;
  return url.toString();
}
