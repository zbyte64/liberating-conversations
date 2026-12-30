/**
 * Property tests for the flow command boundary.
 *
 * `packages/protocol` owns the command schema and `packages/engine` derives `Command` from it.
 * Junk sent over the flow channel must be refused as `invalid` (never throw, never reach a
 * handler), and a schema-valid command — including a mutated valid one — must pass through the
 * host's parse, `validateCommand`, and receive path without throwing.
 */
import { commandSchema } from '@libcon/protocol';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  COMMAND_TYPES,
  type Command,
  FlowHost,
  fixedClock,
  validateCommand,
} from '../src/index.js';
import { FIXTURE, startOf } from './fixtures.js';

const plan = startOf(FIXTURE).string;
const structure = plan.structures[0];
if (structure === undefined) throw new Error('the fixture plan has no structure');

const seat = 'ab'.repeat(32);

/** One realistic command of every type, so every schema branch is exercised and mutated. */
const VALID_COMMANDS = [
  { type: 'inviteMember', name: 'Ada', seat },
  {
    type: 'bindKey',
    key: 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94',
    sig: 'A'.repeat(86),
  },
  {
    type: 'inviteGuest',
    name: 'Guest',
    seat: 'cd'.repeat(32),
    stepId: 'solo',
    artifactId: 'notes',
    readBack: { stepId: 'solo', artifactId: 'notes' },
  },
  { type: 'giveConsent', relayFor: 'g1' },
  { type: 'admit', peer: 'p2', capabilities: ['contribute'] },
  { type: 'deny', peer: 'p2' },
  { type: 'rotateKnockLink' },
  { type: 'grant', peer: 'p2', capabilities: ['facilitate'] },
  { type: 'revoke', peer: 'p2', capabilities: ['facilitate'] },
  { type: 'kick', peer: 'p2' },
  { type: 'settings', settings: { structureId: '1-2-4-all', disableLocalSaving: true } },
  {
    type: 'start',
    structureId: FIXTURE,
    string: plan,
    ledger: {
      format: 'libcon.ledger',
      version: '0.1',
      roomId: 'room-1',
      title: 'Ledger',
      exportedAt: 1_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          prompt: 'Keep',
          zones: [{ id: 'now', label: 'Now', prompt: 'Now', capacity: 5 }],
          entries: [
            {
              text: 'entry',
              by: { name: 'Ada', peer: 'p2' },
              at: 1_000,
              status: 'addressed',
              statusBy: { name: 'Ada' },
              review: '2027-01-01',
              reviewBy: { name: 'Bo' },
              zone: 'now',
              rule: 'lazy-consent',
            },
          ],
        },
      ],
      commitments: [
        { text: 'Ship', by: { name: 'Ada' }, due: '2027-01-01', helpers: ['Bo'], at: 1_000 },
      ],
    },
  },
  {
    type: 'advanceStep',
    from: { stringIndex: 0, structureId: FIXTURE, stepIndex: 0, round: 1 },
  },
  { type: 'markDone', done: true, stepId: 'solo', relayFor: 'p2' },
  { type: 'closeGate', stepId: 'solo', nodeId: 'node-1' },
  { type: 'recordReach', peer: 'p2', kind: 'nudge' },
  { type: 'finishStructure' },
  { type: 'startNextRun' },
  { type: 'setAsker', peer: 'p2' },
  { type: 'startTurnRound', seconds: 30, noPass: true },
  { type: 'endTurn' },
  { type: 'passTurn' },
  { type: 'stopTurnRound' },
  { type: 'setTurnSeconds', seconds: null },
  { type: 'nextStructure' },
  {
    type: 'changeNext',
    entry: {
      structureId: FIXTURE,
      invitation: 'Invite',
      prompt: 'Prompt',
      timeBoxMinutes: 10,
      tempo: {
        solo: {
          kind: 'async',
          gate: {
            deadline: '2027-01-01T00:00:00Z',
            afterMs: 60_000,
            quorum: { allBut: 1 },
            whenAllDone: true,
            hand: true,
            silence: 'abstain',
          },
          personalTimerMs: 5_000,
        },
      },
      run: 'full',
      carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'own' }],
    },
    structure,
    following: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'group' }],
  },
  { type: 'startTimer' },
  { type: 'pauseTimer' },
  { type: 'resumeTimer' },
  { type: 'extendTimer', byMs: 30_000 },
  { type: 'skipTimer' },
  { type: 'rate', artifactId: 'scores', noteId: 'n1', score: 3 },
  {
    type: 'score',
    artifactId: 'grades',
    noteId: 'n1',
    criterion: 'impact',
    question: 'How?',
    value: 3,
    relayFor: 'p2',
  },
  {
    type: 'vote',
    artifactId: 'dots',
    forOwner: 'p2',
    forId: 'n1',
    noteFor: 'n1',
    side: 'yes',
    allocation: 3,
    remove: false,
    relayFor: 'p2',
  },
  { type: 'choose', artifactId: 'pick', noteId: 'n1', option: 'agree', relayFor: 'p2' },
  {
    type: 'setCell',
    artifactId: 'sheet',
    row: 'p2',
    column: 'note',
    value: 'a cell',
    relayFor: 'p2',
  },
  {
    type: 'placeCard',
    artifactId: 'places',
    noteId: 'n1',
    values: { x: 0.5, y: 0.25 },
    relayFor: 'p2',
  },
  {
    type: 'postNote',
    artifactId: 'notes',
    text: 'a note',
    attachedTo: 'n1',
    replyTo: 'n1',
    ink: 2,
    due: '2027-01-01',
    review: '2027-02-01',
    driver: 'Ada',
    rule: 'lazy-consent',
    retires: [{ boardId: 'decisions', noteId: 'n1' }],
    slot: 'slot-1',
    zone: 'driver',
    artifact: 'notes',
    list: ['a', 'b'],
    entry: 'a',
    forOwner: 'p2',
    relayFor: 'p2',
    broughtFrom: { noteId: 'n1', owner: 'p2', artifactId: 'notes', stepId: 'solo' },
  },
  {
    type: 'editNote',
    artifactId: 'notes',
    noteId: 'n1',
    text: 'edited',
    attachedTo: 'n2',
    review: null,
    driver: null,
    rule: null,
    retires: [{ noteId: 'n1' }],
  },
  { type: 'colorNote', artifactId: 'notes', noteId: 'n1', ink: 2 },
  {
    type: 'flagNote',
    artifactId: 'notes',
    noteId: 'n1',
    need: 'respect',
    relayFor: 'p2',
  },
  { type: 'setTopicOutcome', artifactId: 'topics', noteId: 'n1', outcome: 'report' },
  { type: 'setTopicTimeBox', artifactId: 'topics', noteId: 'n1', minutes: 10 },
  { type: 'answerExpansion', proposalId: 'prop-1', option: 'not-yet' },
  { type: 'answerPrompt', target: 'step', answer: 'heart' },
  { type: 'answerFrame', option: 'agree', relayFor: 'p2' },
  {
    type: 'setFrameRule',
    rule: 'lazy-consent',
    text: 'Silence at an async deadline counts',
    scope: 'async gates',
  },
  {
    type: 'proposeProcessChange',
    kind: 'next-structure',
    minutes: 5,
    text: 'five more',
    entry: {
      structureId: FIXTURE,
      run: 'full',
      carryOver: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'own' }],
    },
    structure,
    following: [{ fromArtifact: 'notes', toArtifact: 'notes', scope: 'group' }],
    member: 'p2',
    repair: 'not-offered',
    review: '2027-01-01',
    relayFor: 'p2',
  },
  { type: 'answerProcessChange', changeId: 'proc-1', option: 'object' },
  { type: 'withdrawProcessChange', changeId: 'proc-1' },
  { type: 'respondToRemoval', changeId: 'proc-1', text: 'my own words' },
  {
    type: 'joinCommitment',
    artifactId: 'commitments',
    owner: 'p2',
    join: true,
    stepId: 'solo',
    relayFor: 'p2',
  },
  { type: 'takeSeat' },
  { type: 'leaveSeat', peer: 'p2' },
  {
    type: 'postBoardNote',
    boardId: 'parking-lot',
    text: 'board note',
    review: '2027-01-01',
    rule: 'lazy-consent',
  },
  { type: 'editBoardNote', boardId: 'parking-lot', noteId: 'n1', text: 'edited' },
  { type: 'deleteBoardNote', boardId: 'parking-lot', noteId: 'n1' },
  {
    type: 'markBoardNote',
    boardId: 'parking-lot',
    noteId: 'n1',
    status: 'retired',
    relayFor: 'p2',
  },
  {
    type: 'setBoardReview',
    boardId: 'parking-lot',
    noteId: 'n1',
    review: '2027-01-01',
    relayFor: 'p2',
  },
  {
    type: 'setBoardFollowUp',
    boardId: 'decisions',
    noteId: 'n1',
    followUp: 'none yet',
    relayFor: 'p2',
  },
  { type: 'foldNote', artifactId: 'notes', noteId: 'n1', into: 'n2', relayFor: 'p2' },
  { type: 'moveBoardNote', boardId: 'parking-lot', noteId: 'n1', zone: 'driver' },
  { type: 'confirmProposal', artifactId: 'notes', noteId: 'n1', version: 2, relayFor: 'p2' },
  { type: 'recordDecisions', proposals: 'proposals', boardId: 'decisions' },
  { type: 'keepBoardNote', boardId: 'parking-lot', noteId: 'n1', keep: true },
  { type: 'markCommitment', stepId: 'solo', artifactId: 'commitments', status: 'done' },
  { type: 'link', artifactId: 'links', from: 'n1', to: 'n2', relation: 'knows' },
  { type: 'draw', artifactId: 'sketch', mark: 'stroke:0:2:1,1;2,2' },
  { type: 'undoMark', artifactId: 'sketch' },
  { type: 'moveNote', artifactId: 'notes', noteId: 'n1', x: 0.5, y: 0.5, zone: 'driver' },
  { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.5 },
  { type: 'deleteNote', artifactId: 'notes', noteId: 'n1' },
  { type: 'makeListener', artifactId: 'notes', noteId: 'n1' },
  { type: 'markNote', artifactId: 'circles', noteId: 'n1', status: 'circled', reason: 'because' },
  { type: 'spotlight', round: 1, client: 'p2', consultants: ['p3'] },
  {
    type: 'cluster',
    artifactId: 'notes',
    stepId: 'solo',
    clusters: [{ label: 'ideas', members: [{ owner: 'p2', artifactId: 'notes' }] }],
  },
  { type: 'tag', artifactId: 'notes', owner: 'p2', stepId: 'solo', tags: ['idea'] },
  { type: 'release', artifactId: 'notes', stepId: 'solo' },
  { type: 'flagEntry', artifactId: 'ideas', entry: 'one idea', tags: ['control'] },
  { type: 'proposeString', string: plan },
  { type: 'acceptProposal', proposalId: 'prop-1' },
  { type: 'rejectProposal', proposalId: 'prop-1' },
] as const satisfies readonly Command[];

const COMMAND_TYPE_NAMES = new Set<string>(COMMAND_TYPES);

/** Command types with at least one required field (so `{ type }` is always malformed). */
const REQUIRED_FIELD_COMMAND_TYPES = [
  'inviteMember',
  'inviteGuest',
  'admit',
  'deny',
  'grant',
  'revoke',
  'kick',
  'settings',
  'postNote',
  'editNote',
  'colorNote',
  'vote',
  'choose',
  'setCell',
  'placeCard',
  'rate',
  'score',
  'cluster',
  'tag',
  'flagEntry',
  'link',
  'draw',
  'setPosition',
  'markNote',
  'markCommitment',
  'postBoardNote',
  'editBoardNote',
  'deleteBoardNote',
  'setBoardReview',
  'setBoardFollowUp',
  'foldNote',
  'moveBoardNote',
  'keepBoardNote',
  'confirmProposal',
  'recordDecisions',
  'spotlight',
  'setTopicOutcome',
  'setTopicTimeBox',
  'answerPrompt',
  'answerExpansion',
  'answerFrame',
  'proposeProcessChange',
  'answerProcessChange',
  'withdrawProcessChange',
  'respondToRemoval',
  'joinCommitment',
  'markDone',
  'setTurnSeconds',
  'extendTimer',
] as const;

/** A value that always fails a command field (or, for plan fields, is never a full plan). */
const junkValueArb = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer(),
  fc.string(),
  fc.constant([]),
  fc.constant({}),
  fc.jsonValue({ maxDepth: 2 }),
);

/** Plan-carrying fields stay opaque until the plan schema moves to the protocol package. */
const PLAN_FIELDS: Readonly<Record<string, true>> = {
  string: true,
  structure: true,
  ledger: true,
};
const planJunkArb = fc.constantFrom<unknown>(null, 42, 'not a plan', [], {});

/** Junk that is never a valid command, so it must always be refused by the schema. */
const junkArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer(),
  fc.double({ noNaN: true }),
  fc.string(),
  fc.array(fc.jsonValue({ maxDepth: 1 })),
  fc.record({ type: fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant([])) }),
  fc.record({ type: fc.string().filter((type) => !COMMAND_TYPE_NAMES.has(type)) }),
  fc.constantFrom(...REQUIRED_FIELD_COMMAND_TYPES).map((type) => ({ type })),
  fc.record({ type: fc.constant('postNote'), artifactId: fc.integer() }),
  fc.record({
    type: fc.constant('vote'),
    artifactId: fc.string(),
    forOwner: fc.string(),
    forId: fc.string(),
  }),
  fc.record({ type: fc.constant('settings'), settings: fc.string() }),
);

function freshHost(): FlowHost {
  return new FlowHost({
    sessionId: 'command-schema-property',
    stateHost: 'host',
    transport: { send: () => undefined, broadcast: () => undefined },
    clock: fixedClock(1_000),
  });
}

/** One structural mutation of a valid command. */
function mutationsOf(command: Command): fc.Arbitrary<Record<string, unknown>> {
  const record = command as unknown as Record<string, unknown>;
  const keys = Object.keys(record);
  const keyArb = fc.constantFrom(...keys);
  const dropKey = keyArb.map((key) => {
    const copy = { ...record };
    delete copy[key];
    return copy;
  });
  const replaceKey = keyArb.chain((key) =>
    (PLAN_FIELDS[key] === true ? planJunkArb : junkValueArb).map((value) => ({
      ...record,
      [key]: value,
    })),
  );
  const retype = fc
    .string({ maxLength: 20 })
    .filter((type) => !COMMAND_TYPE_NAMES.has(type))
    .map((type) => ({ ...record, type }));
  const addKey = fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 12 }).filter((key) => key !== 'type' && key !== ''),
      junkValueArb,
    )
    .map(([key, value]) => ({ ...record, [key]: value }));
  return fc.oneof(dropKey, replaceKey, retype, addKey);
}

describe('flow command schema boundary', () => {
  it('covers every engine command type and accepts a realistic command of each', () => {
    expect(new Set(VALID_COMMANDS.map((command) => command.type))).toEqual(new Set(COMMAND_TYPES));
    expect(VALID_COMMANDS).toHaveLength(COMMAND_TYPES.length);
    for (const command of VALID_COMMANDS) {
      expect(commandSchema.safeParse(command).success, command.type).toBe(true);
    }
  });

  it('refuses random junk without throwing, and the room answers it invalid', () => {
    fc.assert(
      fc.property(junkArb, (junk) => {
        const parsed = commandSchema.safeParse(junk);
        expect(parsed.success, JSON.stringify(junk)).toBe(false);
        const sent: Array<Record<string, unknown>> = [];
        const host = new FlowHost({
          sessionId: 'command-schema-junk',
          stateHost: 'host',
          transport: {
            send: (_to, body) => sent.push(body),
            broadcast: () => undefined,
          },
          clock: fixedClock(1_000),
        });
        expect(() =>
          host.receive({
            from: 'host',
            body: { type: 'flow-command', command: 'junk', payload: junk },
          }),
        ).not.toThrow();
        expect(sent).toContainEqual(
          expect.objectContaining({ type: 'flow-refusal', reason: 'invalid' }),
        );
      }),
    );
  });

  it('refuses a malformed command in the room with an invalid refusal and no state change', () => {
    const sent: Array<Record<string, unknown>> = [];
    const host = new FlowHost({
      sessionId: 'command-schema-refusal',
      stateHost: 'host',
      transport: { send: (_to, body) => sent.push(body), broadcast: () => undefined },
      clock: fixedClock(1_000),
    });
    const before = host.state.seq;
    host.receive({
      from: 'p2',
      body: {
        type: 'flow-command',
        command: 'advanceStep',
        payload: { type: 'advanceStep', from: { stringIndex: 0 } },
      },
    });
    expect(host.state.seq).toBe(before);
    expect(sent).toEqual([
      {
        type: 'flow-refusal',
        command: 'advanceStep',
        reason: 'invalid',
        detail: 'the command payload is malformed',
      },
    ]);
  });

  it('never throws on a mutated valid command that still parses', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...VALID_COMMANDS).chain((command) => mutationsOf(command)),
        (mutated) => {
          const parsed = commandSchema.safeParse(mutated);
          if (!parsed.success) return;
          const command = parsed.data as Command;
          const host = freshHost();
          expect(() => validateCommand(host.state, 'host', command, { now: 1_000 })).not.toThrow();
          expect(() =>
            host.receive({
              from: 'host',
              body: { type: 'flow-command', command: command.type, payload: mutated },
            }),
          ).not.toThrow();
        },
      ),
      { numRuns: 150 },
    );
  });
});
