/**
 * The permission matrix (Phase 2 exit criterion 2.3): every command is refused without the
 * capability it needs, and the delegation rules hold.
 *
 * The matrix is generated from `COMMAND_CAPABILITY`, so a command added to the engine without
 * a permission decision fails here rather than slipping through. Each command gets two tests:
 * refused from a participant holding nothing, and permitted once the sender holds exactly the
 * capability the command needs (the command's own rules are covered in `engine.test.ts`).
 */
import { describe, expect, it } from 'vitest';

import {
  CAPABILITIES,
  COMMAND_CAPABILITY,
  COMMAND_TYPES,
  DEFAULT_MEMBER_CAPABILITIES,
  encodeMark,
  fixedClock,
  HOST_CAPABILITIES,
  SessionHost,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import {
  agreeFrame,
  BALLOT_FIXTURE,
  CANVAS_FIXTURE,
  CHOSEN_FIXTURE,
  FIXTURE,
  GRID_FIXTURE,
  HELD_FIXTURE,
  STATUS_FIXTURE,
  ONE_TWO_FOUR_ALL,
  POSITION_FIXTURE,
  ROUTED_FIXTURE,
  oneStep,
  startOf,
  startTwoOf,
} from './fixtures.js';

/** The board every seeded session carries, so the board commands have one to write to. */
const BOARD = {
  id: 'parking-lot',
  label: 'Parking lot',
  keep: true,
  zones: [
    { id: 'driver', label: 'Driver' },
    { id: 'requirement', label: 'Requirement' },
  ],
};

const commitmentFixture: StructurePlan = oneStep({
  id: 'commitment-fixture',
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
          kind: { kind: 'commitment', due: true, joinable: true },
          label: 'My next step',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step topic-board fixture for the agenda topic metadata commands (ADR 0053). */
const topicFixture: StructurePlan = oneStep({
  id: 'topic-fixture',
  steps: [
    {
      id: 'topics',
      title: 'Topics',
      prompt: 'Write topics.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'topics',
          kind: { kind: 'notes', topic: true },
          label: 'Topic',
          scope: 'participant',
          carry: 'none',
          multiple: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step agenda-expansion fixture for `answerExpansion` (ADR 0053). */
const expansionFixture: StructurePlan = oneStep({
  id: 'expansion-fixture',
  expands: {
    topics: 'topics',
    consent: 'verdict',
    routes: {
      report: 'expansion-fixture',
      explore: 'expansion-fixture',
      decide: 'expansion-fixture',
    },
  },
  steps: [
    {
      id: 'topics',
      title: 'Topics',
      prompt: 'Write topics and consent.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'topics',
          kind: { kind: 'notes', topic: true },
          label: 'Topic',
          scope: 'participant',
          carry: 'group',
          multiple: true,
        },
        {
          id: 'verdict',
          kind: {
            kind: 'choice',
            of: 'topics',
            options: [
              { id: 'agree', label: 'Agree' },
              { id: 'not-yet', label: 'Not yet' },
              { id: 'object', label: 'Object' },
            ],
            consent: true,
          },
          label: 'Consent',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step fixture declaring decision recording for `recordDecisions` (ADR 0049). */
const decisionsFixture: StructurePlan = oneStep({
  id: 'decisions-fixture',
  steps: [
    {
      id: 'record',
      title: 'Record',
      prompt: 'Record agreed decisions.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      recordDecisions: 'notes',
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Proposal',
          scope: 'participant',
          carry: 'none',
          multiple: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step versioned-proposal fixture for `confirmProposal` (ADR 0049). */
const proposalFixture: StructurePlan = oneStep({
  id: 'proposal-fixture',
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
          kind: { kind: 'notes', versioned: true, review: true, driver: true },
          label: 'Proposal',
          scope: 'participant',
          carry: 'none',
          multiple: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step scoring fixture for a `score` command. */
const scoreFixture: StructurePlan = oneStep({
  id: 'score-fixture',
  steps: [
    {
      id: 'score-step',
      title: 'Score',
      prompt: 'Score every option.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Options',
          scope: 'participant',
          carry: 'own',
          multiple: true,
        },
        {
          id: 'grades',
          kind: {
            kind: 'score',
            of: 'notes',
            criteria: [
              { id: 'impact', label: 'Impact' },
              { id: 'effort', label: 'Effort' },
            ],
            scale: '1-5',
            total: 'difference',
          },
          label: 'Scores',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** An async one-step fixture whose gate waits for a facilitator's hand. */
const gateFixture: StructurePlan = oneStep({
  id: 'gate-fixture',
  steps: [
    {
      id: 'solo',
      title: 'Gate',
      prompt: 'Write before the gate closes.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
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

const openSeatsFixture: StructurePlan = oneStep({
  id: 'open-seats-fixture',
  steps: [
    {
      id: 'fishbowl',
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

/** One stroke on the canvas fixture's `sketch` drawing. */
const STROKE = encodeMark({
  kind: 'stroke',
  colour: 0,
  size: 2,
  pressure: false,
  points: [
    { x: 1, y: 1 },
    { x: 20, y: 20 },
  ],
});

/** Every command type with a request that is valid in the seeded session for a capable peer. */
const SAMPLE: Record<Command['type'], Command> = {
  inviteMember: { type: 'inviteMember', name: 'New Person', seat: 'ab'.repeat(32) },
  bindKey: {
    type: 'bindKey',
    key: 'did:key:z6MkqMP4B7BYAQKpDeuv1mHiqodfHFUS5qbZLFAyGdeFCz94',
    sig: 'A'.repeat(86),
  },
  inviteGuest: {
    type: 'inviteGuest',
    name: 'Guest',
    seat: 'cd'.repeat(32),
    stepId: 'solo',
    artifactId: 'notes',
  },
  giveConsent: { type: 'giveConsent' },
  admit: { type: 'admit', peer: 'knocker', capabilities: [] },
  deny: { type: 'deny', peer: 'knocker' },
  rotateKnockLink: { type: 'rotateKnockLink' },
  grant: { type: 'grant', peer: 'mate', capabilities: ['facilitate'] },
  // `mate` holds `facilitate` in the seed, so revoking it from `mate` is a valid revoke
  // for a sender that holds `facilitate` and `host:grant`.
  revoke: { type: 'revoke', peer: 'mate', capabilities: ['facilitate'] },
  kick: { type: 'kick', peer: 'mate' },
  settings: { type: 'settings', settings: { structureId: ONE_TWO_FOUR_ALL } },
  // The engine holds no library, so `start` carries the plan it runs (see `startOf`).
  start: startOf('engine-fixture'),
  advanceStep: { type: 'advanceStep' },
  markDone: { type: 'markDone', done: true },
  closeGate: { type: 'closeGate' },
  recordReach: { type: 'recordReach', peer: 'mate', kind: 'digest' },
  // Phase 3: the summary screen between two structures, and leaving it. Both start from the
  // fixture's solo step, which `finishStructure` may end and whose summary `nextStructure`
  // has nothing to leave — so the matrix seeds each one for the state it needs below.
  finishStructure: { type: 'finishStructure' },
  startNextRun: { type: 'startNextRun' },
  setAsker: { type: 'setAsker', peer: 'mate' },
  startTurnRound: { type: 'startTurnRound', seconds: 30 },
  endTurn: { type: 'endTurn' },
  passTurn: { type: 'passTurn' },
  stopTurnRound: { type: 'stopTurnRound' },
  setTurnSeconds: { type: 'setTurnSeconds', seconds: 30 },
  nextStructure: { type: 'nextStructure' },
  startTimer: { type: 'startTimer' },
  pauseTimer: { type: 'pauseTimer' },
  resumeTimer: { type: 'resumeTimer' },
  extendTimer: { type: 'extendTimer', byMs: 30_000 },
  skipTimer: { type: 'skipTimer' },
  // Phase 3 artifacts: a dot for somebody else's note, and a note of one's own.
  vote: { type: 'vote', artifactId: 'dots', forOwner: 'mate', forId: 'notes', side: 'yes' },
  answerPrompt: { type: 'answerPrompt', target: 'step', answer: 'agree' },
  choose: { type: 'choose', artifactId: 'pick', noteId: 'n1', option: 'agree' },
  confirmProposal: { type: 'confirmProposal', artifactId: 'notes', noteId: 'n1' },
  recordDecisions: { type: 'recordDecisions', proposals: 'notes' },
  placeCard: {
    type: 'placeCard',
    artifactId: 'places',
    noteId: 'n1',
    values: { x: 0.5 },
  },
  setCell: {
    type: 'setCell',
    artifactId: 'sheet',
    row: 'waiting',
    column: 'note',
    value: 'a cell',
  },
  postNote: { type: 'postNote', artifactId: 'notes', text: 'a note' },
  joinCommitment: { type: 'joinCommitment', artifactId: 'commitments', owner: 'mate', join: true },
  takeSeat: { type: 'takeSeat' },
  leaveSeat: { type: 'leaveSeat' },
  postBoardNote: { type: 'postBoardNote', boardId: 'parking-lot', text: 'board note' },
  editBoardNote: {
    type: 'editBoardNote',
    boardId: 'parking-lot',
    noteId: 'n1',
    text: 'edited board note',
  },
  deleteBoardNote: { type: 'deleteBoardNote', boardId: 'parking-lot', noteId: 'n1' },
  markBoardNote: {
    type: 'markBoardNote',
    boardId: 'parking-lot',
    noteId: 'n1',
    status: 'addressed',
  },
  setBoardReview: {
    type: 'setBoardReview',
    boardId: 'parking-lot',
    noteId: 'n1',
    review: '2026-12-22',
  },
  setBoardFollowUp: {
    type: 'setBoardFollowUp',
    boardId: 'parking-lot',
    noteId: 'n1',
    followUp: 'Dee',
  },
  foldNote: { type: 'foldNote', artifactId: 'notes', noteId: 'n1', into: 'n2' },
  moveBoardNote: {
    type: 'moveBoardNote',
    boardId: 'parking-lot',
    noteId: 'n1',
    zone: 'driver',
  },
  keepBoardNote: {
    type: 'keepBoardNote',
    boardId: 'parking-lot',
    noteId: 'n1',
    keep: true,
  },
  markCommitment: {
    type: 'markCommitment',
    stepId: 'commit',
    artifactId: 'commitments',
    status: 'done',
  },
  // Wise Crowds: a facilitator names the spotlight's client for round 1.
  spotlight: { type: 'spotlight', round: 1, client: 'mate' },
  // Phase 8 (canvas family): a link between two cards, and a mark on one's own drawing.
  link: { type: 'link', artifactId: 'links', from: 'n1', to: 'n2', relation: 'knows' },
  draw: { type: 'draw', artifactId: 'sketch', mark: STROKE },
  undoMark: { type: 'undoMark', artifactId: 'sketch' },
  // The status board: the sender marks its own card circled.
  markNote: { type: 'markNote', artifactId: 'circles', noteId: 'n1', status: 'circled' },
  // The seeded session runs `positionFixture`, whose `stance` position artifact is declared.
  setPosition: { type: 'setPosition', artifactId: 'stance', axis: 'stance', value: 0.5 },
  // The note-card gestures act on the sender's own card; the seed gives `waiting` one below.
  editNote: { type: 'editNote', artifactId: 'notes', noteId: 'n1', text: 'edited' },
  colorNote: { type: 'colorNote', artifactId: 'notes', noteId: 'n1', ink: 2 },
  flagNote: { type: 'flagNote', artifactId: 'notes', noteId: 'n1', need: 'respect' },
  setTopicOutcome: {
    type: 'setTopicOutcome',
    artifactId: 'topics',
    noteId: 'n1',
    outcome: 'report',
  },
  setTopicTimeBox: { type: 'setTopicTimeBox', artifactId: 'topics', noteId: 'n1', minutes: 10 },
  answerExpansion: { type: 'answerExpansion', proposalId: 'prop-1', option: 'agree' },
  answerFrame: { type: 'answerFrame', option: 'agree' },
  setFrameRule: {
    type: 'setFrameRule',
    rule: 'lazy-consent',
    text: 'Silence at an async deadline counts',
  },
  proposeProcessChange: { type: 'proposeProcessChange', kind: 'extend', minutes: 5 },
  answerProcessChange: { type: 'answerProcessChange', changeId: 'proc-1', option: 'agree' },
  withdrawProcessChange: { type: 'withdrawProcessChange', changeId: 'proc-1' },
  respondToRemoval: { type: 'respondToRemoval', changeId: 'proc-1', text: 'heard' },
  moveNote: { type: 'moveNote', artifactId: 'notes', noteId: 'n1', x: 0.5, y: 0.5 },
  deleteNote: { type: 'deleteNote', artifactId: 'notes', noteId: 'n1' },
  // Shift & Share: a facilitator takes a station card down (`make-listener.test.ts` runs it).
  makeListener: { type: 'makeListener', artifactId: 'notes', noteId: 'n1' },
  // Phase 6: organizing what people wrote (the solo step's notes) and designing the string.
  cluster: {
    type: 'cluster',
    artifactId: 'notes',
    clusters: [{ label: 'ideas', members: [{ owner: 'mate', artifactId: 'notes' }] }],
  },
  tag: { type: 'tag', artifactId: 'notes', owner: 'mate', tags: ['idea'] },
  // Phase 7: revealing a held artifact the seed's step declares as held, and flagging one
  // entry of a list the sender wrote itself (`waiting` posts it in the seed).
  release: { type: 'release', artifactId: 'line' },
  rate: { type: 'rate', artifactId: 'scores', noteId: 'note-1', score: 3 },
  score: {
    type: 'score',
    artifactId: 'grades',
    noteId: 'n1',
    criterion: 'impact',
    value: 3,
  },
  flagEntry: { type: 'flagEntry', artifactId: 'ideas', entry: 'one idea', tags: ['control'] },
  // The seed runs the fixture twice; on the summary between them the second entry may change.
  changeNext: {
    type: 'changeNext',
    entry: { structureId: FIXTURE, run: 'full', carryOver: [] },
  },
  proposeString: { type: 'proposeString', string: startOf('engine-fixture').string },
  // The ids are replaced with the seeded proposal's own id in the matrix below.
  acceptProposal: { type: 'acceptProposal', proposalId: 'prop-1' },
  rejectProposal: { type: 'rejectProposal', proposalId: 'prop-1' },
};

/**
 * The state each command needs to be plausible, beyond the sender's capabilities. The matrix
 * grants the capability to the sender and then only checks that the refusal was not
 * `missing-capability`, but a few commands need a lobby entry or a running timer to be valid
 * at all, so the seeded session provides them:
 *
 * - `admit`/`deny`: a `knocker` waits in the lobby;
 * - `pauseTimer`: a running timer (the default seed pauses, so `resume` is valid too);
 * - `finishStructure`: the session runs a string of two entries, so finishing the first one
 *   leaves a summary with something after it, and `nextStructure` succeeds from there;
 * - `vote`: `mate` has written a `notes` value in the solo step, which a `dots` artifact may
 *   vote for;
 * - `acceptProposal`/`rejectProposal`: an un-started seed holds one proposal from `alice`;
 * - `release`/`flagEntry`: the session runs `heldFixture`, whose `line` artifact is held and
 *   whose `ideas` list `waiting` has written an entry into;
 * - everything else: the structure has started at the solo step, where notes are collected.
 */
function seeded(
  options: {
    readonly started?: boolean;
    readonly running?: boolean;
    /** A test structure to run instead of the engine fixture, for a command that needs it. */
    readonly plan?: string;
    /** A one-step test structure to run instead, for a command that needs a special shape. */
    readonly custom?: StructurePlan;
    /** Leave the frame open instead of agreeing it, for the frame commands. */
    readonly frameOpen?: boolean;
    /** Give the string a cadence, for the cadence commands. */
    readonly cadence?: {
      readonly every: 'day' | 'week' | 'fortnight' | 'month';
      readonly start: 'hand' | 'auto';
      readonly asker?: 'rotate';
    };
  } = {},
): SessionHost {
  const clock = fixedClock(5_000);
  const host = new SessionHost({
    sessionId: 'matrix',
    stateHost: 'alice',
    clock,
    // The matrix drives long bursts from one peer; a rate limit would refuse the commands
    // the suite exists to check. The limit has its own tests (`agents.test.ts`).
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const alice: SessionMember = {
    peer: 'alice',
    name: 'Alice',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  };
  host.addMember(alice);
  host.knock({ peer: 'mate', name: 'Mate' });
  host.knock({ peer: 'waiting', name: 'Waiting', seat: 'ef'.repeat(32) });
  host.run('alice', { type: 'admit', peer: 'mate', capabilities: ['facilitate', 'contribute'] });
  // `contribute` is an ordinary member scope: the seed's own values are written by `waiting`
  // so a command acting on the sender's own artifacts has something to act on.
  host.run('alice', { type: 'admit', peer: 'waiting', capabilities: ['observe', 'contribute'] });
  if (options.started !== false) {
    // Two entries, so `finishStructure` + `nextStructure` are both meaningful: the fixture's
    // solo step has notes and dots, the same structure runs again as the second entry.
    if (options.custom !== undefined) {
      const string: LsStringPlan = {
        id: options.custom.id,
        title: options.custom.title,
        summary: options.custom.summary,
        invitation: options.custom.invitation,
        steps: [
          { structureId: options.custom.id, run: 'full', carryOver: [] },
          ...(options.custom === expansionFixture
            ? [{ structureId: options.custom.id, run: 'full' as const, carryOver: [] }]
            : []),
        ],
        structures: [options.custom],
        boards: [BOARD],
      };
      host.run('alice', { type: 'start', structureId: options.custom.id, string });
      if (options.frameOpen !== true) agreeFrame(host);
    } else {
      const started = startTwoOf(options.plan ?? FIXTURE);
      host.run('alice', {
        ...started,
        string: {
          ...started.string,
          boards: [BOARD],
          ...(options.cadence !== undefined ? { cadence: options.cadence } : {}),
        },
      });
      if (options.frameOpen !== true) agreeFrame(host);
    }
    host.run('alice', { type: 'startTimer' });
    if (options.running !== true) host.run('alice', { type: 'pauseTimer' });
    if (options.custom === commitmentFixture) {
      host.run('mate', { type: 'postNote', artifactId: 'commitments', text: 'mate will' });
      host.run('waiting', { type: 'postNote', artifactId: 'commitments', text: 'waiting will' });
    } else if (options.plan === HELD_FIXTURE) {
      // The held structure's values belong to `waiting`, the peer the matrix sends as: a held
      // line to release and a list entry to flag.
      host.run('waiting', { type: 'postNote', artifactId: 'line', text: 'held idea' });
      host.run('waiting', { type: 'postNote', artifactId: 'ideas', list: ['one idea'] });
    } else if (options.plan === STATUS_FIXTURE) {
      // The sender's own card on the status board, for markNote to mark.
      host.run('waiting', { type: 'postNote', artifactId: 'circles', text: 'waiting idea' });
    } else if (options.custom === topicFixture) {
      // The sender's own topic card, for the agenda topic metadata commands.
      host.run('waiting', { type: 'postNote', artifactId: 'topics', text: 'waiting topic' });
    } else if (options.custom === expansionFixture) {
      // One agreed topic, then finish the structure so an expansion proposal is open.
      host.run('waiting', { type: 'postNote', artifactId: 'topics', text: 'waiting topic' });
      const topicId =
        host.state.artifacts.find(
          (value) => value.artifactId === 'topics' && value.text === 'waiting topic',
        )?.noteId ?? 'n1';
      for (const peer of ['alice', 'mate', 'waiting']) {
        host.run(peer, { type: 'choose', artifactId: 'verdict', noteId: topicId, option: 'agree' });
      }
      host.run('alice', { type: 'finishStructure' });
    } else if (options.plan === CANVAS_FIXTURE) {
      // Two people cards for a link to join, and one mark for undoMark to take back.
      host.run('mate', { type: 'postNote', artifactId: 'people', text: 'Ben' });
      host.run('waiting', { type: 'postNote', artifactId: 'people', text: 'Ada' });
      host.run('waiting', { type: 'draw', artifactId: 'sketch', mark: STROKE });
    } else {
      // A note for somebody else's dots to land on.
      host.run('mate', { type: 'postNote', artifactId: 'notes', text: 'mate idea' });
      // The sender's own card, for the edit/move/delete gestures to act on.
      host.run('waiting', { type: 'postNote', artifactId: 'notes', text: 'waiting idea' });
    }
    // A card on the side board, for the board edit/delete/mark gestures to act on.
    host.run('waiting', { type: 'postBoardNote', boardId: 'parking-lot', text: 'board idea' });
  } else {
    // Design happens before the session runs: an un-started seed carries one proposal, so
    // `acceptProposal`/`rejectProposal` have something real to act on.
    host.run('alice', SAMPLE.proposeString);
  }
  // Somebody for `admit` and `deny` to act on. Knocking is not a command, so it needs no
  // capability: the matrix is about what the *sender* may ask for.
  host.knock({ peer: 'knocker', name: 'Knocker' });
  return host;
}

/** A participant with no capabilities at all. */
function bystander(host: SessionHost): void {
  host.knock({ peer: 'plain', name: 'Plain' });
  host.run('alice', { type: 'admit', peer: 'plain', capabilities: [] });
}

/** A routed rating step with two authors: each rater's routed card is the other author's. */
function routedHost(): SessionHost {
  const host = new SessionHost({
    sessionId: 'routed',
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'alice',
    name: 'Alice',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'mate', name: 'Mate' });
  host.knock({ peer: 'waiting', name: 'Waiting', seat: 'ef'.repeat(32) });
  host.run('alice', { type: 'admit', peer: 'mate', capabilities: ['facilitate', 'contribute'] });
  host.run('alice', { type: 'admit', peer: 'waiting', capabilities: ['observe', 'contribute'] });
  host.run('alice', startOf(ROUTED_FIXTURE));
  agreeFrame(host);
  host.run('mate', { type: 'postNote', artifactId: 'ideas', text: 'mate idea' });
  host.run('waiting', { type: 'postNote', artifactId: 'ideas', text: 'waiting idea' });
  host.run('alice', { type: 'advanceStep' });
  return host;
}

function cardOf(host: SessionHost, owner: string): string {
  return (
    host.state.artifacts.find(
      (value) => value.owner === owner && value.artifactId === 'ideas' && value.stepId === 'rate',
    )?.noteId ?? ''
  );
}

describe('rate: a card is scored only by the rater it is routed to', () => {
  it('accepts the card routed to the rater', () => {
    const host = routedHost();
    const result = host.run('waiting', {
      type: 'rate',
      artifactId: 'scores',
      noteId: cardOf(host, 'mate'),
      score: 4,
    });
    expect(result.accepted).toBe(true);
  });

  it('refuses the rater their own card', () => {
    const host = routedHost();
    const result = host.run('waiting', {
      type: 'rate',
      artifactId: 'scores',
      noteId: cardOf(host, 'waiting'),
      score: 4,
    });
    expect(result.accepted).toBe(false);
  });
});

describe('permission matrix: every command needs its capability', () => {
  it('assigns a capability decision to every command type', () => {
    expect([...COMMAND_TYPES].sort()).toEqual(Object.keys(COMMAND_CAPABILITY).sort());
    expect(Object.keys(SAMPLE).sort()).toEqual([...COMMAND_TYPES].sort());
  });

  for (const type of COMMAND_TYPES) {
    const capability = COMMAND_CAPABILITY[type];

    if (capability !== null) {
      it(`${type}: refused from an admitted participant without ${capability}`, () => {
        const host = seeded();
        bystander(host);
        const result = host.run('plain', SAMPLE[type]);
        expect(result.accepted, `${type} must need ${capability}`).toBe(false);
        if (!result.accepted) expect(result.reason).toBe('missing-capability');
      });
    }

    // `rate` is accepted only for a card routed to the rater; its accepted path is in the
    // routed block below, where the seed gives it such a card. `makeListener` needs a Shift &
    // Share walk, so its accepted path is in `make-listener.test.ts`.
    if (type !== 'rate' && type !== 'makeListener' && type !== 'giveConsent')
      it(`${type}: permitted once the sender holds every capability the command needs`, () => {
        // The commands that shape the string only make sense before it starts.
        const design =
          type === 'start' ||
          type === 'proposeString' ||
          type === 'acceptProposal' ||
          type === 'rejectProposal';
        const host = seeded({
          started: design ? false : true,
          running: type === 'pauseTimer',
          ...(type === 'answerFrame' || type === 'setFrameRule' ? { frameOpen: true } : {}),
          cadence:
            type === 'startNextRun' || type === 'setAsker'
              ? { every: 'week', start: 'hand', asker: 'rotate' }
              : undefined,
          // A joinable commitment, an open-seat step or a gate needs its own one-step fixture.
          custom:
            type === 'joinCommitment' || type === 'markCommitment'
              ? commitmentFixture
              : type === 'takeSeat' || type === 'leaveSeat'
                ? openSeatsFixture
                : type === 'markDone' || type === 'closeGate'
                  ? gateFixture
                  : type === 'score'
                    ? scoreFixture
                    : type === 'setTopicOutcome' || type === 'setTopicTimeBox'
                      ? topicFixture
                      : type === 'confirmProposal'
                        ? proposalFixture
                        : type === 'recordDecisions'
                          ? decisionsFixture
                          : type === 'answerExpansion'
                            ? expansionFixture
                            : undefined,
          // The Phase 7 commands act on a held artifact and a list: run that structure.
          plan:
            type === 'spotlight'
              ? CHOSEN_FIXTURE
              : type === 'release' || type === 'flagEntry'
                ? HELD_FIXTURE
                : type === 'setPosition'
                  ? POSITION_FIXTURE
                  : type === 'link' || type === 'draw' || type === 'undoMark'
                    ? CANVAS_FIXTURE
                    : type === 'markNote'
                      ? STATUS_FIXTURE
                      : type === 'choose' || type === 'placeCard' || type === 'foldNote'
                        ? BALLOT_FIXTURE
                        : type === 'confirmProposal'
                          ? 'proposal-fixture'
                          : type === 'recordDecisions'
                            ? 'decisions-fixture'
                            : type === 'setCell'
                              ? GRID_FIXTURE
                              : undefined,
        });
        if (type === 'nextStructure' || type === 'changeNext') {
          // The command only makes sense with an open summary screen: finish the first entry.
          host.run('alice', { type: 'finishStructure' });
        }
        if (type === 'startNextRun') {
          // The next run starts from the string's closing summary: finish both entries.
          host.run('alice', { type: 'finishStructure' });
          host.run('alice', { type: 'nextStructure' });
          host.run('alice', { type: 'finishStructure' });
        }
        if (type === 'skipTimer') {
          // The fixture's solo step is deliberately not skippable; move to its pair step, which
          // is, so the matrix tests the permission rather than the step's timer policy.
          host.run('alice', { type: 'advanceStep' });
          host.run('alice', { type: 'startTimer' });
          host.run('alice', { type: 'pauseTimer' });
        }
        if (
          type === 'stopTurnRound' ||
          type === 'setTurnSeconds' ||
          type === 'endTurn' ||
          type === 'passTurn'
        ) {
          // The round commands need a running round; endTurn/passTurn need `waiting` to be
          // the current speaker (the third human in admission order).
          host.run('alice', { type: 'startTurnRound' });
          if (type === 'endTurn' || type === 'passTurn') {
            host.run('alice', { type: 'endTurn' });
            host.run('mate', { type: 'endTurn' });
          }
        }
        // `grant`/`revoke` need `host:grant` to send *and* the capability being handed out;
        // the others need exactly the one capability the command asks for; a null capability
        // (`markDone`) needs none.
        const handed = 'capabilities' in SAMPLE[type] ? (SAMPLE[type].capabilities ?? []) : [];
        const needed =
          capability === null
            ? []
            : [...new Set(capability === 'host:grant' ? [capability, ...handed] : [capability])];
        host.run('alice', { type: 'grant', peer: 'waiting', capabilities: needed });
        // A proposal's id is born from the seed's seq; the sample only knows its shape. The
        // note gestures name the sender's own card, whose id the seed just produced.
        const ownNoteId =
          host.state.artifacts.find(
            (value) => value.owner === 'waiting' && value.noteId !== undefined,
          )?.noteId ?? 'n1';
        const boardNoteId =
          host.state.artifacts.find(
            (value) => value.stepId === '@board' && value.owner === 'waiting' && value.noteId,
          )?.noteId ?? 'n1';
        if (type === 'leaveSeat') host.run('waiting', { type: 'takeSeat' });
        let sample: Command = SAMPLE[type];
        if (type === 'acceptProposal' || type === 'rejectProposal') {
          sample = { type, proposalId: host.state.proposals[0]?.id ?? 'prop-1' };
        } else if (type === 'answerExpansion') {
          sample = {
            type: 'answerExpansion',
            proposalId: host.state.proposals[0]?.id ?? 'prop-1',
            option: 'agree',
          };
        } else if (type === 'answerProcessChange') {
          host.run('alice', { type: 'proposeProcessChange', kind: 'extend', minutes: 5 });
          sample = {
            type: 'answerProcessChange',
            changeId: host.state.processChanges?.at(-1)?.id ?? 'proc-1',
            option: 'agree',
          };
        } else if (type === 'withdrawProcessChange') {
          host.run('waiting', {
            type: 'proposeProcessChange',
            kind: 'other',
            text: 'shorten the check-in',
          });
          sample = {
            type: 'withdrawProcessChange',
            changeId: host.state.processChanges?.at(-1)?.id ?? 'proc-1',
          };
        } else if (type === 'respondToRemoval') {
          host.run('alice', {
            type: 'proposeProcessChange',
            kind: 'remove-member',
            member: 'waiting',
            text: 'waiting keeps interrupting',
            repair: 'held',
            review: '1970-06-01',
          });
          sample = {
            type: 'respondToRemoval',
            changeId: host.state.processChanges?.at(-1)?.id ?? 'proc-1',
            text: 'I was heard',
          };
        } else if (type === 'editNote') {
          sample = { type: 'editNote', artifactId: 'notes', noteId: ownNoteId, text: 'edited' };
        } else if (type === 'colorNote') {
          sample = { type: 'colorNote', artifactId: 'notes', noteId: ownNoteId, ink: 2 };
        } else if (type === 'flagNote') {
          const otherNoteId =
            host.state.artifacts.find(
              (value) => value.owner === 'mate' && value.artifactId === 'notes' && value.noteId,
            )?.noteId ?? 'n1';
          sample = {
            type: 'flagNote',
            artifactId: 'notes',
            noteId: otherNoteId,
            need: 'respect',
          };
        } else if (type === 'confirmProposal') {
          host.run('waiting', { type: 'postNote', artifactId: 'proposals', text: 'A proposal' });
          sample = {
            type: 'confirmProposal',
            artifactId: 'proposals',
            noteId:
              host.state.artifacts.find(
                (value) => value.artifactId === 'proposals' && value.owner === 'waiting',
              )?.noteId ?? 'n1',
          };
        } else if (type === 'setTopicOutcome') {
          sample = {
            type: 'setTopicOutcome',
            artifactId: 'topics',
            noteId: ownNoteId,
            outcome: 'report',
          };
        } else if (type === 'setTopicTimeBox') {
          sample = {
            type: 'setTopicTimeBox',
            artifactId: 'topics',
            noteId: ownNoteId,
            minutes: 10,
          };
        } else if (type === 'moveNote') {
          sample = { type: 'moveNote', artifactId: 'notes', noteId: ownNoteId, x: 0.5, y: 0.5 };
        } else if (type === 'link') {
          const people = host.state.artifacts
            .filter((value) => value.artifactId === 'people' && value.noteId !== undefined)
            .map((value) => value.noteId ?? '');
          sample = {
            type: 'link',
            artifactId: 'links',
            from: people[0] ?? 'n1',
            to: people[1] ?? 'n2',
            relation: 'knows',
          };
        } else if (type === 'deleteNote') {
          sample = { type: 'deleteNote', artifactId: 'notes', noteId: ownNoteId };
        } else if (type === 'foldNote') {
          const otherNoteId =
            host.state.artifacts.find(
              (value) => value.owner === 'mate' && value.artifactId === 'notes' && value.noteId,
            )?.noteId ?? 'n1';
          sample = { type: 'foldNote', artifactId: 'notes', noteId: ownNoteId, into: otherNoteId };
        } else if (type === 'markNote') {
          sample = {
            type: 'markNote',
            artifactId: 'circles',
            noteId: ownNoteId,
            status: 'circled',
          };
        } else if (type === 'editBoardNote') {
          sample = {
            type: 'editBoardNote',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            text: 'edited board note',
          };
        } else if (type === 'deleteBoardNote') {
          sample = { type: 'deleteBoardNote', boardId: 'parking-lot', noteId: boardNoteId };
        } else if (type === 'markBoardNote') {
          sample = {
            type: 'markBoardNote',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            status: 'addressed',
          };
        } else if (type === 'setBoardReview') {
          sample = {
            type: 'setBoardReview',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            review: '2026-12-22',
          };
        } else if (type === 'setBoardFollowUp') {
          // Only a kept entry carries a follow-up (ADR 0079 §2).
          host.run('waiting', {
            type: 'keepBoardNote',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            keep: true,
          });
          sample = {
            type: 'setBoardFollowUp',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            followUp: 'Dee',
          };
        } else if (type === 'moveBoardNote') {
          sample = {
            type: 'moveBoardNote',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            zone: 'driver',
          };
        } else if (type === 'keepBoardNote') {
          sample = {
            type: 'keepBoardNote',
            boardId: 'parking-lot',
            noteId: boardNoteId,
            keep: true,
          };
        } else if (type === 'score') {
          const targetNoteId =
            host.state.artifacts.find(
              (value) => value.artifactId === 'notes' && value.noteId !== undefined,
            )?.noteId ?? 'n1';
          sample = {
            type: 'score',
            artifactId: 'grades',
            noteId: targetNoteId,
            criterion: 'impact',
            value: 3,
          };
        } else if (type === 'choose' || type === 'placeCard') {
          // Both name a live card of the board: use the one the seed just posted.
          const targetNoteId =
            host.state.artifacts.find(
              (value) => value.artifactId === 'notes' && value.noteId !== undefined,
            )?.noteId ?? 'n1';
          sample =
            type === 'choose'
              ? { type: 'choose', artifactId: 'pick', noteId: targetNoteId, option: 'agree' }
              : {
                  type: 'placeCard',
                  artifactId: 'places',
                  noteId: targetNoteId,
                  values: { x: 0.5 },
                };
        }
        // Wise Crowds: a facilitator names the spotlight, so the matrix sends it as `mate`.
        const result = host.run(type === 'spotlight' ? 'mate' : 'waiting', sample);
        expect(
          result.accepted,
          `${type} with ${needed.join('+')}: ${'reason' in result ? result.reason : 'accepted'}`,
        ).toBe(true);
      });
  }
});

describe('delegation rules', () => {
  it('a delegate cannot grant what it does not hold', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: ['host:grant'] });
    const result = host.run('mate', {
      type: 'grant',
      peer: 'waiting',
      capabilities: ['host:settings'],
    });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('cannot-grant-unheld');
  });

  it('a delegate cannot revoke what it does not hold', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: ['host:grant'] });
    const result = host.run('mate', {
      type: 'revoke',
      peer: 'waiting',
      capabilities: ['host:settings'],
    });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('cannot-grant-unheld');
  });

  it('a delegate holding host:grant and host:settings cannot touch the room host', () => {
    const host = seeded();
    host.run('alice', {
      type: 'grant',
      peer: 'mate',
      capabilities: ['host:grant', 'host:settings'],
    });
    const grant = host.run('mate', {
      type: 'grant',
      peer: 'alice',
      capabilities: ['observe'],
    });
    expect(grant.accepted).toBe(false);
    if (!grant.accepted) expect(grant.reason).toBe('cannot-target-host');

    const revoke = host.run('mate', {
      type: 'revoke',
      peer: 'alice',
      capabilities: ['facilitate'],
    });
    expect(revoke.accepted).toBe(false);
    if (!revoke.accepted) expect(revoke.reason).toBe('cannot-target-host');

    // The room host itself may take the delegate's scope away.
    const byHost = host.run('alice', {
      type: 'revoke',
      peer: 'mate',
      capabilities: ['host:settings'],
    });
    expect(byHost.accepted).toBe(true);
    expect(host.state.roster.find((member) => member.peer === 'mate')?.capabilities).not.toContain(
      'host:settings',
    );
  });

  it('nobody can change their own scope, however capable they are', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: ['host:grant'] });
    for (const peer of ['alice', 'mate']) {
      const result = host.run(peer, { type: 'grant', peer, capabilities: ['facilitate'] });
      expect(result.accepted, `${peer} self-grant`).toBe(false);
      if (!result.accepted) expect(result.reason).toBe('cannot-change-own-scope');
      const revoke = host.run(peer, { type: 'revoke', peer, capabilities: ['facilitate'] });
      expect(revoke.accepted, `${peer} self-revoke`).toBe(false);
      if (!revoke.accepted) expect(revoke.reason).toBe('cannot-change-own-scope');
    }
  });

  it('a delegate cannot kick the host, even holding host:kick', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: ['host:kick'] });
    const result = host.run('mate', { type: 'kick', peer: 'alice' });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('cannot-target-host');
    expect(host.state.roster.some((member) => member.peer === 'alice')).toBe(true);
  });

  it('the host can delegate every host capability, and each one works when used', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: [...CAPABILITIES] });
    const delegated = host.state.roster.find((member) => member.peer === 'mate');
    expect([...(delegated?.capabilities ?? [])].sort()).toEqual([...CAPABILITIES].sort());
    host.knock({ peer: 'agent', name: 'Agent', agent: true });
    expect(host.run('mate', { type: 'admit', peer: 'agent' }).accepted).toBe(true);
    expect(host.state.roster.find((member) => member.peer === 'agent')?.agent).toBe(true);
    expect(host.run('mate', { type: 'advanceStep' }).accepted).toBe(true);
    expect(
      host.run('mate', { type: 'settings', settings: { structureId: ONE_TWO_FOUR_ALL } }).accepted,
    ).toBe(true);
    expect(host.run('mate', { type: 'kick', peer: 'agent' }).accepted).toBe(true);
  });

  it('an agent without facilitate cannot advance the session', () => {
    const host = seeded();
    host.knock({ peer: 'agent', name: 'Agent', agent: true });
    // An agent admitted with a host capability, but not `facilitate`.
    expect(
      host.run('alice', { type: 'admit', peer: 'agent', capabilities: ['host:admit'] }).accepted,
    ).toBe(true);
    const result = host.run('agent', { type: 'advanceStep' });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('missing-capability');
  });

  it('an agent admitted with host duties still cannot kick the host', () => {
    const host = seeded();
    host.knock({ peer: 'agent', name: 'Agent', agent: true });
    expect(
      host.run('alice', { type: 'admit', peer: 'agent', capabilities: ['host:kick'] }).accepted,
    ).toBe(true);
    const result = host.run('agent', { type: 'kick', peer: 'alice' });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('cannot-target-host');
  });

  it('revoking a delegated host capability stops it working immediately', () => {
    const host = seeded();
    host.run('alice', { type: 'grant', peer: 'mate', capabilities: ['host:admit'] });
    host.knock({ peer: 'later', name: 'Later' });
    host.run('mate', { type: 'admit', peer: 'later' });
    host.run('alice', { type: 'revoke', peer: 'mate', capabilities: ['host:admit'] });
    host.knock({ peer: 'latest', name: 'Latest' });
    const result = host.run('mate', { type: 'admit', peer: 'latest' });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('missing-capability');
  });

  it('a kicked peer cannot come back by knocking again', () => {
    const host = seeded();
    host.run('alice', { type: 'kick', peer: 'waiting' });
    host.knock({ peer: 'waiting', name: 'Waiting', seat: 'ef'.repeat(32) });
    // The knocked-upon peer is not in the lobby (the pre-seeded knocker is).
    expect(host.state.lobby.map((knock) => knock.peer)).toEqual(['knocker']);
    const result = host.run('alice', { type: 'admit', peer: 'waiting' });
    expect(result.accepted).toBe(false);
    if (!result.accepted) expect(result.reason).toBe('unknown-peer');
  });
});
