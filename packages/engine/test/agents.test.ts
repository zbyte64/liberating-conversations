/**
 * Agents as admitted peers (Phase 6): the scopes they are granted, what each one gates, the
 * step-level exclusion, organization and design commands, and the rate limit that keeps a
 * looping agent from drowning the room.
 *
 * The permission matrix in `permissions.test.ts` covers who may send what; this file covers
 * what an agent may actually do once the host has said yes.
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  cloneState,
  createSession,
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  Replica,
  SessionHost,
  type ManualClock,
  type SequencedEvent,
} from '../src/index.js';
import { agreeFrame, FIXTURE, startOf } from './fixtures.js';

/** The host member every session is admitted with (its scopes plus the member ones). */
function hostMember(name = 'Host') {
  return {
    peer: 'host',
    name,
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  };
}

/** A room with a host, a person and an agent, optionally already running the fixture. */
function room(
  options: {
    readonly started?: boolean;
    readonly agentScopes?: readonly string[];
    readonly rateLimit?: { readonly burst: number; readonly perSecond: number };
  } = {},
): { host: SessionHost; clock: ManualClock; log: SequencedEvent[] } {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'agents',
    stateHost: 'host',
    clock,
    rateLimit: options.rateLimit ?? { burst: 1000, perSecond: 1000 },
  });
  const log: SequencedEvent[] = [];
  log.push(host.addMember(hostMember()));
  log.push(host.knock({ peer: 'human', name: 'Human' }));
  log.push(
    ...accepted(host, 'host', {
      type: 'admit',
      peer: 'human',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    }),
  );
  log.push(
    host.knock({
      peer: 'agent',
      name: 'Claude',
      agent: true,
      requested: options.agentScopes ?? ['observe', 'contribute'],
    }),
  );
  log.push(
    ...accepted(host, 'host', {
      type: 'admit',
      peer: 'agent',
      ...(options.agentScopes === undefined ? {} : { capabilities: [...options.agentScopes] }),
    }),
  );
  if (options.started !== false) {
    log.push(...accepted(host, 'host', startOf(FIXTURE)));
    agreeFrame(host, log);
    log.push(
      ...accepted(host, 'human', { type: 'postNote', artifactId: 'notes', text: 'human idea' }),
    );
  }
  return { host, clock, log };
}

function accepted(host: SessionHost, from: string, command: Parameters<SessionHost['run']>[1]) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result.events;
}

function refused(host: SessionHost, from: string, command: Parameters<SessionHost['run']>[1]) {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} from ${from}`).toBe(false);
  return result.accepted ? null : result.reason;
}

describe('agent admission defaults', () => {
  it('grants an agent knock that asks for nothing the agent scopes', () => {
    const { host } = room({ started: false });
    expect(host.state.roster.find((member) => member.peer === 'agent')?.capabilities).toEqual([
      ...DEFAULT_AGENT_CAPABILITIES,
    ]);
  });

  it('grants a person knock that asks for nothing every member scope', () => {
    const clock = fixedClock(0);
    const host = new SessionHost({ sessionId: 'defaults', stateHost: 'host', clock });
    host.addMember(hostMember());
    host.knock({ peer: 'person', name: 'Person' });
    accepted(host, 'host', { type: 'admit', peer: 'person' });
    expect(host.state.roster.find((member) => member.peer === 'person')?.capabilities).toEqual([
      'observe',
      'contribute',
      'organize',
      'design',
    ]);
  });

  it('a person knock that asks for nothing cannot drive the session or its timer', () => {
    const { host } = room();
    // Admission defaults do not include `facilitate`: the host delegates it when it wants to.
    expect(refused(host, 'human', { type: 'advanceStep' })).toBe('missing-capability');
    expect(refused(host, 'human', { type: 'startTimer' })).toBe('missing-capability');
    expect(refused(host, 'human', { type: 'pauseTimer' })).toBe('missing-capability');
  });

  it('uses an explicit list verbatim, even when it is empty', () => {
    const clock = fixedClock(0);
    const host = new SessionHost({ sessionId: 'explicit', stateHost: 'host', clock });
    host.addMember(hostMember());
    host.knock({ peer: 'agent', name: 'Agent', agent: true, requested: ['observe'] });
    accepted(host, 'host', { type: 'admit', peer: 'agent', capabilities: [] });
    expect(host.state.roster.find((member) => member.peer === 'agent')?.capabilities).toEqual([]);
  });
});

describe('an agent without contribute writes nothing', () => {
  it('refuses a note and a vote', () => {
    const { host } = room({ agentScopes: ['observe', 'organize', 'design'] });
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'hello' })).toBe(
      'missing-capability',
    );
    expect(
      refused(host, 'agent', {
        type: 'vote',
        artifactId: 'dots',
        forOwner: 'human',
        forId: 'notes',
        side: 'yes',
      }),
    ).toBe('missing-capability');
  });
});

describe('agents-excluded steps', () => {
  it('refuses an agent note even when it holds contribute', () => {
    const { host } = room({ agentScopes: ['observe', 'contribute'] });
    // The fixture's solo step is declared `agents-excluded`.
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'hello' })).toBe(
      'agents-excluded',
    );
    // The person still writes there.
    accepted(host, 'human', { type: 'postNote', artifactId: 'notes', text: 'still here' });
  });
});

describe('organize: clusters and tags', () => {
  it('clusters the values a step collected without rewriting them', () => {
    const { host } = room({ agentScopes: ['observe', 'organize'] });
    const before = host.state.artifacts.find((value) => value.owner === 'human')?.text;
    accepted(host, 'agent', {
      type: 'cluster',
      artifactId: 'notes',
      clusters: [{ label: 'Ideas', members: [{ owner: 'human', artifactId: 'notes' }] }],
    });
    expect(host.state.clusters).toHaveLength(1);
    expect(host.state.clusters[0]?.clusters[0]?.label).toBe('Ideas');
    expect(host.state.artifacts.find((value) => value.owner === 'human')?.text).toBe(before);
  });

  it('refuses a cluster naming a value nobody wrote, and one naming it twice', () => {
    const { host } = room({ agentScopes: ['observe', 'organize'] });
    expect(
      refused(host, 'agent', {
        type: 'cluster',
        artifactId: 'notes',
        clusters: [{ label: 'Empty', members: [{ owner: 'person-9', artifactId: 'notes' }] }],
      }),
    ).toBe('unknown-artifact');
    expect(
      refused(host, 'agent', {
        type: 'cluster',
        artifactId: 'notes',
        clusters: [
          { label: 'One', members: [{ owner: 'human', artifactId: 'notes' }] },
          { label: 'Two', members: [{ owner: 'human', artifactId: 'notes' }] },
        ],
      }),
    ).toBe('invalid');
  });

  it('tags a value and clears its tags with an empty list', () => {
    const { host } = room({ agentScopes: ['observe', 'organize'] });
    accepted(host, 'agent', {
      type: 'tag',
      artifactId: 'notes',
      owner: 'human',
      tags: [' bold ', 'bold', 'urgent'],
    });
    expect(host.state.tags[0]?.tags).toEqual(['bold', 'urgent']);
    accepted(host, 'agent', {
      type: 'tag',
      artifactId: 'notes',
      owner: 'human',
      tags: [],
    });
    expect(host.state.tags).toEqual([]);
  });

  it('refuses a tag longer than its limit', () => {
    const { host } = room({ agentScopes: ['observe', 'organize'] });
    expect(
      refused(host, 'agent', {
        type: 'tag',
        artifactId: 'notes',
        owner: 'human',
        tags: ['x'.repeat(41)],
      }),
    ).toBe('invalid');
  });
});

describe('design: proposals before the session starts', () => {
  it('proposes, then accepts, replacing the room string', () => {
    const { host } = room({ started: false, agentScopes: ['observe', 'design'] });
    const plan = startOf(FIXTURE).string;
    accepted(host, 'agent', { type: 'proposeString', string: plan });
    expect(host.state.proposals).toHaveLength(1);
    const proposal = host.state.proposals[0];
    if (!proposal) throw new Error('no proposal');
    expect(proposal.by).toBe('agent');
    expect(host.state.string.id).toBe('none');

    accepted(host, 'host', { type: 'acceptProposal', proposalId: proposal.id });
    expect(host.state.proposals).toEqual([]);
    expect(host.state.string.id).toBe(plan.id);
  });

  it('rejects a proposal and refuses an unknown one', () => {
    const { host } = room({ started: false, agentScopes: ['observe', 'design'] });
    accepted(host, 'agent', { type: 'proposeString', string: startOf(FIXTURE).string });
    const proposal = host.state.proposals[0];
    if (!proposal) throw new Error('no proposal');
    expect(refused(host, 'host', { type: 'rejectProposal', proposalId: 'prop-999' })).toBe(
      'unknown-proposal',
    );
    accepted(host, 'host', { type: 'rejectProposal', proposalId: proposal.id });
    expect(host.state.proposals).toEqual([]);
    expect(host.state.string.id).toBe('none');
  });

  it('refuses a proposal once the session has started', () => {
    const { host } = room({ started: true, agentScopes: ['observe', 'design'] });
    expect(refused(host, 'agent', { type: 'proposeString', string: startOf(FIXTURE).string })).toBe(
      'invalid',
    );
  });

  it('names a proposal deterministically from the seq', () => {
    const clock = fixedClock(0);
    const host = new SessionHost({ sessionId: 'design', stateHost: 'host', clock });
    host.addMember(hostMember());
    host.knock({ peer: 'agent', name: 'Agent', agent: true, requested: ['design'] });
    accepted(host, 'host', { type: 'admit', peer: 'agent', capabilities: ['design'] });
    const before = host.state.seq;
    accepted(host, 'agent', { type: 'proposeString', string: startOf(FIXTURE).string });
    expect(host.state.proposals[0]?.id).toBe(`prop-${before + 1}`);
  });
});

describe('rate limits', () => {
  it('refuses a peer past its burst and lets it back in after a pause', () => {
    const clock = fixedClock(0);
    const host = new SessionHost({
      sessionId: 'limit',
      stateHost: 'host',
      clock,
      rateLimit: { burst: 30, perSecond: 5 },
    });
    host.addMember(hostMember());
    host.knock({ peer: 'agent', name: 'Agent', agent: true, requested: ['contribute'] });
    accepted(host, 'host', { type: 'admit', peer: 'agent', capabilities: ['contribute'] });
    // Refusals still cost a token: the bucket is about traffic, not about success.
    for (let index = 0; index < 30; index += 1) {
      expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'x' })).toBe(
        'no-session',
      );
    }
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'x' })).toBe(
      'rate-limited',
    );
    clock.advance(1_000);
    // Five tokens a second: the peer is back in after the refill.
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'x' })).toBe(
      'no-session',
    );
  });

  it('never refuses the state host its own commands', () => {
    const clock = fixedClock(0);
    const host = new SessionHost({
      sessionId: 'limit',
      stateHost: 'host',
      clock,
      // Tight buckets so a remote peer fails quickly.
      rateLimit: { burst: 2, perSecond: 1 },
    });
    host.addMember(hostMember());
    host.knock({ peer: 'agent', name: 'Agent', agent: true, requested: ['contribute'] });
    accepted(host, 'host', { type: 'admit', peer: 'agent', capabilities: ['contribute'] });
    // The state host's own peer never exhausts its bucket.
    for (let index = 0; index < 50; index += 1) {
      expect(refused(host, 'host', { type: 'postNote', artifactId: 'notes', text: 'x' })).toBe(
        'no-session',
      );
    }
    // A remote peer hits the burst after two commands.
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'x' })).toBe(
      'no-session',
    );
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'y' })).toBe(
      'no-session',
    );
    expect(refused(host, 'agent', { type: 'postNote', artifactId: 'notes', text: 'z' })).toBe(
      'rate-limited',
    );
  });
});

describe('replay equality with the new state fields', () => {
  it('a replica applying the same events holds the same clusters, tags and proposals', () => {
    const { host, log } = room({ started: false, agentScopes: ['observe', 'organize', 'design'] });
    log.push(
      ...accepted(host, 'agent', { type: 'proposeString', string: startOf(FIXTURE).string }),
    );
    log.push(...accepted(host, 'host', startOf(FIXTURE)));
    agreeFrame(host, log);
    log.push(
      ...accepted(host, 'human', { type: 'postNote', artifactId: 'notes', text: 'human idea' }),
    );
    log.push(
      ...accepted(host, 'agent', {
        type: 'cluster',
        artifactId: 'notes',
        clusters: [{ label: 'Ideas', members: [{ owner: 'human', artifactId: 'notes' }] }],
      }),
    );
    log.push(
      ...accepted(host, 'agent', {
        type: 'tag',
        artifactId: 'notes',
        owner: 'human',
        tags: ['idea'],
      }),
    );

    const replica = new Replica(createSession({ sessionId: 'agents', stateHost: 'host' }));
    for (const event of log) replica.apply(event);
    expect(replica.state).toEqual(host.state);

    // And a pure replay through `applyEvent` lands in the same place, seq aside.
    let replayed = createSession({ sessionId: 'agents', stateHost: 'host' });
    for (const event of log) replayed = applyEvent(replayed, event.event, event.at);
    expect(cloneState({ ...replayed, seq: host.state.seq })).toEqual(cloneState(host.state));
  });
});
