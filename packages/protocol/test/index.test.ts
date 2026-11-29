import { describe, expect, it } from 'vitest';

import { PROTOCOL_VERSION, type Envelope } from '../src/index.js';

describe('@libcon/protocol package skeleton', () => {
  it('exports a semver protocol version', () => {
    expect(PROTOCOL_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('can type an envelope', () => {
    const envelope: Envelope<{ hello: string }> = {
      v: PROTOCOL_VERSION,
      roomId: 'room-1',
      from: 'peer-1',
      seq: 1,
      type: 'hello',
      payload: { hello: 'world' },
    };
    expect(envelope.payload.hello).toBe('world');
  });
});
