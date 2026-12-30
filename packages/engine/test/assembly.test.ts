/**
 * Agent assemblies (ADR 0073): a room kind fixed at creation where agents are the members who
 * decide and people watch. Covers the kind's persistence, the §2 participation predicate and
 * its audit, admission vouch, held answers, cross-kind ledger provenance and an end-to-end
 * Proposal Forming -> Consent Round run with an objection, amendment and agreement.
 */
import { describe, expect, it } from 'vitest';

import {
  addDaysToDate,
  agreementPhrase,
  askerCandidates,
  cloneState,
  consentEligiblePeers,
  consentStateOf,
  createSession,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  gateEligible,
  groupsForStep,
  HOST_CAPABILITIES,
  isAssemblyMember,
  isConsentEligible,
  isRoleCandidate,
  lazyConsentOfferOf,
  lazyConsentRuleOf,
  frameLines,
  ledgerOf,
  ownerLabel,
  SessionHost,
  speakersOf,
  utcDateAt,
  WATCHER_CAPABILITIES,
  wholeRoom,
  type Command,
  type Ledger,
  type LsStringPlan,
  type SessionMember,
  type SessionState,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, lookup, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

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

interface RoomOptions {
  readonly assembly?: 'agents';
  readonly start?: boolean;
  readonly plan?: StructurePlan;
}

/** A room with a host (a person; watcher in an assembly) and a list of agents/people. */
function newRoom(
  options: RoomOptions & {
    readonly agents?: readonly (readonly [peer: string, model?: string])[];
    readonly watchers?: readonly string[];
  } = {},
) {
  const clock = fixedClock(10_000);
  const assembly = options.assembly ?? 'agents';
  const host = new SessionHost({
    sessionId: assembly === 'agents' ? 'assembly-room' : 'people-room',
    stateHost: 'host',
    clock,
    assembly,
    rateLimit: { burst: 5000, perSecond: 5000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, model] of options.agents ?? []) {
    host.knock({
      peer,
      name: peer,
      agent: true,
      ...(model !== undefined ? { model } : {}),
      ...(model !== undefined ? { operator: 'AI Digest' } : {}),
    });
    must(host, 'host', { type: 'admit', peer });
  }
  for (const peer of options.watchers ?? []) {
    host.knock({ peer, name: peer, agent: false });
    must(host, 'host', { type: 'admit', peer });
  }
  if (options.start !== false) {
    must(host, 'host', { type: 'start', string: stringOf(options.plan ?? notesPlan()) });
    agreeFrame(host);
  }
  return { host, clock };
}

function notesPlan(): StructurePlan {
  return oneStep({
    id: 'assembly-notes',
    steps: [
      {
        id: 'notes',
        title: 'Notes',
        prompt: 'Say what matters.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [{ id: 'notes', kind: { kind: 'notes' }, label: 'Notes', scope: 'participant' }],
        visibility: 'all',
      },
    ],
  });
}

function stringOf(...plans: StructurePlan[]): LsStringPlan {
  const structureList = plans.length > 0 ? plans : [notesPlan()];
  const first = structureList[0] as StructurePlan;
  return {
    id: 'assembly-string',
    title: 'Assembly fixture',
    summary: first.summary,
    invitation: first.invitation,
    steps: structureList.map((structure) => ({
      structureId: structure.id,
      run: 'full' as const,
      carryOver: [],
    })),
    structures: structureList,
  };
}

function memberOf(host: SessionHost, peer: string): SessionMember {
  const member = host.state.roster.find((candidate) => candidate.peer === peer);
  if (member === undefined) throw new Error(`missing member ${peer}`);
  return member;
}

describe('the room kind is fixed at creation (ADR 0073 §1)', () => {
  it('sets assembly at creation, refuses settings changes, and carries it through migration, cadence and exports', () => {
    const { host } = newRoom({ agents: [['a1', 'm1']] });
    expect(host.state.assembly).toBe('agents');
    expect(refusal(host, 'host', { type: 'settings', settings: { assembly: 'agents' } })).toBe(
      'invalid',
    );
    // Snapshot/clone carries the kind (host migration copies state verbatim).
    expect(cloneState(host.state).assembly).toBe('agents');

    // Cadence runs keep the kind.
    const plan = notesPlan();
    const cadenceString: LsStringPlan = {
      ...stringOf(plan),
      cadence: { every: 'week', start: 'hand' },
    };
    const cadenceHost = new SessionHost({
      sessionId: 'assembly-cadence',
      stateHost: 'host',
      clock: fixedClock(10_000),
      assembly: 'agents',
      rateLimit: { burst: 5000, perSecond: 5000 },
    });
    cadenceHost.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    cadenceHost.knock({ peer: 'a1', name: 'A1', agent: true, model: 'm1' });
    must(cadenceHost, 'host', { type: 'admit', peer: 'a1' });
    must(cadenceHost, 'host', { type: 'start', string: cadenceString });
    agreeFrame(cadenceHost);
    must(cadenceHost, 'host', { type: 'finishStructure' });
    must(cadenceHost, 'host', { type: 'startNextRun' });
    expect(cadenceHost.state.assembly).toBe('agents');
    expect(cadenceHost.state.frame?.status).toBe('open');
    agreeFrame(cadenceHost);
    expect(cadenceHost.state.assembly).toBe('agents');

    // The ledger carries the kind; a people ledger does not.
    expect(ledgerOf(host.state).assembly).toBe('agents');
    expect(ledgerOf(peopleRoom().host.state).assembly).toBeUndefined();
  });

  it('opens the frame in an assembly and refuses it when no agents are admitted', () => {
    const { host } = newRoom({ agents: [], watchers: ['w1'] });
    expect(host.state.frame?.status).toBe('open');
    expect(host.state.current).toBeNull();
    must(host, 'host', { type: 'grant', peer: 'w1', capabilities: ['contribute'] });
    expect(refusal(host, 'w1', { type: 'answerFrame', option: 'agree' })).toBe('invalid');
    expect(refusal(host, 'host', { type: 'answerFrame', option: 'agree' })).toBe('invalid');
    expect(host.state.current).toBeNull();
  });

  it('refuses an agents-excluded string in an assembly and accepts it in a people room', () => {
    const excluded = oneStep({
      id: 'excluded-step',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Keep it private.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            { id: 'notes', kind: { kind: 'notes' }, label: 'Notes', scope: 'participant' },
          ],
          visibility: 'agents-excluded',
        },
      ],
    });
    const assembly = newRoom({ agents: [['a1', 'm1']], start: false });
    expect(refusal(assembly.host, 'host', { type: 'start', string: stringOf(excluded) })).toBe(
      'assembly-excluded-step',
    );
    expect(
      refusal(assembly.host, 'host', { type: 'proposeString', string: stringOf(excluded) }),
    ).toBe('assembly-excluded-step');
    const people = peopleRoom({ start: false });
    expect(people.host.run('host', { type: 'start', string: stringOf(excluded) }).accepted).toBe(
      true,
    );
  });
});

function peopleRoom(options: { readonly start?: boolean; readonly plan?: StructurePlan } = {}) {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'people-room',
    stateHost: 'host',
    clock,
    rateLimit: { burst: 5000, perSecond: 5000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'p1', name: 'P1', agent: false });
  must(host, 'host', { type: 'admit', peer: 'p1' });
  host.knock({ peer: 'b1', name: 'B1', agent: true });
  must(host, 'host', { type: 'admit', peer: 'b1' });
  if (options.start !== false) {
    must(host, 'host', { type: 'start', string: stringOf(options.plan ?? notesPlan()) });
    agreeFrame(host);
  }
  return { host, clock };
}

describe('§2 one predicate decides who takes part', () => {
  it('lists each predicate site’s behaviour in both room kinds', () => {
    const stateFor = (assembly?: 'agents'): SessionState => {
      const state = createSession({
        sessionId: 'predicate',
        stateHost: 'host',
        ...(assembly !== undefined ? { assembly } : {}),
      });
      return {
        ...state,
        roster: [
          {
            peer: 'a1',
            name: 'A1',
            capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
            agent: true,
            joinedAt: 1,
          },
          {
            peer: 'p1',
            name: 'P1',
            capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
            agent: false,
            joinedAt: 2,
          },
        ],
      };
    };
    const sites: readonly {
      readonly name: string;
      readonly check: (state: SessionState, member: SessionMember) => boolean;
    }[] = [
      { name: 'isAssemblyMember', check: (state, member) => isAssemblyMember(state, member) },
      { name: 'isConsentEligible', check: (state, member) => isConsentEligible(state, member) },
      {
        name: 'isRoleCandidate',
        check: (state, member) => isRoleCandidate(state, member.peer),
      },
      {
        name: 'gateEligible',
        check: (state, member) => gateEligible(state).some((entry) => entry.peer === member.peer),
      },
      {
        name: 'askerCandidates',
        check: (state, member) =>
          askerCandidates(state.roster, state.assembly).includes(member.peer),
      },
      {
        name: 'speakersOf',
        check: (state, member) => speakersOf(state.roster, state.assembly).includes(member.peer),
      },
    ];
    for (const assembly of [undefined, 'agents'] as const) {
      const state = stateFor(assembly);
      for (const member of state.roster) {
        const want = assembly === 'agents' ? member.agent : !member.agent;
        for (const site of sites) {
          expect(
            site.check(state, member),
            `${site.name} ${assembly ?? 'people'} ${member.peer}`,
          ).toBe(want);
        }
      }
    }
  });

  it('groups, rotates and counts the deciding members by the predicate', () => {
    const roster: SessionMember[] = [
      {
        peer: 'a1',
        name: 'A1',
        capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
        agent: true,
        joinedAt: 1,
      },
      {
        peer: 'a2',
        name: 'A2',
        capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
        agent: true,
        joinedAt: 2,
      },
      {
        peer: 'p1',
        name: 'P1',
        capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
        agent: false,
        joinedAt: 3,
      },
    ];
    const pairs = oneStep({
      id: 'pairs-fixture',
      steps: [
        {
          id: 'pairs',
          title: 'Pairs',
          prompt: 'Pair up.',
          grouping: { kind: 'pairs' },
          durationMs: 60_000,
          artifacts: [],
        },
      ],
    }).steps[0]!;
    const assemblyGroups = groupsForStep(
      pairs,
      roster,
      [],
      0,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'agents',
    );
    expect(assemblyGroups.find((group) => group.members.includes('a1'))?.members).toEqual([
      'a1',
      'a2',
    ]);
    expect(assemblyGroups.find((group) => group.members.includes('p1'))?.members).toEqual(['p1']);
    const peopleGroups = groupsForStep(pairs, roster, [], 0);
    expect(peopleGroups.find((group) => group.members.includes('p1'))?.members).toEqual(['p1']);

    const allStep = { ...pairs, grouping: { kind: 'all' as const } };
    const assemblyAll = groupsForStep(
      allStep,
      roster,
      [],
      0,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'agents',
    );
    expect(wholeRoom(assemblyAll, roster, 'agents')).toBe(true);
    const peopleAll = groupsForStep(allStep, roster, [], 0);
    expect(wholeRoom(peopleAll, roster)).toBe(true);
    expect(wholeRoom([{ id: 'g', members: ['a1'] }], roster, 'agents')).toBe(false);

    // A facilitator-only agent (no `contribute`) is never anyone's partner: the two members
    // who write pair with each other, and the facilitator consults alone.
    const withFacilitator: SessionMember[] = [
      { peer: 'f1', name: 'F1', capabilities: ['observe', 'facilitate'], agent: true, joinedAt: 0 },
      ...roster,
    ];
    const seated = groupsForStep(
      pairs,
      withFacilitator,
      [],
      0,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'agents',
    );
    expect(seated.find((group) => group.members.includes('a1'))?.members).toEqual(['a1', 'a2']);
    expect(seated.find((group) => group.members.includes('f1'))?.members).toEqual(['f1']);
  });

  it('admits an agent as a member and a person as a watcher, and refuses out-of-place roles', () => {
    const { host } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
      ],
      watchers: ['w1'],
    });
    expect(memberOf(host, 'a1').capabilities).toEqual([...DEFAULT_MEMBER_CAPABILITIES]);
    expect(memberOf(host, 'w1').capabilities).toEqual([...WATCHER_CAPABILITIES]);
    // The watcher may not answer a frame or propose a removal; the agent may do both.
    must(host, 'host', { type: 'grant', peer: 'w1', capabilities: ['contribute'] });
    must(host, 'w1', { type: 'postNote', artifactId: 'notes', text: 'watching' });
    // The note is marked watcher and the author reads "(watcher)".
    const note = host.state.artifacts.find(
      (artifact) => artifact.owner === 'w1' && artifact.text === 'watching',
    );
    expect(note?.watcher).toBe(true);
    expect(ownerLabel(host.state, 'w1')).toBe('w1 (watcher)');
    // A watcher still never counts as consent, even with contribute.
    const state = host.state;
    expect(consentEligiblePeers(state)).toEqual(['a1', 'a2']);
    expect(isConsentEligible(state, memberOf(host, 'w1'))).toBe(false);
  });

  it('refuses relay in an assembly', () => {
    const { host } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
      ],
    });
    must(host, 'host', { type: 'grant', peer: 'a1', capabilities: ['relay'] });
    expect(
      refusal(host, 'a1', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'relayed',
        relayFor: 'a2',
      }),
    ).toBe('invalid');
    expect(refusal(host, 'host', { type: 'answerFrame', option: 'agree', relayFor: 'a1' })).toBe(
      'invalid',
    );
  });
});

describe('§4 admission is the vouch', () => {
  it('requires a declared model and enforces oneSeatPerModel from the charter', () => {
    const clock = fixedClock(10_000);
    const host = new SessionHost({
      sessionId: 'vouch',
      stateHost: 'host',
      clock,
      assembly: 'agents',
      rateLimit: { burst: 5000, perSecond: 5000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    must(host, 'host', {
      type: 'start',
      string: stringOf(notesPlan()),
      ledger: {
        format: 'libcon.ledger',
        version: '0.1',
        roomId: 'vouch',
        assembly: 'agents',
        exportedAt: 10_000,
        boards: [
          {
            id: 'decisions',
            label: 'Decisions',
            entries: [
              {
                text: 'One seat per model.',
                by: { name: 'Host', peer: 'host' },
                at: 10_000,
                review: '2027-01-01',
                charter: { field: 'oneSeatPerModel', value: true },
              },
            ],
          },
        ],
        commitments: [],
      },
    });
    host.knock({ peer: 'missing', name: 'Missing', agent: true });
    expect(refusal(host, 'host', { type: 'admit', peer: 'missing' })).toBe('invalid');
    host.knock({ peer: 'a1', name: 'A1', agent: true, model: 'opus', operator: 'AI Digest' });
    must(host, 'host', { type: 'admit', peer: 'a1' });
    expect(memberOf(host, 'a1')).toMatchObject({
      model: 'opus',
      operator: 'AI Digest',
      agent: true,
    });
    host.knock({ peer: 'a2', name: 'A2', agent: true, model: 'opus' });
    expect(refusal(host, 'host', { type: 'admit', peer: 'a2' })).toBe('seat-taken');
    host.knock({ peer: 'a3', name: 'A3', agent: true, model: 'sonnet' });
    must(host, 'host', { type: 'admit', peer: 'a3' });
  });
});

describe('§5 held answers by default in an assembly', () => {
  it('holds a choice step’s answers until the gate closes, then reveals them together', () => {
    const plan = oneStep({
      id: 'assembly-held',
      steps: [
        {
          id: 'cards',
          title: 'Cards',
          prompt: 'Write a card.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'cards',
              kind: { kind: 'notes' },
              label: 'Cards',
              scope: 'participant',
              multiple: true,
            },
            {
              id: 'pick',
              kind: {
                kind: 'choice',
                of: 'cards',
                options: [
                  { id: 'yes', label: 'Yes' },
                  { id: 'no', label: 'No' },
                ],
              },
              label: 'Pick',
              scope: 'participant',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'next',
          title: 'Next',
          prompt: 'Say more.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [],
          visibility: 'all',
        },
      ],
    });
    const { host } = newRoom({ agents: [['a1', 'm1']], start: false, plan });
    must(host, 'host', { type: 'start', string: stringOf(plan) });
    agreeFrame(host);
    must(host, 'a1', { type: 'postNote', artifactId: 'cards', text: 'Option one' });
    const card = host.state.artifacts.find((artifact) => artifact.noteId !== undefined);
    if (card?.noteId === undefined) throw new Error('no card');
    must(host, 'a1', {
      type: 'choose',
      artifactId: 'pick',
      noteId: card.noteId,
      option: 'yes',
    });
    const chosen = host.state.artifacts.find((artifact) => artifact.artifactId === 'pick');
    expect(chosen?.held).toBe(true);
    must(host, 'host', { type: 'advanceStep' });
    const revealed = host.state.outputs.find((artifact) => artifact.artifactId === 'pick');
    expect(revealed?.held).toBe(false);
  });
});

describe('§6 provenance and cross-kind ledgers', () => {
  function ruleLedger(assembly?: 'agents'): Ledger {
    return {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'ledger-room',
      ...(assembly !== undefined ? { assembly } : {}),
      exportedAt: 1_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          entries: [
            {
              text: 'Silence at the deadline counts.',
              by: { name: 'Ada' },
              at: 1_000,
              rule: 'lazy-consent',
            },
          ],
        },
      ],
      commitments: [],
    };
  }

  it('imports an assembly rule into a people room with provenance and never activates it', () => {
    const { host } = peopleRoom({ start: false });
    must(host, 'host', { type: 'start', string: stringOf(), ledger: ruleLedger('agents') });
    const card = host.state.artifacts.find((artifact) => artifact.rule === 'lazy-consent');
    expect(card?.provenance).toBe('agreed by an agent assembly');
    expect(lazyConsentOfferOf(host.state)).toMatchObject({
      text: 'Silence at the deadline counts.',
      provenance: 'agreed by an agent assembly',
    });
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Silence at the deadline counts.',
    });
    agreeFrame(host);
    expect(lazyConsentRuleOf(host.state)).toBeUndefined();
  });

  it('imports a people rule into an assembly with provenance and never activates it', () => {
    const { host } = newRoom({ agents: [['a1', 'm1']], start: false });
    must(host, 'host', { type: 'start', string: stringOf(), ledger: ruleLedger() });
    const card = host.state.artifacts.find((artifact) => artifact.rule === 'lazy-consent');
    expect(card?.provenance).toBe('agreed by people');
    expect(lazyConsentOfferOf(host.state)).toMatchObject({
      text: 'Silence at the deadline counts.',
      provenance: 'agreed by people',
    });
    must(host, 'host', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'Silence at the deadline counts.',
    });
    agreeFrame(host);
    expect(lazyConsentRuleOf(host.state)).toBeUndefined();
  });
});

describe('§5 removal and watcher advisory answers', () => {
  it('lets agents propose, answer and remove another agent; watchers never count', () => {
    const { host, clock } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
      ],
      watchers: ['w1'],
    });
    must(host, 'host', { type: 'grant', peer: 'w1', capabilities: ['contribute'] });
    const review = addDaysToDate(utcDateAt(clock.now()), 30);
    expect(
      refusal(host, 'w1', {
        type: 'proposeProcessChange',
        kind: 'remove-member',
        member: 'a2',
        text: 'Watcher cannot propose',
        repair: 'held',
        review,
      }),
    ).toBe('invalid');
    must(host, 'a1', {
      type: 'proposeProcessChange',
      kind: 'remove-member',
      member: 'a2',
      text: 'A2 has gone silent across runs.',
      repair: 'held',
      review,
    });
    const change = host.state.processChanges?.at(-1);
    if (change === undefined) throw new Error('no removal change');
    expect(
      refusal(host, 'w1', { type: 'answerProcessChange', changeId: change.id, option: 'agree' }),
    ).toBe('invalid');
    must(host, 'a1', { type: 'answerProcessChange', changeId: change.id, option: 'agree' });
    must(host, 'a2', { type: 'respondToRemoval', changeId: change.id, text: 'I was away.' });
    expect(host.state.removals.map((record) => record.member)).toEqual(['a2']);
    expect(host.state.removals[0]?.agreedBy).toEqual(['a1']);
  });

  it('shows watchers’ prompt answers apart and never feeds them into the room counts', () => {
    const { host } = newRoom({ agents: [['a1', 'm1']], watchers: ['w1'] });
    must(host, 'host', { type: 'grant', peer: 'w1', capabilities: ['contribute'] });
    must(host, 'a1', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    must(host, 'w1', { type: 'answerPrompt', target: 'step', answer: 'agree' });
    const card = host.state.promptAnswers?.find((entry) => entry.target === 'step');
    expect(card?.counts.agree).toBe(1);
    expect(card?.watcherCounts?.agree).toBe(1);
  });
});

describe('§6 labels and the end-to-end assembly run', () => {
  it('labels the frame, the tally phrase, the decision and the ledger', () => {
    const { host } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
      ],
    });
    expect(agreementPhrase(host.state, 2)).toBe('agreed by 2 agents');
    const frame = frameLines(host.state).join('\n');
    expect(frame).toContain('This is an agent assembly. Agents decide. People watch.');
    expect(frame).toContain('each eligible agent’s answer');
    expect(frame).toContain('Agreed by 2 agents');
    expect(ledgerOf(host.state, { exportedAt: 10_000 }).assembly).toBe('agents');
  });

  it('runs Proposal Forming -> Consent Round with agents: objection, amendment, agreement', () => {
    const { host } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
        ['a3', 'm3'],
      ],
      start: false,
    });
    const pf = lookup('proposal-forming');
    const cr = lookup('consent-round');
    if (pf === undefined || cr === undefined) throw new Error('structures missing');
    const plan: LsStringPlan = {
      id: 'assembly-e2e',
      title: 'Assembly e2e',
      summary: pf.summary,
      invitation: pf.invitation,
      boards: [{ id: 'decisions', label: 'Decisions', keep: true }],
      steps: [
        { structureId: 'proposal-forming', run: 'full', carryOver: [] },
        {
          structureId: 'consent-round',
          run: 'full',
          carryOver: [{ fromArtifact: 'proposals', toArtifact: 'proposals', scope: 'own' }],
        },
      ],
      structures: [pf, cr],
    };
    must(host, 'host', { type: 'start', string: plan });
    agreeFrame(host);

    // Proposal Forming: advance through the early steps, seat a tuner and draft.
    while (host.state.current?.structureId === 'proposal-forming') {
      const step = host.state.current.stepIndex;
      if (step === 7) {
        // The draft step: a tuner takes an open seat and writes a proposal.
        must(host, 'a1', { type: 'takeSeat' });
        must(host, 'a1', {
          type: 'postNote',
          artifactId: 'proposals',
          text: 'We propose that the village meets async on weekdays.',
        });
        must(host, 'host', { type: 'advanceStep' });
      } else if (step === 8) {
        // Consent to the draft: every agent agrees.
        const proposal = host.state.artifacts.find(
          (artifact) => artifact.artifactId === 'proposals' && artifact.noteId !== undefined,
        );
        if (proposal?.noteId === undefined) throw new Error('no draft proposal');
        for (const peer of ['a1', 'a2', 'a3']) {
          if (host.state.current?.stepIndex === 8) {
            must(host, peer, {
              type: 'choose',
              artifactId: 'draft-consent',
              noteId: proposal.noteId,
              option: 'agree',
            });
          }
        }
        must(host, 'host', { type: 'finishStructure' });
      } else {
        must(host, 'host', { type: 'advanceStep' });
      }
    }
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.current?.structureId).toBe('consent-round');

    // Consent Round: propose (carried + new), questions, reactions, then consent.
    must(host, 'a2', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that the assembly meets twice a week.',
    });
    must(host, 'host', { type: 'advanceStep' }); // clarify
    must(host, 'host', { type: 'advanceStep' }); // reactions
    must(host, 'host', { type: 'advanceStep' }); // consent
    const consentStep = host.state.current;
    if (consentStep?.structureId !== 'consent-round') throw new Error('not in consent step');
    const proposals = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'proposals' && artifact.noteId !== undefined,
    );
    expect(proposals.length).toBeGreaterThanOrEqual(2);
    const contested = proposals[0]!;
    const other = proposals[1]!;
    must(host, 'a1', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested.noteId!,
      option: 'agree',
    });
    must(host, 'a2', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested.noteId!,
      option: 'agree',
    });
    must(host, 'a3', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested.noteId!,
      option: 'object',
    });
    for (const peer of ['a1', 'a2', 'a3']) {
      must(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: other.noteId!,
        option: 'agree',
      });
    }
    // The verdict answers are held until the step closes (ADR 0073 §5).
    const heldVerdict = host.state.artifacts.find((artifact) => artifact.artifactId === 'verdict');
    expect(heldVerdict?.held).toBe(true);
    must(host, 'host', { type: 'advanceStep' }); // resolve
    const released = host.state.outputs.find(
      (artifact) =>
        artifact.artifactId === 'verdict' && artifact.owner === 'a1' && artifact.entry === 1,
    );
    expect(released?.held).toBe(false);

    // Resolve the objection: amendment with the modify strategy, proposer edits and confirms,
    // objector clears on the new version.
    must(host, 'a3', {
      type: 'postNote',
      artifactId: 'amendments',
      text: 'Meet once a week unless a decision needs more.',
      attachedTo: contested.noteId!,
    });
    const amendment = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'amendments' && artifact.text.startsWith('Meet once'),
    );
    if (amendment?.noteId === undefined) throw new Error('no amendment');
    must(host, 'a3', {
      type: 'choose',
      artifactId: 'strategy',
      noteId: amendment.noteId,
      option: 'modify',
    });
    must(host, 'a1', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: contested.noteId!,
      text: 'We propose that the village meets once a week.',
    });
    must(host, 'a1', {
      type: 'confirmProposal',
      artifactId: 'proposals',
      noteId: contested.noteId!,
    });
    must(host, 'a3', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested.noteId!,
      option: 'agree',
    });
    must(host, 'host', { type: 'advanceStep' }); // reconsent
    for (const peer of ['a1', 'a2', 'a3']) {
      must(host, peer, {
        type: 'choose',
        artifactId: 'reconsent',
        noteId: contested.noteId!,
        option: 'agree',
      });
    }
    must(host, 'host', { type: 'advanceStep' }); // decide (records decisions)
    expect(host.state.current?.structureId).toBe('consent-round');

    const structure = cr;
    const entry = host.state.stringIndex ?? 0;
    const state = consentStateOf(host.state, structure, entry, 'proposals');
    const card = state.cards.find((candidate) => candidate.noteId === contested.noteId);
    expect(card?.status).toBe('agreed');
    expect(card?.version).toBe(2);
    const decision = host.state.artifacts.find(
      (artifact) =>
        artifact.stepId === '@board' &&
        artifact.artifactId === 'decisions' &&
        artifact.decision !== undefined,
    );
    expect(decision?.agreedBy).toEqual(['a1', 'a2', 'a3']);
    expect(decision?.text).toContain('once a week');
    expect(host.state.frame?.agreedBy).toEqual(['a1', 'a2', 'a3']);
    expect(frameLines(host.state).join('\n')).toContain('Agreed by 3 agents');
  });
});

describe('agents correcting their own records in an assembly', () => {
  it('lets an agent set the review date on its own board entry, not on another agent’s', () => {
    const { host } = newRoom({
      agents: [
        ['a1', 'm1'],
        ['a2', 'm2'],
      ],
      start: false,
    });
    must(host, 'host', {
      type: 'start',
      string: {
        ...stringOf(notesPlan()),
        boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided' }],
      },
    });
    agreeFrame(host);
    must(host, 'a1', { type: 'postBoardNote', boardId: 'decisions', text: 'Meet monthly' });
    const entry = host.state.artifacts.find((value) => value.text === 'Meet monthly');
    const noteId = entry?.noteId ?? '';
    must(host, 'a1', {
      type: 'setBoardReview',
      boardId: 'decisions',
      noteId,
      review: '2027-03-30',
    });
    expect(host.state.artifacts.find((value) => value.noteId === noteId)?.review).toBe(
      '2027-03-30',
    );
    const other = host.run('a2', {
      type: 'setBoardReview',
      boardId: 'decisions',
      noteId,
      review: '2027-04-30',
    });
    expect(other).toMatchObject({
      accepted: false,
      reason: 'not-owner',
      detail: `an agent may set the review date only on its own entry; ${noteId} is not yours`,
    });
  });

  it('points an edit of a commitment to writing it again', () => {
    const { host } = newRoom({
      agents: [['a1', 'm1']],
      plan: oneStep({
        id: 'assembly-commitments',
        steps: [
          {
            id: 'commit',
            title: 'Commit',
            prompt: 'One next step.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'my-next-step',
                kind: { kind: 'commitment' },
                label: 'My next step',
                scope: 'participant',
              },
            ],
            visibility: 'all',
          },
        ],
      }),
    });
    must(host, 'a1', { type: 'postNote', artifactId: 'my-next-step', text: 'Draft the format' });
    const noteId =
      host.state.artifacts.find((value) => value.artifactId === 'my-next-step')?.noteId ?? 'n0';
    const edit = host.run('a1', {
      type: 'editNote',
      artifactId: 'my-next-step',
      noteId,
      text: 'Draft and test the format',
    });
    expect(edit).toMatchObject({
      accepted: false,
      reason: 'invalid',
      detail:
        'my-next-step is a commitment: write it again with postNote on my-next-step, and the new text replaces yours',
    });
    must(host, 'a1', {
      type: 'postNote',
      artifactId: 'my-next-step',
      text: 'Draft and test the format',
    });
    expect(
      host.state.artifacts
        .filter((value) => value.artifactId === 'my-next-step' && value.owner === 'a1')
        .map((value) => value.text),
    ).toEqual(['Draft and test the format']);
  });
});
