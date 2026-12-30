import { describe, expect, it } from 'vitest';

import { SOURCE_REQUIRED_DETAIL, type Artifact, type GuestView } from '@libcon/engine';

import { GuestSession } from '../src/lib/guest-session';
import {
  guestChoiceView,
  guestConsentSentence,
  guestNoteCards,
  guestNotePostSource,
  guestScoreView,
  guestStatusLine,
  guestZoneOf,
  hasAnswered,
} from '../src/lib/guest-view';

function artifact(overrides: Partial<Artifact> & Pick<Artifact, 'artifactId' | 'text'>): Artifact {
  return {
    stepId: 's1',
    owner: 'g1',
    scope: 'participant',
    updatedAt: 1,
    ...overrides,
  };
}

function baseView(overrides: Partial<GuestView> = {}): GuestView {
  return {
    peer: 'g1',
    name: 'Outside',
    roomTitle: 'Room title',
    ask: {
      structureName: 'Structure',
      stepTitle: 'Step',
      prompt: 'Tell us one thing.',
      artifactId: 'notes',
      label: 'Reactions',
      kind: 'notes',
    },
    consented: true,
    open: true,
    values: [],
    ...overrides,
  };
}

describe('guest page copy and status', () => {
  it('states the consent sentence without implying anonymity', () => {
    const sentence = guestConsentSentence({});
    expect(sentence).toContain('marked as from a guest');
    expect(sentence).toContain('with the name you were invited under');
    expect(sentence).toContain('change or remove it until the step closes');
  });

  it('does not promise a shown name on an anonymous survey', () => {
    const sentence = guestConsentSentence({ anonymous: true });
    expect(sentence).toContain('without your name');
    expect(sentence).not.toContain('name you were invited under');
  });

  it('reports waiting, open and closed states', () => {
    expect(guestStatusLine(baseView({ consented: false, open: false }))).toBe(
      'Waiting for your consent.',
    );
    expect(guestStatusLine(baseView({ open: false }))).toContain('This step is closed.');
    expect(guestStatusLine(baseView())).toContain('Your answer has not been sent yet.');
    expect(
      hasAnswered(baseView({ values: [artifact({ artifactId: 'notes', text: 'Answer' })] })),
    ).toBe(true);
  });
});

describe('guest answer rendering', () => {
  it('builds a ScorePanel view with the guest’s own levels and no totals', () => {
    const view = baseView({
      ask: {
        structureName: 'Structure',
        stepTitle: 'Survey',
        prompt: 'Answer.',
        artifactId: 'survey',
        label: 'Survey',
        kind: 'score',
        scale: '1-5',
        questions: [{ id: 'q1', label: 'How?' }],
        anonymous: true,
      },
      values: [
        artifact({
          artifactId: 'survey',
          text: JSON.stringify({ answers: { q1: 4 } }),
        }),
      ],
    });
    const score = guestScoreView(view);
    expect(score).toMatchObject({
      artifactId: 'survey',
      form: 'questions',
      scale: '1-5',
      anonymous: true,
      revealed: false,
    });
    expect(score?.items).toHaveLength(1);
    expect(score?.items[0]).toMatchObject({
      key: 'q1',
      text: 'How?',
      mine: { q1: 4 },
      spreads: [],
    });
  });

  it('builds choice cards with the guest’s own choice, and no tallies', () => {
    const view = baseView({
      ask: {
        structureName: 'Structure',
        stepTitle: 'Choose',
        prompt: 'Pick one.',
        artifactId: 'pick',
        label: 'Pick',
        kind: 'choice',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' },
        ],
        cards: [{ noteId: 'n1', text: 'Card' }],
      },
      values: [artifact({ artifactId: 'pick', text: JSON.stringify({ n1: 'yes' }) })],
    });
    const choice = guestChoiceView(view);
    expect(choice?.options.map((option) => option.label)).toEqual(['Yes', 'No']);
    expect(choice?.cards).toEqual([{ noteId: 'n1', text: 'Card', mine: 'yes' }]);
    expect(JSON.stringify(choice)).not.toContain('tally');
  });

  it('passes a card’s source to guest choice and score cards', () => {
    const source = { url: 'https://example.org/report', cite: 'their 2026 annual report' };
    const choice = guestChoiceView(
      baseView({
        ask: {
          structureName: 'Structure',
          stepTitle: 'Choose',
          prompt: 'Pick one.',
          artifactId: 'pick',
          label: 'Pick',
          kind: 'choice',
          options: [{ id: 'yes', label: 'Yes' }],
          cards: [{ noteId: 'n1', text: 'Card', source }],
        },
      }),
    );
    expect(choice?.cards[0]).toMatchObject({ noteId: 'n1', text: 'Card', source });

    const score = guestScoreView(
      baseView({
        ask: {
          structureName: 'Structure',
          stepTitle: 'Score',
          prompt: 'Score it.',
          artifactId: 'score',
          label: 'Score',
          kind: 'score',
          scale: '1-5',
          criteria: [{ id: 'c1', label: 'Useful' }],
          cards: [{ noteId: 'n1', text: 'Card', source }],
        },
      }),
    );
    expect(score?.items[0]).toMatchObject({ key: 'n1', text: 'Card', source });
  });

  it('checks a guest note source only when the ask declares sources', () => {
    const ask = baseView().ask;
    const required = baseView({ ask: { ...ask, sources: 'required' } });
    expect(guestNotePostSource(required, { url: '', cite: '' })).toEqual({
      ok: false,
      detail: SOURCE_REQUIRED_DETAIL,
    });
    expect(
      guestNotePostSource(required, {
        url: 'https://example.org/report',
        cite: 'their 2026 annual report',
      }),
    ).toEqual({
      ok: true,
      source: { url: 'https://example.org/report', cite: 'their 2026 annual report' },
    });
    expect(
      guestNotePostSource(baseView({ ask: { ...ask, sources: 'optional' } }), {
        url: '',
        cite: '',
      }),
    ).toEqual({
      ok: true,
    });
    expect(
      guestNotePostSource(baseView(), { url: 'https://example.org/report', cite: '' }),
    ).toEqual({ ok: true });
  });

  it('lists the guest’s own note cards with an optional zone and ignores deleted ones', () => {
    const view = baseView({
      values: [
        artifact({ artifactId: 'notes', noteId: 'n1', text: 'First', zone: 'did-well' }),
        artifact({ artifactId: 'notes', noteId: 'n2', text: 'Gone', deleted: true }),
      ],
      ask: {
        structureName: 'Structure',
        stepTitle: 'Step',
        prompt: 'Tell us one thing.',
        artifactId: 'notes',
        label: 'Reactions',
        kind: 'notes',
        zones: [
          { id: 'did-well', label: 'Did well', prompt: 'What should they keep doing?' },
          { id: 'could-improve', label: 'Could improve' },
        ],
      },
    });
    expect(guestNoteCards(view)).toEqual([{ noteId: 'n1', text: 'First', zone: 'did-well' }]);
    expect(guestZoneOf(view, 'did-well')).toEqual({
      id: 'did-well',
      label: 'Did well',
      prompt: 'What should they keep doing?',
    });
    expect(guestZoneOf(view, 'could-improve')).toEqual({
      id: 'could-improve',
      label: 'Could improve',
    });
    expect(guestZoneOf(view, undefined)).toBeUndefined();
  });
});

describe('GuestSession', () => {
  it('accepts only the projection and refusals, and sends commands on the flow topic', () => {
    const sent: Array<{ topic: string; payload: Record<string, unknown> }> = [];
    const session = new GuestSession({ seat: 'ab'.repeat(64) });
    session.attach({
      app: (topic, payload) => {
        sent.push({ topic, payload });
        return Promise.resolve();
      },
    });
    let changes = 0;
    session.onChange(() => {
      changes += 1;
    });
    session.receive('flow', {
      type: 'flow-event',
      events: [{ seq: 1, event: { type: 'artifactPosted', artifact: {} } }],
    });
    expect(session.view).toBeNull();
    const view = baseView();
    session.receive('flow', { type: 'flow-guest', view });
    expect(session.view).toEqual(view);
    session.receive('flow', {
      type: 'flow-refusal',
      command: 'postNote',
      reason: 'guest-consent',
      detail: 'agree first',
    });
    expect(session.refusal).toMatchObject({ reason: 'guest-consent' });
    session.command({ type: 'giveConsent' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      topic: 'flow',
      payload: { type: 'flow-command', command: 'giveConsent', payload: { type: 'giveConsent' } },
    });
    expect(changes).toBe(2);
  });

  it('claims with the guest secret through flow-identity once attached', () => {
    const sent: Array<Record<string, unknown>> = [];
    const secret = 'cd'.repeat(32);
    const session = new GuestSession({ seat: 'ab'.repeat(32), secret, name: 'Outside' });
    session.attach(
      {
        app: (_topic, payload) => {
          sent.push(payload);
          return Promise.resolve();
        },
      },
      'g1',
    );
    session.claim();
    expect(sent[0]).toEqual({
      type: 'flow-identity',
      peer: 'g1',
      secret,
      name: 'Outside',
    });
  });
});
