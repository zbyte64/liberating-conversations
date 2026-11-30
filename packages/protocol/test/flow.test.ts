import { describe, expect, it } from 'vitest';

import {
  appMessageSchema,
  FLOW_TOPIC,
  flowCommandMessageSchema,
  flowEventMessageSchema,
  flowKnockMessageSchema,
  flowRefusalMessageSchema,
  flowSnapshotMessageSchema,
  flowSnapshotRequestMessageSchema,
  messageBodySchema,
  parseMessageBody,
} from '../src/index.js';

const clock = { offset: 0, age: 0 };

describe('flow engine bodies (Phase 2 wiring)', () => {
  it('accepts a command and keeps its payload opaque', () => {
    const body = {
      type: 'flow-command',
      seq: 1,
      clock,
      command: 'postNote',
      payload: { type: 'postNote', artifactId: 'notes', text: 'a note' },
    };
    expect(flowCommandMessageSchema.safeParse(body).success).toBe(true);
    expect(parseMessageBody(body)).toMatchObject({ type: 'flow-command', command: 'postNote' });
  });

  it('rejects a command without its envelope fields', () => {
    expect(flowCommandMessageSchema.safeParse({ type: 'flow-command', command: 'x' }).success).toBe(
      false,
    );
    expect(
      flowCommandMessageSchema.safeParse({
        ...{ type: 'flow-command', seq: 1 },
        command: '',
        payload: {},
      }).success,
    ).toBe(false);
  });

  it('accepts a batch of sequenced events with monotonic seqs', () => {
    const body = {
      type: 'flow-event',
      seq: 2,
      clock,
      events: [
        { seq: 4, at: 1, by: 'host', event: { type: 'timerChanged', timer: null } },
        { seq: 5, at: 2, by: 'host', event: { type: 'stepStarted', stepIndex: 1 } },
      ],
    };
    expect(flowEventMessageSchema.safeParse(body).success).toBe(true);
    expect(
      flowEventMessageSchema.safeParse({ ...body, events: [] }).success,
      'an empty batch is not a broadcast',
    ).toBe(false);
  });

  it('accepts a snapshot request and answer', () => {
    expect(
      flowSnapshotRequestMessageSchema.safeParse({
        type: 'flow-snapshot-request',
        seq: 0,
        clock,
        afterSeq: 7,
      }).success,
    ).toBe(true);
    expect(
      flowSnapshotMessageSchema.safeParse({
        type: 'flow-snapshot',
        seq: 0,
        clock,
        snapshot: { seq: 9, at: 100, state: { sessionId: 's', roster: [] } },
      }).success,
    ).toBe(true);
    expect(
      flowSnapshotMessageSchema.safeParse({ type: 'flow-snapshot', seq: 0, snapshot: { seq: -1 } })
        .success,
    ).toBe(false);
  });

  it('accepts a knock with requested capabilities and a refusal', () => {
    expect(
      flowKnockMessageSchema.safeParse({ type: 'flow-knock', seq: 0, clock, requested: [] })
        .success,
    ).toBe(true);
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: ['not-a-capability'],
      }).success,
    ).toBe(false);
    expect(
      flowRefusalMessageSchema.safeParse({
        type: 'flow-refusal',
        seq: 0,
        clock,
        command: 'kick',
        reason: 'cannot-target-host',
      }).success,
    ).toBe(true);
  });

  it('is part of the message-body union and round-trips through it', () => {
    for (const body of [
      {
        type: 'flow-command',
        seq: 0,
        clock,
        command: 'advanceStep',
        payload: { type: 'advanceStep' },
      },
      { type: 'flow-knock', seq: 0, clock, requested: ['facilitate'] },
      { type: 'flow-snapshot-request', seq: 0, clock, afterSeq: 3 },
    ]) {
      expect(messageBodySchema.safeParse(body).success, body.type).toBe(true);
    }
  });

  it('carries a generic application message on a topic', () => {
    expect(
      appMessageSchema.safeParse({
        type: 'app',
        seq: 3,
        clock,
        topic: FLOW_TOPIC,
        payload: { kind: 'whatever' },
      }).success,
    ).toBe(true);
    expect(
      appMessageSchema.safeParse({ type: 'app', seq: 3, clock, topic: 'Not A Topic', payload: {} })
        .success,
    ).toBe(false);
  });

  it('requires the sender clock on every app and flow body', () => {
    expect(
      appMessageSchema.safeParse({ type: 'app', seq: 1, topic: 'flow', payload: {} }).success,
    ).toBe(false);
    expect(
      flowCommandMessageSchema.safeParse({
        type: 'flow-command',
        seq: 1,
        command: 'x',
        payload: {},
      }).success,
    ).toBe(false);
  });
});
