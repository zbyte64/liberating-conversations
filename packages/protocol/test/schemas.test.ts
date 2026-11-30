import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  clientFrameSchema,
  messageBodySchema,
  parseMessageBody,
  schemaEntries,
  serverFrameSchema,
  signalBodySchema,
  toJsonSchemas,
} from '../src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SPEC_DIR = path.join(ROOT, 'spec', 'protocol', 'schemas');

describe('generated JSON Schemas', () => {
  const generated = toJsonSchemas();

  it('are committed and current (fails when the protocol changed but the spec did not)', () => {
    const stale: string[] = [];
    for (const [name, content] of Object.entries(generated)) {
      const file = path.join(SPEC_DIR, name);
      if (!existsSync(file) || readFileSync(file, 'utf8') !== content) stale.push(name);
    }
    expect(stale, 'run `pnpm generate:schemas` and commit spec/protocol/schemas/').toEqual([]);
  });

  it('cover every message body and frame type', () => {
    const body = generated['message-body.schema.json'] ?? '';
    for (const type of [
      'chat',
      'ping',
      'pong',
      'knock',
      'admit',
      'deny',
      'roster',
      'clock-ping',
      'clock-pong',
      'resync',
    ]) {
      expect(body).toContain(`"const": "${type}"`);
    }
    const server = generated['server-frame.schema.json'] ?? '';
    for (const type of ['welcome', 'presence', 'chat', 'error']) {
      expect(server).toContain(`"const": "${type}"`);
    }
  });

  it('is a draft 2020-12 document without a baked-in origin', () => {
    for (const [name, content] of Object.entries(generated)) {
      expect(content, name).toContain('"$schema": "https://json-schema.org/draft/2020-12/schema"');
      expect(content, name).toContain(`"$id": "spec/protocol/schemas/${name}"`);
      expect(content, name).not.toMatch(/"\$id": "https?:/);
    }
  });

  it('declares only schemas that exist', () => {
    for (const entry of schemaEntries) {
      expect(generated[entry.file], entry.file).toBeDefined();
    }
  });
});

describe('schema validation', () => {
  it('accepts a valid knock and rejects a nameless one', () => {
    const knock = {
      type: 'knock',
      seq: 1,
      clock: { offset: 0, age: 0 },
      name: 'Ada',
      kind: 'browser',
    };
    expect(parseMessageBody(knock)).toEqual(knock);
    expect(messageBodySchema.safeParse({ ...knock, name: '' }).success).toBe(false);
    expect(messageBodySchema.safeParse({ ...knock, kind: 'robot' }).success).toBe(false);
  });

  it('rejects unknown message types', () => {
    expect(parseMessageBody({ type: 'advanceStep', seq: 1 })).toBeNull();
    expect(parseMessageBody('string')).toBeNull();
  });

  it('validates signal bodies', () => {
    expect(signalBodySchema.safeParse({ description: { type: 'offer', sdp: 'v=0' } }).success).toBe(
      true,
    );
    expect(
      signalBodySchema.safeParse({ candidate: { candidate: 'candidate:1 1 udp' } }).success,
    ).toBe(true);
    expect(signalBodySchema.safeParse({}).success).toBe(false);
  });

  it('validates client and server frames', () => {
    expect(clientFrameSchema.safeParse({ type: 'hello', v: '0.1' }).success).toBe(true);
    expect(clientFrameSchema.safeParse({ type: 'hello' }).success).toBe(false);
    expect(serverFrameSchema.safeParse({ type: 'presence', peers: ['p1', 'p2'] }).success).toBe(
      true,
    );
    expect(
      serverFrameSchema.safeParse({ type: 'presence', peers: ['not a peer id'] }).success,
    ).toBe(false);
    expect(
      serverFrameSchema.safeParse({ type: 'error', code: 'invalid_message', message: 'nope' })
        .success,
    ).toBe(true);
  });
});
