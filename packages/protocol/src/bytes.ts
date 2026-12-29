/**
 * Cross-runtime primitives: WebCrypto access and base64url encoding.
 *
 * The same code runs in browsers (`crypto.subtle`), Cloudflare Workers
 * (`globalThis.crypto` and `atob`/`btoa`) and Node 22+ (global `crypto`, `Buffer`). No
 * platform module is ever imported, so bundling works everywhere and no dependency is
 * needed.
 */

/** Minimal structural type for the WebCrypto surface used here. */
export interface WebCryptoKey {
  readonly algorithm: { readonly name: string };
  readonly type: string;
}

/** A JWK object, passed through to WebCrypto untouched (used for deterministic test vectors). */
export type JsonWebKeyLike = Readonly<Record<string, unknown>>;

export interface WebCryptoKeyPair {
  readonly publicKey: WebCryptoKey;
  readonly privateKey: WebCryptoKey;
}

export interface WebCryptoLike {
  readonly subtle: {
    importKey(
      format: 'raw' | 'pkcs8' | 'jwk',
      keyData: Uint8Array | JsonWebKeyLike,
      algorithm: string | { readonly name: string; readonly namedCurve?: string },
      extractable: boolean,
      keyUsages: string[],
    ): Promise<WebCryptoKey>;
    generateKey(
      algorithm: string | { readonly name: string; readonly namedCurve?: string },
      extractable: boolean,
      keyUsages: string[],
    ): Promise<WebCryptoKeyPair>;
    exportKey(format: 'raw' | 'jwk', key: WebCryptoKey): Promise<ArrayBuffer | JsonWebKeyLike>;
    deriveBits(algorithm: object, baseKey: WebCryptoKey, length: number): Promise<ArrayBuffer>;
    encrypt(algorithm: object, key: WebCryptoKey, data: Uint8Array): Promise<ArrayBuffer>;
    decrypt(algorithm: object, key: WebCryptoKey, data: Uint8Array): Promise<ArrayBuffer>;
    sign(algorithm: string | object, key: WebCryptoKey, data: Uint8Array): Promise<ArrayBuffer>;
    verify(
      algorithm: string | object,
      key: WebCryptoKey,
      signature: Uint8Array,
      data: Uint8Array,
    ): Promise<boolean>;
  };
  getRandomValues<T extends ArrayBufferView | null>(array: T): T;
}

/**
 * Resolve `crypto` lazily: Node loads the global on demand, and callers running in an
 * exotic runtime can still supply it.
 */
export function getCrypto(): WebCryptoLike {
  const candidate = (globalThis as { crypto?: WebCryptoLike }).crypto;
  if (!candidate || typeof candidate.subtle?.importKey !== 'function') {
    throw new Error(
      'Web Crypto is unavailable: this runtime needs `crypto.subtle` (browser, Worker or Node 22+)',
    );
  }
  return candidate;
}

/** Cryptographically random bytes. */
export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  return bytes;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding (RFC 4648 §5). Works without `btoa`/`Buffer`. */
export function b64urlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += ALPHABET[b0 >> 2];
    out += ALPHABET[((b0 & 0b11) << 4) | ((b1 ?? 0) >> 4)];
    if (b1 === undefined) break;
    out += ALPHABET[((b1 & 0b1111) << 2) | ((b2 ?? 0) >> 6)];
    if (b2 === undefined) break;
    out += ALPHABET[b2 & 0b111111];
  }
  return out;
}

/** Strict base64url decode; throws on any foreign character. */
export function b64urlDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new Error('Invalid base64url text');
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = ALPHABET.indexOf(char);
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** UTF-8 encode without relying on `TextEncoder` being global (it always is, but be explicit). */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** UTF-8 decode that rejects malformed input. */
export function fromUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
}
