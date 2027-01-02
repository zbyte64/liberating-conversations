/**
 * Consent Round v2 (ADR 0049): proposal versions keep old tallies in the trail, a two-sided
 * resolution needs the objector's clear and the proposer's confirmation, the re-consent loop
 * follows the published rule on amended/objected proposals only, an async consent gate must
 * use `silence: not-yet`, and lazy consent applies only when the room itself agreed to it.
 */
import { describe, expect, it } from 'vitest';

import {
  consentStateOf,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FOLLOW_UP_REQUIRED_DETAIL,
  boardNoteLine,
  ledgerOf,
  ledgerSeedIssue,
  HOST_CAPABILITIES,
  lazyConsentOfferOf,
  lazyConsentRuleOf,
  linesOf,
  parseChoiceValue,
  redactStateForViewer,
  SessionHost,
  skippedOnAdvance,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { structurePlanSchema } from '@libcon/protocol';

import {
  consentRoundDefinition,
  findStructure,
  structureDefinitionSchema,
  summarizeStructure,
} from '@libcon/structures';
import { agreeFrame, lookup } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

function hostFor(options: { readonly ledger?: never } = {}): {
  host: SessionHost;
  clock: ReturnType<typeof fixedClock>;
} {
  const clock = fixedClock(10_000);
  const host = new SessionHost({
    sessionId: 'consent-v2',
    stateHost: 'alice',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const hostMember: SessionMember = {
    peer: 'alice',
    name: 'Alice',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  };
  host.addMember(hostMember);
  for (const [peer, name] of [
    ['bob', 'Bob'],
    ['carol', 'Carol'],
  ] as const) {
    host.knock({ peer, name });
    const admitted = host.run('alice', {
      type: 'admit',
      peer,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  void options;
  return { host, clock };
}

const consentPlan = (): StructurePlan => lookup('consent-round') as StructurePlan;

function consentString(
  options: {
    readonly plan?: StructurePlan;
    readonly tempo?: NonNullable<LsStringPlan['steps'][number]['tempo']>;
    readonly ledger?: boolean;
  } = {},
): LsStringPlan {
  let plan = options.plan ?? consentPlan();
  if (options.tempo !== undefined) {
    const consentTempo = options.tempo['consent'];
    if (consentTempo !== undefined) {
      plan = {
        ...plan,
        steps: plan.steps.map((step) =>
          step.id === 'consent' ? { ...step, tempo: consentTempo } : step,
        ),
      } as StructurePlan;
    }
  }
  return {
    id: 'consent-v2-string',
    title: 'Consent Round',
    summary: plan.summary,
    invitation: plan.invitation,
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: [
      {
        structureId: plan.id,
        run: 'full',
        carryOver: [],
        ...(options.tempo !== undefined ? { tempo: options.tempo } : {}),
      },
    ],
    structures: [plan],
  };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result;
}

function advance(host: SessionHost): void {
  accept(host, 'alice', { type: 'advanceStep' });
}

function postProposal(
  host: SessionHost,
  peer: string,
  text: string,
  extras: {
    readonly review?: string;
    readonly driver?: string;
    readonly followUp?: string;
    readonly rule?: 'lazy-consent';
    readonly retires?: readonly { readonly boardId?: string; readonly noteId: string }[];
  } = {},
): string {
  accept(host, peer, {
    type: 'postNote',
    artifactId: 'proposals',
    text,
    ...extras,
  });
  const card = host.state.artifacts.find(
    (artifact) =>
      artifact.artifactId === 'proposals' && artifact.owner === peer && artifact.text === text,
  );
  if (card?.noteId === undefined) throw new Error('no proposal card');
  return card.noteId;
}

function nextStep(host: SessionHost, steps = 1): void {
  for (let index = 0; index < steps; index += 1) advance(host);
}

describe('proposal versions and the trail (ADR 0049)', () => {
  it('creates a new version on amendment, stops counting old verdicts and keeps the old tally', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    expect(host.state.current?.stepIndex).toBe(0);
    const proposal = postProposal(host, 'bob', 'We propose that we meet Fridays', {
      driver: 'We keep missing each other',
      review: '2027-01-15',
    });
    // Propose -> clarify -> reactions -> consent.
    nextStep(host, 3);
    expect(host.state.current && host.state.artifacts.some((a) => a.stepId === 'consent')).toBe(
      true,
    );

    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });

    // Consent -> resolve (an objection).
    advance(host);
    expect(host.state.current).toMatchObject({ structureId: 'consent-round' });

    // Carol proposes an amendment with the modify strategy and Bob edits the proposal (v2).
    accept(host, 'carol', {
      type: 'postNote',
      artifactId: 'amendments',
      text: 'Meet every other Friday',
      attachedTo: proposal,
    });
    const amendment = host.state.artifacts.find(
      (artifact) =>
        artifact.artifactId === 'amendments' && artifact.text === 'Meet every other Friday',
    );
    if (amendment?.noteId === undefined) throw new Error('no amendment');
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'strategy',
      noteId: amendment.noteId,
      option: 'modify',
    });
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet every other Friday',
    });

    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    let state = consentStateOf(host.state, structure, entry, 'proposals');
    let card = state.cards.find((candidate) => candidate.noteId === proposal);
    expect(card?.version).toBe(2);
    // Bob confirmed nothing yet, Carol has not cleared her objection on v2, and v2 has no votes:
    // the old v1 verdicts no longer count, while the v1 tally stays in the trail.
    expect(card?.status).toBe('awaiting');
    expect(card?.superseded).toHaveLength(1);
    expect(card?.superseded[0]).toMatchObject({ version: 1 });
    expect(card?.superseded[0]?.objects).toEqual(['carol']);
    expect(card?.superseded[0]?.agree).toEqual(['alice', 'bob']);

    // The old records are still in the history of the choice artifacts.
    const histories = host.state.outputs
      .filter((artifact) => artifact.artifactId === 'verdict')
      .flatMap((artifact) => parseChoiceValue(artifact.text).history);
    expect(histories.some((record) => record.noteId === proposal && record.version === 1)).toBe(
      true,
    );

    // Carol clears her objection and Bob confirms: the two-sided check resolves it, but Alice's
    // v1 agree does not count, so someone still has to consent on v2.
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'bob', { type: 'confirmProposal', artifactId: 'proposals', noteId: proposal });
    state = consentStateOf(host.state, structure, entry, 'proposals');
    card = state.cards.find((candidate) => candidate.noteId === proposal);
    expect(card?.status).toBe('waiting');
    expect(card?.noAnswer).toEqual(['alice', 'bob']);

    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    state = consentStateOf(host.state, structure, entry, 'proposals');
    card = state.cards.find((candidate) => candidate.noteId === proposal);
    expect(card?.status).toBe('agreed');
    expect(card?.confirmed).toBe(true);

    // Readable export keeps the superseded tally.
    const verdictDecl = structure.steps
      .find((step) => step.id === 'resolve')
      ?.artifacts.find((artifact) => artifact.id === 'verdict');
    if (verdictDecl === undefined) throw new Error('no verdict declaration');
    const lines = linesOf(
      host.state,
      verdictDecl,
      host.state.outputs.filter((artifact) => artifact.artifactId === 'verdict'),
      host.state.outputs,
      structure.steps.find((step) => step.id === 'resolve')?.artifacts ?? [],
      host.state.outputs,
    );
    expect(lines.join('\n')).toContain('version 1 (superseded');
  });

  it('requires the proposer to confirm and the objector to clear (two-sided), not either alone', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we publish monthly');
    nextStep(host, 3);
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    advance(host); // resolve
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we publish every other month',
    });
    // Only the proposer confirms: still awaiting the objector's clear.
    accept(host, 'bob', { type: 'confirmProposal', artifactId: 'proposals', noteId: proposal });
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    let card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('awaiting');
    expect(card?.confirmed).toBe(true);

    // The objector clears, but a text edit creates a new version and unconfirms the old one.
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we publish every other month, on the last Friday',
    });
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.version).toBe(3);
    expect(card?.status).toBe('awaiting');
    // Confirming the current version resolves it.
    accept(host, 'bob', { type: 'confirmProposal', artifactId: 'proposals', noteId: proposal });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('agreed');
  });
});

describe('the re-consent loop and decision recording (ADR 0049)', () => {
  it('carries only unresolved proposals to re-consent, loops back to resolve on a new objection, and records agreed decisions', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const contested = postProposal(host, 'bob', 'We propose that we rotate the chair');
    const settled = postProposal(host, 'carol', 'We propose that we start on time');
    nextStep(host, 3); // consent step

    // The settled proposal is agreed by everyone; the contested one meets an objection.
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: settled,
        option: 'agree',
      });
    }
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested,
      option: 'agree',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested,
      option: 'object',
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested,
      option: 'agree',
    });
    advance(host); // resolve
    expect(host.state.current?.structureId).toBe('consent-round');
    expect(host.state.current?.stepIndex).toBe(4);

    // Bob amends and confirms; Carol clears.
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: contested,
      text: 'We propose that we rotate the chair every month',
    });
    accept(host, 'bob', { type: 'confirmProposal', artifactId: 'proposals', noteId: contested });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested,
      option: 'agree',
    });
    advance(host); // reconsent
    expect(host.state.current?.stepIndex).toBe(5);
    // Only the amended/objected proposal was carried into re-consent.
    const reconsentProposals = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'proposals' && artifact.stepId === 'reconsent',
    );
    expect(reconsentProposals.map((artifact) => artifact.noteId)).toEqual([contested]);

    // A new objection in re-consent loops back to resolve by the published rule.
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'reconsent',
      noteId: contested,
      option: 'object',
    });
    advance(host);
    expect(host.state.current?.stepIndex).toBe(4);

    // Resolve again: amend, confirm, clear.
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: contested,
      text: 'We propose that we rotate the chair every month, chosen by lot',
    });
    accept(host, 'bob', { type: 'confirmProposal', artifactId: 'proposals', noteId: contested });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: contested,
      option: 'agree',
    });
    advance(host); // reconsent again
    expect(host.state.current?.stepIndex).toBe(5);
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'reconsent',
        noteId: contested,
        option: 'agree',
      });
    }
    advance(host); // decide
    expect(host.state.current?.stepIndex).toBe(6);

    // Both agreed proposals are recorded on the Decisions board and in the decisions list, with
    // their version; a decision is a marker the lazy-consent scan recognizes only when agreed.
    const boardDecisions = host.state.artifacts.filter(
      (artifact) => artifact.stepId === '@board' && artifact.artifactId === 'decisions',
    );
    expect(boardDecisions.map((card) => card.text).sort()).toEqual(
      [
        'We agreed that we start on time',
        'We agreed that we rotate the chair every month, chosen by lot',
      ].sort(),
    );
    expect(boardDecisions.every((card) => card.decision !== undefined && card.kept === true)).toBe(
      true,
    );
    const stepDecisions = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'decisions' && artifact.stepId === 'decide',
    );
    expect(stepDecisions.length).toBe(2);
    // Recording again is idempotent.
    const before = host.state.outputs.length;
    accept(host, 'alice', { type: 'recordDecisions', proposals: 'proposals' });
    expect(host.state.outputs.length).toBe(before);
  });

  it('retires an earlier rule only from retires data declared on the consented proposal', () => {
    const { host } = hostFor();
    const ledger = {
      format: 'libcon.ledger' as const,
      version: '0.1' as const,
      roomId: 'consent-v2',
      exportedAt: 10_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          keep: true,
          entries: [
            {
              text: 'We adopt lazy consent',
              by: { name: 'Alice', peer: 'alice' },
              at: 10_000,
              rule: 'lazy-consent' as const,
            },
          ],
        },
      ],
      commitments: [],
    };
    accept(host, 'alice', { type: 'start', string: consentString(), ledger });
    agreeFrame(host);
    const oldRule = host.state.artifacts.find((card) => card.rule === 'lazy-consent');
    if (oldRule?.noteId === undefined) throw new Error('seeded rule card missing');
    const proposal = postProposal(host, 'bob', 'We propose that we meet weekly', {
      review: '2027-01-01',
      retires: [{ noteId: oldRule.noteId }],
    });
    nextStep(host, 3);
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    // The skip turns on answers still held in the consent step, so it is never previewed.
    expect(skippedOnAdvance(host.state)).toEqual([]);
    // Consent -> decide (nothing is left open, so resolve and reconsent are skipped): entering
    // the Record decisions step records the agreed proposal and retires only the entries the
    // proposal itself named.
    nextStep(host, 1);
    expect(host.state.current?.stepIndex).toBe(6);
    expect(host.state.skipped.map((skip) => skip.settled)).toEqual(['proposals', 'proposals']);
    expect(host.state.artifacts.find((card) => card.noteId === oldRule.noteId)?.status).toBe(
      'retired',
    );
    expect(host.state.artifacts.find((card) => card.noteId === oldRule.noteId)?.statusBy).toBe(
      'bob',
    );
    expect(lazyConsentRuleOf(host.state)).toBeUndefined();
    const boardDecision = host.state.artifacts.find(
      (card) =>
        card.stepId === '@board' &&
        card.artifactId === 'decisions' &&
        card.text === 'We agreed that we meet weekly',
    );
    expect(boardDecision).toMatchObject({
      review: '2027-01-01',
      reviewBy: 'bob',
      kept: true,
    });
    const stepDecision = host.state.artifacts.find(
      (card) =>
        card.stepId === 'decide' &&
        card.artifactId === 'decisions' &&
        card.text === 'We agreed that we meet weekly',
    );
    expect(stepDecision).toMatchObject({ review: '2027-01-01', reviewBy: 'bob' });
    // A recorded decision is the group's record: its author can no longer rewrite or delete it.
    const editDecision = host.run('bob', {
      type: 'editBoardNote',
      boardId: 'decisions',
      noteId: boardDecision?.noteId ?? '',
      text: 'We propose something else',
    });
    expect(editDecision.accepted).toBe(false);
    if (!editDecision.accepted) expect(editDecision.reason).toBe('invalid');
    const deleteDecision = host.run('bob', {
      type: 'deleteBoardNote',
      boardId: 'decisions',
      noteId: boardDecision?.noteId ?? '',
    });
    expect(deleteDecision.accepted).toBe(false);
    if (!deleteDecision.accepted) expect(deleteDecision.reason).toBe('invalid');
    expect(host.state.artifacts.find((card) => card.noteId === boardDecision?.noteId)?.text).toBe(
      'We agreed that we meet weekly',
    );
  });

  it('loops back to clarifying questions when someone chooses not yet', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet less often');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'not-yet',
    });
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    advance(host);
    expect(host.state.current?.stepIndex).toBe(1);
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    const card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('clarify');
  });
});

describe('consent reasons, focused loop passes and review dates', () => {
  it('keeps a not-yet reason sealed until the reveal, then shows it on the card', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet less often');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'not-yet',
      reason: 'Say how often: monthly or quarterly?',
    });
    const refused = host.run('alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
      reason: 'Fine by me',
    });
    expect(refused).toMatchObject({ accepted: false, reason: 'invalid' });
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    // The reason travels inside Carol's sealed ballot: held until the step ends.
    const ballot = host.state.artifacts.find(
      (value) => value.artifactId === 'verdict' && value.owner === 'carol',
    );
    expect(ballot?.held).toBe(true);
    for (const peer of ['alice', 'bob']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    advance(host);
    const card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.reasons).toEqual({ carol: 'Say how often: monthly or quarterly?' });
  });

  it('seals the answers and reactions of a second pass until they open together', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet less often');
    const react = (peer: string, text: string): void => {
      accept(host, peer, {
        type: 'postNote',
        artifactId: 'reactions',
        text,
        attachedTo: proposal,
      });
    };
    const answer = (peer: string, option: string): void => {
      accept(host, peer, { type: 'choose', artifactId: 'verdict', noteId: proposal, option });
    };
    /** What Alice's own copy of the session's record holds of somebody else's words. */
    const readByAlice = (artifactId: string, owner: string): string[] =>
      redactStateForViewer(host.state, 'alice')
        .outputs.filter((value) => value.artifactId === artifactId && value.owner === owner)
        .map((value) => value.text);
    nextStep(host, 2); // reactions
    react('carol', 'First pass: how often?');
    nextStep(host); // consent
    for (const peer of ['alice', 'bob']) answer(peer, 'agree');
    answer('carol', 'not-yet');
    nextStep(host, 2); // the loop: clarify, reactions
    expect(host.state.current?.stepIndex).toBe(2);
    // What opened on the first pass stays open; what is written now is sealed again.
    react('carol', 'Second pass: monthly works');
    expect(readByAlice('reactions', 'carol')).toEqual(['First pass: how often?']);
    nextStep(host); // consent, second pass
    expect(readByAlice('reactions', 'carol')).toEqual([
      'First pass: how often?',
      'Second pass: monthly works',
    ]);
    answer('carol', 'agree');
    expect(readByAlice('verdict', 'carol')).toEqual([]);
    for (const peer of ['alice', 'bob']) answer(peer, 'agree');
    const left = host.run('alice', { type: 'advanceStep' });
    expect(left.accepted && left.events.map(({ event }) => event)).toContainEqual(
      expect.objectContaining({ type: 'released', stepId: 'consent', artifactId: 'verdict' }),
    );
    const card = consentStateOf(host.state, consentPlan(), host.state.stringIndex ?? 0, 'proposals')
      .cards[0];
    expect(card?.status).toBe('agreed');
    expect(readByAlice('verdict', 'carol')).toHaveLength(1);
  });

  it('brings back only proposals not yet agreed when a not yet loops to questions', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const agreed = postProposal(host, 'bob', 'We propose that we keep a decision log');
    const open = postProposal(host, 'carol', 'We propose that we meet less often');
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: agreed,
        option: 'agree',
      });
    }
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: open,
      option: 'not-yet',
    });
    accept(host, 'bob', { type: 'choose', artifactId: 'verdict', noteId: open, option: 'agree' });
    accept(host, 'carol', { type: 'choose', artifactId: 'verdict', noteId: open, option: 'agree' });
    advance(host);
    expect(host.state.current?.stepIndex).toBe(1); // back to questions
    const onStep = (): string[] =>
      host.state.artifacts
        .filter((value) => value.artifactId === 'proposals' && value.deleted !== true)
        .map((value) => value.noteId as string);
    expect(onStep()).toEqual([open]);
    nextStep(host, 2); // reactions, consent
    expect(onStep()).toEqual([open]);
    accept(host, 'alice', { type: 'choose', artifactId: 'verdict', noteId: open, option: 'agree' });
    // Both proposals are agreed: the one asked again and the one that stayed agreed.
    const cards = consentStateOf(
      host.state,
      consentPlan(),
      host.state.stringIndex ?? 0,
      'proposals',
    ).cards;
    expect(cards.map((card) => [card.noteId, card.status])).toEqual([
      [agreed, 'agreed'],
      [open, 'agreed'],
    ]);
  });

  it('refuses an edit that keeps a review date which has since passed', () => {
    const { host, clock } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet less often', {
      review: '1970-01-02',
    });
    clock.advance(3 * 86_400_000);
    const kept = host.run('bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet monthly',
    });
    expect(kept).toMatchObject({
      accepted: false,
      reason: 'invalid',
      detail:
        'the review date 1970-01-02 has passed; today is 1970-01-04; set a new review date (or null) with this edit',
    });
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet monthly',
      review: '1970-02-01',
    });
  });
});

describe('async consent gate rule and lazy consent (rec 5)', () => {
  const asyncTempo = {
    consent: {
      kind: 'async' as const,
      gate: {
        afterMs: 60_000,
        quorum: 'all' as const,
        silence: 'not-yet' as const,
        hand: true,
      },
    },
  };

  it('rejects a consent choice step at async or cohort tempo whose gate silence is not not-yet', () => {
    const bad = {
      ...consentRoundDefinition,
      steps: consentRoundDefinition.steps.map((step) =>
        step.id === 'consent'
          ? {
              ...step,
              tempo: {
                kind: 'async' as const,
                gate: { afterMs: 60_000, quorum: 'all' as const, silence: 'abstain' as const },
              },
            }
          : step,
      ),
    };
    expect(structureDefinitionSchema.safeParse(bad).success).toBe(false);
    const good = {
      ...bad,
      steps: bad.steps.map((step) =>
        step.id === 'consent'
          ? {
              ...step,
              tempo: {
                kind: 'async' as const,
                gate: { afterMs: 60_000, quorum: 'all' as const, silence: 'not-yet' as const },
              },
            }
          : step,
      ),
    };
    expect(structureDefinitionSchema.safeParse(good).success).toBe(true);
    const plan = summarizeStructure(consentRoundDefinition);
    const badPlan = {
      ...plan,
      steps: plan.steps.map((step) =>
        step.id === 'consent'
          ? {
              ...step,
              tempo: {
                kind: 'async' as const,
                gate: { afterMs: 60_000, quorum: 'all' as const, silence: 'abstain' as const },
              },
            }
          : step,
      ),
    };
    expect(structurePlanSchema.safeParse(badPlan).success).toBe(false);
    expect(findStructure('consent-round')?.id).toBe('consent-round');
  });

  it('keeps a consent gate open past the deadline without a lazy-consent rule and never invents a not-yet verdict', () => {
    const { host, clock } = hostFor();
    accept(host, 'alice', {
      type: 'start',
      string: consentString({ plan: consentPlan(), tempo: asyncTempo }),
    });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet on Fridays');
    advance(host); // clarify
    advance(host); // reactions
    advance(host); // consent (async gate)
    expect(host.state.gate?.closed).toBeNull();
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    clock.advance(60_000);
    host.tick();
    expect(host.state.gate?.closed).toBeNull();
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    const card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('waiting');
    expect(card?.notYet).toEqual([]);
    expect(card?.noAnswer).toEqual(['alice', 'carol']);
    expect(host.state.lazyConsents ?? []).toEqual([]);
  });

  it('counts silence at the deadline as consent only under a room-agreed lazy-consent rule, and the export says so', () => {
    const { host, clock } = hostFor();
    const ledger = {
      format: 'libcon.ledger' as const,
      version: '0.1' as const,
      roomId: 'consent-v2',
      exportedAt: 10_000,
      boards: [
        {
          id: 'decisions',
          label: 'Decisions',
          keep: true,
          entries: [
            {
              text: 'We adopt lazy consent for async consent steps at their deadline.',
              by: { name: 'Ada', peer: 'alice' },
              at: 10_000,
              rule: 'lazy-consent' as const,
            },
          ],
        },
      ],
      commitments: [],
    };
    accept(host, 'alice', {
      type: 'start',
      string: consentString({ plan: consentPlan(), tempo: asyncTempo }),
      ledger,
    });
    // A carried ledger rule is an offer only until this session's frame includes its clause.
    expect(lazyConsentOfferOf(host.state)?.text).toContain('lazy consent');
    expect(lazyConsentRuleOf(host.state)).toBeUndefined();
    accept(host, 'alice', {
      type: 'setFrameRule',
      rule: 'lazy-consent',
      text: 'We adopt lazy consent for async consent steps at their deadline.',
    });
    agreeFrame(host);
    expect(lazyConsentRuleOf(host.state)?.text).toContain('lazy consent');
    const proposal = postProposal(host, 'bob', 'We propose that we meet on Fridays');
    advance(host); // clarify
    advance(host); // reactions
    advance(host); // consent (async gate)
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    // Alice and Carol give no answer by the deadline; the rule counts their silence as consent.
    clock.advance(60_000);
    host.tick();
    expect(host.state.gate?.closed?.reason).toBe('deadline');
    expect(host.state.lazyConsents).toHaveLength(1);
    const record = host.state.lazyConsents?.[0];
    expect(record?.peers).toEqual(['alice', 'bob', 'carol']);
    expect(record?.versions[proposal]).toBe(1);
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    const card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('agreed');
    expect(card?.agree).toEqual(['bob']);
    expect(card?.lazyConsent).toEqual(['alice', 'carol']);
    expect(card?.noAnswer).toEqual([]);

    // The readable export says who was counted by the rule.
    const verdictDecl = structure.steps
      .find((step) => step.id === 'consent')
      ?.artifacts.find((artifact) => artifact.id === 'verdict');
    if (verdictDecl === undefined) throw new Error('no verdict declaration');
    const lines = linesOf(
      host.state,
      verdictDecl,
      host.state.outputs.filter((artifact) => artifact.artifactId === 'verdict'),
      host.state.outputs,
      structure.steps.find((step) => step.id === 'consent')?.artifacts ?? [],
      host.state.outputs,
    );
    expect(lines.join('\n')).toContain('Lazy consent');
    expect(lines.join('\n')).toContain('Alice');
  });
});

describe('consent review regressions (ADR 0049)', () => {
  it('keeps earlier verdicts and their trail when the loop re-enters a consent step', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const first = postProposal(host, 'bob', 'We propose that we meet Fridays');
    const second = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, { type: 'choose', artifactId: 'verdict', noteId: first, option: 'agree' });
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: second,
        option: peer === 'carol' ? 'not-yet' : 'agree',
      });
    }
    advance(host); // clarify
    expect(host.state.current?.stepIndex).toBe(1);
    advance(host); // reactions
    advance(host); // consent, second pass
    expect(host.state.current?.stepIndex).toBe(3);
    // Carol only casts on the second proposal this pass; her earlier agree on the first stays.
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: second,
      option: 'agree',
    });
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    const summary = consentStateOf(host.state, structure, entry, 'proposals');
    expect(summary.cards.find((card) => card.noteId === first)?.status).toBe('agreed');
    expect(summary.cards.find((card) => card.noteId === first)?.agree).toEqual([
      'alice',
      'bob',
      'carol',
    ]);
    expect(summary.cards.find((card) => card.noteId === second)?.status).toBe('agreed');
    const carolVerdict = host.state.outputs.find(
      (artifact) => artifact.artifactId === 'verdict' && artifact.owner === 'carol',
    );
    if (carolVerdict === undefined) throw new Error('carol verdict missing');
    const history = parseChoiceValue(carolVerdict.text).history;
    expect(history.some((record) => record.noteId === second && record.option === 'not-yet')).toBe(
      true,
    );
    expect(history.some((record) => record.noteId === second && record.option === 'agree')).toBe(
      true,
    );
  });

  it('does not loop again after a pass that changed nothing', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    for (const peer of ['alice', 'bob']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    const order: number[] = [];
    for (let index = 0; index < 12 && host.state.current?.stepIndex !== 6; index += 1) {
      advance(host);
      order.push(host.state.current?.stepIndex ?? -1);
    }
    // Resolve and re-consent changed no version and no answer, so re-consent goes on to
    // decisions instead of sending the room back to resolve.
    expect(order).toEqual([4, 5, 6]);
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'decisions' && artifact.stepId === 'decide',
      ),
    ).toBe(false);
  });

  it('stops at loop.max and reaches decisions with unresolved proposals unrecorded', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    for (const peer of ['alice', 'bob']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    const order: number[] = [];
    for (let index = 0; index < 12 && host.state.current?.stepIndex !== 6; index += 1) {
      advance(host);
      const at = host.state.current?.stepIndex ?? -1;
      order.push(at);
      // Every resolve pass amends the proposal (a new version), so no pass is unchanged and
      // only the bound ends the loop.
      if (at === 4) {
        accept(host, 'bob', {
          type: 'editNote',
          artifactId: 'proposals',
          noteId: proposal,
          text: `We propose that we rotate the chair (pass ${order.length})`,
        });
      }
    }
    expect(host.state.current?.stepIndex).toBe(6);
    expect(order).toEqual([4, 5, 4, 5, 4, 5, 6]);
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'decisions' && artifact.stepId === 'decide',
      ),
    ).toBe(false);
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'decisions' && artifact.stepId === '@board',
      ),
    ).toBe(false);
  });

  it('bounds the whole round when consent and re-consent both return to clarify', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'not-yet',
    });
    for (const peer of ['alice', 'bob']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    const order: number[] = [];
    for (let index = 0; index < 40 && host.state.current?.stepIndex !== 6; index += 1) {
      advance(host);
      const at = host.state.current?.stepIndex ?? -1;
      order.push(at);
      // Carol keeps asking to be heard wherever the round asks her again.
      if (at === 5) {
        host.run('carol', {
          type: 'choose',
          artifactId: 'reconsent',
          noteId: proposal,
          option: 'not-yet',
        });
      }
    }
    expect(host.state.current?.stepIndex).toBe(6);
    // The first pass through clarify came before consent; at most two loops return to it.
    expect(order.filter((stepIndex) => stepIndex === 1).length).toBeLessThanOrEqual(2);
  });

  it('records agreed decisions when finishStructure ends the structure early', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const agreed = postProposal(host, 'bob', 'We propose that we start on time');
    const objected = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: agreed,
        option: 'agree',
      });
    }
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: objected,
      option: 'agree',
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: objected,
      option: 'agree',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: objected,
      option: 'object',
    });
    accept(host, 'alice', { type: 'finishStructure' });
    expect(host.state.summary).not.toBeNull();
    const decisions = host.state.artifacts.filter(
      (artifact) => artifact.stepId === '@board' && artifact.artifactId === 'decisions',
    );
    expect(decisions.map((card) => card.text)).toEqual(['We agreed that we start on time']);
    expect(
      host.state.outputs.some(
        (artifact) =>
          artifact.stepId === 'decide' &&
          artifact.artifactId === 'decisions' &&
          artifact.text === 'We agreed that we start on time',
      ),
    ).toBe(true);
  });

  it('refuses recordDecisions off a recording step and while a consent choice is still held', () => {
    const { host } = hostFor();
    const base = consentPlan();
    const recordingConsent = {
      ...base,
      steps: base.steps.map((step) =>
        step.id === 'consent' ? { ...step, recordDecisions: 'proposals' } : step,
      ),
    } as StructurePlan;
    accept(host, 'alice', { type: 'start', string: consentString({ plan: recordingConsent }) });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time');
    const offStep = host.run('alice', { type: 'recordDecisions', proposals: 'proposals' });
    expect(offStep.accepted).toBe(false);
    if (!offStep.accepted) expect(offStep.reason).toBe('invalid');
    nextStep(host, 3); // consent, declaring recording
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    const held = host.run('alice', { type: 'recordDecisions', proposals: 'proposals' });
    expect(held.accepted).toBe(false);
    if (!held.accepted) expect(held.reason).toBe('invalid');
    expect(
      host.state.artifacts.some(
        (artifact) => artifact.artifactId === 'decisions' && artifact.stepId === '@board',
      ),
    ).toBe(false);
  });

  it('does not require confirmation after a pre-reveal change or an edit with no objection', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet Fridays');
    nextStep(host, 3); // consent
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    for (const peer of ['alice', 'bob']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    let card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('agreed');
    expect(card?.priorObjectors).toEqual([]);

    const edited = hostFor();
    accept(edited.host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(edited.host);
    const editedProposal = postProposal(edited.host, 'bob', 'We propose that we meet on Fridays');
    advance(edited.host); // clarify
    accept(edited.host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: editedProposal,
      text: 'We propose that we meet every Friday',
    });
    advance(edited.host); // reactions
    advance(edited.host); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(edited.host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: editedProposal,
        option: 'agree',
      });
    }
    card = consentStateOf(
      edited.host.state,
      structure,
      edited.host.state.stringIndex ?? 0,
      'proposals',
    ).cards.find((candidate) => candidate.noteId === editedProposal);
    expect(card?.version).toBe(2);
    expect(card?.status).toBe('agreed');
    expect(card?.priorObjectors).toEqual([]);
  });

  it('keeps an objection active when the objector loses contribute', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we rotate the chair');
    nextStep(host, 3); // consent
    accept(host, 'alice', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'agree',
    });
    accept(host, 'carol', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: proposal,
      option: 'object',
    });
    accept(host, 'alice', {
      type: 'revoke',
      peer: 'carol',
      capabilities: ['contribute'],
    });
    const structure = consentPlan();
    const entry = host.state.stringIndex ?? 0;
    const card = consentStateOf(host.state, structure, entry, 'proposals').cards.find(
      (candidate) => candidate.noteId === proposal,
    );
    expect(card?.status).toBe('awaiting');
    expect(card?.priorObjectors).toEqual(['carol']);
  });

  it('edits a proposal rule tag through editNote and versions the change', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet weekly', {
      rule: 'lazy-consent',
    });
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet weekly',
      rule: null,
    });
    let card = host.state.artifacts.find((artifact) => artifact.noteId === proposal);
    expect(card?.version).toBe(2);
    expect(card?.rule).toBeUndefined();
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet weekly',
      rule: 'lazy-consent',
    });
    card = host.state.artifacts.find((artifact) => artifact.noteId === proposal);
    expect(card?.version).toBe(3);
    expect(card?.rule).toBe('lazy-consent');
  });

  it('versions a proposal when its retires list changes', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we meet weekly', {
      retires: [{ noteId: 'n999' }],
    });
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we meet weekly',
      retires: [],
    });
    const card = host.state.artifacts.find((artifact) => artifact.noteId === proposal);
    expect(card?.version).toBe(2);
    expect(card?.retires).toBeUndefined();
  });
});

describe('who follows a decision up (ADR 0079)', () => {
  it('records the follow-up on the decision and lets a member take on a none yet entry', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time');
    // "None Yet" in any case is the explicit open answer, and a changed follow-up is a new version.
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we start on time',
      followUp: '  None Yet ',
    });
    const card = host.state.artifacts.find((artifact) => artifact.noteId === proposal);
    expect(card?.followUp).toBe('none yet');
    expect(card?.version).toBe(2);
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    accept(host, 'alice', { type: 'finishStructure' });
    const decision = host.state.artifacts.find(
      (artifact) => artifact.stepId === '@board' && artifact.artifactId === 'decisions',
    );
    expect(decision?.followUp).toBe('none yet');
    expect(
      host.state.outputs.find(
        (artifact) => artifact.stepId === 'decide' && artifact.artifactId === 'decisions',
      )?.followUp,
    ).toBe('none yet');

    accept(host, 'carol', {
      type: 'setBoardFollowUp',
      boardId: 'decisions',
      noteId: decision?.noteId ?? '',
      followUp: 'Carol',
    });
    const taken = host.state.artifacts.find((artifact) => artifact.noteId === decision?.noteId);
    expect(taken).toMatchObject({ followUp: 'Carol', followUpBy: 'carol' });
    expect(taken?.text).toBe('We agreed that we start on time');
    const entry = ledgerOf(host.state).boards.find((board) => board.id === 'decisions')?.entries[0];
    expect(entry).toMatchObject({ followUp: 'Carol', followUpBy: { name: 'Carol' } });
  });

  it('refuses a proposal without a follow-up where the artifact requires one', () => {
    const { host } = hostFor();
    const base = consentPlan();
    const plan = {
      ...base,
      steps: base.steps.map((step) => ({
        ...step,
        artifacts: step.artifacts.map((artifact) =>
          artifact.id === 'proposals' && artifact.kind === 'notes'
            ? { ...artifact, followUp: 'required' as const }
            : artifact,
        ),
      })),
    } as StructurePlan;
    accept(host, 'alice', { type: 'start', string: consentString({ plan }) });
    agreeFrame(host);
    const bare = host.run('bob', {
      type: 'postNote',
      artifactId: 'proposals',
      text: 'We propose that we start on time',
    });
    expect(bare.accepted).toBe(false);
    if (!bare.accepted) expect(bare.detail).toBe(FOLLOW_UP_REQUIRED_DETAIL);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time', {
      followUp: 'Dee',
    });
    const cleared = host.run('bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we start on time',
      followUp: null,
    });
    expect(cleared.accepted).toBe(false);
    const multiline = host.run('bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we start on time',
      followUp: 'Dee\nand Eli',
    });
    expect(multiline.accepted).toBe(false);
  });
});

describe('why a decision was made (ADR 0049)', () => {
  it('keeps the driver on the decision, in its line, in the ledger and in the run after', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time');
    const driver = 'Half of us wait ten minutes every week.';
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we start on time',
      driver,
    });
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    accept(host, 'alice', { type: 'finishStructure' });
    const decision = host.state.artifacts.find(
      (artifact) => artifact.stepId === '@board' && artifact.artifactId === 'decisions',
    );
    expect(decision?.driver).toBe(driver);
    expect(
      host.state.outputs.find(
        (artifact) => artifact.stepId === 'decide' && artifact.artifactId === 'decisions',
      )?.driver,
    ).toBe(driver);
    expect(boardNoteLine(host.state, decision!)).toContain(`[Why: ${driver}]`);
    const ledger = ledgerOf(host.state);
    expect(ledger.boards.find((board) => board.id === 'decisions')?.entries[0]?.driver).toBe(
      driver,
    );
    expect(ledgerSeedIssue(ledger)).toBeUndefined();
    const long = {
      ...ledger,
      boards: ledger.boards.map((board) => ({
        ...board,
        entries: board.entries.map((entry) => ({ ...entry, driver: 'x'.repeat(281) })),
      })),
    };
    expect(ledgerSeedIssue(long)).toContain('driver is 1 to 280 characters');
  });
});

describe('who was there when a decision was recorded (ADR 0081)', () => {
  it('keeps what was raised on the way and whether the words changed, never a private second thought', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString({ ledger: true }) });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time');
    const answer = (peer: string, option: string, reason?: string): void => {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option,
        ...(reason !== undefined ? { reason } : {}),
      });
    };
    nextStep(host, 3); // consent
    // Alice changes her mind before the ballot opens: nobody saw it, so the record says nothing.
    answer('alice', 'object', 'Only thinking aloud');
    for (const peer of ['alice', 'bob']) answer(peer, 'agree');
    answer('carol', 'not-yet', 'When is on time?');
    nextStep(host); // back to questions
    accept(host, 'bob', {
      type: 'editNote',
      artifactId: 'proposals',
      noteId: proposal,
      text: 'We propose that we start at nine',
    });
    nextStep(host, 2); // consent, second pass
    for (const peer of ['alice', 'bob', 'carol']) answer(peer, 'agree');
    for (let guard = 0; guard < 4 && host.state.summary === null; guard += 1) {
      const moved = host.run('alice', { type: 'advanceStep' });
      if (!moved.accepted) break;
    }
    const decisions = host.state.artifacts.filter((card) => card.decision !== undefined);
    expect(decisions.length).toBeGreaterThan(0);
    for (const decision of decisions) {
      expect(decision).toMatchObject({
        text: 'We agreed that we start at nine',
        raised: {
          by: [{ name: 'Carol', option: 'not-yet', reason: 'When is on time?' }],
          changed: true,
        },
      });
      expect(JSON.stringify(decision)).not.toContain('thinking aloud');
    }
    const board = decisions.find((card) => card.stepId === '@board');
    expect(board === undefined ? '' : boardNoteLine(host.state, board)).toContain(
      'Raised before it was agreed: Carol said not yet: “When is on time?”. The proposal was changed, then agreed.',
    );
  });

  it('names who agreed and who left before the decision on the record and in its line', () => {
    const { host } = hostFor();
    host.knock({ peer: 'dee', name: 'Dee' });
    accept(host, 'alice', {
      type: 'admit',
      peer: 'dee',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
    });
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', 'We propose that we start on time');
    nextStep(host, 3); // consent
    accept(host, 'alice', { type: 'kick', peer: 'dee' });
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    accept(host, 'alice', { type: 'finishStructure' });
    const decision = host.state.artifacts.find(
      (artifact) => artifact.stepId === '@board' && artifact.artifactId === 'decisions',
    );
    expect(decision?.presence).toEqual({ agreed: ['Alice', 'Bob', 'Carol'], left: ['Dee'] });
    expect(boardNoteLine(host.state, decision!)).toContain(
      '[Agreed: Alice, Bob, Carol · Left before the decision: Dee]',
    );
    const entry = ledgerOf(host.state).boards.find((board) => board.id === 'decisions')?.entries[0];
    expect(entry?.presence).toEqual({ agreed: ['Alice', 'Bob', 'Carol'], left: ['Dee'] });
  });
});

describe('the words of a recorded decision', () => {
  it.each([
    ['We propose that, from May, we meet weekly', 'We agreed that, from May, we meet weekly'],
    ['we propose that we meet weekly', 'We agreed that we meet weekly'],
    ['We propose that: one host each week', 'We agreed that: one host each week'],
    ['We propose thatched roofs', 'We propose thatched roofs'],
    ['Meet weekly', 'Meet weekly'],
  ])('reads “%s” as “%s”', (proposed, decided) => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const proposal = postProposal(host, 'bob', proposed);
    nextStep(host, 3); // consent
    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: proposal,
        option: 'agree',
      });
    }
    accept(host, 'alice', { type: 'finishStructure' });
    const decisions = host.state.outputs.filter((value) => value.decision !== undefined);
    expect(decisions.map((value) => value.text)).toContain(decided);
  });
});

describe('folding a duplicate card (ADR 0080)', () => {
  it('says where a folded card went, and to take a card off when its twin is already agreed', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const kept = postProposal(host, 'bob', 'We propose that we meet on Fridays');
    const duplicate = postProposal(host, 'carol', 'We propose that Friday is our meeting day');
    const other = postProposal(host, 'alice', 'We propose that we keep a decision log');
    nextStep(host); // clarifying questions
    accept(host, 'carol', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: duplicate,
      into: kept,
    });
    // A question asked of the duplicate goes where its words went, as one already on it would.
    accept(host, 'alice', {
      type: 'postNote',
      artifactId: 'questions',
      text: 'Which Friday?',
      attachedTo: duplicate,
    });
    const asked = host.state.artifacts.find((value) => value.text === 'Which Friday?');
    expect(asked).toMatchObject({ attachedTo: kept, attachedFrom: duplicate });
    // An answer names only the question: it hangs where the question hangs.
    accept(host, 'bob', {
      type: 'postNote',
      artifactId: 'questions',
      text: 'Every Friday.',
      replyTo: asked?.noteId ?? '',
    });
    expect(host.state.artifacts.find((value) => value.text === 'Every Friday.')).toMatchObject({
      attachedTo: kept,
      replyTo: asked?.noteId,
    });
    // Two authors folding into each other at once: the second fold has nothing left to do.
    const before = host.state.artifacts.length;
    accept(host, 'bob', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: kept,
      into: duplicate,
    });
    expect(host.state.artifacts).toHaveLength(before);
    // Folding into a card that went elsewhere quotes the card that took it.
    const third = host.run('alice', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: other,
      into: duplicate,
    });
    expect(third).toMatchObject({
      accepted: false,
      reason: 'unknown-note',
      detail: `no live card ${duplicate} on proposals: it was folded into ${kept} (“We propose that we meet on Fridays”), use that card`,
    });
    nextStep(host, 2); // consent
    const verdict = host.run('bob', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: duplicate,
      option: 'agree',
    });
    expect(verdict).toMatchObject({ accepted: false, reason: 'unknown-note' });
    expect(verdict.accepted ? '' : verdict.detail).toContain(`folded into ${kept}`);

    for (const peer of ['alice', 'bob', 'carol']) {
      accept(host, peer, { type: 'choose', artifactId: 'verdict', noteId: kept, option: 'agree' });
      accept(host, peer, {
        type: 'choose',
        artifactId: 'verdict',
        noteId: other,
        option: peer === 'bob' ? 'not-yet' : 'agree',
        ...(peer === 'bob' ? { reason: 'Who keeps it?' } : {}),
      });
    }
    nextStep(host); // not yet: back to questions, with the agreed proposal settled
    const late = host.run('alice', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: other,
      into: kept,
    });
    expect(late).toMatchObject({ accepted: false, reason: 'unknown-note' });
    expect(late.accepted ? '' : late.detail).toContain('already agreed');
  });

  it('moves what was asked about a folded card to the card that took its words', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const kept = postProposal(host, 'bob', 'We propose that we meet on Fridays');
    const duplicate = postProposal(host, 'carol', 'We propose that Friday is our meeting day');
    const third = postProposal(host, 'alice', 'We propose that Fridays are for meeting');
    nextStep(host); // clarifying questions
    accept(host, 'alice', {
      type: 'postNote',
      artifactId: 'questions',
      text: 'Every Friday?',
      attachedTo: duplicate,
    });
    const fold = (peer: string, noteId: string, into: string): void => {
      accept(host, peer, { type: 'foldNote', artifactId: 'proposals', noteId, into });
    };
    fold('carol', duplicate, kept);
    fold('bob', kept, third);
    for (const values of [host.state.artifacts, host.state.outputs]) {
      expect(values.filter((value) => value.artifactId === 'questions')).toMatchObject([
        { text: 'Every Friday?', attachedTo: third, attachedFrom: duplicate },
      ]);
    }
  });

  it('folds a duplicate proposal into the one it repeats, keeping its words and leaving the round', () => {
    const { host } = hostFor();
    accept(host, 'alice', { type: 'start', string: consentString() });
    agreeFrame(host);
    const kept = postProposal(host, 'bob', 'We propose that we meet on Fridays');
    const duplicate = postProposal(host, 'carol', 'We propose that Friday is our meeting day');
    const third = postProposal(host, 'alice', 'We propose that we keep a decision log');
    // Proposals are held while composing: a fold would reveal them early.
    const early = host.run('carol', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: duplicate,
      into: kept,
    });
    expect(early.accepted).toBe(false);

    nextStep(host); // clarifying questions: the proposals are on the shared board
    const notMine = host.run('carol', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: kept,
      into: duplicate,
    });
    expect(notMine.accepted).toBe(false);
    expect(
      host.run('carol', {
        type: 'foldNote',
        artifactId: 'proposals',
        noteId: duplicate,
        into: duplicate,
      }).accepted,
    ).toBe(false);
    accept(host, 'carol', {
      type: 'foldNote',
      artifactId: 'proposals',
      noteId: duplicate,
      into: kept,
    });
    // Folding a card that holds folds moves them along, oldest first.
    accept(host, 'bob', { type: 'foldNote', artifactId: 'proposals', noteId: kept, into: third });

    const live = host.state.artifacts.filter((artifact) => artifact.artifactId === 'proposals');
    expect(live.map((card) => card.noteId)).toEqual([third]);
    expect(live[0]?.folded).toEqual([
      { owner: 'carol', noteId: duplicate, text: 'We propose that Friday is our meeting day' },
      { owner: 'bob', noteId: kept, text: 'We propose that we meet on Fridays' },
    ]);
    expect(live[0]?.version).toBe(1);
    const plan = host.state.string.structures[0] as StructurePlan;
    expect(
      consentStateOf(host.state, plan, 0, 'proposals').cards.map((card) => card.noteId),
    ).toEqual([third]);
    const proposals = plan.steps
      .find((step) => step.id === 'clarify')
      ?.artifacts.find((artifact) => artifact.id === 'proposals');
    if (proposals === undefined) throw new Error('no proposals declaration');
    const lines = linesOf(host.state, proposals, live, host.state.outputs, [proposals]);
    expect(lines.join('\n')).toContain(
      'also written by Carol: We propose that Friday is our meeting day',
    );
  });
});
