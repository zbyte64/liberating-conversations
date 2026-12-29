/**
 * An agent peer in a key group (ADR 0069): FlowSession signs the host challenge with its
 * per-group device key (as the bridge does), knocks, is admitted with that key, and claims its
 * seat by key challenge.
 */
import { describe, expect, it } from 'vitest';
import {
  deriveIdentitySeed,
  identityFromSeed,
  signIdentityChallenge,
  verifyIdentityChallenge,
} from '@libcon/protocol';
import { build, type Ledger } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';

async function wait(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
}

async function verifySignedNonce(
  did: string,
  sig: string,
  nonce: string,
  peerId: string,
): Promise<boolean> {
  return verifyIdentityChallenge(did, sig, { nonce, roomId: 'key-flow', peerId });
}

function captureTransport(): {
  sent: Array<{ to: string; body: Record<string, unknown> }>;
  transport: {
    send: (to: string, body: Record<string, unknown>) => void;
    broadcast: (body: Record<string, unknown>) => void;
  };
} {
  const sent: Array<{ to: string; body: Record<string, unknown> }> = [];
  return {
    sent,
    transport: {
      send: (to, body) => sent.push({ to, body }),
      broadcast: (body) => sent.push({ to: '*', body }),
    },
  };
}

describe('agent peer with a group key (ADR 0069)', () => {
  it('answers the host challenge and is admitted with its key', async () => {
    const sessions = new Map<string, FlowSession>();
    const seed = await deriveIdentitySeed(new Uint8Array(32).fill(4));
    const identity = await identityFromSeed(seed);
    const key = identity.did;
    for (const peer of ['host', 'agent']) {
      sessions.set(
        peer,
        new FlowSession({
          role: peer === 'host' ? 'state-host' : 'participant',
          ownPeerId: peer,
          ...(peer === 'agent' ? { hostPeerId: 'host' } : {}),
          sessionId: 'key-flow',
          transport: {
            send: (to: string, body: Record<string, unknown>) =>
              sessions.get(to)?.receive(peer, body),
            broadcast: (body: Record<string, unknown>) => {
              for (const [other, session] of sessions) {
                if (other !== peer) session.receive(peer, body);
              }
            },
          },
          now: () => 10_000,
          ...(peer === 'agent'
            ? {
                groupIdentity: {
                  get key() {
                    return key;
                  },
                  signChallenge: async (challenge) => signIdentityChallenge(seed, challenge),
                },
              }
            : {}),
        }),
      );
    }
    const host = sessions.get('host') as FlowSession;
    const agent = sessions.get('agent') as FlowSession;
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'key-flow',
      exportedAt: 10_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Keys for this group.',
              by: { name: 'Host', peer: 'host' },
              at: 10_000,
              charter: { field: 'identity', value: 'keys' },
            },
          ],
        },
      ],
      commitments: [],
    };
    host.command(build.startString(planForStructure('1-2-4-all'), ledger));
    agent.knock([], { kind: 'bridge', agent: true, name: 'Agent' });
    for (let i = 0; i < 20; i += 1) {
      await wait();
      if (host.state.lobby.some((entry) => entry.peer === 'agent')) break;
    }
    const knock = host.state.lobby.find((entry) => entry.peer === 'agent');
    expect(knock?.key).toBe(identity.did);
    host.admitPeer('agent', 'Agent', ['observe'], { agent: true });
    expect(host.state.roster.find((member) => member.peer === 'agent')?.key).toBe(identity.did);
  });

  it('accepts a flow-challenge only from the host peer', async () => {
    const seed = await deriveIdentitySeed(new Uint8Array(32).fill(5));
    const identity = await identityFromSeed(seed);
    const cap = captureTransport();
    const session = new FlowSession({
      role: 'participant',
      ownPeerId: 'p1',
      hostPeerId: 'host',
      sessionId: 'key-flow',
      transport: cap.transport,
      groupIdentity: {
        key: identity.did,
        signChallenge: (challenge) => signIdentityChallenge(seed, challenge),
      },
      now: () => 10_000,
    });
    session.knock([], { name: 'Ada' });
    cap.sent.length = 0;
    session.receive('p2', {
      type: 'flow-challenge',
      nonce: 'B'.repeat(43),
      purpose: 'knock',
    });
    await wait();
    expect(cap.sent).toEqual([]);
    session.receive('host', {
      type: 'flow-challenge',
      nonce: 'C'.repeat(43),
      purpose: 'knock',
    });
    await wait();
    expect(cap.sent.some((entry) => entry.body['type'] === 'flow-knock')).toBe(true);
  });

  it('rejoins a non-key room with the seat claim, never the key challenge path', async () => {
    const seed = await deriveIdentitySeed(new Uint8Array(32).fill(6));
    const identity = await identityFromSeed(seed);
    const cap = captureTransport();
    const session = new FlowSession({
      role: 'participant',
      ownPeerId: 'p2',
      hostPeerId: 'host',
      sessionId: 'plain-flow',
      transport: cap.transport,
      groupIdentity: {
        key: identity.did,
        signChallenge: (challenge) => signIdentityChallenge(seed, challenge),
      },
      now: () => 10_000,
    });
    session.rejoin('p1');
    expect(cap.sent.some((entry) => entry.body['type'] === 'flow-identity')).toBe(true);
    expect(cap.sent.some((entry) => entry.body['type'] === 'flow-challenge-request')).toBe(false);
    const claim = cap.sent.find((entry) => entry.body['type'] === 'flow-identity');
    expect(typeof claim?.body['secret']).toBe('string');
  });

  it('keeps one pending action per challenge request and sends the secret with the key claim', async () => {
    const seed = await deriveIdentitySeed(new Uint8Array(32).fill(7));
    const identity = await identityFromSeed(seed);
    const cap = captureTransport();
    const session = new FlowSession({
      role: 'participant',
      ownPeerId: 'p2',
      hostPeerId: 'host',
      sessionId: 'key-flow',
      transport: cap.transport,
      now: () => 10_000,
    });
    session.setGroupIdentity({
      key: identity.did,
      signChallenge: (challenge) => signIdentityChallenge(seed, challenge),
    });
    session.knock([], { name: 'Ada' });
    session.rejoin('p1');
    expect(
      cap.sent.filter((entry) => entry.body['type'] === 'flow-challenge-request'),
    ).toHaveLength(2);
    cap.sent.length = 0;
    // The identity challenge arrives first: the answer must be tied to its purpose, not the
    // queue order, and signed over that challenge's nonce.
    session.receive('host', {
      type: 'flow-challenge',
      nonce: 'E'.repeat(43),
      purpose: 'identity',
    });
    session.receive('host', {
      type: 'flow-challenge',
      nonce: 'D'.repeat(43),
      purpose: 'knock',
    });
    await wait();
    const knock = cap.sent.find((entry) => entry.body['type'] === 'flow-knock');
    const claim = cap.sent.find((entry) => entry.body['type'] === 'flow-identity');
    expect(knock?.body['key']).toBe(identity.did);
    expect(claim?.body['key']).toBe(identity.did);
    expect(typeof claim?.body['secret']).toBe('string');
    const seedNonce = await verifySignedNonce(
      identity.did,
      String(claim?.body['sig'] ?? ''),
      'E'.repeat(43),
      'p2',
    );
    const knockNonce = await verifySignedNonce(
      identity.did,
      String(knock?.body['sig'] ?? ''),
      'D'.repeat(43),
      'p2',
    );
    expect(seedNonce).toBe(true);
    expect(knockNonce).toBe(true);
  });
});
