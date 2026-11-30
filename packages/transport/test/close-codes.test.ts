import { afterEach, describe, expect, it } from 'vitest';

/**
 * The WebSocket close codes the transport is allowed to send.
 *
 * `dropNetwork()` closes a socket on purpose. The WHATWG WebSocket API — Node's global
 * `WebSocket` and every browser — only accepts application codes 1000 and 3000–4999 when the
 * caller closes: 1005 and 1006 are reserved for "the connection was lost" and are never sent
 * by a caller, so `close(1006)` throws `InvalidAccessError` *and closes nothing*. A drop that
 * silently does nothing leaves the peer "connected" and the reconnect never starts, so the
 * code is pinned here rather than only in the end-to-end harness.
 */

const RESERVED = new Set([1005, 1006, 1015]);

function isValidSendableCode(code: number | undefined): boolean {
  if (code === undefined) return true;
  if (RESERVED.has(code)) return false;
  return code === 1000 || (code >= 3000 && code <= 4999);
}

/** The literal codes the transport uses, read from its source (regex, no module needed). */
async function closeCodesIn(path: string): Promise<number[]> {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  return [...source.matchAll(/\.close\(\s*(\d{4})/g)].map((match) => Number(match[1]));
}

describe('websocket close codes sent by the transport', () => {
  const checks: Array<{ file: string }> = [];
  afterEach(() => {
    checks.length = 0;
  });

  it('dropNetwork uses a code the platform actually accepts', async () => {
    const codes = await closeCodesIn('../src/participant.ts');
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect(isValidSendableCode(code), `participant.ts closes with reserved code ${code}`).toBe(
        true,
      );
    }
  });

  it('the loopback and fake sockets never send a reserved code either', async () => {
    for (const file of ['../src/webrtc.ts', '../test/fake-relay.ts']) {
      for (const code of await closeCodesIn(file)) {
        expect(isValidSendableCode(code), `${file} closes with reserved code ${code}`).toBe(true);
      }
    }
  });

  it('a fake socket models the platform by rejecting 1006 (so tests cannot rely on it)', () => {
    const fake = {
      close(code?: number): void {
        if (code !== undefined && !isValidSendableCode(code))
          throw new Error('InvalidAccessError: invalid code');
      },
    };
    expect(() => fake.close(1006)).toThrow(/InvalidAccessError/);
    expect(() => fake.close(1000)).not.toThrow();
    expect(() => fake.close(4000)).not.toThrow();
  });
});
