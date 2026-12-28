/**
 * ADR 0050: role-scoped writers, person-valued grid cells, and the derived role's tally and
 * tie rule.
 */
import { describe, expect, it } from 'vitest';

import {
  cellsOf,
  consentStateOf,
  currentStep,
  DEFAULT_MEMBER_CAPABILITIES,
  derivedSelectionOf,
  fixedClock,
  HOST_CAPABILITIES,
  invitedPeerId,
  roleHoldersOf,
  seatHash,
  SessionHost,
  tallyPersonColumn,
  type Artifact,
  type GridPlan,
  type LsStringPlan,
  type StepPlan,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep, startOf } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const GUEST_SECRET = 'ef'.repeat(32);
const GUEST_SEAT = seatHash(GUEST_SECRET);
const GUEST_PEER = invitedPeerId(GUEST_SEAT);

function stringFor(plan: StructurePlan): LsStringPlan {
  return {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function room(
  plan: StructurePlan,
  options: { readonly agent?: boolean; readonly peers?: readonly string[] } = {},
): SessionHost {
  const host = new SessionHost({
    sessionId: `role-writer-${plan.id}`,
    stateHost: 'p0',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'p0',
    name: 'P0',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  });
  for (const peer of options.peers ?? ['p1', 'p2']) {
    host.knock({ peer, name: peer.toUpperCase() });
    const admitted = host.run('p0', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
  }
  if (options.agent === true) {
    host.addMember({
      peer: 'agent',
      name: 'Agent',
      capabilities: ['observe', 'contribute'],
      agent: true,
      joinedAt: 5,
    });
  }
  const started = host.run('p0', { type: 'start', structureId: plan.id, string: stringFor(plan) });
  agreeFrame(host);
  if (!started.accepted) throw new Error(`start: ${started.reason}`);
  return host;
}

function stepOf(host: SessionHost, id: string): StepPlan {
  const structure = host.state.string.structures.find(
    (candidate) => candidate.id === host.state.current?.structureId,
  );
  const step = structure?.steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`no step ${id}`);
  return step;
}

const PERSON_GRID: GridPlan = {
  rows: { kind: 'people' },
  columns: [
    { id: 'nominee', label: 'Nominee', cell: 'person' },
    { id: 'why', label: 'Why', cell: 'text' },
  ],
  write: 'own-row',
};

function roleWrittenPlan(pick: 'rotate' | 'chosen' | 'open'): StructurePlan {
  return oneStep({
    id: `writer-${pick}`,
    steps: [
      {
        id: 'work',
        title: 'Work',
        prompt: 'The role holder writes.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        roles: {
          round: 1,
          pick,
          ...(pick === 'open' ? { seats: 1 } : {}),
        },
        artifacts: [
          {
            id: 'answer',
            kind: { kind: 'notes' },
            scope: 'participant',
            carry: 'none',
            writer: 'role',
            label: 'Answer',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

describe('writer: role (ADR 0050)', () => {
  it('rota: only the group’s client may write the role-scoped artifact', () => {
    const plan = roleWrittenPlan('rotate');
    const host = room(plan);
    const step = stepOf(host, 'work');
    const holders = roleHoldersOf(host.state, step);
    expect(holders.length).toBeGreaterThan(0);
    const holder = holders[0] as string;
    const other = host.state.roster.find((member) => member.peer !== holder)?.peer as string;
    expect(
      host.run(holder, { type: 'postNote', artifactId: 'answer', text: 'mine' }).accepted,
    ).toBe(true);
    expect(
      host.run(other, { type: 'postNote', artifactId: 'answer', text: 'not mine' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
  });

  it('chosen: only the spotlight client may write it, not the facilitator or others', () => {
    const plan = roleWrittenPlan('chosen');
    const host = room(plan);
    const chosen = host.run('p0', { type: 'spotlight', round: 1, client: 'p1' });
    expect(chosen.accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'work'))).toEqual(['p1']);
    expect(host.run('p1', { type: 'postNote', artifactId: 'answer', text: 'mine' }).accepted).toBe(
      true,
    );
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'answer', text: 'facilitator' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(host.run('p2', { type: 'postNote', artifactId: 'answer', text: 'other' })).toMatchObject(
      { accepted: false, reason: 'missing-capability' },
    );
  });

  it('drops departed people from chosen and open role holders', () => {
    const chosen = room(roleWrittenPlan('chosen'));
    expect(chosen.run('p0', { type: 'spotlight', round: 1, client: 'p1' }).accepted).toBe(true);
    expect(roleHoldersOf(chosen.state, stepOf(chosen, 'work'))).toEqual(['p1']);
    expect(chosen.run('p0', { type: 'kick', peer: 'p1' }).accepted).toBe(true);
    expect(roleHoldersOf(chosen.state, stepOf(chosen, 'work'))).toEqual([]);

    const open = room(roleWrittenPlan('open'));
    expect(open.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(open.state, stepOf(open, 'work'))).toEqual(['p1']);
    expect(open.run('p0', { type: 'kick', peer: 'p1' }).accepted).toBe(true);
    expect(roleHoldersOf(open.state, stepOf(open, 'work'))).toEqual([]);
  });

  it('open: only a seated person may write it, and one seat is allowed', () => {
    const plan = roleWrittenPlan('open');
    const host = room(plan);
    expect(host.run('p1', { type: 'takeSeat' }).accepted).toBe(true);
    expect(roleHoldersOf(host.state, stepOf(host, 'work'))).toEqual(['p1']);
    expect(host.run('p1', { type: 'postNote', artifactId: 'answer', text: 'mine' }).accepted).toBe(
      true,
    );
    expect(
      host.run('p2', { type: 'postNote', artifactId: 'answer', text: 'unseated' }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
  });

  it('derived: only the computed holder may write, and hiddenFrom role excludes them from consent', () => {
    const plan = oneStep({
      id: 'derived-room',
      steps: [
        {
          id: 'nominate',
          title: 'Nominate',
          prompt: 'Name a person.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'role',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              writer: 'facilitator',
              label: 'Role',
            },
            {
              id: 'nominations',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [...PERSON_GRID.columns],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'own',
              label: 'Nominations',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'answer',
          title: 'Answer',
          prompt: 'The nominee answers; the room consents.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          roles: {
            round: 1,
            pick: 'derived',
            from: { artifact: 'nominations', column: 'nominee' },
          },
          artifacts: [
            {
              id: 'role',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              writer: 'facilitator',
              label: 'Role',
            },
            {
              id: 'nominations',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [...PERSON_GRID.columns],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'own',
              held: false,
              writer: 'facilitator',
              label: 'Nominations',
            },
            {
              id: 'consent',
              kind: {
                kind: 'choice',
                of: 'role',
                options: [
                  { id: 'agree', label: 'Agree' },
                  { id: 'not-yet', label: 'Not yet' },
                  { id: 'object', label: 'Object' },
                ],
                consent: true,
              },
              scope: 'participant',
              carry: 'own',
              hiddenFrom: 'role',
              label: 'Consent',
            },
            {
              id: 'answer',
              kind: {
                kind: 'choice',
                of: 'role',
                options: [
                  { id: 'accept', label: 'Accept' },
                  { id: 'not-yet', label: 'Not yet' },
                  { id: 'object', label: 'Object' },
                ],
              },
              scope: 'participant',
              carry: 'none',
              writer: 'role',
              held: false,
              label: 'Answer',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = room(plan);
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'role', text: 'Chair, one month' }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'setCell',
        artifactId: 'nominations',
        row: 'p1',
        column: 'nominee',
        value: 'p2',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p2', {
        type: 'setCell',
        artifactId: 'nominations',
        row: 'p2',
        column: 'nominee',
        value: 'p2',
      }).accepted,
    ).toBe(true);
    expect(host.run('p0', { type: 'advanceStep' }).accepted).toBe(true);

    const step = stepOf(host, 'answer');
    expect(roleHoldersOf(host.state, step)).toEqual(['p2']);
    const card = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'answer' &&
        artifact.artifactId === 'role' &&
        artifact.noteId !== undefined,
    );
    if (!card?.noteId) throw new Error('the role card carried into the answer step');

    // The room consents without the nominee.
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'consent',
        noteId: card.noteId,
        option: 'agree',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'consent',
        noteId: card.noteId,
        option: 'object',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });

    // Only the nominee answers the nominee-only choice; the facilitator cannot.
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'answer',
        noteId: card.noteId,
        option: 'accept',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'answer',
        noteId: card.noteId,
        option: 'accept',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    expect(
      host.run('p0', {
        type: 'choose',
        artifactId: 'answer',
        noteId: card.noteId,
        option: 'accept',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
  });
});

describe('person-valued grid cells (ADR 0050)', () => {
  it('accepts a human from the roster, including oneself, and refuses agents, guests and non-members', () => {
    const plan = oneStep({
      id: 'person-cells',
      steps: [
        {
          id: 'fill',
          title: 'Fill',
          prompt: 'Pick a person.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'sheet',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [{ id: 'nominee', label: 'Nominee', cell: 'person' }],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'none',
              label: 'Sheet',
            },
            {
              id: 'notes',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'none',
              label: 'Notes',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = room(plan, { agent: true });
    expect(
      host.run('p0', {
        type: 'inviteGuest',
        name: 'Guest',
        seat: GUEST_SEAT,
        stepId: 'fill',
        artifactId: 'notes',
      }).accepted,
    ).toBe(true);

    const pick = (from: string, value: string) =>
      host.run(from, { type: 'setCell', artifactId: 'sheet', row: from, column: 'nominee', value });

    expect(pick('p0', 'p1').accepted).toBe(true);
    expect(pick('p1', 'p1').accepted).toBe(true);
    expect(pick('p1', 'p0').accepted).toBe(true);
    expect(pick('p1', 'agent')).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(pick('p1', GUEST_PEER)).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(pick('p1', 'ghost')).toMatchObject({ accepted: false, reason: 'unknown-peer' });

    // An agent may not nominate a person for itself; relaying a human's own pick is fine.
    expect(
      host.run('agent', {
        type: 'setCell',
        artifactId: 'sheet',
        row: 'agent',
        column: 'nominee',
        value: 'p1',
      }),
    ).toMatchObject({ accepted: false, reason: 'agents-excluded' });
    expect(
      host.run('p0', {
        type: 'setCell',
        artifactId: 'sheet',
        row: 'p1',
        column: 'nominee',
        value: 'p2',
        relayFor: 'p1',
      }).accepted,
    ).toBe(true);
  });

  it('tallies a person column across rows with self-nomination flags', () => {
    const value = (owner: string, row: string, nominee: string): Artifact => ({
      stepId: 's',
      artifactId: 'g',
      owner,
      scope: 'participant',
      text: JSON.stringify({ [row]: { nominee } }),
      updatedAt: 1,
    });
    const tally = tallyPersonColumn(PERSON_GRID, 'nominee', [
      value('p1', 'p1', 'p2'),
      value('p2', 'p2', 'p2'),
      value('p3', 'p3', 'p2'),
    ]);
    expect(tally).toEqual({
      entries: [{ peer: 'p2', count: 3, selfNominee: true }],
      total: 3,
    });
    // A non-person column yields no tally.
    expect(tallyPersonColumn(PERSON_GRID, 'why', [])).toEqual({ entries: [], total: 0 });
  });
});

describe('Selection Process end to end (ADR 0050)', () => {
  it('runs role → qualifications → held nominations → change → derived proposal → hidden consent → nominee answer', () => {
    const host = new SessionHost({
      sessionId: 'selection-run',
      stateHost: 'p0',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'p0',
      name: 'P0',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    for (const peer of ['p1', 'p2']) {
      host.knock({ peer, name: peer.toUpperCase() });
      const admitted = host.run('p0', { type: 'admit', peer });
      if (!admitted.accepted) throw new Error(`${peer}: ${admitted.reason}`);
    }
    const started = host.run('p0', startOf('selection-process'));
    agreeFrame(host);
    if (!started.accepted) throw new Error(started.reason);
    const advance = () => {
      const result = host.run('p0', { type: 'advanceStep' });
      if (!result.accepted) throw new Error(`advance: ${result.reason}: ${result.detail}`);
    };

    // define: the facilitator states the role and term.
    expect(
      host.run('p0', {
        type: 'postNote',
        artifactId: 'role',
        text: 'Meeting chair for three months',
      }).accepted,
    ).toBe(true);
    expect(host.run('p1', { type: 'postNote', artifactId: 'role', text: 'my role' })).toMatchObject(
      {
        accepted: false,
        reason: 'missing-capability',
      },
    );
    advance();

    // qualify: notes, then consent to each qualification.
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'qualifications', text: 'Keeps time' })
        .accepted,
    ).toBe(true);
    const qualification = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'qualifications' && artifact.noteId !== undefined,
    );
    if (!qualification?.noteId) throw new Error('a qualification card exists');
    for (const peer of ['p0', 'p1', 'p2']) {
      expect(
        host.run(peer, {
          type: 'choose',
          artifactId: 'qualify-consent',
          noteId: qualification.noteId,
          option: 'agree',
        }).accepted,
      ).toBe(true);
    }
    advance();

    // nominate: the qualifications and their consent ride along read-only; everyone writes
    // their own row, and p2 gets all three nominations.
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'qualifications' && artifact.text === 'Keeps time',
      ),
    ).toBe(true);
    expect(host.state.artifacts.some((artifact) => artifact.artifactId === 'qualify-consent')).toBe(
      true,
    );
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'qualifications', text: 'extra' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'qualify-consent',
        noteId: qualification.noteId,
        option: 'agree',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    const nominate = (from: string, nominee: string, why: string) => {
      expect(
        host.run(from, {
          type: 'setCell',
          artifactId: 'nominations',
          row: from,
          column: 'nominee',
          value: nominee,
        }).accepted,
      ).toBe(true);
      expect(
        host.run(from, {
          type: 'setCell',
          artifactId: 'nominations',
          row: from,
          column: 'why',
          value: why,
        }).accepted,
      ).toBe(true);
    };
    nominate('p0', 'p2', 'stays calm');
    nominate('p1', 'p2', 'knows the work');
    nominate('p2', 'p2', 'I can do it');
    advance(); // read
    advance(); // change

    // change: p1 changes their nomination; the final rule still proposes p2 (two vs one).
    expect(
      host.run('p1', {
        type: 'setCell',
        artifactId: 'changes',
        row: 'p1',
        column: 'nominee',
        value: 'p1',
      }).accepted,
    ).toBe(true);
    advance(); // proposal

    expect(roleHoldersOf(host.state, stepOf(host, 'proposal'))).toEqual(['p2']);
    expect(derivedSelectionOf(host.state, stepOf(host, 'proposal'))).toMatchObject({
      holder: 'p2',
      method: 'most',
    });
    // The frozen grids refuse even the facilitator.
    expect(
      host.run('p0', {
        type: 'setCell',
        artifactId: 'nominations',
        row: 'p0',
        column: 'nominee',
        value: 'p1',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p0', {
        type: 'setCell',
        artifactId: 'changes',
        row: 'p0',
        column: 'nominee',
        value: 'p1',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    advance(); // consent

    const roleCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'consent' &&
        artifact.artifactId === 'role' &&
        artifact.noteId !== undefined,
    );
    if (!roleCard?.noteId) throw new Error('the role card carried into consent');
    expect(
      host.run('p3' as string, {
        type: 'choose',
        artifactId: 'consent',
        noteId: roleCard.noteId,
        option: 'agree',
      }).accepted,
    ).toBe(false);
    for (const peer of ['p0', 'p1']) {
      expect(
        host.run(peer, {
          type: 'choose',
          artifactId: 'consent',
          noteId: roleCard.noteId,
          option: 'agree',
        }).accepted,
      ).toBe(true);
    }
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'consent',
        noteId: roleCard.noteId,
        option: 'agree',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    const selectionStructure = host.state.string.structures.find(
      (structure) => structure.id === 'selection-process',
    );
    if (!selectionStructure) throw new Error('the selection process structure');
    const consentSummary = consentStateOf(host.state, selectionStructure, 0, 'role');
    // The nominee is not an eligible consenter: the room's agreement reads "agreed".
    expect(consentSummary.eligible).not.toContain('p2');
    expect(consentSummary.cards.find((card) => card.noteId === roleCard.noteId)?.status).toBe(
      'agreed',
    );
    advance(); // nominee

    expect(roleHoldersOf(host.state, stepOf(host, 'nominee'))).toEqual(['p2']);
    const answerCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'nominee' &&
        artifact.artifactId === 'role' &&
        artifact.noteId !== undefined,
    );
    if (!answerCard?.noteId) throw new Error('the role card carried into nominee');
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'answer',
        noteId: answerCard.noteId,
        option: 'accept',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'answer',
        noteId: answerCard.noteId,
        option: 'accept',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    // Once the consent step has ended, the carried consent is read-only for everyone.
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'consent',
        noteId: answerCard.noteId,
        option: 'object',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p2', {
        type: 'choose',
        artifactId: 'consent',
        noteId: answerCard.noteId,
        option: 'object',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p2', {
        type: 'postNote',
        artifactId: 'term',
        text: 'Chair for three months, review in April',
        due: '2027-04-22',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p0', {
        type: 'postNote',
        artifactId: 'term',
        text: 'not yours',
        due: '2027-04-22',
      }),
    ).toMatchObject({ accepted: false, reason: 'missing-capability' });
    advance(); // result
    expect(roleHoldersOf(host.state, stepOf(host, 'result'))).toEqual(['p2']);
    const resultRole = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'result' &&
        artifact.artifactId === 'role' &&
        artifact.noteId !== undefined,
    );
    if (!resultRole?.noteId) throw new Error('the role card carried into result');
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'consent',
        noteId: resultRole.noteId,
        option: 'object',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    // The role card is carried read-only into every later step, so even the facilitator
    // cannot rewrite it after the room has consented.
    expect(
      host.run('p0', {
        type: 'editNote',
        artifactId: 'role',
        noteId: resultRole.noteId,
        text: 'Meeting chair for six months',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});

function selectionProcessRoom(): SessionHost {
  const start = startOf('selection-process');
  const plan = start.string.structures[0];
  if (!plan) throw new Error('the selection process plan');
  return room(plan);
}

function stepForward(host: SessionHost): void {
  const result = host.run('p0', { type: 'advanceStep' });
  if (!result.accepted) throw new Error(`advance: ${result.reason}: ${result.detail}`);
}

describe('Selection Process guarantees (ADR 0050)', () => {
  it('goes to the same lot across the proposal, consent, nominee and result steps, and refuses frozen grid edits', () => {
    const host = selectionProcessRoom();
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'role', text: 'Chair for three months' })
        .accepted,
    ).toBe(true);
    stepForward(host); // define → qualify
    stepForward(host); // qualify → nominate
    for (const [from, nominee] of [
      ['p0', 'p1'],
      ['p1', 'p2'],
      ['p2', 'p0'],
    ] as const) {
      expect(
        host.run(from, {
          type: 'setCell',
          artifactId: 'nominations',
          row: from,
          column: 'nominee',
          value: nominee,
        }).accepted,
      ).toBe(true);
    }
    stepForward(host); // read
    stepForward(host); // change
    stepForward(host); // proposal

    const selectionAt = (stepId: string) => derivedSelectionOf(host.state, stepOf(host, stepId));
    const proposal = selectionAt('proposal');
    expect(proposal).toMatchObject({ method: 'lot' });
    const holder = proposal?.holder;
    expect(holder).toBeDefined();
    expect(proposal?.counts.map((entry) => entry.peer)).toEqual(['p0', 'p1', 'p2']);
    // The frozen grids refuse even the facilitator in the proposal step.
    expect(
      host.run('p0', {
        type: 'setCell',
        artifactId: 'nominations',
        row: 'p0',
        column: 'nominee',
        value: 'p2',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(
      host.run('p0', {
        type: 'setCell',
        artifactId: 'changes',
        row: 'p0',
        column: 'nominee',
        value: 'p2',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });

    for (const stepId of ['consent', 'nominee', 'result']) {
      stepForward(host);
      expect(selectionAt(stepId)?.method, stepId).toBe('lot');
      expect(selectionAt(stepId)?.holder, stepId).toBe(holder);
      expect(roleHoldersOf(host.state, stepOf(host, stepId)), stepId).toEqual([holder as string]);
    }
  });

  it('loops back to the change round when the room objects', () => {
    const host = selectionProcessRoom();
    expect(
      host.run('p0', { type: 'postNote', artifactId: 'role', text: 'Chair for three months' })
        .accepted,
    ).toBe(true);
    stepForward(host); // define → qualify
    stepForward(host); // qualify → nominate
    for (const from of ['p0', 'p1', 'p2']) {
      expect(
        host.run(from, {
          type: 'setCell',
          artifactId: 'nominations',
          row: from,
          column: 'nominee',
          value: 'p2',
        }).accepted,
      ).toBe(true);
    }
    stepForward(host); // read
    stepForward(host); // change
    stepForward(host); // proposal
    stepForward(host); // consent
    const roleCard = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === 'consent' &&
        artifact.artifactId === 'role' &&
        artifact.noteId !== undefined,
    );
    if (!roleCard?.noteId) throw new Error('the role card carried into consent');
    expect(
      host.run('p0', {
        type: 'choose',
        artifactId: 'consent',
        noteId: roleCard.noteId,
        option: 'agree',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', {
        type: 'choose',
        artifactId: 'consent',
        noteId: roleCard.noteId,
        option: 'object',
      }).accepted,
    ).toBe(true);
    stepForward(host);
    expect(currentStep(host.state)?.id).toBe('change');
  });

  it('drops a departed candidate from the derived tally and keeps a reloaded person', () => {
    const plan = oneStep({
      id: 'derived-depart-reload',
      steps: [
        {
          id: 'choose',
          title: 'Choose',
          prompt: 'Derive the holder.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          roles: {
            round: 1,
            pick: 'derived',
            from: { artifact: 'nominations', column: 'nominee' },
          },
          artifacts: [
            {
              id: 'nominations',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [...PERSON_GRID.columns],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'none',
              label: 'Nominations',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = room(plan, { peers: ['p1', 'p2', 'p3'] });
    const step = () => stepOf(host, 'choose');
    const setNominee = (from: string, nominee: string) =>
      host.run(from, {
        type: 'setCell',
        artifactId: 'nominations',
        row: from,
        column: 'nominee',
        value: nominee,
      });
    expect(setNominee('p0', 'p2').accepted).toBe(true);
    expect(setNominee('p1', 'p3').accepted).toBe(true);
    expect(setNominee('p2', 'p2').accepted).toBe(true);
    expect(setNominee('p3', 'p3').accepted).toBe(true);
    expect(derivedSelectionOf(host.state, step())?.counts.map((entry) => entry.peer)).toContain(
      'p2',
    );
    expect(host.run('p0', { type: 'kick', peer: 'p2' }).accepted).toBe(true);
    const afterKick = derivedSelectionOf(host.state, step());
    expect(afterKick?.counts.map((entry) => entry.peer)).not.toContain('p2');
    expect(afterKick).toMatchObject({
      holder: 'p3',
      method: 'most',
      counts: [{ peer: 'p3', count: 2, selfNominee: true }],
    });

    // A reload moves the person to a new socket id; people-row keys and person cells follow.
    const remapHost = room(plan);
    const remapStep = () => stepOf(remapHost, 'choose');
    for (const from of ['p0', 'p1', 'p2']) {
      expect(setNomineeOn(remapHost, from, 'p2').accepted).toBe(true);
    }
    expect(derivedSelectionOf(remapHost.state, remapStep())?.holder).toBe('p2');
    expect(remapHost.rekey('p2', 'p9')).not.toBeNull();
    expect(derivedSelectionOf(remapHost.state, remapStep())?.holder).toBe('p9');
    expect(roleHoldersOf(remapHost.state, remapStep())).toEqual(['p9']);
    const cellValue = (owner: string) =>
      cellsOf(
        remapHost.state.artifacts.find(
          (artifact) => artifact.artifactId === 'nominations' && artifact.owner === owner,
        ),
      );
    expect(cellValue('p0')).toEqual({ p0: { nominee: 'p9' } });
    expect(cellValue('p1')).toEqual({ p1: { nominee: 'p9' } });
    expect(cellValue('p9')).toEqual({ p9: { nominee: 'p9' } });
  });
});

function setNomineeOn(host: SessionHost, from: string, nominee: string) {
  return host.run(from, {
    type: 'setCell',
    artifactId: 'nominations',
    row: from,
    column: 'nominee',
    value: nominee,
  });
}

describe('derived role: most, self-nominee tie, then a deterministic lot (ADR 0050)', () => {
  it('proposes most nominations, then a self-nominee among the tied, then the same seeded lot each time', () => {
    const plan = oneStep({
      id: 'derived-tally',
      steps: [
        {
          id: 'choose',
          title: 'Choose',
          prompt: 'Derive the holder.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          roles: {
            round: 1,
            pick: 'derived',
            from: { artifact: 'nominations', column: 'nominee' },
          },
          artifacts: [
            {
              id: 'nominations',
              kind: {
                kind: 'grid',
                rows: { kind: 'people' },
                columns: [...PERSON_GRID.columns],
                write: 'own-row',
              },
              scope: 'participant',
              carry: 'none',
              label: 'Nominations',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = room(plan);
    const nominate = (from: string, nominee: string) =>
      host.run(from, {
        type: 'setCell',
        artifactId: 'nominations',
        row: from,
        column: 'nominee',
        value: nominee,
      });
    const step = () => stepOf(host, 'choose');
    const select = () => derivedSelectionOf(host.state, step());

    // Most nominations.
    expect(nominate('p1', 'p2').accepted).toBe(true);
    expect(nominate('p2', 'p2').accepted).toBe(true);
    expect(nominate('p0', 'p2').accepted).toBe(true);
    expect(select()).toMatchObject({ holder: 'p2', method: 'most' });

    // Reset the grid, then a three-way tie with one self-nomination: the self-nominee wins.
    for (const peer of ['p0', 'p1', 'p2']) {
      host.run(peer, {
        type: 'setCell',
        artifactId: 'nominations',
        row: peer,
        column: 'nominee',
        value: null,
      });
    }
    expect(nominate('p0', 'p1').accepted).toBe(true);
    expect(nominate('p1', 'p0').accepted).toBe(true);
    expect(nominate('p2', 'p2').accepted).toBe(true);
    // All three have one nomination; p2 nominated themself, so the self-nominee rule picks p2.
    expect(select()).toMatchObject({ holder: 'p2', method: 'self-nominee' });

    // A tie with no self-nominee goes to a lot, deterministic for the room and step.
    for (const peer of ['p0', 'p1', 'p2']) {
      host.run(peer, {
        type: 'setCell',
        artifactId: 'nominations',
        row: peer,
        column: 'nominee',
        value: null,
      });
    }
    expect(nominate('p0', 'p2').accepted).toBe(true);
    expect(nominate('p1', 'p0').accepted).toBe(true);
    expect(nominate('p2', 'p1').accepted).toBe(true);
    const first = select();
    const second = select();
    expect(first).toMatchObject({ method: 'lot' });
    expect(first?.lot?.candidates).toEqual(['p0', 'p1', 'p2']);
    expect(first?.holder).toBe(first?.lot?.candidates[first.lot.index]);
    expect(second).toEqual(first);
  });
});
