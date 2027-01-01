/**
 * ADR 0035 democratic primitives the engine owns: card placement (§2), held-by-default ballots
 * with step-end reveal (§3), consent choices (§7), sentence slots and per-slot votes (§8), and
 * budget votes (§12).
 *
 * The engine is structure-agnostic, so the plans here are built with `oneStep` through the
 * schema and summariser exactly as shipped definitions are.
 */
import { describe, expect, it } from 'vitest';

import {
  choicesOf,
  detourOnAdvance,
  fixedClock,
  placementsOf,
  redactForAgent,
  SessionHost,
  votePointsOf,
  votesOf,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, oneStep, startOf, type StepInputLike } from './fixtures.js';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

const ALICE: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: HOST_CAPS,
  agent: false,
  joinedAt: 0,
};

/** A session running `plan` with Alice as host and the named peers admitted to contribute. */
function started(
  plan: StructurePlan,
  options: { readonly peers?: readonly string[]; readonly agents?: readonly string[] } = {},
): SessionHost {
  const host = new SessionHost({
    sessionId: `democratic-${plan.id}`,
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(ALICE);
  for (const peer of options.peers ?? ['bob', 'carol']) {
    host.knock({ peer, name: peer });
    const admitted = host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  for (const peer of options.agents ?? []) {
    host.knock({ peer, name: peer, agent: true });
    const admitted = host.run('alice', {
      type: 'admit',
      peer,
      capabilities: ['observe', 'contribute'],
    });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  const string: LsStringPlan = {
    id: `${plan.id}-string`,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const start: Extract<Command, { type: 'start' }> = { type: 'start', string };
  const result = host.run('alice', start);
  agreeFrame(host);
  if (!result.accepted) throw new Error(`start: ${result.reason}`);
  return host;
}

function plan(steps: readonly StepInputLike[], id = 'ballot-fixture'): StructurePlan {
  return oneStep({ id, steps });
}

/** A note board with a card by `peer`; the card's noteId is the board's last write. */
function post(host: SessionHost, peer: string, artifactId: string, text: string, slot?: string) {
  const result = host.run(peer, {
    type: 'postNote',
    artifactId,
    text,
    ...(slot !== undefined ? { slot } : {}),
  });
  if (!result.accepted) throw new Error(`post: ${result.reason}`);
  const posted = host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === artifactId && artifact.owner === peer && artifact.text === text,
  );
  if (!posted?.noteId) throw new Error('no posted card');
  return posted.noteId;
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`expected accept, got ${result.reason}: ${command.type}`);
  return result.events;
}

function refuse(host: SessionHost, from: string, command: Command, reason: string): void {
  const result = host.run(from, command);
  expect(result.accepted, `expected ${reason} for ${command.type}`).toBe(false);
  if (!result.accepted) expect(result.reason).toBe(reason);
}

function artifactOf(host: SessionHost, artifactId: string, owner?: string) {
  return host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === artifactId && (owner === undefined || artifact.owner === owner),
  );
}

const ideasAndPlacement = (scope: 'participant' | 'group') =>
  plan([
    {
      id: 'board',
      title: 'Board',
      prompt: 'Write and place.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'places',
          kind: { kind: 'placement', of: 'ideas', axes: ['impact', 'effort'] },
          label: 'Places',
          scope,
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
  ]);

describe('placement (ADR 0035 §2)', () => {
  it('places each card independently per person, merges axes at three decimals and removes with null', () => {
    const host = started(ideasAndPlacement('participant'));
    const first = post(host, 'bob', 'ideas', 'first idea');
    const second = post(host, 'carol', 'ideas', 'second idea');

    accept(host, 'bob', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: first,
      values: { impact: 0.12345 },
    });
    accept(host, 'bob', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: first,
      values: { effort: 0.5 },
    });
    // Bob places Carol's card on his own map; Carol's map stays separate.
    accept(host, 'bob', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: second,
      values: { impact: 1 },
    });
    accept(host, 'carol', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: first,
      values: { effort: 0.25 },
    });

    const bob = artifactOf(host, 'places', 'bob');
    const carol = artifactOf(host, 'places', 'carol');
    if (!bob || !carol) throw new Error('missing placement values');
    expect(placementsOf(bob)).toEqual({
      [first]: { impact: 0.123, effort: 0.5 },
      [second]: { impact: 1 },
    });
    expect(placementsOf(carol)).toEqual({ [first]: { effort: 0.25 } });
    // A participant-scoped placement is a ballot: held until step end by default.
    expect(bob.held).toBe(true);

    accept(host, 'bob', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: first,
      values: null,
    });
    const after = artifactOf(host, 'places', 'bob');
    expect(after && placementsOf(after)).toEqual({ [second]: { impact: 1 } });
  });

  it('writes one group placement for the group, any member moving any card', () => {
    const host = started(ideasAndPlacement('group'));
    const idea = post(host, 'carol', 'ideas', 'shared idea');
    accept(host, 'bob', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: idea,
      values: { impact: 0.2, effort: 0.8 },
    });
    accept(host, 'carol', {
      type: 'placeCard',
      artifactId: 'places',
      noteId: idea,
      values: { impact: 0.9 },
    });
    const group = host.state.groups.find((entry) => entry.members.includes('bob'));
    if (!group) throw new Error('no group');
    const values = host.state.artifacts.filter((artifact) => artifact.artifactId === 'places');
    expect(values).toHaveLength(1);
    expect(values[0]?.owner).toBe(group.id);
    expect(placementsOf(values[0] as NonNullable<(typeof values)[0]>)).toEqual({
      [idea]: { impact: 0.9, effort: 0.8 },
    });
    // A group placement is not a ballot, so it is not held by default.
    expect(values[0]?.held).toBeUndefined();
  });

  it('refuses an unknown card, an unknown axis, an out-of-range value and a bare note write', () => {
    const host = started(ideasAndPlacement('participant'));
    const idea = post(host, 'bob', 'ideas', 'idea');
    refuse(
      host,
      'bob',
      { type: 'placeCard', artifactId: 'places', noteId: 'n999', values: { impact: 0.5 } },
      'unknown-note',
    );
    refuse(
      host,
      'bob',
      { type: 'placeCard', artifactId: 'places', noteId: idea, values: { cost: 0.5 } },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'placeCard', artifactId: 'places', noteId: idea, values: { impact: 1.2 } },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'placeCard', artifactId: 'places', noteId: idea, values: {} },
      'invalid',
    );
    refuse(host, 'bob', { type: 'postNote', artifactId: 'places', text: 'not a place' }, 'invalid');
  });
});

describe('choice and consent (ADR 0035 §7, §12)', () => {
  const choicePlan = plan([
    {
      id: 'consent',
      title: 'Consent',
      prompt: 'Agree or object to each idea.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'verdict',
          kind: {
            kind: 'choice',
            of: 'ideas',
            options: [
              { id: 'agree', label: 'Agree' },
              { id: 'not-yet', label: 'Not yet' },
              { id: 'object', label: 'Object' },
            ],
            consent: true,
          },
          label: 'Verdict',
          scope: 'participant',
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
  ]);

  it('records one choice per card, accepts every consent option, clears with null and stays held', () => {
    const host = started(choicePlan);
    const first = post(host, 'bob', 'ideas', 'first');
    const second = post(host, 'bob', 'ideas', 'second');

    const events = accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: first,
      option: 'agree',
    });
    expect(events[0]?.event).toMatchObject({
      type: 'chose',
      artifact: { artifactId: 'verdict', owner: 'bob', held: true },
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: second,
      option: 'not-yet',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: first,
      option: 'object',
    });

    const bob = artifactOf(host, 'verdict', 'bob');
    const carol = artifactOf(host, 'verdict', 'carol');
    if (!bob || !carol) throw new Error('missing choices');
    expect(choicesOf(bob)).toEqual({ [first]: 'agree', [second]: 'not-yet' });
    expect(choicesOf(carol)).toEqual({ [first]: 'object' });
    expect(bob.held).toBe(true);

    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: second,
      option: null,
    });
    const cleared = artifactOf(host, 'verdict', 'bob');
    expect(cleared && choicesOf(cleared)).toEqual({ [first]: 'agree' });
  });

  it('refuses an unknown card, an option it did not declare and a bare note write', () => {
    const host = started(choicePlan);
    const idea = post(host, 'bob', 'ideas', 'idea');
    refuse(
      host,
      'bob',
      { type: 'choose', artifactId: 'verdict', noteId: 'n999', option: 'agree' },
      'unknown-note',
    );
    refuse(
      host,
      'bob',
      { type: 'choose', artifactId: 'verdict', noteId: idea, option: 'maybe' },
      'invalid',
    );
    refuse(host, 'bob', { type: 'postNote', artifactId: 'verdict', text: 'maybe' }, 'invalid');
    refuse(
      host,
      'bob',
      { type: 'choose', artifactId: 'ideas', noteId: idea, option: 'agree' },
      'unknown-artifact',
    );
  });
});

describe('held ballots reveal at step end (ADR 0035 §3)', () => {
  const revealPlan = plan(
    [
      {
        id: 'vote',
        title: 'Vote',
        prompt: 'Write and dot.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 2 },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'next',
        title: 'Next',
        prompt: 'Read the dots.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'reveal-fixture',
  );

  const releasePlan = plan(
    [
      {
        id: 'vote',
        title: 'Vote',
        prompt: 'Write and dot.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 2 },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
            reveal: 'release',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'next',
        title: 'Next',
        prompt: 'Read the dots.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'release-fixture',
  );

  it('stamps a vote held and reveals it with one released event when the step is left', () => {
    const host = started(revealPlan);
    const idea = post(host, 'bob', 'ideas', 'idea');
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      noteFor: idea,
      side: 'yes',
    });
    const dots = artifactOf(host, 'dots', 'bob');
    expect(dots?.held).toBe(true);
    expect(votesOf(dots as NonNullable<typeof dots>)).toHaveLength(1);

    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.map((entry) => entry.event.type)).toEqual(['released', 'stepStarted']);
    expect(events[0]?.event).toEqual({ type: 'released', stepId: 'vote', artifactId: 'dots' });
    const recorded = host.state.outputs.find(
      (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'bob',
    );
    expect(recorded?.held).toBe(false);
  });

  it('names the mismatched owner or artifact when a vote misses its card', () => {
    const host = started(revealPlan);
    const idea = post(host, 'bob', 'ideas', 'idea');
    const miss = (command: Partial<Extract<Command, { type: 'vote' }>>): string => {
      const result = host.run('bob', {
        type: 'vote',
        artifactId: 'dots',
        forOwner: 'bob',
        forId: 'ideas',
        noteFor: idea,
        side: 'yes',
        ...command,
      });
      return result.accepted ? '' : result.detail;
    };
    expect(miss({ forOwner: 'carol' })).toBe(`${idea} belongs to bob, not carol`);
    expect(miss({ forId: 'builds' })).toBe(`${idea} is a card of ideas, not builds`);
    expect(miss({ noteFor: 'n999' })).toBe('no card n999 on ideas in this step');
  });

  it('does not auto-reveal a held ballot whose reveal is release', () => {
    const host = started(releasePlan);
    const idea = post(host, 'bob', 'ideas', 'idea');
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      noteFor: idea,
      side: 'yes',
    });
    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.map((entry) => entry.event.type)).toEqual(['stepStarted']);
    const recorded = host.state.outputs.find(
      (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'bob',
    );
    expect(recorded?.held).toBe(true);
  });

  it('emits no released event when the step holds no held values', () => {
    const host = started(revealPlan);
    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.map((entry) => entry.event.type)).toEqual(['stepStarted']);
  });

  it('reveals on finishStructure, including the summary artifacts', () => {
    const host = started(revealPlan);
    const idea = post(host, 'bob', 'ideas', 'idea');
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      noteFor: idea,
      side: 'yes',
    });
    const events = accept(host, 'alice', { type: 'finishStructure' });
    expect(events.map((entry) => entry.event.type)).toEqual(['released', 'summarized']);
    expect(
      host.state.summary?.artifacts.find((artifact) => artifact.artifactId === 'dots')?.held,
    ).toBe(false);
    expect(host.state.outputs.find((artifact) => artifact.artifactId === 'dots')?.held).toBe(false);
  });

  it('hides held votes from another agent in the redacted snapshot, keeping its own', () => {
    const host = started(revealPlan, { agents: ['agent'] });
    const idea = post(host, 'bob', 'ideas', 'idea');
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      noteFor: idea,
      side: 'yes',
    });
    accept(host, 'agent', {
      type: 'vote',
      artifactId: 'dots',
      forOwner: 'bob',
      forId: 'ideas',
      noteFor: idea,
      side: 'yes',
    });
    const redacted = redactForAgent(host.state, 'agent');
    expect(
      redacted.outputs.some(
        (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'bob',
      ),
    ).toBe(false);
    expect(
      redacted.outputs.some(
        (artifact) => artifact.artifactId === 'dots' && artifact.owner === 'agent',
      ),
    ).toBe(true);
    // A card of the shared board is still readable.
    expect(redacted.outputs.some((artifact) => artifact.artifactId === 'ideas')).toBe(true);
  });
});

describe('budget votes (ADR 0035 §12)', () => {
  const budgetPlan = plan(
    [
      {
        id: 'budget',
        title: 'Budget',
        prompt: 'Spend your chips.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'chips',
            kind: { kind: 'votes', allocation: 30, step: 10 },
            label: 'Chips',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'one-chip',
            kind: { kind: 'votes', allocation: 30, step: 10, maxPerEntry: 10 },
            label: 'One chip each',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'stack',
            kind: { kind: 'votes', allocation: 50, step: 10, maxPerEntry: 20 },
            label: 'Two chips each',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'budget-fixture',
  );

  it('caps dots by allocation/step in total and reports points per dot', () => {
    const host = started(budgetPlan);
    const cards = ['one', 'two', 'three', 'four'].map((text) => post(host, 'bob', 'ideas', text));
    const cast = (artifactId: string, noteFor: string, side: 'yes' | 'no' = 'yes') =>
      host.run('bob', {
        type: 'vote',
        artifactId,
        forOwner: 'bob',
        forId: 'ideas',
        noteFor,
        side,
      });
    for (const noteFor of cards.slice(0, 3)) {
      expect(cast('chips', noteFor).accepted).toBe(true);
    }
    // Three dots at 10 points each are all the 30-point allocation buys.
    expect(cast('chips', cards[3] as string)).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    const jar = artifactOf(host, 'chips', 'bob');
    if (!jar) throw new Error('missing jar');
    expect(votesOf(jar)).toHaveLength(3);
    const points = votePointsOf(jar, 10);
    expect(points).toHaveLength(3);
    expect(points.every((dot) => dot.points === 10)).toBe(true);
  });

  it('reads maxPerEntry in points, not dots', () => {
    const host = started(budgetPlan);
    const card = post(host, 'bob', 'ideas', 'one');
    const cast = (side: 'yes' | 'no') =>
      host.run('bob', {
        type: 'vote',
        artifactId: 'one-chip',
        forOwner: 'bob',
        forId: 'ideas',
        noteFor: card,
        side,
      });
    // The first dot spends 10 points; a second dot on the same card would make 20 > 10.
    expect(cast('yes').accepted).toBe(true);
    expect(cast('no')).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('stacks chips on one card up to maxPerEntry and takes one back on request', () => {
    const host = started(budgetPlan);
    const card = post(host, 'bob', 'ideas', 'one');
    const cast = (extra: { readonly remove?: boolean } = {}) =>
      host.run('bob', {
        type: 'vote',
        artifactId: 'stack',
        forOwner: 'bob',
        forId: 'ideas',
        noteFor: card,
        side: 'yes',
        ...(extra.remove === true ? { remove: true } : {}),
      });
    expect(cast().accepted).toBe(true);
    expect(cast().accepted).toBe(true);
    expect(cast()).toMatchObject({ accepted: false, reason: 'invalid' });
    const jar = artifactOf(host, 'stack', 'bob');
    if (!jar) throw new Error('missing jar');
    expect(votePointsOf(jar, 10)).toHaveLength(2);
    expect(cast({ remove: true }).accepted).toBe(true);
    const after = artifactOf(host, 'stack', 'bob');
    if (!after) throw new Error('missing jar');
    expect(votesOf(after)).toHaveLength(1);
    expect(cast({ remove: true }).accepted).toBe(true);
    expect(cast({ remove: true })).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});

describe('votes on other people’s cards (othersOnly)', () => {
  const othersPlan = plan(
    [
      {
        id: 'ask',
        title: 'Ask',
        prompt: 'Vote for the others.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'others',
            kind: { kind: 'votes', allocation: 3, othersOnly: true },
            label: 'Others',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'anyone',
            kind: { kind: 'votes', allocation: 3 },
            label: 'Anyone',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'others-only-fixture',
  );

  it('refuses a dot on your own card and accepts one on another’s', () => {
    const host = started(othersPlan);
    const mine = post(host, 'bob', 'ideas', 'mine');
    const theirs = post(host, 'carol', 'ideas', 'theirs');
    const cast = (peer: string, noteFor: string) =>
      host.run(peer, {
        type: 'vote',
        artifactId: 'others',
        forOwner: noteFor === mine ? 'bob' : 'carol',
        forId: 'ideas',
        noteFor,
        side: 'yes',
      });
    expect(cast('bob', mine)).toMatchObject({ accepted: false, reason: 'own-card' });
    expect(cast('bob', theirs)).toMatchObject({ accepted: true });
    expect(cast('carol', mine)).toMatchObject({ accepted: true });
  });

  it('keeps own-card dots allowed without the flag', () => {
    const host = started(othersPlan);
    const mine = post(host, 'bob', 'ideas', 'mine');
    expect(
      host.run('bob', {
        type: 'vote',
        artifactId: 'anyone',
        forOwner: 'bob',
        forId: 'ideas',
        noteFor: mine,
        side: 'yes',
      }),
    ).toMatchObject({ accepted: true });
  });
});

describe('Statement Builder’s rework round (skipWhenSettled, reworkLoop)', () => {
  const builder = lookup('statement-builder') as StructurePlan;
  const stepId = (host: SessionHost): string | undefined =>
    builder.steps[host.state.current?.stepIndex ?? -1]?.id;
  const dot = (
    host: SessionHost,
    peer: string,
    artifactId: string,
    noteFor: string,
    owner: string,
  ) =>
    accept(host, peer, {
      type: 'vote',
      artifactId,
      forOwner: owner,
      forId: 'pieces',
      noteFor,
      side: 'yes',
    });
  const fit = (host: SessionHost, peer: string, value: 'green' | 'amber' | 'red') => {
    for (const question of ['who', 'what', 'why']) {
      accept(host, peer, {
        type: 'score',
        artifactId: 'fit',
        question,
        value: question === 'what' ? value : 'green',
      });
    }
  };

  it('skips rework when everything fits, and runs it once after an amber answer', () => {
    const host = started(builder);
    const who = post(host, 'bob', 'pieces', 'Neighbours', 'who');
    const what = post(host, 'bob', 'pieces', 'meet weekly', 'what');
    const why = post(host, 'bob', 'pieces', 'we stay close', 'why');
    accept(host, 'alice', { type: 'advanceStep' });
    expect(stepId(host)).toBe('choose');
    for (const [note, peer] of [
      [who, 'carol'],
      [what, 'carol'],
      [why, 'carol'],
    ] as const) {
      dot(host, peer, 'slot-dots', note, 'bob');
    }
    // Nobody has answered the fit check yet, so there is nothing to rework.
    expect(detourOnAdvance(host.state)).toBe('assemble');
    accept(host, 'alice', { type: 'advanceStep' });
    expect(stepId(host)).toBe('assemble');
    expect(host.state.skipped.map((skip) => skip.settled)).toEqual(['fit']);
    fit(host, 'carol', 'amber');
    fit(host, 'bob', 'green');
    // An amber answer sends the room back to rework, where pieces open again.
    // The coming rework turns on sealed answers, so this preview does not give it away.
    expect(detourOnAdvance(host.state)).toBeUndefined();
    accept(host, 'carol', { type: 'postNote', artifactId: 'fixes', text: 'What: say how often' });
    accept(host, 'alice', { type: 'advanceStep' });
    expect(stepId(host)).toBe('rework');
    // What was missing is there to read while the room rewords, and is not written here.
    const fixes = () => host.state.artifacts.filter((value) => value.artifactId === 'fixes');
    expect(fixes().map((value) => [value.owner, value.text])).toEqual([
      ['carol', 'What: say how often'],
    ]);
    expect(host.run('bob', { type: 'postNote', artifactId: 'fixes', text: 'late' })).toMatchObject({
      accepted: false,
    });
    const better = post(host, 'carol', 'pieces', 'meet every Friday', 'what');
    dot(host, 'carol', 'rework-dots', better, 'carol');
    dot(host, 'bob', 'rework-dots', better, 'carol');
    accept(host, 'alice', { type: 'advanceStep' });
    expect(stepId(host)).toBe('assemble');
    // The second reading starts with no reasons of its own.
    expect(fixes()).toEqual([]);
    // The second reading is the last: even an amber answer no longer loops.
    fit(host, 'carol', 'amber');
    const last = host.run('alice', { type: 'advanceStep' });
    expect(last).toMatchObject({ accepted: false, reason: 'not-last-step' });
  });

  it('goes on without rework when every fit answer is green', () => {
    const host = started(builder);
    post(host, 'bob', 'pieces', 'Neighbours', 'who');
    accept(host, 'alice', { type: 'advanceStep' });
    accept(host, 'alice', { type: 'advanceStep' });
    fit(host, 'bob', 'green');
    fit(host, 'carol', 'green');
    expect(host.run('alice', { type: 'advanceStep' })).toMatchObject({
      accepted: false,
      reason: 'not-last-step',
    });
  });
});

describe('a vote’s allocation spends points in one call, never the budget', () => {
  const chipsPlan = plan(
    [
      {
        id: 'spend',
        title: 'Spend',
        prompt: 'Spend your chips.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'chips',
            kind: { kind: 'votes', allocation: 30, step: 10, maxPerEntry: 20 },
            label: 'Chips',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3 },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'allocation-fixture',
  );

  it('places several chips at once within the caps, all or none', () => {
    const host = started(chipsPlan);
    const first = post(host, 'carol', 'ideas', 'first');
    const second = post(host, 'carol', 'ideas', 'second');
    const spend = (artifactId: string, noteFor: string, allocation?: number) =>
      host.run('bob', {
        type: 'vote',
        artifactId,
        forOwner: 'carol',
        forId: 'ideas',
        noteFor,
        side: 'yes',
        ...(allocation !== undefined ? { allocation } : {}),
      });
    const chipsOf = (): number => {
      const jar = host.state.artifacts.find(
        (value) => value.artifactId === 'chips' && value.owner === 'bob',
      );
      return jar === undefined ? 0 : votesOf(jar).length;
    };
    expect(spend('chips', first, 20)).toMatchObject({ accepted: true });
    expect(chipsOf()).toBe(2);
    // Three more chips would pass the 30-point budget: nothing is placed.
    expect(spend('chips', second, 30)).toMatchObject({
      accepted: false,
      detail: 'all 3 dots are already placed',
    });
    expect(chipsOf()).toBe(2);
    expect(spend('chips', second, 15)).toMatchObject({
      accepted: false,
      detail:
        'allocation is a whole number of 10-point chips (10, 20, …); you have 10 of 30 points left',
    });
    // A large allocation never raises the budget.
    expect(spend('chips', second, 10)).toMatchObject({ accepted: true });
    expect(spend('chips', second, 10)).toMatchObject({
      accepted: false,
      detail: 'all 3 dots are already placed',
    });
  });

  it('keeps one dot per card on a vote without chips', () => {
    const host = started(chipsPlan);
    const card = post(host, 'carol', 'ideas', 'only');
    expect(
      host.run('bob', {
        type: 'vote',
        artifactId: 'dots',
        forOwner: 'carol',
        forId: 'ideas',
        noteFor: card,
        side: 'yes',
        allocation: 2,
      }),
    ).toMatchObject({
      accepted: false,
      detail: expect.stringContaining('at most one dot on a card: leave allocation out'),
    });
  });
});

describe('votes on the cards of one artifact and zone (of, ofZone)', () => {
  const zonedPlan = plan(
    [
      {
        id: 'pick',
        title: 'Pick',
        prompt: 'Dot the bundles.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'values',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'offerings', label: 'Offerings' },
                { id: 'loose', label: 'Loose' },
              ],
            },
            label: 'Values',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'bundles',
            kind: { kind: 'links', between: 'values', relations: ['part-of'], wholes: 'offerings' },
            label: 'Bundles',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'other',
            kind: { kind: 'notes' },
            label: 'Other',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3, of: 'values', ofZone: 'offerings' },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
    'zoned-votes-fixture',
  );

  it('takes dots only on the named artifact’s cards in the named zone, never on links', () => {
    const host = started(zonedPlan);
    const offer = host.run('carol', {
      type: 'postNote',
      artifactId: 'values',
      text: 'an offering',
      zone: 'offerings',
    });
    expect(offer.accepted).toBe(true);
    const offering = host.state.artifacts.find((value) => value.text === 'an offering');
    const fragment = post(host, 'carol', 'values', 'a fragment');
    const elsewhere = post(host, 'carol', 'other', 'elsewhere');
    const cast = (forId: string, noteFor: string | undefined) =>
      host.run('bob', {
        type: 'vote',
        artifactId: 'dots',
        forOwner: 'carol',
        forId,
        noteFor,
        side: 'yes',
      });
    expect(cast('values', fragment)).toMatchObject({
      accepted: false,
      detail: 'this vote is for cards in the offerings zone',
    });
    expect(cast('other', elsewhere)).toMatchObject({
      accepted: false,
      detail: 'this vote is for cards of values',
    });
    expect(cast('values', offering?.noteId)).toMatchObject({ accepted: true });
    const linked = host.run('carol', {
      type: 'link',
      artifactId: 'bundles',
      from: fragment,
      to: offering?.noteId ?? '',
      relation: 'part-of',
    });
    expect(linked.accepted, linked.accepted ? '' : linked.detail).toBe(true);
    const link = host.state.artifacts.find((value) => value.artifactId === 'bundles');
    expect(cast('bundles', link?.noteId)).toMatchObject({
      accepted: false,
      detail: 'a dot goes on a card, not on a link between cards',
    });
  });

  it('refuses an artifact that names a zone its target does not declare', () => {
    expect(() =>
      plan(
        [
          {
            id: 'pick',
            title: 'Pick',
            prompt: 'Dot.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'ideas',
                kind: { kind: 'notes' },
                label: 'Ideas',
                scope: 'participant',
                carry: 'none',
              },
              {
                id: 'dots',
                kind: { kind: 'votes', allocation: 3, of: 'ideas', ofZone: 'nowhere' },
                label: 'Dots',
                scope: 'participant',
                carry: 'none',
              },
            ],
            visibility: 'all',
          },
        ],
        'bad-zone-fixture',
      ),
    ).toThrow(/names zone nowhere/);
  });
});

describe('sentence slots and per-slot votes (ADR 0035 §8)', () => {
  const slotPlan = plan(
    [
      {
        id: 'build',
        title: 'Build',
        prompt: 'Fill each slot.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'lines',
            kind: {
              kind: 'notes',
              prefix: 'We will ',
              slots: [
                { id: 'what', label: 'What', prefix: 'do ' },
                { id: 'why', label: 'Why', prefix: 'because ' },
              ],
              sentence: '{what} because {why}',
            },
            label: 'Lines',
            scope: 'participant',
            carry: 'own',
          },
          {
            id: 'slot-dots',
            kind: { kind: 'votes', allocation: 2, perSlot: true },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'next',
        title: 'Next',
        prompt: 'Read.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'lines',
            kind: {
              kind: 'notes',
              slots: [
                { id: 'what', label: 'What' },
                { id: 'why', label: 'Why' },
              ],
              sentence: '{what} because {why}',
            },
            label: 'Lines',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
      },
    ],
    'slot-fixture',
  );

  it('requires a declared slot on every card, keeps it through a carry and refuses a bare slot', () => {
    const host = started(slotPlan);
    refuse(host, 'bob', { type: 'postNote', artifactId: 'lines', text: 'no slot' }, 'invalid');
    refuse(
      host,
      'bob',
      { type: 'postNote', artifactId: 'lines', text: 'bad slot', slot: 'when' },
      'invalid',
    );
    // The refusal names the slots, and a slot id sent as a zone is told it is a slot.
    expect(host.run('bob', { type: 'postNote', artifactId: 'lines', text: 'x' })).toMatchObject({
      detail: 'a card on lines must name its slot (slot: what, why)',
    });
    expect(
      host.run('bob', {
        type: 'postNote',
        artifactId: 'lines',
        text: 'x',
        slot: 'what',
        zone: 'why',
      }),
    ).toMatchObject({ detail: "why is a slot of lines, not a zone: name it as the card's slot" });
    const card = post(host, 'bob', 'lines', 'ship it', 'what');
    const stored = host.state.artifacts.find((artifact) => artifact.noteId === card);
    expect(stored?.slot).toBe('what');
    accept(host, 'alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.find((artifact) => artifact.noteId === card);
    expect(carried?.slot).toBe('what');
  });

  it('keeps slotted cards read-only after a later step once the room voted per slot', () => {
    const host = started(slotPlan);
    const card = post(host, 'bob', 'lines', 'ship it', 'what');
    // While the voting step runs, the author may still fix their own card.
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'lines',
      noteId: card,
      text: 'ship it now',
    });
    accept(host, 'carol', {
      type: 'vote',
      artifactId: 'slot-dots',
      forOwner: 'bob',
      forId: 'lines',
      noteFor: card,
      side: 'yes',
    });
    accept(host, 'alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.find(
      (artifact) =>
        artifact.artifactId === 'lines' && artifact.noteId === card && artifact.stepId === 'next',
    );
    expect(carried?.text).toBe('ship it now');

    // The vote is settled: the author and the facilitator can no longer rewrite, add or tear
    // off a piece, so the assembled sentence cannot be changed behind the room's back.
    refuse(
      host,
      'bob',
      { type: 'editNote', artifactId: 'lines', noteId: card, text: 'only senior engineers' },
      'invalid',
    );
    refuse(
      host,
      'alice',
      { type: 'editNote', artifactId: 'lines', noteId: card, text: 'only senior engineers' },
      'invalid',
    );
    refuse(
      host,
      'bob',
      { type: 'postNote', artifactId: 'lines', text: 'a new piece', slot: 'why' },
      'invalid',
    );
    refuse(host, 'bob', { type: 'deleteNote', artifactId: 'lines', noteId: card }, 'invalid');
    expect(
      host.state.artifacts.find(
        (artifact) =>
          artifact.artifactId === 'lines' && artifact.noteId === card && artifact.stepId === 'next',
      )?.text,
    ).toBe('ship it now');
  });

  it('caps per-slot votes per slot, not across the whole board', () => {
    const host = started(slotPlan);
    const first = post(host, 'bob', 'lines', 'one', 'what');
    const second = post(host, 'bob', 'lines', 'two', 'what');
    const third = post(host, 'bob', 'lines', 'three', 'what');
    const fourth = post(host, 'bob', 'lines', 'four', 'why');
    const fifth = post(host, 'bob', 'lines', 'five', 'why');
    const sixth = post(host, 'bob', 'lines', 'six', 'why');

    const cast = (noteFor: string) =>
      host.run('bob', {
        type: 'vote',
        artifactId: 'slot-dots',
        forOwner: 'bob',
        forId: 'lines',
        noteFor,
        side: 'yes',
      });
    expect(cast(first).accepted).toBe(true);
    expect(cast(second).accepted).toBe(true);
    // The what slot's allocation of two dots is spent; the why slot still has its own two.
    expect(cast(third)).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(cast(fourth).accepted).toBe(true);
    expect(cast(fifth).accepted).toBe(true);
    expect(cast(sixth)).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});

describe('agents on agents-excluded steps (ADR 0035 §3)', () => {
  it('refuses choose and placeCard from an agent in an excluded step', () => {
    const excluded = plan(
      [
        {
          id: 'hidden',
          title: 'Hidden',
          prompt: 'Keep it from agents.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'ideas',
              kind: { kind: 'notes' },
              label: 'Ideas',
              scope: 'participant',
              carry: 'none',
            },
            {
              id: 'pick',
              kind: {
                kind: 'choice',
                of: 'ideas',
                options: [
                  { id: 'yes', label: 'Yes' },
                  { id: 'no', label: 'No' },
                ],
              },
              label: 'Pick',
              scope: 'participant',
              carry: 'none',
            },
            {
              id: 'places',
              kind: { kind: 'placement', of: 'ideas', axes: ['x'] },
              label: 'Places',
              scope: 'participant',
              carry: 'none',
            },
            {
              id: 'dots',
              kind: { kind: 'votes', allocation: 1 },
              label: 'Dots',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'agents-excluded',
        },
      ],
      'excluded-fixture',
    );
    const host = started(excluded, { agents: ['agent'] });
    const idea = post(host, 'bob', 'ideas', 'human idea');
    refuse(
      host,
      'agent',
      { type: 'choose', artifactId: 'pick', noteId: idea, option: 'yes' },
      'agents-excluded',
    );
    refuse(
      host,
      'agent',
      { type: 'placeCard', artifactId: 'places', noteId: idea, values: { x: 0.5 } },
      'agents-excluded',
    );
    refuse(
      host,
      'agent',
      { type: 'vote', artifactId: 'dots', forOwner: 'bob', forId: 'ideas', side: 'yes' },
      'agents-excluded',
    );
  });
});

describe('shipped ballot definitions (ADR 0035 §3)', () => {
  it('releases Critical Uncertainties’ axis dots by the scenario step', () => {
    const host = new SessionHost({
      sessionId: 'critical',
      stateHost: 'alice',
      clock: fixedClock(5_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember(ALICE);
    host.knock({ peer: 'bob', name: 'Bob' });
    host.run('alice', { type: 'admit', peer: 'bob', capabilities: ['contribute'] });
    const start: Extract<Command, { type: 'start' }> = startOf('critical-uncertainties');
    const startedSession = host.run('alice', start);
    agreeFrame(host);
    if (!startedSession.accepted) throw new Error(startedSession.reason);
    // Walk to the axes step (solo, pairs, then the dot vote on the uncertainties).
    const structure = host.state.string.structures[0];
    while (structure?.steps[host.state.current?.stepIndex ?? 0]?.id !== 'axes') {
      accept(host, 'alice', { type: 'advanceStep' });
    }
    const uncertainty = post(host, 'bob', 'uncertainties', 'will the roof hold?');
    accept(host, 'bob', {
      type: 'vote',
      artifactId: 'axis-dots',
      forOwner: 'bob',
      forId: 'uncertainties',
      noteFor: uncertainty,
      side: 'yes',
    });
    const dot = artifactOf(host, 'axis-dots', 'bob');
    expect(dot?.held).toBe(true);
    // The scenario step follows the axes step; leaving the axes step releases its dots.
    const events = accept(host, 'alice', { type: 'advanceStep' });
    expect(events.some((entry) => entry.event.type === 'released')).toBe(true);
    expect(events[0]?.event).toEqual({
      type: 'released',
      stepId: 'axes',
      artifactId: 'axis-dots',
    });
    expect(
      host.state.outputs.find(
        (artifact) => artifact.artifactId === 'axis-dots' && artifact.owner === 'bob',
      )?.held,
    ).toBe(false);
  });
});
