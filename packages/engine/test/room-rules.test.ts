/**
 * Room rules as consented data (ADR 0063) and withheld cards (ADR 0064 §1): content rules,
 * replies, time rules, stricter-rule-wins, agents bound by the same rules, consent-round rule
 * decisions, ledger round trips, withheld visibility and return by edit.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  countLinks,
  fixedClock,
  isVisibleTo,
  ledgerOf,
  redactForAgent,
  roomRulesOf,
  type Command,
  type Ledger,
  type LsStringPlan,
  type RoomRule,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const NOW = 10_000;

function notesPlan(): StructurePlan {
  return oneStep({
    id: 'rules-fixture',
    steps: [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Write a note.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes', versioned: true, roomRules: true },
            multiple: true,
            label: 'Notes',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function consentPlan(): StructurePlan {
  return oneStep({
    id: 'rule-consent',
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
              roomRules: true,
              retires: true,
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
            kind: {
              kind: 'notes',
              versioned: true,
              roomRules: true,
              retires: true,
              review: true,
            },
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

function stringOf(plan: StructurePlan): LsStringPlan {
  return {
    id: `string-${plan.id}`,
    title: 'Room rules test',
    summary: 'One fixture.',
    invitation: 'What shall we write?',
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function ledgerOfRules(
  rules: readonly RoomRule[],
  options: { readonly roomId?: string; readonly assembly?: 'agents' } = {},
): Ledger {
  return {
    format: 'libcon.ledger',
    version: '0.1',
    roomId: options.roomId ?? 'rules-room',
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
    exportedAt: NOW,
    boards: [
      {
        id: 'decisions',
        label: 'Decisions',
        entries: rules.map((rule) => ({
          text: rule.text,
          by: { name: 'Ada', peer: 'ada' },
          at: NOW,
          roomRule: rule,
        })),
      },
    ],
    commitments: [],
  };
}

function makeHost(
  options: {
    readonly plan?: StructurePlan;
    readonly rules?: readonly RoomRule[];
    readonly agents?: readonly string[];
    readonly assembly?: 'agents';
    readonly ledger?: Ledger;
    readonly clock?: ReturnType<typeof fixedClock>;
    readonly joinedAt?: number;
  } = {},
): { host: SessionHost; clock: ReturnType<typeof fixedClock> } {
  const clock = options.clock ?? fixedClock(NOW);
  const host = new SessionHost({
    sessionId: 'rules-room',
    stateHost: 'host',
    clock,
    ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  const joinedAt = options.joinedAt ?? 0;
  for (const [peer, name] of [
    ['ada', 'Ada'],
    ['bo', 'Bo'],
  ] as const) {
    host.addMember({
      peer,
      name,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt,
    });
  }
  for (const peer of options.agents ?? []) {
    host.addMember({
      peer,
      name: peer,
      capabilities: [...DEFAULT_AGENT_CAPABILITIES, 'contribute'],
      agent: true,
      joinedAt,
    });
  }
  const ledger =
    options.ledger ??
    (options.rules !== undefined && options.rules.length > 0
      ? ledgerOfRules(options.rules, {
          roomId: 'rules-room',
          ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
        })
      : undefined);
  const started = host.run('host', {
    type: 'start',
    string: stringOf(options.plan ?? notesPlan()),
    ...(ledger !== undefined ? { ledger } : {}),
  });
  if (!started.accepted) throw new Error(`start: ${started.reason} ${started.detail}`);
  agreeFrame(host);
  return { host, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result;
}

function refuse(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (result.accepted) throw new Error(`${command.type}: accepted unexpectedly`);
  return result;
}

const LONG = 'This note is far too long for the rule.';
const SHORT = 'Short.';

describe('content rules: refuse versus withhold (ADR 0063 §1, §3)', () => {
  it('refuses on length and accepts-with-withholds on links, carrying the rule text to the sender', () => {
    const { host } = makeHost({
      rules: [
        {
          id: 'short',
          kind: 'length',
          max: 20,
          action: 'refuse',
          text: 'Keep notes under twenty characters.',
        },
        { id: 'links', kind: 'links', max: 0, action: 'withhold', text: 'No links, please.' },
      ],
    });
    const refused = refuse(host, 'ada', { type: 'postNote', artifactId: 'notes', text: LONG });
    expect(refused).toMatchObject({
      reason: 'room-rule',
      detail: 'Keep notes under twenty characters.',
    });
    const posted = accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'go https://a.test',
    });
    expect(posted.events.some((event) => event.event.type === 'noteWithheld')).toBe(true);
    const card = host.state.artifacts.find(
      (artifact) => artifact.stepId === 'write' && artifact.text === 'go https://a.test',
    );
    expect(card?.withheld).toMatchObject({ rule: 'links', at: NOW });
  });

  it('counts links as scheme:// or www. runs and checks words without regular expressions', () => {
    expect(countLinks('see https://a.test and www.b.test')).toBe(2);
    expect(countLinks('no links here')).toBe(0);

    const wordHost = makeHost({
      rules: [
        {
          id: 'avoid',
          kind: 'words',
          list: ['blah'],
          match: 'word',
          action: 'refuse',
          text: 'Please avoid that word.',
        },
      ],
    }).host;
    expect(
      accept(wordHost, 'ada', { type: 'postNote', artifactId: 'notes', text: 'blahblah' }).events
        .length,
    ).toBeGreaterThan(0);
    expect(
      refuse(wordHost, 'ada', { type: 'postNote', artifactId: 'notes', text: 'BLAH' }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Please avoid that word.' });

    const phraseHost = makeHost({
      rules: [
        {
          id: 'phrase',
          kind: 'words',
          list: ['very bad'],
          match: 'phrase',
          action: 'refuse',
          text: 'Say it another way.',
        },
      ],
    }).host;
    expect(
      refuse(phraseHost, 'ada', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'This is VERY bad',
      }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Say it another way.' });
    expect(
      accept(phraseHost, 'ada', { type: 'postNote', artifactId: 'notes', text: 'verybad' }).events
        .length,
    ).toBeGreaterThan(0);
  });

  it('repeats only within the author’s own recent window, trimmed and case-folded', () => {
    const { host } = makeHost({
      rules: [
        {
          id: 'repeat',
          kind: 'repeat',
          within: 2,
          action: 'refuse',
          text: 'Do not repeat yourself.',
        },
      ],
    });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Hello' });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'World' });
    expect(
      refuse(host, 'ada', { type: 'postNote', artifactId: 'notes', text: '  hello ' }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Do not repeat yourself.' });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Third' });
    expect(
      accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Hello' }).events.length,
    ).toBeGreaterThan(0);
    // Another author's card is not in this author's window.
    accept(host, 'bo', { type: 'postNote', artifactId: 'notes', text: 'Third' });
  });

  it('applies the stricter of two active rules of one kind', () => {
    const { host } = makeHost({
      rules: [
        { id: 'loose', kind: 'length', max: 100, action: 'refuse', text: 'Keep it under 100.' },
        { id: 'strict', kind: 'length', max: 30, action: 'refuse', text: 'Keep it under 30.' },
      ],
    });
    expect(roomRulesOf(host.state)).toMatchObject([{ kind: 'length', max: 30, id: 'strict' }]);
    expect(
      refuse(host, 'ada', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'x'.repeat(40),
      }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Keep it under 30.' });
  });
});

describe('replies rules (ADR 0063 §1)', () => {
  it('marks a reply reflection under reflect and refuses a reply under off', () => {
    const reflect = makeHost({
      rules: [
        {
          id: 'reflect',
          kind: 'replies',
          mode: 'reflect',
          action: 'refuse',
          text: 'Replies are for what you heard.',
        },
      ],
    }).host;
    accept(reflect, 'ada', { type: 'postNote', artifactId: 'notes', text: 'A card' });
    const parent = reflect.state.artifacts.find((artifact) => artifact.text === 'A card');
    if (parent?.noteId === undefined) throw new Error('no parent');
    accept(reflect, 'bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'What I heard',
      replyTo: parent.noteId,
    });
    const reply = reflect.state.artifacts.find((artifact) => artifact.replyTo === parent.noteId);
    expect(reply?.reflection).toBe(true);

    const off = makeHost({
      rules: [
        {
          id: 'off',
          kind: 'replies',
          mode: 'off',
          action: 'refuse',
          text: 'Replies are off in this room.',
        },
      ],
    }).host;
    accept(off, 'ada', { type: 'postNote', artifactId: 'notes', text: 'A card' });
    const root = off.state.artifacts.find((artifact) => artifact.text === 'A card');
    if (root?.noteId === undefined) throw new Error('no root');
    expect(
      refuse(off, 'bo', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'A reply',
        replyTo: root.noteId,
      }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Replies are off in this room.' });
  });
});

describe('time rules are host-local and fresh after promotion (ADR 0063 §3)', () => {
  it('enforces rate per minute and starts fresh on a promoted host', () => {
    const { host, clock } = makeHost({
      rules: [{ id: 'pace', kind: 'rate', perMinute: 2, text: 'At most two a minute.' }],
    });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'One' });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Two' });
    expect(
      refuse(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Three' }),
    ).toMatchObject({ reason: 'room-rule', detail: 'At most two a minute.' });
    clock.advance(60_000);
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Four' });

    const promoted = new SessionHost({
      sessionId: 'rules-room',
      stateHost: 'host',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    promoted.adopt(host.state);
    expect(() =>
      accept(promoted, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Five' }),
    ).not.toThrow();
  });

  it('enforces slow mode only while the member is new, reading joinedAt', () => {
    const { host, clock } = makeHost({
      rules: [
        {
          id: 'ease-in',
          kind: 'slow-mode',
          minutes: 1,
          perMinute: 1,
          text: 'New members write one a minute for a minute.',
        },
      ],
      joinedAt: 0,
    });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'One' });
    expect(
      refuse(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Two' }),
    ).toMatchObject({
      reason: 'room-rule',
      detail: 'New members write one a minute for a minute.',
    });
    clock.advance(61_000);
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Three' });
  });

  it('binds agents by the same content and time rules as people', () => {
    const { host } = makeHost({
      rules: [
        { id: 'short', kind: 'length', max: 20, action: 'refuse', text: 'Keep notes short.' },
        { id: 'pace', kind: 'rate', perMinute: 2, text: 'Two writes a minute.' },
      ],
      agents: ['claude'],
    });
    expect(
      refuse(host, 'claude', { type: 'postNote', artifactId: 'notes', text: LONG }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Keep notes short.' });
    accept(host, 'claude', { type: 'postNote', artifactId: 'notes', text: SHORT });
    expect(
      refuse(host, 'claude', { type: 'postNote', artifactId: 'notes', text: 'Again.' }),
    ).toMatchObject({ reason: 'room-rule', detail: 'Two writes a minute.' });
  });
});

describe('rule-bearing decision cards and ledgers (ADR 0063 §2)', () => {
  function newRule(max = 50): RoomRule {
    return {
      id: 'short-notes',
      kind: 'length',
      max,
      action: 'refuse',
      text: 'Keep notes under fifty characters.',
    };
  }

  it('records a consented room rule on the decision card, retires only through retires, and round-trips the ledger', () => {
    const oldRule: RoomRule = {
      id: 'old-length',
      kind: 'length',
      max: 2000,
      action: 'refuse',
      text: 'Notes may be long.',
    };
    const { host } = makeHost({ plan: consentPlan(), rules: [oldRule] });
    const oldCard = host.state.artifacts.find(
      (card) => card.text === oldRule.text && card.ledger !== undefined,
    );
    if (oldCard?.noteId === undefined) throw new Error('seeded rule card missing');
    expect(roomRulesOf(host.state)).toMatchObject([{ id: 'old-length', max: 2000 }]);

    accept(host, 'ada', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose a shorter note limit.',
      roomRule: newRule(),
      review: '2027-01-01',
      retires: [{ noteId: oldCard.noteId }],
    });
    const proposal = host.state.artifacts.find(
      (card) => card.artifactId === 'proposals' && card.text === 'We propose a shorter note limit.',
    );
    if (proposal?.noteId === undefined) throw new Error('proposal card missing');
    expect(proposal.roomRule).toEqual(newRule());
    // A proposal edit that changes the rule creates a new version (ADR 0049, 0063 §2).
    accept(host, 'ada', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal.noteId,
      text: proposal.text,
      roomRule: newRule(60),
    });
    const edited = host.state.artifacts.find((card) => card.noteId === proposal.noteId);
    expect(edited?.version).toBe(2);
    expect(edited?.roomRule).toMatchObject({ max: 60 });
    expect(
      refuse(host, 'ada', {
        type: 'postNote',
        artifactId: 'plain',
        text: 'Not a proposal',
        roomRule: newRule(),
      }),
    ).toMatchObject({ reason: 'invalid' });

    for (const peer of ['host', 'ada', 'bo']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal.noteId,
        option: 'agree',
      });
    }
    accept(host, 'host', { type: 'advanceStep' });
    const decision = host.state.artifacts.find(
      (card) => card.stepId === '@board' && card.text === proposal.text,
    );
    expect(decision).toMatchObject({
      kept: true,
      roomRule: newRule(60),
    });
    expect(decision?.decision).toBeDefined();
    expect(host.state.artifacts.find((card) => card.noteId === oldCard.noteId)?.status).toBe(
      'retired',
    );
    expect(roomRulesOf(host.state)).toMatchObject([{ id: 'short-notes', max: 60 }]);

    expect(
      refuse(host, 'ada', {
        type: 'postBoardNote',
        boardId: 'decisions',
        text: 'Bare rule',
        roomRule: newRule(),
      }),
    ).toMatchObject({ reason: 'invalid' });
    if (decision?.noteId === undefined) throw new Error('decision card missing');
    expect(
      refuse(host, 'ada', {
        type: 'markBoardNote',
        boardId: 'decisions',
        noteId: decision.noteId,
        status: 'retired',
      }),
    ).toMatchObject({ reason: 'invalid' });

    const ledger = ledgerOf(host.state);
    const exported = ledger.boards[0]?.entries.find((entry) => entry.text === proposal.text);
    expect(exported?.roomRule).toMatchObject({ id: 'short-notes', max: 60 });

    const carried = makeHost({ plan: consentPlan(), ledger }).host;
    // Carried rules are in force from the start of the session, before the frame is agreed.
    expect(roomRulesOf(carried.state)).toMatchObject([{ id: 'short-notes', max: 60 }]);
  });

  it('never activates a rule imported across room kinds (ADR 0073 §6)', () => {
    const rule = newRule();
    const peopleToAgents = makeHost({
      plan: notesPlan(),
      assembly: 'agents',
      agents: ['a1'],
      ledger: ledgerOfRules([rule]),
      clock: fixedClock(NOW),
    }).host;
    const importedIntoAgents = peopleToAgents.state.artifacts.find(
      (card) => card.roomRule?.id === 'short-notes',
    );
    expect(importedIntoAgents?.provenance).toBe('agreed by people');
    expect(roomRulesOf(peopleToAgents.state)).toEqual([]);

    const agentsToPeople = makeHost({
      plan: notesPlan(),
      ledger: ledgerOfRules([rule], { assembly: 'agents' }),
    }).host;
    const importedIntoPeople = agentsToPeople.state.artifacts.find(
      (card) => card.roomRule?.id === 'short-notes',
    );
    expect(importedIntoPeople?.provenance).toBe('agreed by an agent assembly');
    expect(roomRulesOf(agentsToPeople.state)).toEqual([]);
  });
});

describe('withheld cards (ADR 0064 §1)', () => {
  const withholdRule: RoomRule = {
    id: 'short-notes',
    kind: 'length',
    max: 20,
    action: 'withhold',
    text: 'Keep notes under twenty characters.',
  };

  it('shows the author their card, hides it from everyone else and agents, and refuses replies', () => {
    const { host } = makeHost({ rules: [withholdRule] });
    const posted = accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: LONG });
    expect(posted.events.map((event) => event.event.type)).toEqual([
      'artifactPosted',
      'noteWithheld',
    ]);
    const card = host.state.artifacts.find(
      (artifact) => artifact.stepId === 'write' && artifact.text === LONG,
    );
    if (card?.noteId === undefined) throw new Error('no card');
    expect(card.withheld).toEqual({ rule: 'short-notes', at: NOW });
    expect(isVisibleTo(host.state, card, 'ada')).toBe(true);
    expect(isVisibleTo(host.state, card, 'bo')).toBe(false);
    expect(isVisibleTo(host.state, card, null)).toBe(false);

    const redacted = redactForAgent(host.state, 'claude');
    expect(redacted.artifacts.some((artifact) => artifact.noteId === card.noteId)).toBe(false);
    expect(redacted.outputs.some((artifact) => artifact.noteId === card.noteId)).toBe(false);

    expect(
      refuse(host, 'bo', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'A reply',
        replyTo: card.noteId,
      }),
    ).toMatchObject({ reason: 'unknown-note' });
  });

  it('returns on a passing edit, stays withheld while the rule still matches, and keeps a withheld board note out of the ledger', () => {
    const { host } = makeHost({ rules: [withholdRule] });
    accept(host, 'ada', { type: 'postNote', artifactId: 'notes', text: LONG });
    let card = host.state.artifacts.find(
      (artifact) => artifact.stepId === 'write' && artifact.text === LONG,
    );
    if (card?.noteId === undefined) throw new Error('no card');
    const noteId = card.noteId;

    const still = accept(host, 'ada', {
      type: 'editNote',
      artifactId: 'notes',
      noteId,
      text: 'Another note that is still too long.',
    });
    expect(still.events.some((event) => event.event.type === 'noteReturned')).toBe(false);
    card = host.state.artifacts.find((artifact) => artifact.noteId === noteId);
    expect(card?.withheld).toEqual({ rule: 'short-notes', at: NOW });

    const returned = accept(host, 'ada', {
      type: 'editNote',
      artifactId: 'notes',
      noteId,
      text: SHORT,
    });
    expect(returned.events.some((event) => event.event.type === 'noteReturned')).toBe(true);
    card = host.state.artifacts.find((artifact) => artifact.noteId === noteId);
    expect(card?.withheld).toBeUndefined();
    expect(isVisibleTo(host.state, card!, null)).toBe(true);

    accept(host, 'ada', { type: 'postBoardNote', boardId: 'decisions', text: LONG });
    let boardCard = host.state.artifacts.find(
      (artifact) => artifact.stepId === '@board' && artifact.text === LONG,
    );
    if (boardCard?.noteId === undefined) throw new Error('no board card');
    expect(boardCard.withheld).toEqual({ rule: 'short-notes', at: NOW });
    accept(host, 'ada', {
      type: 'keepBoardNote',
      boardId: 'decisions',
      noteId: boardCard.noteId,
      keep: true,
    });
    expect(ledgerOf(host.state).boards[0]?.entries.some((entry) => entry.text === LONG)).toBe(
      false,
    );
    accept(host, 'ada', {
      type: 'editBoardNote',
      boardId: 'decisions',
      noteId: boardCard.noteId,
      text: SHORT,
    });
    boardCard = host.state.artifacts.find((artifact) => artifact.noteId === boardCard?.noteId);
    expect(boardCard?.withheld).toBeUndefined();
    expect(ledgerOf(host.state).boards[0]?.entries.some((entry) => entry.text === SHORT)).toBe(
      true,
    );
  });
});
