/**
 * The verdict board's view-model (ADR 0035 §7, ADR 0049): proposal version and metadata,
 * two-sided/clarify outcomes, earlier tallies in the trail, "no answer yet" named as such
 * (never as a not-yet verdict) and the room's lazy-consent rule shown on the step it applies to.
 */
import { describe, expect, it } from 'vitest';

import type { ArtifactView, ChoiceView, FlowView, RosterView } from '@libcon/agent-peer';

import { verdictBoardModel, verdictCardModel } from '#lib/surfaces/verdict-view';

const ROSTER: RosterView[] = [
  { peer: 'ada', name: 'Ada', roles: [], agent: false, capabilities: [] },
  { peer: 'bo', name: 'Bo', roles: [], agent: false, capabilities: [] },
  { peer: 'cy', name: 'Cy', roles: [], agent: false, capabilities: [] },
];

const OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

function choiceOf(overrides: Partial<ChoiceView> = {}): ChoiceView {
  return {
    artifactId: 'verdict',
    of: 'proposals',
    options: OPTIONS,
    consent: true,
    revealed: true,
    cards: [],
    ...overrides,
  };
}

const baseView = () => ({
  sealed: [
    { artifactId: 'verdict', kind: 'choice', cast: 2, reveal: 'step-end' as 'step-end' | 'gate' },
  ],
  roster: ROSTER,
  artifacts: [
    {
      artifactId: 'proposals',
      kind: 'notes',
      scope: 'participant' as const,
      label: 'Proposal',
      declarationLabel: 'Proposal',
      held: false,
      owner: 'bo',
      text: 'We propose that we meet on Fridays',
      entries: [],
      ownerName: 'Bo',
      stepId: 'resolve',
      noteId: 'n5',
      version: 2,
      confirmedVersion: 2,
      driver: 'We keep missing each other',
      review: '2027-01-15',
      rule: 'lazy-consent' as const,
    },
  ] as ArtifactView[],
  surface: { component: 'verdict-board', artifacts: ['proposals', 'verdict'] },
  stepId: 'consent',
  topicDefaults: null as FlowView['topicDefaults'],
});

const viewOf = (
  overrides: Partial<ReturnType<typeof baseView>> = {},
): ReturnType<typeof baseView> => ({ ...baseView(), ...overrides });

const card = {
  noteId: 'n5',
  text: 'We propose that we meet every other Friday',
  owner: 'bo',
  ownerName: 'Bo',
  tallies: [
    { option: 'agree', label: 'Agree', count: 2, voters: ['ada', 'bo'] },
    { option: 'not-yet', label: 'Not yet', count: 0, voters: [] },
    { option: 'object', label: 'Object', count: 0, voters: [] },
  ],
  mine: 'agree',
  version: 2,
  outcome: 'agreed' as const,
  noAnswer: [] as string[],
  lazyConsent: ['cy'],
  superseded: [
    {
      version: 1,
      tallies: [
        { option: 'agree', label: 'Agree', count: 2, voters: ['ada', 'bo'] },
        { option: 'not-yet', label: 'Not yet', count: 0, voters: [] },
        { option: 'object', label: 'Object', count: 1, voters: ['cy'] },
      ],
    },
  ],
  confirmed: true,
};

describe('verdict board view-model', () => {
  it('shows the card version, metadata, the old tally in the trail and who the lazy rule counted', () => {
    const model = verdictBoardModel(
      choiceOf({
        cards: [card],
        lazyConsentRule: { text: 'Silence at the deadline counts as consent.', by: 'Ada' },
      }),
      viewOf(),
      (id, fallback) => (id === 'agree' ? 'Agree' : fallback),
      'Consent',
    );
    expect(model.ariaLabel).toBe('Consent');
    expect(model.rangeLine).toContain('Consent to what you can live with');
    expect(model.lazyConsentRule).toEqual({
      text: 'Silence at the deadline counts as consent.',
      by: 'Ada',
    });
    const rendered = model.cards[0]!;
    expect(rendered).toMatchObject({
      noteId: 'n5',
      version: 2,
      outcome: 'agreed',
      label: 'Agreed',
      driver: 'We keep missing each other',
      review: '2027-01-15',
      rule: 'lazy-consent',
      confirmed: true,
      showVersion: true,
      noAnswerNames: [],
      lazyConsentNames: ['Cy'],
    });
    expect(rendered.detail).toContain('Everyone eligible agreed');
    expect(rendered.detail).toContain('lazy-consent rule');
    expect(rendered.superseded).toEqual([{ version: 1, summary: 'Agree: 2, Object: 1' }]);
  });

  it('names who has not answered as "No answer yet" and never as a not-yet verdict', () => {
    const model = verdictBoardModel(
      choiceOf({
        revealed: false,
        cards: [{ ...card, outcome: 'pending', noAnswer: ['ada', 'cy'] }],
      }),
      viewOf({ sealed: [{ artifactId: 'verdict', kind: 'choice', cast: 1, reveal: 'gate' }] }),
      (_id, fallback) => fallback,
    );
    const sealed = model.cards[0]!;
    expect(sealed.outcome).toBe('pending');
    expect(sealed.noAnswerNames).toEqual([]);
    expect(model.revealed).toBe(false);

    const open = verdictCardModel({
      card: { ...card, outcome: 'waiting', noAnswer: ['ada', 'cy'], tallies: card.tallies },
      revealed: true,
      reveal: 'gate',
      roster: ROSTER,
      proposalArtifactId: 'proposals',
      artifacts: viewOf().artifacts,
    });
    expect(open.noAnswerNames).toEqual(['Ada', 'Cy']);
    expect(open.label).toBe('Waiting for answers');
    expect(open.detail).toContain('not answered yet');
    expect(open.detail).not.toContain('Not yet');
  });

  it('routes not-yet back to questions and an unconfirmed amendment to awaiting resolution', () => {
    const clarify = verdictCardModel({
      card: {
        ...card,
        outcome: 'clarify',
        confirmed: false,
        tallies: [
          { option: 'agree', label: 'Agree', count: 1, voters: ['ada'] },
          { option: 'not-yet', label: 'Not yet', count: 1, voters: ['cy'] },
          { option: 'object', label: 'Object', count: 0, voters: [] },
        ],
      },
      revealed: true,
      reveal: 'step-end',
      roster: ROSTER,
      proposalArtifactId: 'proposals',
      artifacts: viewOf().artifacts,
      optionLabels: (_id, fallback) => fallback,
    });
    expect(clarify.outcome).toBe('clarify');
    expect(clarify.label).toBe('Back to questions');
    expect(clarify.route).toBe('questions');
    expect(clarify.rework).toBe(true);

    const awaiting = verdictCardModel({
      card: { ...card, outcome: 'awaiting', confirmed: false },
      revealed: true,
      reveal: 'step-end',
      roster: ROSTER,
      proposalArtifactId: 'proposals',
      artifacts: viewOf().artifacts,
      optionLabels: (_id, fallback) => fallback,
    });
    expect(awaiting.label).toBe('Awaiting resolution');
    expect(awaiting.detail).toContain('proposer has not confirmed');
    expect(awaiting.detail).toContain('Version 2');
    expect(awaiting.route).toBe('resolve');
  });

  it('shows a topic card’s outcome/time-box meta and hides version labels without old votes', () => {
    const topicArtifact = {
      ...baseView().artifacts[0]!,
      topic: true as const,
      outcome: 'decide' as const,
      timeBoxMinutes: 15,
    };
    const topicCard = { ...card, superseded: [], confirmed: false };
    const view = viewOf({
      artifacts: [topicArtifact],
      stepId: 'consent',
      topicDefaults: { defaultOutcome: 'explore', defaultMinutes: 10, minMinutes: {} },
    });
    const consent = verdictBoardModel(
      choiceOf({ cards: [topicCard] }),
      view,
      (_id, fallback) => fallback,
    );
    expect(consent.cards[0]).toMatchObject({
      topicMeta: 'Decide · 15 min',
      showVersion: false,
    });

    const resolved = verdictBoardModel(
      choiceOf({ cards: [topicCard] }),
      { ...view, stepId: 'resolve' },
      (_id, fallback) => fallback,
    );
    expect(resolved.cards[0]!.showVersion).toBe(true);
  });

  it('shows no lazy-consent banner unless the room agreed the rule and the step applies it', () => {
    const plain = verdictBoardModel(choiceOf({ cards: [card] }), viewOf(), (_id, f) => f);
    expect(plain.lazyConsentRule).toBeUndefined();
  });

  it('offers the range-of-tolerance disclosure on consent steps only', () => {
    const consent = verdictBoardModel(choiceOf({ cards: [card] }), viewOf(), (_id, f) => f);
    expect(consent.rangeOfTolerance).toMatchObject({
      summary: 'What can I live with?',
      text: expect.stringContaining('Object only when a proposal would harm the aim'),
    });
    expect(consent.rangeOfTolerance?.text).toContain("What I'd choose");
    expect(consent.rangeOfTolerance?.text).toContain('What I can live with');
    expect(consent.rangeOfTolerance?.text).toContain('Where we can agree');
    expect(consent.rangeOfTolerance?.ariaLabel).toContain('Where we can agree');

    const plain = verdictBoardModel(
      choiceOf({ consent: false, cards: [card] }),
      viewOf(),
      (_id, f) => f,
    );
    expect(plain.rangeOfTolerance).toBeNull();
  });
});
