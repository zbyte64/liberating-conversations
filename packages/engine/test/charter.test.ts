/**
 * A working group's charter (ADR 0071): consented charter proposal cards and auto-retire,
 * `charterOf`, ledger and cadence carry, cross-kind offers, the frame's adoption, and each
 * enforced field (invite-only, group-full, agents ceiling, over-charter, oneSeatPerModel).
 */
import { describe, expect, it } from 'vitest';

import {
  activeCharterFieldsOf,
  charterOf,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  frameLines,
  HOST_CAPABILITIES,
  ledgerOf,
  SessionHost,
  type Charter,
  type Command,
  type Ledger,
  type LsStringPlan,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const NOW = 10_000;

function consentPlan(): StructurePlan {
  return oneStep({
    id: 'charter-consent',
    steps: [
      {
        id: 'propose',
        title: 'Propose',
        prompt: 'Write a proposal.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'proposals',
            kind: {
              kind: 'notes',
              versioned: true,
              charter: true,
              review: true,
            },
            multiple: true,
            label: 'Proposal',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'plain',
            kind: { kind: 'notes' },
            label: 'Plain',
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
          },
        ],
        visibility: 'all',
      },
      {
        id: 'decide',
        title: 'Decide',
        prompt: 'Record the decisions.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        recordDecisions: 'proposals',
        artifacts: [
          {
            id: 'proposals',
            kind: { kind: 'notes', versioned: true, charter: true, review: true },
            multiple: true,
            label: 'Proposal',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function stringOf(
  plan: StructurePlan,
  options: { readonly entries?: number; readonly cadence?: boolean } = {},
): LsStringPlan {
  const entries = options.entries ?? 1;
  return {
    id: `string-${plan.id}`,
    title: 'Charter test',
    summary: 'One fixture.',
    invitation: 'What shall we decide?',
    ...(options.cadence === true
      ? { cadence: { every: 'week' as const, start: 'hand' as const } }
      : {}),
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: Array.from({ length: entries }, () => ({
      structureId: plan.id,
      run: 'full' as const,
      carryOver: [],
    })),
    structures: [plan],
  };
}

function ledgerOfCharter(
  charter: Charter,
  options: { readonly roomId?: string; readonly assembly?: 'agents' } = {},
): Ledger {
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: options.roomId ?? 'charter-room',
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
    exportedAt: NOW,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: [
          {
            text: `Charter ${charter.field}`,
            by: { name: 'Host', peer: 'host' },
            at: NOW,
            review: '2027-01-01',
            charter,
          },
        ],
      },
    ],
    commitments: [],
  };
}

function must(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result;
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  expect(result.accepted, `${command.type} from ${from} should be refused`).toBe(false);
  return result.accepted ? 'accepted' : result.reason;
}

function makeHost(
  options: {
    readonly plan?: StructurePlan;
    readonly ledger?: Ledger;
    readonly assembly?: 'agents';
    readonly roomId?: string;
    readonly members?: readonly string[];
    readonly start?: boolean;
    readonly string?: LsStringPlan;
  } = {},
) {
  const clock = fixedClock(NOW);
  const sessionId = options.roomId ?? 'charter-room';
  const host = new SessionHost({
    sessionId,
    stateHost: 'host',
    clock,
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
    rateLimit: { burst: 5000, perSecond: 5000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  for (const [index, peer] of (options.members ?? []).entries()) {
    host.addMember({
      peer,
      name: peer,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: index + 1,
    });
  }
  if (options.start !== false) {
    must(host, 'host', {
      type: 'start',
      string: options.string ?? stringOf(options.plan ?? consentPlan()),
      ...(options.ledger !== undefined ? { ledger: options.ledger } : {}),
    });
  }
  return host;
}

/** Post one charter proposal, let every eligible person agree, and advance to record it. */
function consentToCharter(
  host: SessionHost,
  peers: readonly string[],
  charter: Charter,
  text = `We propose ${charter.field}.`,
): string {
  must(host, 'host', {
    type: 'postNote',
    artifactId: 'proposals',
    text,
    charter,
    review: '2027-01-01',
  });
  const proposal = host.state.artifacts.find(
    (card) => card.artifactId === 'proposals' && card.text === text,
  );
  if (proposal?.noteId === undefined) throw new Error('proposal card missing');
  for (const peer of peers) {
    must(host, peer, {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal.noteId,
      option: 'agree',
    });
  }
  must(host, 'host', { type: 'advanceStep' });
  return proposal.noteId;
}

describe('charter proposals carried through a Consent Round', () => {
  it('keeps the charter field on carried proposals, so a decision recorded later sets it', () => {
    const host = makeHost({ members: ['ada'], plan: lookup('consent-round') as StructurePlan });
    agreeFrame(host);
    must(host, 'host', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we grow food together',
      charter: { field: 'aim', value: 'Grow food together.' },
    });
    const proposal = host.state.artifacts.find((card) => card.artifactId === 'proposals');
    if (proposal?.noteId === undefined) throw new Error('proposal card missing');
    for (let index = 0; index < 3; index += 1) must(host, 'host', { type: 'advanceStep' });
    expect(host.state.artifacts.find((card) => card.noteId === proposal.noteId)?.charter).toEqual({
      field: 'aim',
      value: 'Grow food together.',
    });
    for (const peer of ['host', 'ada']) {
      must(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal.noteId,
        option: 'agree',
      });
    }
    // Nothing is left open, so the round goes from consent straight to Record decisions.
    must(host, 'host', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(6);
    expect(charterOf(host.state)).toEqual({ aim: 'Grow food together.' });
  });
});

describe('charter proposals and decisions (ADR 0071 §1)', () => {
  it('has no charter by default and records a consent decision with its review date', () => {
    const host = makeHost({ members: ['ada', 'bo'] });
    expect(charterOf(host.state)).toBeNull();
    expect(activeCharterFieldsOf(host.state)).toEqual([]);
    agreeFrame(host);
    const proposalId = consentToCharter(host, ['host', 'ada', 'bo'], {
      field: 'aim',
      value: 'Keep the neighbourhood garden growing.',
    });
    const decision = host.state.artifacts.find(
      (card) => card.stepId === '@board' && card.charter?.field === 'aim',
    );
    expect(decision).toMatchObject({
      kept: true,
      text: 'We propose aim.',
      review: '2027-01-01',
      charter: { field: 'aim', value: 'Keep the neighbourhood garden growing.' },
      decision: { proposal: proposalId, version: 1 },
    });
    expect(charterOf(host.state)).toEqual({ aim: 'Keep the neighbourhood garden growing.' });
    expect(activeCharterFieldsOf(host.state)).toMatchObject([
      { field: 'aim', value: 'Keep the neighbourhood garden growing.', review: '2027-01-01' },
    ]);
  });

  it('refuses charter fields on plain proposals and board notes and can not retire them on the board', () => {
    const host = makeHost({ members: ['ada'] });
    agreeFrame(host);
    expect(
      refusal(host, 'host', {
        type: 'postNote',
        artifactId: 'plain',
        text: 'Not a charter proposal.',
        charter: { field: 'size', value: 12 },
      }),
    ).toBe('invalid');
    expect(
      refusal(host, 'host', {
        type: 'postBoardNote',
        boardId: 'decisions',
        text: 'Bare charter',
        charter: { field: 'size', value: 12 },
      }),
    ).toBe('invalid');
    // oneSeatPerModel is valid only in an agent assembly.
    expect(
      refusal(host, 'host', {
        type: 'postNote',
        artifactId: 'proposals',
        text: 'One seat per model.',
        charter: { field: 'oneSeatPerModel', value: true },
      }),
    ).toBe('invalid');
    consentToCharter(host, ['host', 'ada'], { field: 'size', value: 12 });
    const decision = host.state.artifacts.find(
      (card) => card.stepId === '@board' && card.charter !== undefined,
    );
    if (decision?.noteId === undefined) throw new Error('decision card missing');
    expect(
      refusal(host, 'host', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: decision.noteId,
        status: 'retired',
      }),
    ).toBe('invalid');
  });

  it('auto-retires the earlier active decision on the same field when a newer one is agreed', () => {
    const host = makeHost({ members: ['ada'], string: stringOf(consentPlan(), { entries: 2 }) });
    agreeFrame(host);
    consentToCharter(host, ['host', 'ada'], { field: 'size', value: 5 }, 'We propose twelve.');
    const first = host.state.artifacts.find(
      (card) => card.stepId === '@board' && card.charter?.field === 'size',
    );
    if (first?.noteId === undefined) throw new Error('first decision missing');
    expect(first.status).toBeUndefined();
    expect(charterOf(host.state)).toEqual({ size: 5 });
    must(host, 'host', { type: 'finishStructure' });
    must(host, 'host', { type: 'nextStructure' });
    consentToCharter(host, ['host', 'ada'], { field: 'size', value: 12 }, 'We propose twelve.');
    const cards = host.state.artifacts.filter(
      (card) => card.stepId === '@board' && card.charter?.field === 'size',
    );
    expect(cards).toHaveLength(2);
    expect(cards.find((card) => card.noteId === first.noteId)?.status).toBe('retired');
    expect(cards.find((card) => card.status !== 'retired')?.charter).toEqual({
      field: 'size',
      value: 12,
    });
    expect(charterOf(host.state)).toEqual({ size: 12 });
  });

  it('records nudges and identity keys for ADR 0066 and ADR 0069 to read', () => {
    const host = makeHost({
      ledger: ledgerOfCharter({ field: 'nudges', value: 'person' }),
    });
    expect(charterOf(host.state)).toEqual({ nudges: 'person' });
    const keys = makeHost({
      ledger: ledgerOfCharter({ field: 'identity', value: 'keys' }),
    });
    expect(charterOf(keys.state)).toEqual({ identity: 'keys' });
  });

  it('edits a charter proposal into a new version', () => {
    const host = makeHost({ members: ['ada'] });
    agreeFrame(host);
    must(host, 'host', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose a size.',
      charter: { field: 'size', value: 12 },
    });
    const proposal = host.state.artifacts.find(
      (card) => card.artifactId === 'proposals' && card.charter?.field === 'size',
    );
    if (proposal?.noteId === undefined) throw new Error('proposal card missing');
    must(host, 'host', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal.noteId,
      text: proposal.text,
      charter: { field: 'size', value: 20 },
    });
    const edited = host.state.artifacts.find((card) => card.noteId === proposal.noteId);
    expect(edited?.version).toBe(2);
    expect(edited?.charter).toEqual({ field: 'size', value: 20 });
  });
});

describe('charter held in the frame, ledger and cadence (ADR 0071 §2)', () => {
  it('keeps charter fields in force before the frame opens and adopts them on agreement', () => {
    const ledger = ledgerOfCharter({ field: 'joinRule', value: 'invite' });
    const host = makeHost({ members: ['ada'], ledger });
    expect(host.state.frame?.status).toBe('open');
    expect(charterOf(host.state)).toEqual({ joinRule: 'invite' });
    expect(frameLines(host.state).join('\n')).toContain('Charter');
    // One answer, then a frame amendment clears answers; the charter stays in force.
    must(host, 'host', { type: 'answerFrame', option: 'agree' });
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Silence at the deadline counts.',
    });
    expect(host.state.frame?.status).toBe('open');
    expect(host.state.frame?.answers).toEqual([]);
    expect(host.state.frame?.adoptedCharter).toBeUndefined();
    expect(charterOf(host.state)).toEqual({ joinRule: 'invite' });
    agreeFrame(host);
    expect(host.state.frame?.adoptedCharter).toMatchObject([
      { field: 'joinRule', value: 'invite', review: '2027-01-01' },
    ]);
  });

  it('carries charter decisions through the ledger and cadence, and never activates a cross-kind import', () => {
    const host = makeHost({ members: ['ada'] });
    agreeFrame(host);
    consentToCharter(host, ['host', 'ada'], { field: 'aim', value: 'Grow food together.' });
    const ledger = ledgerOf(host.state);
    expect(ledger.boards[0]?.entries.find((entry) => entry.charter !== undefined)?.charter).toEqual(
      { field: 'aim', value: 'Grow food together.' },
    );
    const carried = makeHost({ ledger });
    expect(charterOf(carried.state)).toEqual({ aim: 'Grow food together.' });

    // Cross-kind imports arrive as offers with provenance, never active.
    const agentsFromPeople = makeHost({ assembly: 'agents', ledger });
    expect(
      agentsFromPeople.state.artifacts.find((card) => card.charter?.field === 'aim')?.provenance,
    ).toBe('agreed by people');
    expect(charterOf(agentsFromPeople.state)).toBeNull();
    const peopleFromAgents = makeHost({
      ledger: ledgerOfCharter({ field: 'aim', value: 'Agents only.' }, { assembly: 'agents' }),
    });
    expect(
      peopleFromAgents.state.artifacts.find((card) => card.charter?.field === 'aim')?.provenance,
    ).toBe('agreed by an agent assembly');
    expect(charterOf(peopleFromAgents.state)).toBeNull();

    // Cadence: the next run carries the charter decision in its ledger seed.
    const cadenceHost = makeHost({
      members: ['ada'],
      string: stringOf(consentPlan(), { cadence: true }),
    });
    agreeFrame(cadenceHost);
    consentToCharter(cadenceHost, ['host', 'ada'], { field: 'aim', value: 'Week after week.' });
    must(cadenceHost, 'host', { type: 'finishStructure' });
    must(cadenceHost, 'host', { type: 'startNextRun' });
    agreeFrame(cadenceHost);
    expect(charterOf(cadenceHost.state)).toEqual({ aim: 'Week after week.' });
  });
});

describe('charter enforcement on the state host (ADR 0071 §1)', () => {
  it('drops seatless and unknown-seat knocks as invite-only when joinRule is invite', () => {
    const sent: Array<Record<string, unknown>> = [];
    const flow = new FlowHost({
      sessionId: 'charter-room',
      stateHost: 'host',
      transport: {
        send: (_peer, body) => sent.push(body),
        broadcast: (body) => sent.push(body),
      },
      clock: fixedClock(NOW),
    });
    const started = flow.run('host', {
      type: 'start',
      string: stringOf(consentPlan()),
      ledger: ledgerOfCharter({ field: 'joinRule', value: 'invite' }),
    });
    expect(started.accepted).toBe(true);
    flow.receive({
      from: 'keyer',
      body: { type: 'flow-knock', requested: [], name: 'Keyer', agent: false },
    });
    flow.receive({
      from: 'linker',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Linker',
        agent: false,
        via: 'knock',
        ephemeralKey: 'A'.repeat(87),
      },
    });
    expect(flow.state.lobby).toEqual([]);
    expect(
      sent.filter((body) => body['type'] === 'flow-refusal' && body['reason'] === 'invite-only'),
    ).toHaveLength(2);
    flow.receive({
      from: 'bogus',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Bogus',
        agent: false,
        seat: 'ab'.repeat(32),
      },
    });
    expect(flow.state.lobby).toEqual([]);
    expect(
      sent.filter((body) => body['type'] === 'flow-refusal' && body['reason'] === 'invite-only'),
    ).toHaveLength(3);
    // A seat already on the roster (invited or seated) is still accepted.
    const seat = 'cd'.repeat(32);
    const invited = flow.run('host', { type: 'inviteMember', name: 'Seated', seat });
    expect(invited.accepted).toBe(true);
    flow.receive({
      from: 'seated',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Seated',
        agent: false,
        seat,
      },
    });
    expect(flow.state.roster.find((member) => member.peer === 'seated')).toMatchObject({ seat });
    expect(
      sent.filter((body) => body['type'] === 'flow-refusal' && body['reason'] === 'invite-only'),
    ).toHaveLength(3);
  });

  it('refuses admitting a lobby knock that is not a verified seat under invite', () => {
    const host = makeHost({ ledger: ledgerOfCharter({ field: 'joinRule', value: 'invite' }) });
    host.knock({ peer: 'keyer', name: 'Keyer', agent: false, via: 'key' });
    expect(refusal(host, 'host', { type: 'admit', peer: 'keyer' })).toBe('invite-only');
    host.knock({
      peer: 'bogus',
      name: 'Bogus',
      agent: false,
      via: 'seat',
      seat: 'ab'.repeat(32),
    });
    expect(refusal(host, 'host', { type: 'admit', peer: 'bogus' })).toBe('invite-only');
    const seat = 'ef'.repeat(32);
    host.addMember({
      peer: 'roster-seat',
      name: 'Seated',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 1,
      seat,
    });
    host.knock({ peer: 'returning', name: 'Seated', agent: false, via: 'seat', seat });
    expect(host.run('host', { type: 'admit', peer: 'returning' }).accepted).toBe(true);
  });

  it('refuses deleting or un-keeping carried consent cards without a consent decision', () => {
    const ledger: Ledger = {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'charter-room',
      exportedAt: NOW,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Lazy consent card',
              by: { name: 'Ada', peer: 'ada' },
              at: NOW,
              rule: 'lazy-consent',
            },
            {
              text: 'Rule card',
              by: { name: 'Ada', peer: 'ada' },
              at: NOW,
              roomRule: {
                id: 'short',
                text: 'Short notes.',
                kind: 'length',
                max: 80,
                action: 'refuse',
              },
            },
            {
              text: 'Charter card',
              by: { name: 'Ada', peer: 'ada' },
              at: NOW,
              charter: { field: 'aim', value: 'Short.' },
            },
          ],
        },
      ],
      commitments: [],
    };
    const host = makeHost({ members: ['ada'], ledger });
    agreeFrame(host);
    host.addMember({
      peer: 'bot',
      name: 'Bot',
      capabilities: ['facilitate', ...DEFAULT_MEMBER_CAPABILITIES],
      agent: true,
      joinedAt: 5,
    });
    for (const text of ['Lazy consent card', 'Rule card', 'Charter card']) {
      const card = host.state.artifacts.find(
        (artifact) => artifact.stepId === '@board' && artifact.text === text,
      );
      if (card?.noteId === undefined) throw new Error(`${text} was not seeded`);
      for (const from of ['ada', 'host', 'bot']) {
        expect(
          refusal(host, from, {
            type: 'deleteBoardNote',
            boardId: 'decisions',
            noteId: card.noteId,
          }),
        ).toBe('invalid');
      }
      expect(
        refusal(host, 'ada', {
          type: 'keepBoardNote',
          boardId: 'decisions',
          noteId: card.noteId,
          keep: false,
        }),
      ).toBe('invalid');
    }
  });

  it('lowers size by consent without removing anyone and refuses the next admission', () => {
    const host = makeHost({
      members: ['ada', 'bo', 'cy'],
      ledger: ledgerOfCharter({ field: 'size', value: 5 }),
    });
    agreeFrame(host);
    expect(host.state.roster).toHaveLength(4);
    consentToCharter(host, ['host', 'ada', 'bo', 'cy'], { field: 'size', value: 2 });
    expect(charterOf(host.state)).toEqual({ size: 2 });
    expect(host.state.roster).toHaveLength(4);
    host.knock({ peer: 'dee', name: 'Dee', agent: false });
    expect(refusal(host, 'host', { type: 'admit', peer: 'dee' })).toBe('group-full');
    expect(
      refusal(host, 'host', { type: 'inviteMember', name: 'Dee', seat: 'cd'.repeat(32) }),
    ).toBe('group-full');
  });

  it('enforces the agents ceiling, refuses host:* for agents, and lowering agents removes nobody', () => {
    const host = makeHost({
      ledger: ledgerOfCharter({ field: 'agents', value: 'observe' }),
    });
    agreeFrame(host);
    host.knock({ peer: 'bot', name: 'Bot', agent: true, model: 'm1' });
    must(host, 'host', { type: 'admit', peer: 'bot' });
    const bot = host.state.roster.find((member) => member.peer === 'bot');
    expect(bot?.capabilities).toEqual(['observe']);
    expect(
      refusal(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['contribute'] }),
    ).toBe('over-charter');
    expect(
      refusal(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['host:admit'] }),
    ).toBe('over-charter');
    host.knock({ peer: 'bot2', name: 'Bot 2', agent: true, model: 'm2' });
    expect(
      refusal(host, 'host', {
        type: 'admit',
        peer: 'bot2',
        capabilities: ['observe', 'contribute'],
      }),
    ).toBe('over-charter');
    // Lowering the ceiling to none removes nobody, and the next admission of an agent is refused.
    consentToCharter(host, ['host'], { field: 'agents', value: 'none' });
    expect(host.state.roster.some((member) => member.peer === 'bot')).toBe(true);
    host.knock({ peer: 'bot3', name: 'Bot 3', agent: true, model: 'm3' });
    expect(refusal(host, 'host', { type: 'admit', peer: 'bot3' })).toBe('agents-not-allowed');
  });

  it('keeps host:* grants and handover refused to agents in a chartered room', () => {
    const host = makeHost({
      ledger: ledgerOfCharter({ field: 'agents', value: 'facilitator' }),
    });
    agreeFrame(host);
    host.knock({ peer: 'bot', name: 'Bot', agent: true, model: 'm1' });
    must(host, 'host', { type: 'admit', peer: 'bot' });
    expect(
      refusal(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['host:admit'] }),
    ).toBe('over-charter');
    expect(
      refusal(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['host:settings'] }),
    ).toBe('over-charter');
    expect(host.actingFor('bot')).toBeNull();
    expect(host.actingCandidate(() => true)).not.toBe('bot');
  });

  it('never grants host:* to an agent in a chartered room without an agents ceiling', () => {
    const host = makeHost({ ledger: ledgerOfCharter({ field: 'aim', value: 'Share tools.' }) });
    agreeFrame(host);
    host.knock({ peer: 'bot', name: 'Bot', agent: true, model: 'm1' });
    must(host, 'host', { type: 'admit', peer: 'bot' });
    expect(host.state.roster.find((member) => member.peer === 'bot')?.capabilities).toEqual([
      'observe',
      'contribute',
    ]);
    expect(
      refusal(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['host:admit'] }),
    ).toBe('over-charter');
    must(host, 'host', { type: 'grant', peer: 'bot', capabilities: ['facilitate'] });
    expect(host.state.roster.find((member) => member.peer === 'bot')?.capabilities).toContain(
      'facilitate',
    );
  });

  it('enforces oneSeatPerModel as seat-taken in an agent assembly', () => {
    const host = makeHost({
      assembly: 'agents',
      start: true,
      plan: consentPlan(),
      ledger: ledgerOfCharter({ field: 'oneSeatPerModel', value: true }, { assembly: 'agents' }),
    });
    host.knock({ peer: 'a1', name: 'A1', agent: true, model: 'opus' });
    must(host, 'host', { type: 'admit', peer: 'a1' });
    host.knock({ peer: 'a2', name: 'A2', agent: true, model: 'opus' });
    expect(refusal(host, 'host', { type: 'admit', peer: 'a2' })).toBe('seat-taken');
    host.knock({ peer: 'a3', name: 'A3', agent: true, model: 'sonnet' });
    must(host, 'host', { type: 'admit', peer: 'a3' });
  });
});
