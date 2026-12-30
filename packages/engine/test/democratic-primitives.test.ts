/**
 * The democratic primitives of ADR 0035, engine side: same-artifact chains (§4), string-level
 * side boards (§5), generalised routing (§9), commitment v2 (§11) and open seats (§13).
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  redactForAgent,
  routeRound,
  routedTo,
  routingOrder,
  SessionHost,
  shuffleMapping,
  type Artifact,
  type Command,
  type LsStringPlan,
  type RoutedCard,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, oneStep } from './fixtures.js';

const PEOPLE: readonly (readonly [string, string])[] = [
  ['ada', 'Ada'],
  ['bo', 'Bo'],
  ['cy', 'Cy'],
  ['dan', 'Dan'],
];

/** A room of named people plus `host` (who facilitates), and optionally an agent peer. */
function newHost(options: { readonly agent?: boolean } = {}): SessionHost {
  const host = new SessionHost({
    sessionId: 'democratic-primitives',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, name] of PEOPLE) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  if (options.agent === true) {
    host.knock({ peer: 'agent', name: 'Agent', agent: true });
    const admitted = host.run('host', {
      type: 'admit',
      peer: 'agent',
      capabilities: ['observe', 'contribute'],
    });
    if (!admitted.accepted) throw new Error(`agent: ${admitted.reason}`);
  }
  return host;
}

function startPlan(
  host: SessionHost,
  plan: StructurePlan,
  boards?: NonNullable<LsStringPlan['boards']>,
): void {
  const string: LsStringPlan = {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
    ...(boards ? { boards } : {}),
  };
  const result = host.run('host', { type: 'start', string });
  agreeFrame(host);
  if (!result.accepted) throw new Error(`${result.reason}: ${result.detail}`);
}

function accepted(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
}

function refused(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} should be refused`).toBe(false);
  return result.accepted ? '' : result.reason;
}

function cardWith(host: SessionHost, artifactId: string, text: string): Artifact {
  const card = host.state.artifacts.find(
    (value) =>
      value.stepId !== '@board' &&
      value.artifactId === artifactId &&
      value.text === text &&
      value.noteId !== undefined,
  );
  if (!card) throw new Error(`no card "${text}" on ${artifactId}`);
  return card;
}

// ------------------------------------------------------------------ §4 chains

const chainPlan = oneStep({
  id: 'chain-fixture',
  steps: [
    {
      id: 'chain',
      title: 'Chain',
      prompt: 'Write a root and build on it.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'cards',
          kind: { kind: 'notes', attachTo: 'cards', depth: 3 },
          label: 'Cards',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

describe('same-artifact chains', () => {
  it('takes roots, caps depth counting the root as 1, and refuses a deeper card', () => {
    const host = newHost();
    startPlan(host, chainPlan);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'cards', text: 'root' });
    const root = cardWith(host, 'cards', 'root');
    expect(root.attachedTo).toBeUndefined();
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'child',
      attachedTo: root.noteId as string,
    });
    const child = cardWith(host, 'cards', 'child');
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'grandchild',
      attachedTo: child.noteId as string,
    });
    const grandchild = cardWith(host, 'cards', 'grandchild');
    expect(
      refused(host, 'ada', {
        type: 'postNote',
        artifactId: 'cards',
        text: 'too deep',
        attachedTo: grandchild.noteId as string,
      }),
    ).toBe('invalid');
    expect(host.state.artifacts.some((value) => value.text === 'too deep')).toBe(false);
  });

  it('refuses re-hanging a card on itself or on one of its descendants', () => {
    const host = newHost();
    startPlan(host, chainPlan);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'cards', text: 'root' });
    const root = cardWith(host, 'cards', 'root');
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'child',
      attachedTo: root.noteId as string,
    });
    const child = cardWith(host, 'cards', 'child');
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'grandchild',
      attachedTo: child.noteId as string,
    });
    const grandchild = cardWith(host, 'cards', 'grandchild');
    expect(
      refused(host, 'ada', {
        type: 'editNote',
        artifactId: 'cards',
        noteId: root.noteId as string,
        text: 'root',
        attachedTo: grandchild.noteId as string,
      }),
    ).toBe('invalid');
    expect(
      refused(host, 'ada', {
        type: 'editNote',
        artifactId: 'cards',
        noteId: root.noteId as string,
        text: 'root',
        attachedTo: root.noteId as string,
      }),
    ).toBe('invalid');
    // Re-hanging upward to an ancestor is a tree, not a cycle, and stays within depth.
    accepted(host, 'ada', {
      type: 'editNote',
      artifactId: 'cards',
      noteId: grandchild.noteId as string,
      text: 'grandchild',
      attachedTo: root.noteId as string,
    });
  });

  it('refuses attaching or re-hanging into another participant’s chain', () => {
    const host = newHost();
    startPlan(host, chainPlan);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'cards', text: 'ada root' });
    const adaRoot = cardWith(host, 'cards', 'ada root');
    expect(
      refused(host, 'bo', {
        type: 'postNote',
        artifactId: 'cards',
        text: 'bo intruder',
        attachedTo: adaRoot.noteId as string,
      }),
    ).toBe('invalid');
    expect(
      refused(host, 'host', {
        type: 'postNote',
        artifactId: 'cards',
        text: 'facilitator intruder',
        attachedTo: adaRoot.noteId as string,
      }),
    ).toBe('invalid');

    accepted(host, 'bo', { type: 'postNote', artifactId: 'cards', text: 'bo root' });
    const boRoot = cardWith(host, 'cards', 'bo root');
    accepted(host, 'bo', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'bo why',
      attachedTo: boRoot.noteId as string,
    });
    const boWhy = cardWith(host, 'cards', 'bo why');
    expect(
      refused(host, 'bo', {
        type: 'editNote',
        artifactId: 'cards',
        noteId: boWhy.noteId as string,
        text: 'bo why',
        attachedTo: adaRoot.noteId as string,
      }),
    ).toBe('invalid');

    // The owner continues their own chain as before.
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'cards',
      text: 'ada why',
      attachedTo: adaRoot.noteId as string,
    });
  });
});

// ------------------------------------------------------------------ §9 routing

function crowd(size: number): RoutedCard[] {
  return Array.from({ length: size }, (_, index) => ({
    noteId: `card-${String(index).padStart(2, '0')}`,
    owner: `person-${index}`,
  }));
}

describe('shuffle routing deal', () => {
  for (const size of [2, 3, 4, 5, 6, 8, 12]) {
    it(`size ${size}: each round is a deterministic derangement permutation`, () => {
      const order = routingOrder(crowd(size));
      for (const round of [1, 2, 3, 5]) {
        const mapping = shuffleMapping(order, round);
        expect([...mapping].sort((a, b) => a - b)).toEqual(
          Array.from({ length: size }, (_, index) => index),
        );
        expect(mapping.every((card, receiver) => card !== receiver)).toBe(true);
        const dealt = routeRound(order, round, 'shuffle');
        expect(dealt).toHaveLength(size);
        expect(dealt.map((entry) => entry.rater).sort()).toEqual(
          order.map((card) => card.owner).sort(),
        );
        expect(dealt.map((entry) => entry.noteId).sort()).toEqual(
          order.map((card) => card.noteId).sort(),
        );
        for (const card of order) {
          const routed = routedTo(order, round, card.owner, 'shuffle');
          expect(routed).not.toBeNull();
          expect(routed?.owner).not.toBe(card.owner);
          expect(routedTo(order, round, card.owner, 'shuffle')).toEqual(routed);
        }
        expect(routeRound(order, round, 'shuffle')).toEqual(dealt);
        expect(routeRound(routingOrder([...crowd(size)].reverse()), round, 'shuffle')).toEqual(
          dealt,
        );
      }
    });
  }

  it('hands a lone author their own card, the only one there is', () => {
    const order = routingOrder(crowd(1));
    expect(routedTo(order, 1, 'person-0', 'shuffle')?.owner).toBe('person-0');
  });
});

function buildPlan(deal: 'rotate' | 'shuffle'): StructurePlan {
  return oneStep({
    id: `build-${deal}`,
    steps: [
      {
        id: 'ideas',
        title: 'Ideas',
        prompt: 'Write one idea.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Idea',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'build',
        title: 'Build',
        prompt: 'Build on the card routed to you.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Idea',
            scope: 'participant',
            carry: 'own',
          },
          {
            id: 'builds',
            kind: { kind: 'notes', attachTo: 'ideas' },
            label: 'Build',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
        routing: { of: 'ideas', round: 1, action: 'build', deal },
      },
    ],
  });
}

describe('build routing', () => {
  for (const deal of ['rotate', 'shuffle'] as const) {
    it(`${deal}: a built note must hang on the card routed to its writer`, () => {
      const host = newHost();
      startPlan(host, buildPlan(deal));
      for (const [peer, text] of [
        ['ada', 'ada idea'],
        ['bo', 'bo idea'],
        ['cy', 'cy idea'],
      ] as const) {
        accepted(host, peer, { type: 'postNote', artifactId: 'ideas', text });
      }
      accepted(host, 'host', { type: 'advanceStep' });
      const cards: RoutedCard[] = host.state.artifacts.flatMap((artifact) =>
        artifact.stepId === 'build' &&
        artifact.artifactId === 'ideas' &&
        artifact.noteId !== undefined
          ? [{ noteId: artifact.noteId, owner: artifact.owner }]
          : [],
      );
      const routed = routedTo(routingOrder(cards), 1, 'ada', deal);
      expect(routed).not.toBeNull();
      const own = cards.find((card) => card.owner === 'ada');
      expect(own).toBeDefined();
      const wrong = host.run('ada', {
        type: 'postNote',
        artifactId: 'builds',
        text: 'wrong card',
        attachedTo: own?.noteId as string,
      });
      expect(wrong.accepted).toBe(false);
      expect(wrong.accepted ? '' : wrong.detail).toContain(`(${routed?.noteId})`);
      expect(
        refused(host, 'host', {
          type: 'postNote',
          artifactId: 'builds',
          text: 'not an author',
          attachedTo: routed?.noteId as string,
        }),
      ).toBe('invalid');
      accepted(host, 'ada', {
        type: 'postNote',
        artifactId: 'builds',
        text: 'built on it',
        attachedTo: routed?.noteId as string,
      });
      const built = cardWith(host, 'builds', 'built on it');
      expect(built.attachedTo).toBe(routed?.noteId);
    });
  }

  it('refuses a new card on the routed artifact mid-round, so the deal cannot shift', () => {
    const host = newHost();
    startPlan(host, buildPlan('rotate'));
    for (const peer of ['ada', 'bo', 'cy']) {
      accepted(host, peer, { type: 'postNote', artifactId: 'ideas', text: `${peer} idea` });
    }
    accepted(host, 'host', { type: 'advanceStep' });
    expect(refused(host, 'bo', { type: 'postNote', artifactId: 'ideas', text: 'late idea' })).toBe(
      'invalid',
    );
  });

  it('refuses tearing off a dealt card mid-round, so the deal cannot shift', () => {
    const host = newHost();
    startPlan(host, buildPlan('rotate'));
    for (const peer of ['ada', 'bo', 'cy']) {
      accepted(host, peer, { type: 'postNote', artifactId: 'ideas', text: `${peer} idea` });
    }
    accepted(host, 'host', { type: 'advanceStep' });
    const own = cardWith(host, 'ideas', 'bo idea');
    expect(
      refused(host, 'bo', {
        type: 'deleteNote',
        artifactId: 'ideas',
        noteId: own.noteId as string,
      }),
    ).toBe('invalid');
  });
});

// ------------------------------------------------------------------ §11 commitments

const commitmentPlan = oneStep({
  id: 'commitment-fixture',
  steps: [
    {
      id: 'commit',
      title: 'Commit',
      prompt: 'Promise one thing.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'promise',
          kind: { kind: 'commitment', due: true, joinable: true },
          label: 'Promise',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'plain',
          kind: { kind: 'commitment' },
          label: 'Plain promise',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

describe('commitment v2', () => {
  it('carries a validated due date only when the artifact asks for one', () => {
    const host = newHost();
    startPlan(host, commitmentPlan);
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'promise',
      text: 'I will book the room',
      due: '2026-12-31',
    });
    const promise = host.state.artifacts.find(
      (value) => value.artifactId === 'promise' && value.owner === 'ada',
    );
    expect(promise?.text).toBe('I will book the room');
    expect(promise?.due).toBe('2026-12-31');
    for (const due of ['12/31/2026', '2026-02-30', '2026-13-01', '2026-1-1']) {
      expect(refused(host, 'bo', { type: 'postNote', artifactId: 'promise', text: 'x', due })).toBe(
        'invalid',
      );
    }
    expect(
      refused(host, 'bo', { type: 'postNote', artifactId: 'plain', text: 'x', due: '2026-12-31' }),
    ).toBe('invalid');
  });

  it('records helpers, lets them leave, and refuses one’s own commitment', () => {
    const host = newHost();
    startPlan(host, commitmentPlan);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'promise', text: 'I will' });
    accepted(host, 'bo', {
      type: 'joinCommitment',
      artifactId: 'promise',
      owner: 'ada',
      join: true,
    });
    expect(host.state.joins).toEqual([
      { stepId: 'commit', artifactId: 'promise', owner: 'ada', helpers: ['bo'] },
    ]);
    accepted(host, 'cy', {
      type: 'joinCommitment',
      artifactId: 'promise',
      owner: 'ada',
      join: true,
    });
    expect(host.state.joins[0]?.helpers).toEqual(['bo', 'cy']);
    accepted(host, 'bo', {
      type: 'joinCommitment',
      artifactId: 'promise',
      owner: 'ada',
      join: false,
    });
    expect(host.state.joins[0]?.helpers).toEqual(['cy']);
    expect(
      refused(host, 'ada', {
        type: 'joinCommitment',
        artifactId: 'promise',
        owner: 'ada',
        join: true,
      }),
    ).toBe('invalid');
    expect(
      refused(host, 'bo', {
        type: 'joinCommitment',
        artifactId: 'plain',
        owner: 'ada',
        join: true,
      }),
    ).toBe('invalid');
    expect(
      refused(host, 'bo', {
        type: 'joinCommitment',
        artifactId: 'promise',
        owner: 'dan',
        join: true,
      }),
    ).toBe('unknown-artifact');
  });

  it('keeps the part a helper will carry, replaces it on a new join and drops it on leaving', () => {
    const host = newHost();
    startPlan(host, commitmentPlan);
    accepted(host, 'ada', {
      type: 'postNote',
      artifactId: 'promise',
      text: 'I will book the room',
    });
    const join = (extra: Record<string, unknown>) => ({
      type: 'joinCommitment' as const,
      artifactId: 'promise',
      owner: 'ada',
      join: true,
      ...extra,
    });
    accepted(host, 'bo', join({ part: 'Send the invite' }));
    accepted(host, 'cy', join({}));
    expect(host.state.joins[0]?.parts).toEqual({ bo: 'Send the invite' });
    // Joining again without a part keeps it; with one, replaces it.
    accepted(host, 'bo', join({}));
    expect(host.state.joins[0]?.parts).toEqual({ bo: 'Send the invite' });
    accepted(host, 'bo', join({ part: 'Book the projector' }));
    expect(host.state.joins[0]?.parts).toEqual({ bo: 'Book the projector' });
    expect(refused(host, 'cy', { ...join({ part: 'x' }), join: false })).toBe('invalid');
    expect(refused(host, 'cy', join({ part: '   ' }))).toBe('invalid');
    accepted(host, 'bo', { ...join({}), join: false });
    expect(host.state.joins[0]).toEqual({
      stepId: 'commit',
      artifactId: 'promise',
      owner: 'ada',
      helpers: ['cy'],
    });
  });

  it('keeps who joined when Next Step carries the commitments into its join pass', () => {
    const host = newHost();
    startPlan(host, lookup('next-step') as StructurePlan);
    accepted(host, 'ada', { type: 'postNote', artifactId: 'my-next-step', text: 'I will' });
    accepted(host, 'cy', { type: 'postNote', artifactId: 'my-next-step', text: 'I will too' });
    accepted(host, 'bo', {
      type: 'joinCommitment',
      artifactId: 'my-next-step',
      owner: 'ada',
      join: true,
    });
    accepted(host, 'host', { type: 'advanceStep' });
    expect(host.state.joins).toContainEqual({
      stepId: 'join',
      artifactId: 'my-next-step',
      owner: 'ada',
      helpers: ['bo'],
    });
    // The join pass is where the overlap is joined: Cy joins Ada's beside Bo.
    accepted(host, 'cy', {
      type: 'joinCommitment',
      artifactId: 'my-next-step',
      owner: 'ada',
      join: true,
    });
    expect(
      host.state.joins.find((entry) => entry.stepId === 'join' && entry.owner === 'ada')?.helpers,
    ).toEqual(['bo', 'cy']);
  });
});

// ------------------------------------------------------------------ §13 open seats

const seatsPlan = oneStep({
  id: 'seats-fixture',
  steps: [
    {
      id: 'circle',
      title: 'Fishbowl',
      prompt: 'Take a seat.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      roles: { round: 1, pick: 'open', seats: 3 },
      artifacts: [],
      visibility: 'all',
    },
  ],
});

describe('open seats', () => {
  it('takes and leaves seats, refuses a full circle and agents, frees seats on request or departure', () => {
    const host = newHost({ agent: true });
    startPlan(host, seatsPlan);
    expect(refused(host, 'agent', { type: 'takeSeat' })).toBe('invalid');
    accepted(host, 'ada', { type: 'takeSeat' });
    accepted(host, 'bo', { type: 'takeSeat' });
    accepted(host, 'cy', { type: 'takeSeat' });
    expect(host.state.openSeats).toEqual([
      { stringIndex: 0, stepId: 'circle', seated: ['ada', 'bo', 'cy'] },
    ]);
    expect(refused(host, 'dan', { type: 'takeSeat' })).toBe('invalid');
    expect(refused(host, 'bo', { type: 'leaveSeat', peer: 'cy' })).toBe('missing-capability');
    accepted(host, 'host', { type: 'leaveSeat', peer: 'cy' });
    accepted(host, 'dan', { type: 'takeSeat' });
    expect(host.state.openSeats[0]?.seated).toEqual(['ada', 'bo', 'dan']);
    accepted(host, 'ada', { type: 'leaveSeat' });
    expect(host.state.openSeats[0]?.seated).toEqual(['bo', 'dan']);
    expect(refused(host, 'ada', { type: 'leaveSeat' })).toBe('invalid');
    accepted(host, 'host', { type: 'kick', peer: 'bo' });
    expect(host.state.openSeats[0]?.seated).toEqual(['dan']);
    accepted(host, 'cy', { type: 'takeSeat' });
    const afterLeave = applyEvent(
      host.state,
      { type: 'memberLeft', peer: 'cy', rotation: null },
      20_000,
    );
    expect(afterLeave.openSeats[0]?.seated).toEqual(['dan']);
  });
});

// ------------------------------------------------------------------ §5 boards

const boards = [
  { id: 'parking-lot', label: 'Parking lot', prompt: 'What is out of scope for now?' },
  { id: 'decisions', label: 'Decisions' },
] as const;

const boardPlan = oneStep({
  id: 'board-fixture',
  steps: [
    {
      id: 'one',
      title: 'One',
      prompt: 'Write something.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Notes',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'two',
      title: 'Two',
      prompt: 'Write more.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Notes',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

function boardString(plan: StructurePlan): LsStringPlan {
  return {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
    boards: [...boards],
  };
}

describe('string-level side boards', () => {
  it('accepts board notes before the session starts and keeps them through start', () => {
    const host = newHost();
    const string = boardString(boardPlan);
    accepted(host, 'host', { type: 'proposeString', string });
    const proposalId = host.state.proposals[0]?.id as string;
    accepted(host, 'host', { type: 'acceptProposal', proposalId });
    expect(host.state.string.boards).toHaveLength(2);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'parking-lot',
      text: 'before the session',
    });
    expect(
      host.state.artifacts.some(
        (value) => value.stepId === '@board' && value.text === 'before the session',
      ),
    ).toBe(true);
    accepted(host, 'host', { type: 'start', string });
    agreeFrame(host);
    expect(
      host.state.artifacts.some(
        (value) => value.stepId === '@board' && value.text === 'before the session',
      ),
    ).toBe(true);
  });

  it('posts, edits, marks and deletes notes; refuses undeclared boards and non-authors', () => {
    const host = newHost({ agent: true });
    startPlan(host, boardPlan, [...boards]);
    expect(refused(host, 'ada', { type: 'postBoardNote', boardId: 'ghost', text: 'x' })).toBe(
      'unknown-artifact',
    );
    expect(
      refused(host, 'ada', { type: 'postBoardNote', boardId: 'parking-lot', text: '   ' }),
    ).toBe('empty-note');
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'parking-lot',
      text: 'follow up with the vendor',
    });
    const card = host.state.artifacts.find((value) => value.stepId === '@board');
    expect(card).toMatchObject({
      stepId: '@board',
      artifactId: 'parking-lot',
      owner: 'ada',
    });
    expect(host.state.outputs.some((value) => value.stepId === '@board')).toBe(true);
    accepted(host, 'ada', {
      type: 'editBoardNote',
      boardId: 'parking-lot',
      noteId: card?.noteId as string,
      text: 'follow up on Monday',
    });
    expect(host.state.artifacts.find((value) => value.noteId === card?.noteId)?.text).toBe(
      'follow up on Monday',
    );
    expect(
      refused(host, 'bo', {
        type: 'editBoardNote',
        boardId: 'parking-lot',
        noteId: card?.noteId as string,
        text: 'not mine',
      }),
    ).toBe('unknown-note');
    expect(
      refused(host, 'bo', {
        type: 'deleteBoardNote',
        boardId: 'parking-lot',
        noteId: card?.noteId as string,
      }),
    ).toBe('unknown-note');
    accepted(host, 'bo', {
      type: 'markBoardNote',
      boardId: 'parking-lot',
      noteId: card?.noteId as string,
      status: 'addressed',
    });
    expect(host.state.artifacts.find((value) => value.noteId === card?.noteId)).toMatchObject({
      status: 'addressed',
      statusBy: 'bo',
    });
    accepted(host, 'cy', {
      type: 'markBoardNote',
      boardId: 'parking-lot',
      noteId: card?.noteId as string,
      status: null,
    });
    const cleared = host.state.artifacts.find((value) => value.noteId === card?.noteId);
    expect(cleared?.status).toBeUndefined();
    expect(cleared?.statusBy).toBeUndefined();
    // Agents may write to a side board, and board notes are visible in an agent's snapshot.
    accepted(host, 'agent', {
      type: 'postBoardNote',
      boardId: 'decisions',
      text: 'note from an agent',
    });
    const agentSnapshot = redactForAgent(host.state, 'agent');
    expect(
      agentSnapshot.artifacts.some(
        (value) => value.stepId === '@board' && value.text === 'follow up on Monday',
      ),
    ).toBe(true);
    accepted(host, 'ada', {
      type: 'deleteBoardNote',
      boardId: 'parking-lot',
      noteId: card?.noteId as string,
    });
    expect(
      host.state.artifacts.some(
        (value) => value.stepId === '@board' && value.noteId === card?.noteId,
      ),
    ).toBe(false);
    expect(
      host.state.outputs.find((value) => value.stepId === '@board' && value.noteId === card?.noteId)
        ?.deleted,
    ).toBe(true);
  });

  it('is never swept or carried by a step and works after the structure ends', () => {
    const host = newHost();
    startPlan(host, boardPlan, [...boards]);
    accepted(host, 'ada', {
      type: 'postBoardNote',
      boardId: 'parking-lot',
      text: 'stays parked',
    });
    accepted(host, 'host', { type: 'advanceStep' });
    expect(
      host.state.artifacts.some(
        (value) => value.stepId === '@board' && value.text === 'stays parked',
      ),
    ).toBe(true);
    accepted(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: 'decided' });
    expect(host.state.artifacts.some((value) => value.stepId === 'one')).toBe(false);
    accepted(host, 'host', { type: 'finishStructure' });
    expect(host.state.summary?.artifacts.some((value) => value.stepId === '@board')).toBe(false);
    expect(
      host.state.artifacts.some(
        (value) => value.stepId === '@board' && value.text === 'stays parked',
      ),
    ).toBe(true);
    accepted(host, 'cy', { type: 'postBoardNote', boardId: 'decisions', text: 'after the end' });
    expect(host.state.outputs.some((value) => value.text === 'after the end')).toBe(true);
  });
});
