/**
 * An agent peer in a key group (ADR 0069): FlowSession signs the host challenge with its
 * per-group device key (as the bridge does), knocks, is admitted with that key, and claims its
 * seat by key challenge.
 */
import { describe, expect, it } from 'vitest';
import { deriveIdentitySeed, identityFromSeed, signIdentityChallenge } from '@libcon/protocol';
import { build, type Ledger } from '@libcon/engine';

import { FlowSession, planForStructure } from '../src/flow-session.js';

async function wait(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
}

describe('agent peer with a group key (ADR 0069)', () => {
  it('answers the host challenge and is admitted with its key', async () => {
    const sessions = new Map<string, FlowSession>();
    let key: string | undefined;
    let seed: Uint8Array | undefined;
    for (const peer of ['host', 'agent']) {
      sessions.set(
        peer,
        new FlowSession({
          role: peer === 'host' ? 'state-host' : 'participant',
          ownPeerId: peer,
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
                    return key ?? '';
                  },
                  signChallenge: async (challenge) =>
                    signIdentityChallenge(seed as Uint8Array, challenge),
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
    seed = await deriveIdentitySeed(new Uint8Array(32).fill(4));
    const identity = await identityFromSeed(seed);
    key = identity.did;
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
});
