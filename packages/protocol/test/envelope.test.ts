import { describe, expect, it } from 'vitest';

import {
  PROTOCOL_VERSION,
  checkVersion,
  envelopeSchema,
  generateRoomKey,
  parseEnvelope,
  parseEnvelopeJson,
  sealMessage,
  unsealMessage,
  type ChatBody,
} from '../src/index.js';

const roomKey = generateRoomKey();
const roomId = 'room_abcdefghijklmnop';

async function chat(seq: number, body: ChatBody, to?: string) {
  return sealMessage(
    roomKey,
    { v: PROTOCOL_VERSION, roomId, from: 'p1', ...(to ? { to } : {}), seq, type: 'relay' },
    body,
  );
}

describe('envelope', () => {
  it('round-trips an encrypted chat message', async () => {
    const envelope = await chat(3, {
      type: 'chat',
      seq: 3,
      clock: { offset: 0, age: 0 },
      body: 'hi',
    });
    expect(envelopeSchema.safeParse(envelope).success).toBe(true);
    // The relay sees only ciphertext.
    expect(JSON.stringify(envelope)).not.toContain('"hi"');
    const opened = await unsealMessage(roomKey, envelope);
    expect(opened.ok).toBe(true);
    if (opened.ok && 'type' in opened.body) expect(opened.body.type).toBe('chat');
  });

  it('rejects malformed envelopes without throwing', () => {
    expect(parseEnvelope({})).toBeNull();
    expect(parseEnvelope(null)).toBeNull();
    expect(parseEnvelope({ v: '0.1' })).toBeNull();
    expect(parseEnvelopeJson('not json')).toBeNull();
    expect(parseEnvelopeJson(JSON.stringify({ v: 1 }))).toBeNull();
    expect(parseEnvelopeJson('x'.repeat(600_000))).toBeNull();
  });

  it('rejects a wrong version, wrong type and oversized fields', async () => {
    const envelope = await chat(1, {
      type: 'chat',
      seq: 1,
      clock: { offset: 0, age: 0 },
      body: 'x',
    });
    expect(parseEnvelope({ ...envelope, v: 'zero' })).toBeNull();
    expect(parseEnvelope({ ...envelope, type: 'unknown' })).toBeNull();
    expect(parseEnvelope({ ...envelope, from: 'has space' })).toBeNull();
    expect(parseEnvelope({ ...envelope, seq: -1 })).toBeNull();
  });

  it('rejects a tampered ciphertext and a mismatched sender', async () => {
    const envelope = await chat(1, {
      type: 'chat',
      seq: 1,
      clock: { offset: 0, age: 0 },
      body: 'x',
    });
    const tampered = { ...envelope, payload: { ...envelope.payload, ct: 'AAAA' } };
    const failed = await unsealMessage(roomKey, tampered);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toBe('decrypt_failed');
    const impersonated = await unsealMessage(roomKey, envelope, { from: 'p2' });
    expect(impersonated.ok).toBe(false);
  });

  it('rejects a valid envelope whose inner body is invalid', async () => {
    const envelope = await sealMessage(
      roomKey,
      { v: PROTOCOL_VERSION, roomId, from: 'p1', seq: 1, type: 'relay' },
      { type: 'chat' } as unknown as ChatBody,
    );
    const opened = await unsealMessage(roomKey, envelope);
    expect(opened.ok).toBe(false);
    if (!opened.ok) expect(opened.error).toBe('invalid_body');
  });
});

describe('version negotiation', () => {
  it('accepts the same major and refuses a different one', () => {
    expect(checkVersion(PROTOCOL_VERSION)).toEqual({
      ok: true,
      peer: PROTOCOL_VERSION,
      compat: 'exact',
    });
    expect(checkVersion('0.5')).toMatchObject({ ok: true, compat: 'newer' });
    const refused = checkVersion('1.0');
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error).toBe('major_mismatch');
      expect(refused.message).toMatch(/incompatible/);
    }
    expect(checkVersion('v0').ok).toBe(false);
  });
});
