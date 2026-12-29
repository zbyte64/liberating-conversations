/**
 * Per-group keys (ADR 0069): challenges and replay, bindKey and the closed secret path,
 * key-required knocks, removed-key drops, ledger ownership by key, rebind-seat under consent,
 * and a personal-link secret spent on first open.
 */
import { describe, expect, it } from 'vitest';
import { deriveIdentitySeed, identityFromSeed, signIdentityChallenge } from '@libcon/protocol';

import {
  charterOf,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  HOST_CAPABILITIES,
  ledgerOf,
  processChangeTallyOf,
  seedLedger,
  seatHash,
  SessionHost,
  type Ledger,
  type LsStringPlan,
  type SessionMember,
} from '../src/index.js';
import { engineFixture, FIXTURE } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const NOW = Date.UTC(2026, 11, 29, 12, 0, 0);
const ROOM = 'key-room';
const SEAT_SECRET = 'ab'.repeat(32);
const SEAT = seatHash(SEAT_SECRET);

async function identityFor(fill: number) {
  const seed = await deriveIdentitySeed(new Uint8Array(32).fill(fill));
  const identity = await identityFromSeed(seed);
  return { ...identity, seed };
}

function stringPlan(): LsStringPlan {
  return {
    id: 'key-string',
    title: 'Key test',
    summary: 'One fixture.',
    invitation: 'What shall we decide?',
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: [{ structureId: FIXTURE, run: 'full', carryOver: [] }],
    structures: [engineFixture],
  };
}

function ledgerWith(
  entries: Partial<Ledger> & { charterKeys?: boolean; removalKey?: string },
): Ledger {
  const boards = [
    {
      id: 'decisions',
      label: 'Decisions',
      entries: [
        ...(entries.charterKeys === true
          ? [
              {
                text: 'Keys for this group.',
                by: { name: 'Host', peer: 'host' },
                at: NOW,
                charter: { field: 'identity' as const, value: 'keys' as const },
              },
            ]
          : []),
      ],
    },
    ...(entries.boards ?? []),
  ];
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: ROOM,
    exportedAt: NOW,
    boards,
    commitments: entries.commitments ?? [],
    ...(entries.removals !== undefined
      ? { removals: entries.removals }
      : entries.removalKey !== undefined
        ? {
            removals: [{ name: 'Removed', key: entries.removalKey, review: '2027-06-01' }],
          }
        : {}),
  };
}

interface Sent {
  readonly to: string;
  readonly body: Record<string, unknown>;
}

function makeFlow(options: { readonly keyRoom?: boolean; readonly removalKey?: string } = {}): {
  flow: FlowHost;
  sent: Sent[];
  clock: ReturnType<typeof fixedClock>;
} {
  const sent: Sent[] = [];
  const clock = fixedClock(NOW);
  const flow = new FlowHost({
    sessionId: ROOM,
    stateHost: 'host',
    selfPeerId: 'host',
    transport: {
      send: (to, body) => {
        sent.push({ to, body });
      },
      broadcast: (body) => {
        sent.push({ to: '*', body });
      },
    },
    clock,
  });
  flow.run('host', {
    type: 'start',
    structureId: FIXTURE,
    string: stringPlan(),
    ledger: ledgerWith({
      charterKeys: options.keyRoom === true,
      ...(options.removalKey !== undefined ? { removalKey: options.removalKey } : {}),
    }),
  });
  return { flow, sent, clock };
}

function lastChallenge(sent: readonly Sent[], peer: string): string {
  const challenges = sent.filter(
    (entry) => entry.to === peer && entry.body['type'] === 'flow-challenge',
  );
  const last = challenges.at(-1);
  if (last === undefined) throw new Error('no challenge sent');
  return String(last.body['nonce']);
}

function refusalFor(sent: readonly Sent[], peer: string, command: string): string | undefined {
  return sent
    .filter((entry) => entry.to === peer && entry.body['type'] === 'flow-refusal')
    .map((entry) => entry.body)
    .filter((body) => body['command'] === command)
    .at(-1)?.['reason'] as string | undefined;
}

describe('challenge signing and replay (ADR 0069 §2)', () => {
  it('admits a key-group knock only after a signed challenge, and refuses a replay', async () => {
    const { flow, sent } = makeFlow({ keyRoom: true });
    expect(charterOf(flow.state)?.identity).toBe('keys');
    const ada = await identityFor(1);
    // No key: refused key-required, with a lobby challenge issued.
    await flow.receive({
      from: 'p1',
      body: { type: 'flow-knock', requested: [], name: 'Ada', via: 'key' },
    });
    expect(refusalFor(sent, 'p1', 'flow-knock')).toBe('key-required');
    let nonce = lastChallenge(sent, 'p1');
    let sig = await signIdentityChallenge(ada.seed, {
      nonce,
      roomId: ROOM,
      peerId: 'p1',
    });
    await flow.receive({
      from: 'p1',
      body: { type: 'flow-knock', requested: [], name: 'Ada', key: ada.did, sig, via: 'key' },
    });
    const knock = flow.state.lobby.find((entry) => entry.peer === 'p1');
    expect(knock?.key).toBe(ada.did);
    expect(knock?.via).toBe('key');

    // Replaying the same signature (already spent nonce) is refused.
    await flow.receive({
      from: 'p1',
      body: { type: 'flow-knock', requested: [], name: 'Ada', key: ada.did, sig, via: 'key' },
    });
    expect(refusalFor(sent, 'p1', 'flow-knock')).toBe('key-required');
    expect(flow.state.lobby.filter((entry) => entry.peer === 'p1')).toHaveLength(1);

    // A fresh challenge lets the knocker answer again (a knock-only link too).
    nonce = lastChallenge(sent, 'p1');
    sig = await signIdentityChallenge(ada.seed, { nonce, roomId: ROOM, peerId: 'p1' });
    await flow.receive({
      from: 'p1',
      body: { type: 'flow-knock', requested: [], name: 'Ada', key: ada.did, sig, via: 'knock' },
    });
    expect(flow.state.lobby.find((entry) => entry.peer === 'p1')?.via).toBe('knock');
  });

  it('refuses a key-group knock with a bad signature and drops a removed key', async () => {
    const removed = await identityFor(9);
    const { flow, sent } = makeFlow({ keyRoom: true, removalKey: removed.did });
    const other = await identityFor(2);
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    const nonce = lastChallenge(sent, 'p2');
    const bad = await signIdentityChallenge(other.seed, {
      nonce,
      roomId: 'another-room',
      peerId: 'p2',
    });
    await flow.receive({
      from: 'p2',
      body: { type: 'flow-knock', requested: [], name: 'Bo', key: other.did, sig: bad },
    });
    expect(refusalFor(sent, 'p2', 'flow-knock')).toBe('key-required');

    // Removed key: a valid signature still cannot enter the lobby.
    await flow.receive({ from: 'p3', body: { type: 'flow-challenge-request' } });
    const removedNonce = lastChallenge(sent, 'p3');
    const removedSig = await signIdentityChallenge(removed.seed, {
      nonce: removedNonce,
      roomId: ROOM,
      peerId: 'p3',
    });
    await flow.receive({
      from: 'p3',
      body: { type: 'flow-knock', requested: [], name: 'R', key: removed.did, sig: removedSig },
    });
    expect(flow.state.lobby.some((entry) => entry.peer === 'p3')).toBe(false);
  });
});

describe('bindKey and the closed secret path (ADR 0069 §2)', () => {
  it('binds a key while holding a seat, then refuses the secret path', async () => {
    const { flow, sent } = makeFlow();
    flow.admitPeer('p2', 'Bo', { seat: SEAT });
    const bo = await identityFor(3);
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    let nonce = lastChallenge(sent, 'p2');
    let sig = await signIdentityChallenge(bo.seed, { nonce, roomId: ROOM, peerId: 'p2' });
    await flow.receive({
      from: 'p2',
      body: {
        type: 'flow-command',
        command: 'bindKey',
        payload: { type: 'bindKey', key: bo.did, sig },
      },
    });
    expect(flow.state.roster.find((member) => member.peer === 'p2')?.key).toBe(bo.did);

    // The seat secret path is closed now.
    await flow.receive({
      from: 'p3',
      body: { type: 'flow-identity', peer: 'p3', secret: SEAT_SECRET },
    });
    expect(refusalFor(sent, 'p3', 'flow-identity')).toBe('key-required');
    expect(flow.state.roster.some((member) => member.peer === 'p3')).toBe(false);

    // A bad signature is refused and the key stays.
    const cy = await identityFor(4);
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    nonce = lastChallenge(sent, 'p2');
    sig = await signIdentityChallenge(cy.seed, { nonce, roomId: 'wrong', peerId: 'p2' });
    await flow.receive({
      from: 'p2',
      body: {
        type: 'flow-command',
        command: 'bindKey',
        payload: { type: 'bindKey', key: cy.did, sig },
      },
    });
    expect(refusalFor(sent, 'p2', 'bindKey')).toBe('key-required');
    expect(flow.state.roster.find((member) => member.peer === 'p2')?.key).toBe(bo.did);
  });

  it('refuses a key already held by another member', async () => {
    const { flow, sent } = makeFlow();
    const bo = await identityFor(3);
    flow.admitPeer('p2', 'Bo', { seat: SEAT, key: bo.did });
    flow.admitPeer('p3', 'Cy', { seat: seatHash('cd'.repeat(32)) });
    await flow.receive({ from: 'p3', body: { type: 'flow-challenge-request' } });
    const nonce = lastChallenge(sent, 'p3');
    const sig = await signIdentityChallenge(bo.seed, { nonce, roomId: ROOM, peerId: 'p3' });
    await flow.receive({
      from: 'p3',
      body: {
        type: 'flow-command',
        command: 'bindKey',
        payload: { type: 'bindKey', key: bo.did, sig },
      },
    });
    expect(refusalFor(sent, 'p3', 'bindKey')).toBe('invalid');
    expect(flow.state.roster.find((member) => member.peer === 'p3')?.key).toBeUndefined();
  });

  it('moves a seat at once when bindKey is signed by both keys (ADR 0069 §4)', async () => {
    const { flow, sent } = makeFlow();
    const old = await identityFor(5);
    const next = await identityFor(6);
    flow.admitPeer('p2', 'Bo', { seat: SEAT, key: old.did });
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    const nonce = lastChallenge(sent, 'p2');
    const sig = await signIdentityChallenge(next.seed, { nonce, roomId: ROOM, peerId: 'p2' });
    const oldSig = await signIdentityChallenge(old.seed, { nonce, roomId: ROOM, peerId: 'p2' });
    await flow.receive({
      from: 'p2',
      body: {
        type: 'flow-command',
        command: 'bindKey',
        payload: { type: 'bindKey', key: next.did, sig, oldKey: old.did, oldSig },
      },
    });
    expect(flow.state.roster.find((member) => member.peer === 'p2')?.key).toBe(next.did);
  });

  it('keeps concurrent challenges and matches each purpose to its own nonce', async () => {
    const { flow, sent } = makeFlow({ keyRoom: true });
    const member = await identityFor(21);
    flow.admitPeer('m', 'Member', { key: member.did });
    await flow.receive({ from: 'p1', body: { type: 'flow-challenge-request', purpose: 'knock' } });
    await flow.receive({
      from: 'p1',
      body: { type: 'flow-challenge-request', purpose: 'identity' },
    });
    const challenges = sent
      .filter((entry) => entry.to === 'p1' && entry.body['type'] === 'flow-challenge')
      .map((entry) => entry.body);
    expect(challenges).toHaveLength(2);
    const knockChallenge = challenges.find((body) => body['purpose'] === 'knock');
    const identityChallenge = challenges.find((body) => body['purpose'] === 'identity');
    expect(typeof knockChallenge?.['nonce']).toBe('string');
    expect(typeof identityChallenge?.['nonce']).toBe('string');
    // Answer the first request's nonce with a knock and the second with a key claim.
    const knockSig = await signIdentityChallenge(member.seed, {
      nonce: String(knockChallenge?.['nonce']),
      roomId: ROOM,
      peerId: 'p1',
    });
    await flow.receive({
      from: 'p1',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Ada',
        key: member.did,
        sig: knockSig,
      },
    });
    expect(flow.state.lobby.find((entry) => entry.peer === 'p1')?.key).toBe(member.did);
    const identitySig = await signIdentityChallenge(member.seed, {
      nonce: String(identityChallenge?.['nonce']),
      roomId: ROOM,
      peerId: 'p1',
    });
    await flow.receive({
      from: 'p1',
      body: {
        type: 'flow-identity',
        previous: 'm',
        peer: 'p1',
        key: member.did,
        sig: identitySig,
      },
    });
    expect(flow.state.roster.find((entry) => entry.peer === 'p1')?.key).toBe(member.did);
    expect(flow.state.roster.some((entry) => entry.peer === 'm')).toBe(false);
  });

  it('moves a rejoin to the new socket by key challenge and refuses a replay', async () => {
    const { flow, sent } = makeFlow();
    const bo = await identityFor(7);
    flow.admitPeer('p2', 'Bo', { seat: SEAT, key: bo.did });
    await flow.receive({ from: 'p9', body: { type: 'flow-challenge-request' } });
    const nonce = lastChallenge(sent, 'p9');
    const sig = await signIdentityChallenge(bo.seed, { nonce, roomId: ROOM, peerId: 'p9' });
    await flow.receive({
      from: 'p9',
      body: { type: 'flow-identity', peer: 'p9', previous: 'p2', key: bo.did, sig },
    });
    expect(flow.state.roster.some((member) => member.peer === 'p9')).toBe(true);
    expect(flow.state.roster.some((member) => member.peer === 'p2')).toBe(false);
    // Replay of the spent challenge is refused.
    await flow.receive({
      from: 'p9',
      body: { type: 'flow-identity', peer: 'p9', previous: 'p2', key: bo.did, sig },
    });
    expect(refusalFor(sent, 'p9', 'flow-identity')).toBe('key-required');
  });
});

describe('personal links into a key group (ADR 0069 §2, §6)', () => {
  it('binds only with the proved seat secret, not with the public seat hash, and spends it', async () => {
    const { flow, sent } = makeFlow({ keyRoom: true });
    expect(flow.run('host', { type: 'inviteMember', name: 'Ada', seat: SEAT }).accepted).toBe(true);
    const invitedPeer = `m-${SEAT.slice(0, 16)}`;
    const thief = await identityFor(7);
    // A hash-only knock with any key never binds that key to the unopened invite.
    await flow.receive({ from: 'p0', body: { type: 'flow-challenge-request' } });
    let nonce = lastChallenge(sent, 'p0');
    let sig = await signIdentityChallenge(thief.seed, { nonce, roomId: ROOM, peerId: 'p0' });
    await flow.receive({
      from: 'p0',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Thief',
        seat: SEAT,
        key: thief.did,
        sig,
        via: 'seat',
      },
    });
    const invited = flow.state.roster.find((member) => member.peer === invitedPeer);
    expect(invited?.key).toBeUndefined();
    expect(invited?.invited).toBe(true);
    expect(flow.state.roster.some((member) => member.peer === 'p0')).toBe(false);

    // The real opener proves the seat secret and the new key together, binding the seat.
    const ada = await identityFor(8);
    await flow.receive({ from: 'p1', body: { type: 'flow-challenge-request' } });
    nonce = lastChallenge(sent, 'p1');
    sig = await signIdentityChallenge(ada.seed, { nonce, roomId: ROOM, peerId: 'p1' });
    await flow.receive({
      from: 'p1',
      body: {
        type: 'flow-identity',
        peer: 'p1',
        previous: invitedPeer,
        secret: SEAT_SECRET,
        key: ada.did,
        sig,
      },
    });
    const moved = flow.state.roster.find((member) => member.peer === 'p1');
    expect(moved?.key).toBe(ada.did);
    expect(moved?.invited).toBeUndefined();
    expect(flow.state.roster.some((member) => member.peer === invitedPeer)).toBe(false);

    // A second opener with the same secret (even with a fresh challenge) cannot claim it.
    const eve = await identityFor(10);
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    nonce = lastChallenge(sent, 'p2');
    sig = await signIdentityChallenge(eve.seed, { nonce, roomId: ROOM, peerId: 'p2' });
    await flow.receive({
      from: 'p2',
      body: {
        type: 'flow-identity',
        peer: 'p2',
        secret: SEAT_SECRET,
        key: eve.did,
        sig,
      },
    });
    expect(flow.state.roster.some((member) => member.key === eve.did)).toBe(false);
  });
});

describe('ledger ownership by key (ADR 0069 §3)', () => {
  it('exports by.key and restores ownership by key in the same group, then seat, then earlier', () => {
    const seatKey = 'c'.repeat(64);
    const key = 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94';
    const clock = fixedClock(NOW);
    const host = new SessionHost({
      sessionId: ROOM,
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    const member: SessionMember = {
      peer: 'ada-new',
      name: 'Ada',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 1,
      seat: seatKey,
      key,
    };
    host.addMember(member);
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: ROOM,
      exportedAt: NOW,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            { text: 'by key', by: { name: 'Ada', peer: 'old-peer', key }, at: NOW },
            { text: 'by seat', by: { name: 'Bo', peer: seatKey }, at: NOW },
            { text: 'earlier', by: { name: 'Cy', peer: 'gone' }, at: NOW },
          ],
        },
      ],
      commitments: [],
    };
    const seeded = seedLedger(host.state, stringPlan(), ledger, NOW);
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    const textOf = (text: string) => seeded.artifacts.find((card) => card.text === text);
    expect(textOf('by key')?.owner).toBe('ada-new');
    expect(textOf('by seat')?.owner).toBe('ada-new');
    expect(textOf('earlier')?.owner).not.toBe('ada-new');

    // Export uses the member's key for new entries.
    expect(
      host.run('host', {
        type: 'start',
        structureId: FIXTURE,
        string: stringPlan(),
        ledger,
      }).accepted,
    ).toBe(true);
    expect(
      host.run('ada-new', { type: 'postBoardNote', boardId: 'decisions', text: 'kept' }).accepted,
    ).toBe(true);
    const posted = host.state.artifacts.find((card) => card.text === 'kept');
    expect(
      host.run('ada-new', {
        type: 'keepBoardNote',
        boardId: 'decisions',
        noteId: posted?.noteId ?? '',
        keep: true,
      }).accepted,
    ).toBe(true);
    const exported = ledgerOf(host.state, { exportedAt: NOW });
    const kept = exported.boards[0]?.entries.find((entry) => entry.text === 'kept');
    expect(kept?.by.key).toBe(key);
  });
});

describe('rebind-seat under consent (ADR 0069 §4)', () => {
  it('moves the seat key when every eligible human except the person agrees', async () => {
    const clock = fixedClock(NOW);
    const host = new SessionHost({
      sessionId: ROOM,
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    const oldKey = (await identityFor(11)).did;
    const newKey = (await identityFor(12)).did;
    for (const [peer, joinedAt, key] of [
      ['ada', 1, oldKey],
      ['bo', 2, undefined],
    ] as const) {
      host.addMember({
        peer,
        name: peer,
        capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
        agent: false,
        joinedAt,
        ...(key !== undefined ? { key } : {}),
      });
    }
    const proposed = host.run('bo', {
      type: 'proposeProcessChange',
      kind: 'rebind-seat',
      member: 'ada',
      key: newKey,
      text: 'Ada lost her device.',
    });
    expect(proposed.accepted).toBe(true);
    if (!proposed.accepted) return;
    const change = host.state.processChanges?.[0];
    expect(change?.kind).toBe('rebind-seat');
    expect(change?.key).toBe(newKey);
    // The person concerned cannot answer their own rebind.
    expect(
      host.run('ada', {
        type: 'answerProcessChange',
        changeId: change?.id ?? '',
        option: 'agree',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    for (const peer of ['host', 'bo']) {
      const result = host.run(peer, {
        type: 'answerProcessChange',
        changeId: change?.id ?? '',
        option: 'agree',
      });
      expect(result.accepted).toBe(true);
    }
    expect(host.state.roster.find((member) => member.peer === 'ada')?.key).toBe(newKey);
    const tally = processChangeTallyOf(host.state, change!);
    expect(tally.eligible).not.toContain('ada');
  });
});

describe('key redaction from agents (ADR 0069)', () => {
  it('strips keys and keeps the lobby empty in an agent snapshot', async () => {
    const { redactForAgent } = await import('../src/index.js');
    const key = 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94';
    const clock = fixedClock(NOW);
    const host = new SessionHost({ sessionId: ROOM, stateHost: 'host', clock });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
      key,
    });
    host.addMember({
      peer: 'agent',
      name: 'Agent',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: true,
      joinedAt: 1,
    });
    host.knock({ peer: 'waiter', name: 'Waiter', key, seat: 'ab'.repeat(32) });
    const redacted = redactForAgent(host.state, 'agent');
    expect(redacted.roster.every((member) => member.key === undefined)).toBe(true);
    expect(redacted.lobby).toEqual([]);
  });

  it('sends agent copies of key-bearing events without keys', async () => {
    const sent: Array<{ to: string; body: Record<string, unknown> }> = [];
    const { flow } = (() => {
      const sentFlow = new FlowHost({
        sessionId: ROOM,
        stateHost: 'host',
        selfPeerId: 'host',
        transport: {
          send: (to, body) => sent.push({ to, body }),
          broadcast: (body) => sent.push({ to: '*', body }),
        },
        clock: fixedClock(NOW),
      });
      return { flow: sentFlow };
    })();
    flow.admitPeer('ag', 'Agent', { agent: true });
    const bo = await identityFor(12);
    flow.admitPeer('p2', 'Bo', { seat: SEAT, key: bo.did });
    await flow.receive({ from: 'p2', body: { type: 'flow-challenge-request' } });
    const nonce = lastChallenge(sent as never, 'p2');
    const cy = await identityFor(13);
    const sig = await signIdentityChallenge(cy.seed, { nonce, roomId: ROOM, peerId: 'p2' });
    await flow.receive({
      from: 'p2',
      body: {
        type: 'flow-command',
        command: 'bindKey',
        payload: {
          type: 'bindKey',
          key: cy.did,
          sig,
          oldKey: bo.did,
          oldSig: await signIdentityChallenge(bo.seed, { nonce, roomId: ROOM, peerId: 'p2' }),
        },
      },
    });
    const agentEvents = sent
      .filter((entry) => entry.to === 'ag' && entry.body['type'] === 'flow-event')
      .flatMap((entry) => entry.body['events'] as Array<{ event: unknown }>)
      .map((entry) => JSON.stringify(entry.event));
    expect(agentEvents.join('\n')).not.toContain(bo.did);
    expect(agentEvents.join('\n')).not.toContain(cy.did);
  });
});
