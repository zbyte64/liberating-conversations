/**
 * Flow-engine commands, as peers send them (the `payload` of a `flow-command` body).
 *
 * One Zod object per command type, discriminated on `type`; the engine's `Command` union is
 * derived from {@link commandSchema}, so the wire boundary and the engine share one shape.
 * Field validation here is structural (types, required fields, closed enums); the engine
 * still decides what a command means against the session state and names those refusals
 * (`invalid`, `missing-capability`, `unknown-artifact`, …).
 *
 * A structure plan (`StructurePlan` in the engine) is carried with the real plan schema, so
 * every transport validates plans in `start`, `proposeString`, `changeNext` and
 * `proposeProcessChange` at the boundary.
 */
import { z } from 'zod';

import { structurePlanSchema } from './plan.js';
import { charterSchema } from './charter.js';
import { roomRuleSchema } from './room-rules.js';
import { starterCardSchema } from './starter-cards.js';
import { DID_KEY_PATTERN, IDENTITY_SIGNATURE_PATTERN } from './identity.js';
import { tempoSchema, topicOutcomeSchema, zoneSchema } from './structure-schema.js';

/** Why a need flag is raised (ADR 0064 §2): what the flagger needs, not what the author is. */
export const FLAG_NEEDS = ['safety', 'respect', 'on-topic', 'privacy'] as const;
export const flagNeedSchema = z.enum(FLAG_NEEDS).meta({ id: 'FlagNeed' });
export type FlagNeed = z.infer<typeof flagNeedSchema>;

/** The four one-tap answers on a prompt card (ADR 0056). */
const promptAnswerSchema = z
  .enum(['agree', 'unsure', 'disagree', 'heart'])
  .meta({ id: 'PromptAnswer' });

/** A score value: a whole number or a RAG word, checked against the artifact's scale by the engine. */
const scoreValueSchema = z
  .union([z.number(), z.enum(['red', 'amber', 'green'])])
  .meta({ id: 'ScoreValue' });

/** The kinds of process change a room may propose by consent (ADR 0054, ADR 0058, ADR 0064, ADR 0065). */
const processChangeKindSchema = z
  .enum([
    'extend',
    'skip',
    'repeat',
    'next-structure',
    'other',
    'frame-rule',
    'replies-off',
    'return-note',
    'remove-member',
    'renew-removal',
    'lift-removal',
    'rebind-seat',
  ])
  .meta({ id: 'ProcessChangeKind' });

/** Whether a Restorative Circle was offered before a removal proposal (ADR 0065). */
const removalRepairSchema = z
  .enum(['declined', 'held', 'not-offered'])
  .meta({ id: 'RemovalRepair' });

/** A human's answer to a process change: agree, not yet or object. */
const processChangeOptionSchema = z
  .enum(['agree', 'not-yet', 'object'])
  .meta({ id: 'ProcessChangeOption' });

/** A human's answer to the frame: agree, not yet or object. */
const frameOptionSchema = z.enum(['agree', 'not-yet', 'object']).meta({ id: 'FrameOption' });

/** The outcome of a side-board note mark (ADR 0035 §5, ADR 0051). */
const boardNoteStatusSchema = z.enum(['addressed', 'retired']).meta({ id: 'BoardNoteStatus' });

/** The outcome of a commitment mark (ADR 0046). */
const commitmentStatusSchema = z.enum(['done', 'dropped']).meta({ id: 'CommitmentStatus' });

// ------------------------------------------------------------ shape helpers

/** One string-level side board (ADR 0035 §5): a label, optional prompt, ledger flag and zones. */
export const boardPlanSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    prompt: z.string().optional(),
    keep: z.boolean().optional(),
    zones: z.array(zoneSchema).readonly().optional(),
  })
  .meta({ id: 'BoardPlan' });

const cadenceSchema = z
  .object({
    every: z.enum(['day', 'week', 'fortnight', 'month']),
    start: z.enum(['hand', 'auto']),
    asker: z.literal('rotate').optional(),
  })
  .meta({ id: 'Cadence' });

const carryOverSchema = z
  .object({
    fromArtifact: z.string(),
    toArtifact: z.string(),
    scope: z.enum(['own', 'group']),
  })
  .meta({ id: 'CarryOver' });

const stringEntrySchema = z
  .object({
    structureId: z.string(),
    invitation: z.string().optional(),
    prompt: z.string().optional(),
    timeBoxMinutes: z.number().optional(),
    tempo: z.record(z.string(), tempoSchema).optional(),
    run: z.enum(['full', 'next-step']),
    carryOver: z.array(carryOverSchema).readonly(),
    /** Note cards the entry opens with (ADR 0071 §3), posted by the state host. */
    starterCards: z.array(starterCardSchema).max(30).readonly().optional(),
  })
  .meta({ id: 'StringEntry' });

const lsStringPlanSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    summary: z.string(),
    invitation: z.string(),
    steps: z.array(stringEntrySchema).readonly(),
    structures: z.array(structurePlanSchema).readonly(),
    cadence: cadenceSchema.optional(),
    boards: z.array(boardPlanSchema).readonly().optional(),
  })
  .meta({ id: 'LsStringPlan' });

const ledgerPersonSchema = z
  .object({ name: z.string(), peer: z.string().optional() })
  .meta({ id: 'LedgerPerson' });

const ledgerEntrySchema = z
  .object({
    text: z.string(),
    by: ledgerPersonSchema,
    at: z.number(),
    status: z.enum(['addressed', 'retired']).optional(),
    statusBy: ledgerPersonSchema.optional(),
    review: z.string().optional(),
    reviewBy: ledgerPersonSchema.optional(),
    zone: z.string().optional(),
    rule: z.literal('lazy-consent').optional(),
    /** A consented room rule carried as an entry (ADR 0063). */
    roomRule: roomRuleSchema.optional(),
    /** A consented charter field carried as an entry (ADR 0071). */
    charter: charterSchema.optional(),
    provenance: z.enum(['agreed by an agent assembly', 'agreed by people']).optional(),
  })
  .meta({ id: 'LedgerEntry' });

const ledgerBoardSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    prompt: z.string().optional(),
    zones: z.array(zoneSchema).optional(),
    entries: z.array(ledgerEntrySchema).readonly(),
  })
  .meta({ id: 'LedgerBoard' });

const ledgerCommitmentSchema = z
  .object({
    text: z.string(),
    by: ledgerPersonSchema,
    due: z.string().optional(),
    helpers: z.array(z.string()).readonly(),
    at: z.number(),
    provenance: z.enum(['agreed by an agent assembly', 'agreed by people']).optional(),
  })
  .meta({ id: 'LedgerCommitment' });

const ledgerRemovalSchema = z
  .object({
    name: z.string(),
    seat: z.string().optional(),
    key: z.string().optional(),
    review: z.string(),
  })
  .meta({ id: 'LedgerRemoval' });

const ledgerSchema = z
  .object({
    format: z.literal('libcon.ledger'),
    version: z.literal('0.1'),
    roomId: z.string(),
    title: z.string().optional(),
    assembly: z.literal('agents').optional(),
    exportedAt: z.number(),
    boards: z.array(ledgerBoardSchema).readonly(),
    commitments: z.array(ledgerCommitmentSchema).readonly(),
    removals: z.array(ledgerRemovalSchema).readonly().optional(),
  })
  .meta({ id: 'Ledger' });

const stepRefSchema = z
  .object({
    stringIndex: z.number(),
    structureId: z.string(),
    stepIndex: z.number(),
    round: z.number(),
  })
  .meta({ id: 'StepRef' });

const sessionSettingsSchema = z
  .object({
    structureId: z.string().optional(),
    disableLocalSaving: z.boolean().optional(),
    /** Present only to be refused (ADR 0073 §1): the room kind is fixed at creation. */
    assembly: z.literal('agents').optional(),
  })
  .meta({ id: 'SessionSettings' });

const noteOriginSchema = z
  .object({
    noteId: z.string(),
    owner: z.string(),
    artifactId: z.string(),
    stepId: z.string(),
  })
  .meta({ id: 'NoteOrigin' });

const clusterSchema = z
  .object({
    label: z.string(),
    members: z.array(z.object({ owner: z.string(), artifactId: z.string() })).readonly(),
  })
  .meta({ id: 'Cluster' });

const readBackSchema = z
  .object({ stepId: z.string(), artifactId: z.string() })
  .meta({ id: 'GuestReadBack' });

const retiresSchema = z
  .array(z.object({ boardId: z.string().optional(), noteId: z.string() }))
  .max(20)
  .readonly()
  .meta({ id: 'RetiresList' });

/**
 * Where a card's claim comes from (ADR 0074 §1): an https link, a short plain-text citation, or
 * both. The state host checks the scheme, credentials and lengths; the shape is loose here so a
 * refusal names the rule instead of failing the parse.
 */
const cardSourceSchema = z
  .object({ url: z.string().optional(), cite: z.string().optional() })
  .meta({ id: 'CardSource' });

/**
 * Command field schemas shared by the command objects below and by the MCP bridge tools
 * that map onto them. Keep the names the commands use so a tool can reuse a field verbatim.
 */
export const commandFields = {
  artifactId: z.string(),
  boardId: z.string(),
  noteId: z.string(),
  stepId: z.string(),
  nodeId: z.string(),
  proposalId: z.string(),
  changeId: z.string(),
  peer: z.string(),
  owner: z.string(),
  forOwner: z.string(),
  forId: z.string(),
  noteFor: z.string(),
  target: z.string(),
  axis: z.string(),
  row: z.string(),
  column: z.string(),
  relation: z.string(),
  from: z.string(),
  to: z.string(),
  mark: z.string(),
  name: z.string(),
  seat: z.string(),
  didKey: z.string().regex(DID_KEY_PATTERN),
  identitySig: z.string().regex(IDENTITY_SIGNATURE_PATTERN),
  text: z.string(),
  /** The text of an entry (`flagEntry`) or a list replaced one (`postNote.entry`). */
  entry: z.string(),
  zone: z.string(),
  slot: z.string(),
  attachedTo: z.string(),
  replyTo: z.string(),
  due: z.string(),
  review: z.string(),
  driver: z.string(),
  /** Who follows a proposal or decision up: a name, or `none yet` (ADR 0079). */
  followUp: z.string(),
  rule: z.enum(['lazy-consent']),
  roomRule: roomRuleSchema,
  charter: charterSchema,
  option: z.string(),
  structureId: z.string(),
  relayFor: z.string(),
  proposals: z.string(),
  list: z.array(z.string()).readonly(),
  tags: z.array(z.string()).readonly(),
  consultants: z.array(z.string()).readonly(),
  capabilities: z.array(z.string()),
  retires: retiresSchema,
  source: cardSourceSchema,
  ink: z.number().int().min(0).max(5),
  minutes: z.number(),
  seconds: z.number(),
  byMs: z.number(),
  version: z.number().int().positive(),
  allocation: z.number(),
  rateScore: z.number().int().min(1).max(5),
  round: z.number(),
  x: z.number(),
  y: z.number(),
  scoreValue: scoreValueSchema,
  cellValue: z.union([z.boolean(), z.number(), z.string(), z.null()]),
  placementValues: z.record(z.string(), z.number()),
  done: z.boolean(),
  noPass: z.boolean(),
  join: z.boolean(),
  keep: z.boolean(),
  remove: z.boolean(),
  reachKind: z.enum(['nudge', 'digest']),
  side: z.enum(['yes', 'no']),
  boardNoteStatus: boardNoteStatusSchema,
  commitmentStatus: commitmentStatusSchema,
  topicOutcome: topicOutcomeSchema,
  promptAnswer: promptAnswerSchema,
  flagNeed: flagNeedSchema,
  processChangeKind: processChangeKindSchema,
  processChangeOption: processChangeOptionSchema,
  removalRepair: removalRepairSchema,
  member: z.string(),
  frameOption: frameOptionSchema,
  expansionOption: z.enum(['agree', 'not-yet', 'object']),
  scope: z.string().max(600),
  sessionSettings: sessionSettingsSchema,
  stepRef: stepRefSchema,
  readBack: readBackSchema,
  noteOrigin: noteOriginSchema,
  cluster: clusterSchema,
} as const;

const f = commandFields;

// ------------------------------------------------------------ admission & settings

const inviteMemberCommandSchema = z.object({
  type: z.literal('inviteMember'),
  name: f.name,
  seat: f.seat,
});

const inviteGuestCommandSchema = z.object({
  type: z.literal('inviteGuest'),
  name: f.name,
  seat: f.seat,
  stepId: f.stepId,
  artifactId: f.artifactId,
  readBack: f.readBack.optional(),
});

const bindKeyCommandSchema = z.object({
  type: z.literal('bindKey'),
  /** The group key (did:key) to bind to this member's seat (ADR 0069 §2). */
  key: f.didKey,
  /** Signature by `key` over the host's challenge (nonce ‖ roomId ‖ peerId). */
  sig: f.identitySig,
  /** When moving off an existing key, the old key and its signature over the same challenge. */
  oldKey: f.didKey.optional(),
  oldSig: f.identitySig.optional(),
});

const giveConsentCommandSchema = z.object({
  type: z.literal('giveConsent'),
  relayFor: f.relayFor.optional(),
});

const admitCommandSchema = z.object({
  type: z.literal('admit'),
  peer: f.peer,
  capabilities: f.capabilities.readonly().optional(),
});

const denyCommandSchema = z.object({ type: z.literal('deny'), peer: f.peer });

const rotateKnockLinkCommandSchema = z.object({ type: z.literal('rotateKnockLink') });

const grantCommandSchema = z.object({
  type: z.literal('grant'),
  peer: f.peer,
  capabilities: f.capabilities.readonly(),
});

const revokeCommandSchema = z.object({
  type: z.literal('revoke'),
  peer: f.peer,
  capabilities: f.capabilities.readonly(),
});

const kickCommandSchema = z.object({ type: z.literal('kick'), peer: f.peer });

const settingsCommandSchema = z.object({
  type: z.literal('settings'),
  settings: f.sessionSettings,
});

// ------------------------------------------------------------ session flow

const startCommandSchema = z.object({
  type: z.literal('start'),
  structureId: f.structureId.optional(),
  string: lsStringPlanSchema.optional(),
  ledger: ledgerSchema.optional(),
});

const advanceStepCommandSchema = z.object({
  type: z.literal('advanceStep'),
  from: f.stepRef.optional(),
});

const markDoneCommandSchema = z.object({
  type: z.literal('markDone'),
  done: f.done,
  stepId: f.stepId.optional(),
  relayFor: f.relayFor.optional(),
});

const closeGateCommandSchema = z.object({
  type: z.literal('closeGate'),
  stepId: f.stepId.optional(),
  nodeId: f.nodeId.optional(),
});

const recordReachCommandSchema = z.object({
  type: z.literal('recordReach'),
  peer: f.peer,
  kind: f.reachKind,
});

const finishStructureCommandSchema = z.object({ type: z.literal('finishStructure') });

const startNextRunCommandSchema = z.object({ type: z.literal('startNextRun') });

const setAskerCommandSchema = z.object({ type: z.literal('setAsker'), peer: f.peer });

const startTurnRoundCommandSchema = z.object({
  type: z.literal('startTurnRound'),
  seconds: f.seconds.nullable().optional(),
  noPass: f.noPass.optional(),
});

const endTurnCommandSchema = z.object({ type: z.literal('endTurn') });
const passTurnCommandSchema = z.object({ type: z.literal('passTurn') });
const stopTurnRoundCommandSchema = z.object({ type: z.literal('stopTurnRound') });

const setTurnSecondsCommandSchema = z.object({
  type: z.literal('setTurnSeconds'),
  seconds: f.seconds.nullable(),
});

const nextStructureCommandSchema = z.object({ type: z.literal('nextStructure') });

const changeNextCommandSchema = z.object({
  type: z.literal('changeNext'),
  entry: stringEntrySchema,
  structure: structurePlanSchema.optional(),
  following: z.array(carryOverSchema).readonly().optional(),
});

// ------------------------------------------------------------ timers

const startTimerCommandSchema = z.object({ type: z.literal('startTimer') });
const pauseTimerCommandSchema = z.object({ type: z.literal('pauseTimer') });
const resumeTimerCommandSchema = z.object({ type: z.literal('resumeTimer') });

const extendTimerCommandSchema = z.object({
  type: z.literal('extendTimer'),
  byMs: f.byMs,
});

const skipTimerCommandSchema = z.object({ type: z.literal('skipTimer') });

// ------------------------------------------------------------ contributions

const rateCommandSchema = z.object({
  type: z.literal('rate'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  score: f.rateScore,
});

const scoreCommandSchema = z.object({
  type: z.literal('score'),
  artifactId: f.artifactId,
  noteId: f.noteId.optional(),
  criterion: f.text.optional(),
  question: f.text.optional(),
  value: f.scoreValue,
  relayFor: f.relayFor.optional(),
});

const voteCommandSchema = z.object({
  type: z.literal('vote'),
  artifactId: f.artifactId,
  forOwner: f.forOwner,
  forId: f.forId,
  noteFor: f.noteFor.optional(),
  side: f.side,
  allocation: f.allocation.optional(),
  remove: f.remove.optional(),
  relayFor: f.relayFor.optional(),
});

const chooseCommandSchema = z.object({
  type: z.literal('choose'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  option: f.option.nullable(),
  reason: f.text.optional(),
  relayFor: f.relayFor.optional(),
});

const setCellCommandSchema = z.object({
  type: z.literal('setCell'),
  artifactId: f.artifactId,
  row: f.row,
  column: f.column,
  value: f.cellValue,
  relayFor: f.relayFor.optional(),
});

const placeCardCommandSchema = z.object({
  type: z.literal('placeCard'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  values: f.placementValues.nullable(),
  relayFor: f.relayFor.optional(),
});

// ------------------------------------------------------------ notes

const flagNoteCommandSchema = z.object({
  type: z.literal('flagNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  need: f.flagNeed.nullable(),
  relayFor: f.relayFor.optional(),
});

const postNoteCommandSchema = z.object({
  type: z.literal('postNote'),
  artifactId: f.artifactId,
  text: f.text.optional(),
  attachedTo: f.attachedTo.optional(),
  replyTo: f.replyTo.optional(),
  ink: f.ink.optional(),
  due: f.due.optional(),
  review: f.review.optional(),
  driver: f.driver.optional(),
  followUp: f.followUp.optional(),
  rule: f.rule.optional(),
  roomRule: f.roomRule.optional(),
  charter: f.charter.optional(),
  retires: f.retires.optional(),
  source: f.source.optional(),
  slot: f.slot.optional(),
  zone: f.zone.optional(),
  artifact: f.artifactId.optional(),
  list: f.list.optional(),
  entry: f.entry.optional(),
  forOwner: f.forOwner.optional(),
  relayFor: f.relayFor.optional(),
  broughtFrom: f.noteOrigin.optional(),
});

const editNoteCommandSchema = z.object({
  type: z.literal('editNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  text: f.text,
  attachedTo: f.attachedTo.optional(),
  review: f.review.nullable().optional(),
  driver: f.driver.nullable().optional(),
  followUp: f.followUp.nullable().optional(),
  rule: f.rule.nullable().optional(),
  roomRule: f.roomRule.nullable().optional(),
  charter: f.charter.nullable().optional(),
  retires: f.retires.optional(),
  source: f.source.nullable().optional(),
  relayFor: f.relayFor.optional(),
});

const colorNoteCommandSchema = z.object({
  type: z.literal('colorNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  ink: f.ink.nullable(),
});

const setTopicOutcomeCommandSchema = z.object({
  type: z.literal('setTopicOutcome'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  outcome: f.topicOutcome.nullable(),
});

const setTopicTimeBoxCommandSchema = z.object({
  type: z.literal('setTopicTimeBox'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  minutes: f.minutes.nullable(),
});

const answerExpansionCommandSchema = z.object({
  type: z.literal('answerExpansion'),
  proposalId: f.proposalId,
  option: f.expansionOption.nullable(),
  relayFor: f.relayFor.optional(),
});

const answerPromptCommandSchema = z.object({
  type: z.literal('answerPrompt'),
  target: f.target,
  answer: f.promptAnswer.nullable(),
  relayFor: f.relayFor.optional(),
});

// ------------------------------------------------------------ the frame (ADR 0058)

const answerFrameCommandSchema = z.object({
  type: z.literal('answerFrame'),
  option: f.frameOption.nullable(),
  relayFor: f.relayFor.optional(),
});

const setFrameRuleCommandSchema = z.object({
  type: z.literal('setFrameRule'),
  rule: f.rule.nullable().optional(),
  text: f.text.optional(),
  scope: f.scope.optional(),
});

// ------------------------------------------------------------ process changes

const proposeProcessChangeCommandSchema = z.object({
  type: z.literal('proposeProcessChange'),
  kind: f.processChangeKind,
  minutes: f.minutes.optional(),
  text: f.text.optional(),
  /** `frame-rule`: `lazy-consent` adds/widens a clause; null or omitted drops it. */
  rule: f.rule.nullable().optional(),
  scope: f.scope.optional(),
  entry: stringEntrySchema.optional(),
  structure: structurePlanSchema.optional(),
  following: z.array(carryOverSchema).readonly().optional(),
  /** `return-note` (ADR 0064 §4): the withheld card the room is asked to return. */
  noteId: f.noteId.optional(),
  /** Removal kinds (ADR 0065): the human member concerned, repair account and review date. */
  member: f.member.optional(),
  repair: f.removalRepair.optional(),
  review: f.review.optional(),
  /** `rebind-seat` (ADR 0069 §4): the new group key for the member concerned. */
  key: f.didKey.optional(),
  relayFor: f.relayFor.optional(),
});

const respondToRemovalCommandSchema = z.object({
  type: z.literal('respondToRemoval'),
  changeId: f.changeId,
  text: f.text,
});

const answerProcessChangeCommandSchema = z.object({
  type: z.literal('answerProcessChange'),
  changeId: f.changeId,
  option: f.processChangeOption.nullable(),
  relayFor: f.relayFor.optional(),
});

const withdrawProcessChangeCommandSchema = z.object({
  type: z.literal('withdrawProcessChange'),
  changeId: f.changeId,
});

// ------------------------------------------------------------ seating

const joinCommitmentCommandSchema = z.object({
  type: z.literal('joinCommitment'),
  artifactId: f.artifactId,
  owner: f.owner,
  join: f.join,
  part: f.text.optional(),
  stepId: f.stepId.optional(),
  relayFor: f.relayFor.optional(),
});

const takeSeatCommandSchema = z.object({ type: z.literal('takeSeat') });

const leaveSeatCommandSchema = z.object({
  type: z.literal('leaveSeat'),
  peer: f.peer.optional(),
});

// ------------------------------------------------------------ side boards

const postBoardNoteCommandSchema = z.object({
  type: z.literal('postBoardNote'),
  boardId: f.boardId,
  text: f.text,
  review: f.review.optional(),
  rule: f.rule.optional(),
  /** Accepted at the wire boundary only to be refused by the engine (ADR 0063 §2). */
  roomRule: f.roomRule.optional(),
  /** Accepted at the wire boundary only to be refused by the engine (ADR 0071 §1). */
  charter: f.charter.optional(),
});

const editBoardNoteCommandSchema = z.object({
  type: z.literal('editBoardNote'),
  boardId: f.boardId,
  noteId: f.noteId,
  text: f.text,
});

const deleteBoardNoteCommandSchema = z.object({
  type: z.literal('deleteBoardNote'),
  boardId: f.boardId,
  noteId: f.noteId,
});

const markBoardNoteCommandSchema = z.object({
  type: z.literal('markBoardNote'),
  boardId: f.boardId,
  noteId: f.noteId,
  status: f.boardNoteStatus.nullable(),
  relayFor: f.relayFor.optional(),
});

const setBoardReviewCommandSchema = z.object({
  type: z.literal('setBoardReview'),
  boardId: f.boardId,
  noteId: f.noteId,
  review: f.review.nullable(),
  relayFor: f.relayFor.optional(),
});

/** The author folds their own card into another card of the same artifact (ADR 0080). */
const foldNoteCommandSchema = z.object({
  type: z.literal('foldNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  into: f.noteId,
  relayFor: f.relayFor.optional(),
});

/** Set or change who follows a board entry up (ADR 0079 §2); `null` clears it. */
const setBoardFollowUpCommandSchema = z.object({
  type: z.literal('setBoardFollowUp'),
  boardId: f.boardId,
  noteId: f.noteId,
  followUp: f.followUp.nullable(),
  relayFor: f.relayFor.optional(),
});

const moveBoardNoteCommandSchema = z.object({
  type: z.literal('moveBoardNote'),
  boardId: f.boardId,
  noteId: f.noteId,
  zone: f.zone.nullable(),
});

const confirmProposalCommandSchema = z.object({
  type: z.literal('confirmProposal'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  version: f.version.optional(),
  relayFor: f.relayFor.optional(),
});

const recordDecisionsCommandSchema = z.object({
  type: z.literal('recordDecisions'),
  proposals: f.proposals,
  boardId: f.boardId.optional(),
});

const keepBoardNoteCommandSchema = z.object({
  type: z.literal('keepBoardNote'),
  boardId: f.boardId,
  noteId: f.noteId,
  keep: f.keep,
});

const markCommitmentCommandSchema = z.object({
  type: z.literal('markCommitment'),
  stepId: f.stepId,
  artifactId: f.artifactId,
  status: f.commitmentStatus.nullable(),
});

// ------------------------------------------------------------ canvas & notes

const linkCommandSchema = z.object({
  type: z.literal('link'),
  artifactId: f.artifactId,
  from: f.from,
  to: f.to,
  relation: f.relation,
});

const drawCommandSchema = z.object({
  type: z.literal('draw'),
  artifactId: f.artifactId,
  mark: f.mark,
});

const undoMarkCommandSchema = z.object({
  type: z.literal('undoMark'),
  artifactId: f.artifactId,
});

const moveNoteCommandSchema = z.object({
  type: z.literal('moveNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  x: f.x.optional(),
  y: f.y.optional(),
  zone: f.zone.optional(),
});

const setPositionCommandSchema = z.object({
  type: z.literal('setPosition'),
  artifactId: f.artifactId,
  axis: f.axis,
  value: z.number(),
});

const deleteNoteCommandSchema = z.object({
  type: z.literal('deleteNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
});

const makeListenerCommandSchema = z.object({
  type: z.literal('makeListener'),
  artifactId: f.artifactId,
  noteId: f.noteId,
});

const markNoteCommandSchema = z.object({
  type: z.literal('markNote'),
  artifactId: f.artifactId,
  noteId: f.noteId,
  status: f.option.nullable(),
  reason: f.text.optional(),
});

const spotlightCommandSchema = z.object({
  type: z.literal('spotlight'),
  round: f.round,
  client: f.peer.nullable().optional(),
  consultants: f.consultants.optional(),
});

// ------------------------------------------------------------ organizing & design

const clusterCommandSchema = z.object({
  type: z.literal('cluster'),
  artifactId: f.artifactId,
  stepId: f.stepId.optional(),
  clusters: z.array(f.cluster).readonly(),
});

const tagCommandSchema = z.object({
  type: z.literal('tag'),
  artifactId: f.artifactId,
  owner: f.owner,
  stepId: f.stepId.optional(),
  tags: f.tags,
});

const releaseCommandSchema = z.object({
  type: z.literal('release'),
  artifactId: f.artifactId,
  stepId: f.stepId.optional(),
});

const flagEntryCommandSchema = z.object({
  type: z.literal('flagEntry'),
  artifactId: f.artifactId,
  entry: f.entry,
  tags: f.tags,
});

const proposeStringCommandSchema = z.object({
  type: z.literal('proposeString'),
  string: lsStringPlanSchema,
});

const acceptProposalCommandSchema = z.object({
  type: z.literal('acceptProposal'),
  proposalId: f.proposalId,
});

const rejectProposalCommandSchema = z.object({
  type: z.literal('rejectProposal'),
  proposalId: f.proposalId,
});

/**
 * Every flow command, discriminated on `type`. This is the single source of truth for a
 * command's wire shape: `flow-command.payload` is parsed with it, and the engine's
 * {@link Command} type is `z.infer` of it.
 */
export const commandSchema = z
  .discriminatedUnion('type', [
    inviteMemberCommandSchema,
    bindKeyCommandSchema,
    inviteGuestCommandSchema,
    giveConsentCommandSchema,
    admitCommandSchema,
    denyCommandSchema,
    rotateKnockLinkCommandSchema,
    grantCommandSchema,
    revokeCommandSchema,
    kickCommandSchema,
    settingsCommandSchema,
    startCommandSchema,
    advanceStepCommandSchema,
    markDoneCommandSchema,
    closeGateCommandSchema,
    recordReachCommandSchema,
    finishStructureCommandSchema,
    startNextRunCommandSchema,
    setAskerCommandSchema,
    startTurnRoundCommandSchema,
    endTurnCommandSchema,
    passTurnCommandSchema,
    stopTurnRoundCommandSchema,
    setTurnSecondsCommandSchema,
    nextStructureCommandSchema,
    changeNextCommandSchema,
    startTimerCommandSchema,
    pauseTimerCommandSchema,
    resumeTimerCommandSchema,
    extendTimerCommandSchema,
    skipTimerCommandSchema,
    rateCommandSchema,
    scoreCommandSchema,
    voteCommandSchema,
    chooseCommandSchema,
    setCellCommandSchema,
    placeCardCommandSchema,
    flagNoteCommandSchema,
    postNoteCommandSchema,
    editNoteCommandSchema,
    colorNoteCommandSchema,
    setTopicOutcomeCommandSchema,
    setTopicTimeBoxCommandSchema,
    answerExpansionCommandSchema,
    answerPromptCommandSchema,
    answerFrameCommandSchema,
    setFrameRuleCommandSchema,
    proposeProcessChangeCommandSchema,
    answerProcessChangeCommandSchema,
    withdrawProcessChangeCommandSchema,
    respondToRemovalCommandSchema,
    joinCommitmentCommandSchema,
    takeSeatCommandSchema,
    leaveSeatCommandSchema,
    postBoardNoteCommandSchema,
    editBoardNoteCommandSchema,
    deleteBoardNoteCommandSchema,
    markBoardNoteCommandSchema,
    setBoardReviewCommandSchema,
    setBoardFollowUpCommandSchema,
    foldNoteCommandSchema,
    moveBoardNoteCommandSchema,
    confirmProposalCommandSchema,
    recordDecisionsCommandSchema,
    keepBoardNoteCommandSchema,
    markCommitmentCommandSchema,
    linkCommandSchema,
    drawCommandSchema,
    undoMarkCommandSchema,
    moveNoteCommandSchema,
    setPositionCommandSchema,
    deleteNoteCommandSchema,
    makeListenerCommandSchema,
    markNoteCommandSchema,
    spotlightCommandSchema,
    clusterCommandSchema,
    tagCommandSchema,
    releaseCommandSchema,
    flagEntryCommandSchema,
    proposeStringCommandSchema,
    acceptProposalCommandSchema,
    rejectProposalCommandSchema,
  ])
  .meta({ id: 'Command' });

/** A flow command, inferred from {@link commandSchema}. */
export type Command = z.infer<typeof commandSchema>;

/** The command type names, for exhaustive tables and switches. */
export type CommandType = Command['type'];
