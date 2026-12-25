/**
 * Recommendation 9 (Proposal Forming, Picture forming) and recommendation 10 (Focus-person
 * review): the structures validate, compose existing primitives for the democratic boundaries
 * (consent to the driver, open tuner/synthesiser/focus seats, role-scoped writers), and their
 * starter strings carry the draft into Consent Round v2.
 */
import { describe, expect, it } from 'vitest';

import { structurePlanSchema } from '@libcon/protocol';

import {
  FOCUS_REVIEW_ID,
  FOCUS_REVIEW_TEMPLATE_ID,
  PICTURE_FORMING_ID,
  PICTURE_FORMING_TEMPLATE_ID,
  PROPOSAL_FORMING_ID,
  PROPOSAL_FORMING_TEMPLATE_ID,
  buildTemplate,
  checkCarryOvers,
  findStructure,
  findTemplate,
  plansFor,
  structureDefinitionSchema,
  summarizeStructure,
  type StructureDefinition,
} from '../src/index.js';

function definitionOf(id: string): StructureDefinition {
  const structure = findStructure(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

function stepOf(definition: StructureDefinition, id: string) {
  const step = definition.steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`${definition.id} has no step ${id}`);
  return step;
}

function artifactOf(step: StructureDefinition['steps'][number], id: string) {
  const artifact = step.artifacts.find((candidate) => candidate.id === id);
  if (!artifact) throw new Error(`${step.id} has no artifact ${id}`);
  return artifact;
}

describe('Proposal forming (rec. 9)', () => {
  const definition = definitionOf(PROPOSAL_FORMING_ID);

  it('ships, validates, and credits its sociocratic sources in attribution', () => {
    expect(structureDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(definition.steps.map((step) => step.id)).toEqual([
      'driver',
      'driver-choose',
      'driver-sentence',
      'driver-consent',
      'information',
      'questions',
      'ideas',
      'draft',
      'consent',
    ]);
    expect(definition.attribution.note).toMatch(/Proposal Forming/);
    expect(definition.attribution.note).toMatch(/Many Voices One Song/);
    expect(definition.attribution.note).toMatch(/CC BY-SA/);
    expect(definition.attribution.note).not.toMatch(/Holacracy/i);
    expect(definition.produces).toEqual(['proposals']);
  });

  it('builds and consents to the three-slot driver sentence', () => {
    const pieces = artifactOf(stepOf(definition, 'driver'), 'driver-pieces');
    expect(pieces.kind).toMatchObject({
      kind: 'notes',
      slots: [
        { id: 'conditions', label: 'Conditions' },
        { id: 'effect', label: 'Effect' },
        { id: 'relevance', label: 'Relevance' },
      ],
      sentence: '{conditions} leading to {effect}, which matters because {relevance}',
    });
    expect(stepOf(definition, 'driver').surface?.component).toBe('statement-builder');
    const votes = artifactOf(stepOf(definition, 'driver-choose'), 'driver-votes');
    expect(votes.kind).toMatchObject({ kind: 'votes', perSlot: true });
    expect(artifactOf(stepOf(definition, 'driver-sentence'), 'driver')).toMatchObject({
      writer: 'facilitator',
      kind: { kind: 'notes', versioned: true },
    });
    expect(artifactOf(stepOf(definition, 'driver-sentence'), 'driver-pieces')).toMatchObject({
      held: false,
      readOnly: true,
    });
    expect(
      stepOf(definition, 'driver-sentence').artifacts.some(
        (artifact) => artifact.id === 'driver-votes',
      ),
    ).toBe(false);
    expect(stepOf(definition, 'driver-sentence').surface).toEqual({
      component: 'statement-builder',
      artifacts: ['driver-pieces', 'driver-votes'],
    });
    // The composer still has a writable driver artifact beside the statement surface.
    expect(artifactOf(stepOf(definition, 'driver-sentence'), 'driver').readOnly).not.toBe(true);
    expect(artifactOf(stepOf(definition, 'driver-consent'), 'driver')).toMatchObject({
      held: false,
      readOnly: true,
    });
    expect(stepOf(definition, 'driver-consent').loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'driver',
      questions: 'driver-sentence',
      resolve: 'driver-sentence',
      max: 3,
    });
    const consent = artifactOf(stepOf(definition, 'driver-consent'), 'driver-consent');
    expect(consent.kind).toMatchObject({
      kind: 'choice',
      of: 'driver',
      consent: true,
      options: [
        { id: 'agree', label: 'Agree' },
        { id: 'not-yet', label: 'Not yet' },
        { id: 'object', label: 'Object' },
      ],
    });
  });

  it('runs the four-zone info board, generative questions and attached ideas', () => {
    const info = artifactOf(stepOf(definition, 'information'), 'info');
    expect(info.kind).toMatchObject({
      kind: 'notes',
      zones: [
        { id: 'constraints', label: 'Constraints' },
        { id: 'resources', label: 'Resources' },
        { id: 'other-information', label: 'Other information' },
        { id: 'open-questions', label: 'Open questions' },
      ],
    });
    expect(stepOf(definition, 'information').surface).toMatchObject({
      component: 'template-board',
      board: 'info-zones',
      artifacts: ['info'],
    });
    const questions = artifactOf(stepOf(definition, 'questions'), 'questions');
    expect(questions).toMatchObject({ held: true, reveal: 'step-end', multiple: true });
    const ideas = artifactOf(stepOf(definition, 'ideas'), 'ideas');
    expect(ideas.kind).toMatchObject({ kind: 'notes', attachTo: 'questions' });
    // The questions and ideas stay visible read-only in the later steps rather than reopening.
    expect(artifactOf(stepOf(definition, 'ideas'), 'questions')).toMatchObject({
      held: false,
      readOnly: true,
    });
    expect(artifactOf(stepOf(definition, 'draft'), 'ideas')).toMatchObject({
      held: false,
      readOnly: true,
    });
  });

  it('lets one to three tuners take open seats and makes only they write the draft', () => {
    const draft = stepOf(definition, 'draft');
    expect(draft.roles).toEqual({ round: 1, pick: 'open', seats: 3 });
    const proposals = artifactOf(draft, 'proposals');
    expect(proposals).toMatchObject({
      writer: 'role',
      scope: 'participant',
      carry: 'group',
      multiple: true,
      kind: {
        kind: 'notes',
        prefix: 'We propose that ',
        versioned: true,
        review: true,
        driver: true,
        rules: ['lazy-consent'],
      },
    });
    for (const id of ['driver', 'driver-consent', 'info', 'questions', 'ideas']) {
      expect(artifactOf(draft, id)).toMatchObject({ readOnly: true, held: false });
    }
    const consentStep = stepOf(definition, 'consent');
    expect(consentStep.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'draft',
      resolve: 'draft',
      max: 3,
    });
    expect(artifactOf(consentStep, 'proposals')).toMatchObject({
      readOnly: true,
      carry: 'group',
    });
    expect(artifactOf(consentStep, 'proposals').writer).toBeUndefined();
    expect(artifactOf(consentStep, 'draft-consent').kind).toMatchObject({
      kind: 'choice',
      of: 'proposals',
      consent: true,
    });
    const plan = summarizeStructure(definition);
    expect(plan.steps.find((step) => step.id === 'draft')?.roles?.pick).toBe('open');
    expect(
      plan.steps
        .find((step) => step.id === 'draft')
        ?.artifacts.find((artifact) => artifact.id === 'proposals')?.writer,
    ).toBe('role');
  });

  it('ships the Proposal forming starter with consent inside the structure', () => {
    const template = findTemplate(PROPOSAL_FORMING_TEMPLATE_ID);
    if (!template) throw new Error('proposal-forming template missing');
    const string = buildTemplate(template);
    expect(string.steps.map((step) => step.structureId)).toEqual([PROPOSAL_FORMING_ID]);
    expect(string.steps[0]?.carryOver).toEqual([]);
    expect(checkCarryOvers(string, plansFor(string, findStructure))).toEqual([]);
  });
});

describe('Picture forming (rec. 9)', () => {
  const definition = definitionOf(PICTURE_FORMING_ID);

  it('ships consented dimensions, ideas attached to dimensions and synthesisers in open seats', () => {
    expect(structureDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(definition.steps.map((step) => step.id)).toEqual([
      'dimensions',
      'dimensions-consent',
      'ideas',
      'draft',
      'consent',
    ]);
    expect(definition.attribution.note).toMatch(/Many Voices One Song/);
    expect(definition.attribution.note).toMatch(/picture forming, proposal shaping and synthesis/);
    expect(definition.attribution.note).toMatch(/CC BY-SA/);
    expect(definition.attribution.url).toBe('https://sociocracyforall.org/');
    expect(definition.attribution.note).not.toMatch(/Holacracy/i);
    expect(definition.produces).toEqual(['proposals']);

    const dimensions = artifactOf(stepOf(definition, 'dimensions'), 'dimensions');
    expect(dimensions).toMatchObject({ held: true, reveal: 'step-end', multiple: true });
    expect(
      artifactOf(stepOf(definition, 'dimensions-consent'), 'dimensions-consent').kind,
    ).toMatchObject({ kind: 'choice', of: 'dimensions', consent: true });
    expect(stepOf(definition, 'dimensions-consent').loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'dimensions',
      questions: 'dimensions',
      resolve: 'dimensions',
      max: 3,
    });
    expect(stepOf(definition, 'consent').loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'draft',
      resolve: 'draft',
      max: 3,
    });
    expect(artifactOf(stepOf(definition, 'ideas'), 'ideas').kind).toMatchObject({
      kind: 'notes',
      attachTo: 'dimensions',
    });
    const draft = stepOf(definition, 'draft');
    expect(draft.roles).toEqual({ round: 1, pick: 'open', seats: 2 });
    expect(artifactOf(draft, 'proposals')).toMatchObject({
      writer: 'role',
      kind: { kind: 'notes', versioned: true, review: true },
    });

    const template = findTemplate(PICTURE_FORMING_TEMPLATE_ID);
    if (!template) throw new Error('picture-forming template missing');
    const string = buildTemplate(template);
    expect(string.steps.map((step) => step.structureId)).toEqual([PICTURE_FORMING_ID]);
    expect(checkCarryOvers(string, plansFor(string, findStructure))).toEqual([]);
  });
});

describe('Focus-person review (rec. 10)', () => {
  const definition = definitionOf(FOCUS_REVIEW_ID);

  it('ships, validates, and credits its sources without naming a trademarked method', () => {
    expect(structureDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(definition.steps.map((step) => step.id)).toEqual([
      'self',
      'reviewers',
      'sum-up',
      'consent',
    ]);
    expect(definition.attribution.note).toMatch(/Many Voices One Song/);
    expect(definition.attribution.url).toBe('https://sociocracyforall.org/');
    expect(definition.attribution.note).toMatch(/Peer Review/);
    expect(definition.attribution.note).toMatch(/CC BY-SA/);
    expect(definition.attribution.note).not.toMatch(/Holacracy/i);
    expect(definition.produces).toEqual(['proposals', 'sum-up']);
  });

  it('has the focus person take the single open seat to write self cards first, revealed first', () => {
    const self = stepOf(definition, 'self');
    expect(self.roles).toEqual({ round: 1, pick: 'open', seats: 1 });
    const selfFeedback = artifactOf(self, 'self-feedback');
    expect(selfFeedback).toMatchObject({
      writer: 'role',
      held: true,
      reveal: 'step-end',
      multiple: true,
      kind: {
        kind: 'notes',
        zones: [
          { id: 'did-well', label: 'Did well' },
          { id: 'could-improve', label: 'Could improve' },
        ],
      },
    });
  });

  it('lets reviewers (including invited guests) write held cards revealed together', () => {
    const reviewers = stepOf(definition, 'reviewers');
    expect(reviewers.roles).toBeUndefined();
    expect(artifactOf(reviewers, 'self-feedback')).toMatchObject({
      held: false,
      readOnly: true,
    });
    expect(artifactOf(reviewers, 'self-feedback').writer).toBeUndefined();
    const feedback = artifactOf(reviewers, 'feedback');
    expect(feedback).toMatchObject({
      held: true,
      reveal: 'step-end',
      multiple: true,
      scope: 'participant',
    });
    // A guest respondent writes only notes, so the single reviewer notes artifact is inviteable:
    // no writer restriction, no hiddenFrom.
    expect(feedback.writer).toBeUndefined();
    expect(feedback.hiddenFrom).toBeUndefined();
    expect(feedback.kind).toMatchObject({
      kind: 'notes',
      zones: [
        { id: 'did-well', label: 'Did well' },
        { id: 'could-improve', label: 'Could improve' },
      ],
    });
  });

  it('has the focus person sum up last and draft plan cards in the single open seat', () => {
    const sumUp = stepOf(definition, 'sum-up');
    expect(sumUp.roles).toEqual({ round: 1, pick: 'open', seats: 1, sameAs: 'self' });
    expect(artifactOf(sumUp, 'self-feedback')).toMatchObject({ readOnly: true, held: false });
    expect(artifactOf(sumUp, 'feedback')).toMatchObject({ readOnly: true, held: false });
    expect(artifactOf(sumUp, 'sum-up')).toMatchObject({ writer: 'role', multiple: true });
    expect(artifactOf(sumUp, 'proposals')).toMatchObject({
      writer: 'role',
      kind: {
        kind: 'notes',
        versioned: true,
        review: true,
        driver: true,
      },
    });
    const plan = summarizeStructure(definition);
    expect(plan.steps.find((step) => step.id === 'sum-up')?.roles?.seats).toBe(1);
    expect(
      plan.steps
        .find((step) => step.id === 'sum-up')
        ?.artifacts.find((artifact) => artifact.id === 'sum-up')?.writer,
    ).toBe('role');
    expect(plan.steps.find((step) => step.id === 'sum-up')?.roles?.sameAs).toBe('self');
    const consentStep = stepOf(definition, 'consent');
    expect(consentStep.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'sum-up',
      resolve: 'sum-up',
      max: 3,
    });
    expect(artifactOf(consentStep, 'proposals')).toMatchObject({ readOnly: true });
    expect(artifactOf(consentStep, 'proposals').writer).toBeUndefined();
    expect(artifactOf(consentStep, 'plan-consent').kind).toMatchObject({
      kind: 'choice',
      of: 'proposals',
      consent: true,
    });
  });

  it('ships the Focus-person review starter with consent inside the structure', () => {
    const template = findTemplate(FOCUS_REVIEW_TEMPLATE_ID);
    if (!template) throw new Error('focus-review template missing');
    const string = buildTemplate(template);
    expect(string.steps.map((step) => step.structureId)).toEqual([FOCUS_REVIEW_ID]);
    expect(checkCarryOvers(string, plansFor(string, findStructure))).toEqual([]);
  });
});

describe('roles.sameAs validation (ADR 0055)', () => {
  const base = {
    id: 'x-same-as-fixture',
    title: 'Same-as fixture',
    summary: 'A structure checking the seat binding.',
    attribution: { authors: 'Tests' },
    invitation: 'Who holds the seat?',
  } as const;
  const open = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    prompt: 'Take a seat.',
    grouping: { kind: 'all' as const },
    durationMs: 60_000,
    roles: { round: 1, pick: 'open' as const, seats: 1, ...extra },
  });

  it('accepts sameAs pointing at an earlier open-seat step and refuses bad targets', () => {
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [open('first'), open('second', { sameAs: 'first' })],
      }).success,
    ).toBe(true);
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [open('first', { sameAs: 'first' })],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [open('first'), open('second', { sameAs: 'missing' })],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [open('first'), open('second', { sameAs: 'third' }), open('third')],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [
          { ...open('first'), roles: { round: 1, pick: 'rotate' as const } },
          open('second', { sameAs: 'first' }),
        ],
      }).success,
    ).toBe(false);
    expect(
      structureDefinitionSchema.safeParse({
        ...base,
        steps: [
          open('first'),
          { ...open('second'), roles: { round: 1, pick: 'rotate' as const, sameAs: 'first' } },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('structurePlanSchema sameAs checks (ADR 0055)', () => {
  const base = {
    id: 'x-same-as-plan',
    title: 'Same-as plan',
    summary: 'A plan checking the seat binding.',
    attribution: { authors: 'Tests' },
    invitation: 'Who holds the seat?',
  } as const;
  const open = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    prompt: 'Take a seat.',
    grouping: { kind: 'all' as const },
    durationMs: 60_000,
    roles: { round: 1, pick: 'open' as const, seats: 1, ...extra },
  });
  const planOf = (steps: readonly Record<string, unknown>[]) =>
    summarizeStructure(structureDefinitionSchema.parse({ ...base, steps }));

  it('accepts a valid sameAs plan and refuses the four bad shapes', () => {
    const valid = planOf([open('first'), open('second', { sameAs: 'first' })]);
    expect(structurePlanSchema.safeParse(valid).success).toBe(true);

    const wrongPick = structuredClone(valid);
    (wrongPick.steps[1] as { roles?: Record<string, unknown> }).roles = {
      round: 1,
      pick: 'rotate',
      sameAs: 'first',
    };
    expect(structurePlanSchema.safeParse(wrongPick).success).toBe(false);

    const unknown = structuredClone(valid);
    (unknown.steps[1] as { roles: Record<string, unknown> }).roles.sameAs = 'missing';
    expect(structurePlanSchema.safeParse(unknown).success).toBe(false);

    const later = structuredClone(valid);
    (later.steps[1] as { roles: Record<string, unknown> }).roles.sameAs = 'second';
    expect(structurePlanSchema.safeParse(later).success).toBe(false);

    const nonOpenTarget = structuredClone(valid);
    (nonOpenTarget.steps[0] as { roles: Record<string, unknown> }).roles = {
      round: 1,
      pick: 'rotate',
    };
    expect(structurePlanSchema.safeParse(nonOpenTarget).success).toBe(false);
  });
});
