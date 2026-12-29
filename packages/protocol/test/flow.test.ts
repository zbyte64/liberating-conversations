import { describe, expect, it } from 'vitest';

import {
  appMessageSchema,
  commandSchema,
  FLOW_TOPIC,
  flowCommandMessageSchema,
  flowElectionMessageSchema,
  flowEventMessageSchema,
  flowHandoffMessageSchema,
  flowHostElectedMessageSchema,
  flowKnockMessageSchema,
  flowRefusalMessageSchema,
  flowReplicaAckMessageSchema,
  flowReplicaGapMessageSchema,
  flowReplicaSnapshotMessageSchema,
  flowReplicateMessageSchema,
  flowSnapshotMessageSchema,
  flowSnapshotRequestMessageSchema,
  flowWelcomeMessageSchema,
  messageBodySchema,
  parseMessageBody,
} from '../src/index.js';

const clock = { offset: 0, age: 0 };

describe('flow engine bodies (Phase 2 wiring)', () => {
  it('accepts a well-formed command payload', () => {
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

  it('rejects a malformed command payload at the envelope', () => {
    const envelope = { type: 'flow-command', seq: 1, clock, command: 'postNote' };
    // Missing a required field, an unknown command type, and a payload that is not even an object.
    for (const payload of [{ type: 'postNote' }, { type: 'not-a-command' }, {}, 'postNote', null]) {
      expect(
        flowCommandMessageSchema.safeParse({ ...envelope, payload }).success,
        JSON.stringify(payload),
      ).toBe(false);
    }
    expect(
      flowCommandMessageSchema.safeParse({
        ...envelope,
        payload: { type: 'postNote', artifactId: 'notes', ink: 9 },
      }).success,
    ).toBe(false);
    expect(
      flowCommandMessageSchema.safeParse({
        ...envelope,
        command: 'vote',
        payload: { type: 'vote', artifactId: 'dots', forOwner: 'p2', forId: 'n1', side: 'maybe' },
      }).success,
    ).toBe(false);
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
        requested: ['observe'],
      }).success,
    ).toBe(true);
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: ['relay'],
      }).success,
    ).toBe(true);
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: Array.from({ length: 11 }, () => 'observe'),
      }).success,
    ).toBe(false);
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: ['not-a-capability'],
      }).success,
    ).toBe(false);
    // An agent peer names itself and says what kind of peer it is (Phase 6).
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: ['observe', 'contribute', 'organize'],
        agent: true,
        kind: 'bridge',
        name: 'Claude',
      }).success,
    ).toBe(true);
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
    expect(
      flowCommandMessageSchema.safeParse({
        type: 'flow-command',
        seq: 1,
        clock,
        command: 'x',
        payload: { type: 'x' },
      }).success,
    ).toBe(false);
  });
});

/**
 * Phase 4 resilience bodies (ADR 0026): replication, acknowledgement, snapshots, gaps,
 * election, handoff and promotion. Every one travels on the same sealed `app` topic as the
 * Phase 2 flow bodies and is validated by the same discriminated union.
 */
describe('resilience bodies (Phase 4)', () => {
  const state = { sessionId: 's', seq: 4, roster: [] };
  const snapshot = { seq: 4, at: 10, state };
  const event = { seq: 5, at: 11, by: 'host', event: { type: 'lobbyDenied', peer: 'p' } };

  it('replicates a snapshot and the events after it', () => {
    const body = {
      type: 'flow-replicate',
      seq: 1,
      clock,
      snapshot,
      events: [event],
    };
    expect(flowReplicateMessageSchema.safeParse(body).success).toBe(true);
    expect(parseMessageBody(body)).toMatchObject({ type: 'flow-replicate' });
    // The events default to none, so a snapshot-only message is valid.
    expect(
      flowReplicateMessageSchema.safeParse({ type: 'flow-replicate', seq: 1, clock, snapshot })
        .success,
    ).toBe(true);
  });

  it('acknowledges through a seq the deputy now holds', () => {
    const body = { type: 'flow-replica-ack', seq: 1, clock, throughSeq: 5 };
    expect(flowReplicaAckMessageSchema.safeParse(body).success).toBe(true);
    expect(parseMessageBody(body)).toMatchObject({ type: 'flow-replica-ack', throughSeq: 5 });
    expect(
      flowReplicaAckMessageSchema.safeParse({ type: 'flow-replica-ack', seq: 1, clock }).success,
    ).toBe(false);
  });

  it('answers a host with the replica it already holds, and reports a hole', () => {
    expect(
      flowReplicaSnapshotMessageSchema.safeParse({
        type: 'flow-replica-snapshot',
        seq: 1,
        clock,
        snapshot,
      }).success,
    ).toBe(true);
    // A gap names the last seq the replica applied: the host resends after it.
    const gap = { type: 'flow-replica-gap', seq: 1, clock, afterSeq: 3 };
    expect(flowReplicaGapMessageSchema.safeParse(gap).success).toBe(true);
    expect(parseMessageBody(gap)).toMatchObject({ type: 'flow-replica-gap', afterSeq: 3 });
  });

  it('announces the deputy and the heartbeat, and promotes by election', () => {
    const election = {
      type: 'flow-election',
      seq: 1,
      clock,
      deputy: 'peer-abc',
      term: 2,
      heartbeatAt: 1_000,
    };
    expect(flowElectionMessageSchema.safeParse(election).success).toBe(true);
    // No eligible deputy is a real state (the host is alone), not an error.
    expect(flowElectionMessageSchema.safeParse({ ...election, deputy: null }).success).toBe(true);
    const elected = { type: 'flow-host-elected', seq: 1, clock, peer: 'peer-abc', term: 3 };
    expect(flowHostElectedMessageSchema.safeParse(elected).success).toBe(true);
    expect(parseMessageBody(elected)).toMatchObject({
      type: 'flow-host-elected',
      peer: 'peer-abc',
      term: 3,
    });
  });

  it('hands the state over with the next term', () => {
    const handoff = { type: 'flow-handoff', seq: 1, clock, term: 3, snapshot };
    expect(flowHandoffMessageSchema.safeParse(handoff).success).toBe(true);
    expect(parseMessageBody(handoff)).toMatchObject({ type: 'flow-handoff', term: 3 });
    expect(
      flowHandoffMessageSchema.safeParse({ type: 'flow-handoff', seq: 1, clock, term: 3 }).success,
    ).toBe(false);
  });
});

describe('knock-only flow bodies (ADR 0070)', () => {
  const clock = { offset: 0, age: 0 };
  const ephemeralKey = 'A'.repeat(87);

  it('accepts a knock-key flow-knock with its ephemeral key and via', () => {
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: ['observe'],
        name: 'Lin',
        via: 'knock',
        ephemeralKey,
      }).success,
    ).toBe(true);
    expect(
      flowKnockMessageSchema.safeParse({
        type: 'flow-knock',
        seq: 0,
        clock,
        requested: [],
        ephemeralKey: 'short',
      }).success,
    ).toBe(false);
  });

  it('accepts a flow-welcome ciphertext and the rotateKnockLink command', () => {
    expect(
      flowWelcomeMessageSchema.safeParse({
        type: 'flow-welcome',
        seq: 0,
        clock,
        welcome: { ephemeralKey, iv: 'A'.repeat(16), ct: 'ciphertext' },
      }).success,
    ).toBe(true);
    expect(
      flowWelcomeMessageSchema.safeParse({
        type: 'flow-welcome',
        seq: 0,
        clock,
        welcome: { ephemeralKey, iv: 'short', ct: 'ciphertext' },
      }).success,
    ).toBe(false);
    expect(commandSchema.safeParse({ type: 'rotateKnockLink' }).success).toBe(true);
    expect(
      parseMessageBody({
        type: 'flow-welcome',
        seq: 0,
        clock,
        welcome: { ephemeralKey, iv: 'A'.repeat(16), ct: 'x' },
      }),
    ).toMatchObject({ type: 'flow-welcome' });
  });
});
