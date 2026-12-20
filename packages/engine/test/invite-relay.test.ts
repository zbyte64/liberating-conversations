/**
 * Personal invite links and proxy authorship (`relayFor`): the engine half of ADR 0037.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  HOST_CAPABILITIES,
  invitedPeerId,
  isVisibleTo,
  redactForAgent,
  redactStateForViewer,
  seatHash,
  SessionHost,
  type Command,
  type StructurePlan,
} from '../src/index.js';
import { ballotFixture, engineFixture, oneStep } from './fixtures.js';

const HOST_CAPABILITIES_ALL: readonly string[] = [
  ...HOST_CAPABILITIES,
  ...DEFAULT_MEMBER_CAPABILITIES,
];

const SEAT_SECRET = 'ab'.repeat(32);
const SEAT = seatHash(SEAT_SECRET);

function hostMember(peer: string, name: string, capabilities: readonly string[]) {
  return { peer, name, capabilities, agent: false, joinedAt: 0 };
}

function newSession(plan?: StructurePlan): SessionHost {
  const host = new SessionHost({
    sessionId: 'relay-room',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(hostMember('host', 'Host', HOST_CAPABILITIES_ALL));
  host.addMember(hostMember('ada', 'Ada', DEFAULT_MEMBER_CAPABILITIES));
  host.addMember(hostMember('bob', 'Bob', DEFAULT_MEMBER_CAPABILITIES));
  host.addMember({
    peer: 'agent',
    name: 'Agent',
    capabilities: ['observe', 'contribute', 'relay'],
    agent: true,
    joinedAt: 3,
  });
  if (plan !== undefined) startPlan(host, plan);
  return host;
}

type Runner = {
  run(from: string, command: Command): { readonly accepted: boolean; readonly reason?: string };
};

function startPlan(host: Runner, plan: StructurePlan): void {
  const result = host.run('host', {
    type: 'start',
    structureId: plan.id,
    string: {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    },
  });
  if (!result.accepted) throw new Error(`start refused: ${result.reason ?? 'invalid'}`);
}

function flowHost(): FlowHost {
  return new FlowHost({
    sessionId: 'invite-room',
    stateHost: 'host',
    selfPeerId: 'host',
    transport: { send: () => undefined, broadcast: () => undefined },
    clock: fixedClock(1_000),
  });
}

const consentPlan = oneStep({
  id: 'relayed-consent',
  steps: [
    {
      id: 'consent',
      title: 'Consent',
      prompt: 'Propose and choose.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'proposals',
          kind: { kind: 'notes' },
          label: 'Proposals',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'verdict',
          kind: {
            kind: 'choice',
            of: 'proposals',
            options: [
              { id: 'agree', label: 'Agree' },
              { id: 'not-yet', label: 'Not yet' },
              { id: 'object', label: 'Object' },
            ],
            consent: true,
          },
          label: 'Consent',
          scope: 'participant',
          carry: 'none',
          held: true,
          reveal: 'release',
        },
      ],
      visibility: 'all',
    },
  ],
});

const gatePlan = oneStep({
  id: 'relayed-gate',
  steps: [
    {
      id: 'solo',
      title: 'Gate',
      prompt: 'Write before the gate closes.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
      artifacts: [],
      visibility: 'all',
    },
  ],
});

const commitmentPlan = oneStep({
  id: 'relayed-commitment',
  steps: [
    {
      id: 'commit',
      title: 'Commit',
      prompt: 'Promise one thing.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'commitments',
          kind: { kind: 'commitment', joinable: true },
          label: 'My next step',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

describe('personal invites', () => {
  it('invites a member onto the roster with the link seat, then claims it and clears invited', () => {
    const host = flowHost();
    const invited = host.run('host', { type: 'inviteMember', name: '  Ada  ', seat: SEAT });
    expect(invited.accepted).toBe(true);
    const peer = invitedPeerId(SEAT);
    expect(peer).toBe(`m-${SEAT.slice(0, 16)}`);
    expect(host.state.roster.find((member) => member.peer === peer)).toMatchObject({
      peer,
      name: 'Ada',
      seat: SEAT,
      invited: true,
      agent: false,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    });

    // The same seat cannot be invited twice.
    expect(host.run('host', { type: 'inviteMember', name: 'Again', seat: SEAT })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });

    host.receive({
      from: 'p9',
      body: { type: 'flow-identity', previous: peer, peer: 'p9', secret: SEAT_SECRET },
    });
    const moved = host.state.roster.find((member) => member.peer === 'p9');
    expect(moved).toMatchObject({ peer: 'p9', name: 'Ada', seat: SEAT, agent: false });
    expect(moved?.invited).toBeUndefined();
    expect(host.state.roster.some((member) => member.peer === peer)).toBe(false);
  });

  it('is grouped like any other member when the session starts', () => {
    const host = newSession();
    expect(host.run('host', { type: 'inviteMember', name: 'Cy', seat: SEAT }).accepted).toBe(true);
    startPlan(host, consentPlan);
    expect(host.state.groups.flatMap((group) => group.members)).toContain(invitedPeerId(SEAT));
  });

  it('refuses a banned seat', () => {
    const host = flowHost();
    const seat = seatHash('cd'.repeat(32));
    const peer = invitedPeerId(seat);
    expect(host.run('host', { type: 'inviteMember', name: 'Bad', seat }).accepted).toBe(true);
    expect(host.run('host', { type: 'kick', peer }).accepted).toBe(true);
    expect(host.state.banned).toContain(peer);
    expect(host.run('host', { type: 'inviteMember', name: 'Bad', seat })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
  });

  it('auto-admits a knock whose seat matches an invited member, without the lobby', () => {
    const host = flowHost();
    expect(host.run('host', { type: 'inviteMember', name: 'Ada', seat: SEAT }).accepted).toBe(true);
    host.receive({
      from: 'p9',
      body: { type: 'flow-knock', requested: [], name: 'Ada', agent: false, seat: SEAT },
    });
    expect(host.state.lobby).toEqual([]);
    expect(host.log.some((entry) => entry.event.type === 'lobbyJoined')).toBe(false);
    expect(host.state.roster.find((member) => member.peer === 'p9')).toMatchObject({
      peer: 'p9',
      name: 'Ada',
      seat: SEAT,
      agent: false,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    });
    // The claim consolidates the brief socket admission and the invited entry into one member.
    host.receive({
      from: 'p9',
      body: {
        type: 'flow-identity',
        previous: invitedPeerId(SEAT),
        peer: 'p9',
        secret: SEAT_SECRET,
      },
    });
    const claimed = host.state.roster.find((member) => member.peer === 'p9');
    expect(claimed?.invited).toBeUndefined();
    expect(host.state.roster.filter((member) => member.seat === SEAT)).toHaveLength(1);
    // A different seat still waits in the lobby.
    host.receive({
      from: 'p10',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Stranger',
        agent: false,
        seat: seatHash('ef'.repeat(32)),
      },
    });
    expect(host.state.lobby.map((knock) => knock.peer)).toEqual(['p10']);
  });
});

describe('relay: proxy authorship', () => {
  it('requires the relay capability and validates as the target author', () => {
    const host = newSession(consentPlan);
    host.addMember({
      peer: 'plain-agent',
      name: 'Plain Agent',
      capabilities: ['observe', 'contribute'],
      agent: true,
      joinedAt: 4,
    });
    const refused = host.run('plain-agent', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we meet Tuesdays',
      relayFor: 'ada',
    });
    expect(refused).toMatchObject({ accepted: false, reason: 'missing-capability' });

    host.addMember(hostMember('reader', 'Reader', ['observe']));
    expect(
      host.run('host', { type: 'grant', peer: 'plain-agent', capabilities: ['relay'] }).accepted,
    ).toBe(true);
    // The target must hold the command's own capability.
    expect(
      host.run('plain-agent', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'not allowed',
        relayFor: 'reader',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    const accepted = host.run('plain-agent', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we meet Tuesdays',
      relayFor: 'ada',
    });
    expect(accepted.accepted).toBe(true);
    const note = host.state.outputs.find(
      (artifact) => artifact.artifactId === 'proposals' && artifact.owner === 'ada',
    );
    expect(note).toMatchObject({
      owner: 'ada',
      text: 'We propose that we meet Tuesdays',
      relayedBy: 'plain-agent',
    });
    if (accepted.accepted) {
      const event = accepted.events[0]?.event;
      expect(event).toMatchObject({ type: 'artifactPosted', relayedBy: 'plain-agent' });
      if (event?.type === 'artifactPosted') {
        expect(event.artifact.relayedBy).toBe('plain-agent');
      }
    }
  });

  it('refuses an agent target, a banned target, and an agents-excluded step for an agent sender', () => {
    const host = newSession(engineFixture);
    expect(
      host.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'x',
        relayFor: 'agent',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });

    expect(host.run('host', { type: 'kick', peer: 'bob' }).accepted).toBe(true);
    expect(
      host.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'x',
        relayFor: 'bob',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });

    expect(
      host.run('agent', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'agent relaying into an excluded step',
        relayFor: 'ada',
      }),
    ).toMatchObject({ accepted: false, reason: 'agents-excluded' });

    // A human sender holding relay is not restricted by the agent exclusion.
    expect(
      host.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'a person relaying here is fine',
        relayFor: 'ada',
      }).accepted,
    ).toBe(true);
  });

  it('keeps a relayed held consent hidden from others (including the relaying agent) until released', () => {
    const host = newSession(consentPlan);
    const proposal = host.run('agent', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we publish on Friday',
      relayFor: 'ada',
    });
    expect(proposal.accepted).toBe(true);
    const noteId = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'proposals' && artifact.owner === 'ada',
    )?.noteId;
    expect(noteId).toBeDefined();

    const chosen = host.run('agent', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: noteId ?? '',
      option: 'agree',
      relayFor: 'ada',
    });
    expect(chosen.accepted).toBe(true);
    const held = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'verdict' && artifact.owner === 'ada',
    );
    expect(held).toMatchObject({ owner: 'ada', held: true, relayedBy: 'agent' });
    if (chosen.accepted) {
      expect(chosen.events[0]?.event).toMatchObject({
        type: 'chose',
        relayedBy: 'agent',
        artifact: { owner: 'ada', held: true, relayedBy: 'agent' },
      });
    }
    if (held === undefined) throw new Error('held consent value missing');
    expect(isVisibleTo(host.state, held, 'ada')).toBe(true);
    expect(isVisibleTo(host.state, held, 'bob')).toBe(false);
    expect(isVisibleTo(host.state, held, 'agent')).toBe(false);
    expect(
      redactStateForViewer(host.state, 'bob').outputs.some(
        (artifact) => artifact.artifactId === 'verdict',
      ),
    ).toBe(false);
    expect(
      redactForAgent(host.state, 'agent').outputs.some(
        (artifact) => artifact.artifactId === 'verdict',
      ),
    ).toBe(false);

    expect(host.run('host', { type: 'release', artifactId: 'verdict' }).accepted).toBe(true);
    const released = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'verdict' && artifact.owner === 'ada',
    );
    expect(released).toMatchObject({ owner: 'ada', held: false, relayedBy: 'agent' });
    if (released === undefined) throw new Error('released consent value missing');
    expect(isVisibleTo(host.state, released, 'bob')).toBe(true);
  });

  it('stamps relayedBy on relayed votes, placements, done marks and commitment joins', () => {
    // Vote and placement on the shipped ballot fixture.
    const ballot = newSession(ballotFixture);
    expect(
      ballot.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'An idea',
        relayFor: 'ada',
      }).accepted,
    ).toBe(true);
    const noteId = ballot.state.artifacts.find(
      (artifact) => artifact.artifactId === 'notes' && artifact.owner === 'ada',
    )?.noteId;
    const placed = ballot.run('host', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: noteId ?? '',
      values: { x: 0.5 },
      relayFor: 'ada',
    });
    expect(placed.accepted).toBe(true);
    expect(
      ballot.state.artifacts.find(
        (artifact) => artifact.artifactId === 'places' && artifact.owner === 'ada',
      ),
    ).toMatchObject({ owner: 'ada', relayedBy: 'host' });
    if (placed.accepted) {
      expect(placed.events[0]?.event).toMatchObject({ type: 'placed', relayedBy: 'host' });
    }

    // A vote on the engine fixture's dot artifact (relayed by a person on an agents-excluded step).
    const fixture = newSession(engineFixture);
    expect(
      fixture.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'An idea',
        relayFor: 'ada',
      }).accepted,
    ).toBe(true);
    const votedNote = fixture.state.artifacts.find(
      (artifact) => artifact.artifactId === 'notes' && artifact.owner === 'ada',
    )?.noteId;
    const voted = fixture.run('host', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'ada',
      forId: 'notes',
      noteFor: votedNote ?? '',
      side: 'yes',
      relayFor: 'ada',
    });
    expect(voted.accepted).toBe(true);
    expect(
      fixture.state.artifacts.find(
        (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'ada',
      ),
    ).toMatchObject({ owner: 'ada', relayedBy: 'host' });
    if (voted.accepted) {
      expect(voted.events[0]?.event).toMatchObject({
        type: 'voted',
        relayedBy: 'host',
        artifact: { owner: 'ada', relayedBy: 'host' },
      });
    }

    // Done marks carry relayedBy on the event and name the target as done.
    const gate = newSession(gatePlan);
    const done = gate.run('host', { type: 'markDone', done: true, relayFor: 'ada' });
    expect(done.accepted).toBe(true);
    expect(gate.state.gate?.done).toEqual(['ada']);
    if (done.accepted) {
      expect(done.events[0]?.event).toMatchObject({
        type: 'doneMarked',
        peer: 'ada',
        relayedBy: 'host',
      });
    }

    // A commitment join is the target's helper entry, relayed by the sender.
    const commitments = newSession(commitmentPlan);
    expect(
      commitments.run('ada', {
        type: 'postNote',
        artifactId: 'commitments',
        text: 'I will send the notes',
      }).accepted,
    ).toBe(true);
    const joined = commitments.run('host', {
      type: 'joinCommitment',
      artifactId: 'commitments',
      owner: 'ada',
      join: true,
      relayFor: 'bob',
    });
    expect(joined.accepted).toBe(true);
    if (joined.accepted) {
      expect(joined.events[0]?.event).toMatchObject({
        type: 'commitmentJoined',
        owner: 'ada',
        helper: 'bob',
        joined: true,
        relayedBy: 'host',
      });
    }
  });

  it('keeps relayedBy on a carried copy', () => {
    const carryPlan = oneStep({
      id: 'relayed-carry',
      steps: [
        {
          id: 'first',
          title: 'First',
          prompt: 'Write a proposal.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Proposals',
              scope: 'participant',
              carry: 'own',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'second',
          title: 'Second',
          prompt: 'Carry the proposal on.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Proposals',
              scope: 'participant',
              carry: 'own',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = newSession(carryPlan);
    expect(
      host.run('agent', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'We propose that we carry this',
        relayFor: 'ada',
      }).accepted,
    ).toBe(true);
    expect(host.run('host', { type: 'advanceStep' }).accepted).toBe(true);
    expect(
      host.state.artifacts.find(
        (artifact) => artifact.stepId === 'second' && artifact.owner === 'ada',
      ),
    ).toMatchObject({
      owner: 'ada',
      text: 'We propose that we carry this',
      relayedBy: 'agent',
    });
  });

  it('refuses relayFor together with the facilitator forOwner', () => {
    const host = newSession(ballotFixture);
    expect(
      host.run('host', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'both authors',
        relayFor: 'ada',
        forOwner: 'bob',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});
