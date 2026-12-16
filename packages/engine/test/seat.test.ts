import { describe, expect, it } from 'vitest';
import { isSeatValue, seatHash, sha256 } from '../src/seat.js';

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

describe('sha256', () => {
  it('matches the FIPS 180-4 vectors, including a two-block message', () => {
    expect(hex(sha256(new TextEncoder().encode('')))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(
      hex(
        sha256(
          new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
        ),
      ),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

describe('seat hashes', () => {
  it('hashes a secret to a 64-hex value, and only the same secret hashes the same', () => {
    const secret = 'a'.repeat(64);
    const hash = seatHash(secret);
    expect(isSeatValue(hash)).toBe(true);
    expect(seatHash(secret)).toBe(hash);
    expect(seatHash('b'.repeat(64))).not.toBe(hash);
  });

  it('rejects values that are not 64 lowercase hex digits', () => {
    expect(isSeatValue('ABC')).toBe(false);
    expect(isSeatValue('g'.repeat(64))).toBe(false);
    expect(isSeatValue(undefined)).toBe(false);
  });
});
