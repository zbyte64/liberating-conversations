import { describe, expect, it } from 'vitest';

import {
  consentOptionLabel,
  consentOptions,
  consentOutcomeFromTallies,
  noAnswerLabel,
  reworkArtifactOf,
  reworkNotesFor,
  RANGE_OF_TOLERANCE_LINE,
  tallyOf,
  verdictOf,
  type TallyLike,
} from '../src/verdict.js';

function tallies(counts: { agree?: number; notYet?: number; object?: number } = {}): TallyLike[] {
  return [
    { option: 'agree', label: 'Agree', count: counts.agree ?? 0, voters: [] },
    { option: 'not-yet', label: 'Not yet', count: counts.notYet ?? 0, voters: [] },
    { option: 'object', label: 'Object', count: counts.object ?? 0, voters: [] },
  ];
}

const OPTIONS = [
  { id: 'agree', label: 'yes' },
  { id: 'not-yet', label: 'later' },
  { id: 'object', label: 'no' },
];

describe('consent options', () => {
  it('keeps the fixed Agree / Not yet / Object wording whatever the declaration labels say', () => {
    expect(consentOptionLabel('agree', 'yes')).toBe('Agree');
    expect(consentOptionLabel('not-yet', 'later')).toBe('Not yet');
    expect(consentOptionLabel('object', 'no')).toBe('Object');
    expect(consentOptionLabel('other', 'Other')).toBe('Other');
  });

  it('lists agree, not yet and object in that order', () => {
    expect(consentOptions({ options: [OPTIONS[2]!, OPTIONS[0]!, OPTIONS[1]!] })).toEqual([
      { id: 'agree', label: 'Agree' },
      { id: 'not-yet', label: 'Not yet' },
      { id: 'object', label: 'Object' },
    ]);
  });

  it('derives the outcome from the object and not-yet counts', () => {
    const card = { tallies: tallies({ agree: 2, notYet: 1, object: 0 }) };
    expect(tallyOf(card, 'agree')?.count).toBe(2);
    expect(tallyOf(card, 'missing')).toBeUndefined();
    expect(consentOutcomeFromTallies(tallies({ agree: 2 }))).toBe('agreed');
    expect(consentOutcomeFromTallies(card.tallies)).toBe('clarify');
    expect(consentOutcomeFromTallies(tallies({ object: 1, notYet: 1 }))).toBe('objected');
    expect(consentOutcomeFromTallies(tallies())).toBe('unanswered');
  });

  it('says in words what consent means and how no-answer reads', () => {
    expect(RANGE_OF_TOLERANCE_LINE).toContain('can live with');
    expect(noAnswerLabel(['Ada', 'Bo'])).toBe('No answer yet: Ada, Bo.');
    expect(noAnswerLabel([])).toBe('');
  });
});

describe('consent outcome display', () => {
  it('is pending before the reveal and names when the verdict opens', () => {
    const card = { outcome: 'objected' as const, tallies: tallies({ object: 1 }) };
    expect(verdictOf(card, false)).toEqual({
      outcome: 'pending',
      label: 'Waiting for the reveal',
      detail: 'The verdict opens when this step ends.',
      rework: false,
    });
    expect(verdictOf(card, false, 'release').detail).toBe(
      'The verdict opens when the facilitator releases it.',
    );
    expect(verdictOf(card, false, 'gate').detail).toBe('The verdict opens when the gate closes.');
  });

  it('agrees a card every eligible person agreed to', () => {
    expect(verdictOf({ outcome: 'agreed', tallies: tallies({ agree: 3 }) }, true)).toEqual({
      outcome: 'agreed',
      label: 'Agreed',
      detail: 'Everyone eligible agreed (3 agreed).',
      rework: false,
      route: 'record',
    });
    expect(
      verdictOf(
        {
          outcome: 'agreed',
          tallies: tallies({ agree: 2 }),
          version: 2,
          lazyConsent: ['cy'],
        },
        true,
      ),
    ).toEqual({
      outcome: 'agreed',
      label: 'Agreed',
      detail:
        'Version 2. Everyone eligible agreed (2 agreed, 1 counted by the room’s lazy-consent rule).',
      rework: false,
      route: 'record',
    });
  });

  it('objects a card with any objection and opens it for resolve', () => {
    expect(verdictOf({ outcome: 'objected', tallies: tallies({ object: 1 }) }, true)).toEqual({
      outcome: 'objected',
      label: 'Objected',
      detail: '1 objection.',
      rework: true,
      route: 'resolve',
    });
    expect(
      verdictOf({ outcome: 'objected', tallies: tallies({ object: 2, notYet: 1 }) }, true),
    ).toEqual({
      outcome: 'objected',
      label: 'Objected',
      detail: '2 objections; 1 person asked to be heard first.',
      rework: true,
      route: 'resolve',
    });
  });

  it('routes not yet back to questions rather than treating it as agreement', () => {
    expect(verdictOf({ tallies: tallies({ agree: 3, notYet: 2 }) }, true)).toEqual({
      outcome: 'clarify',
      label: 'Back to questions',
      detail: '2 people ask to be heard before consenting.',
      rework: true,
      route: 'questions',
    });
  });

  it('waits on someone who has not answered and never shows them as not yet', () => {
    expect(
      verdictOf(
        {
          outcome: 'waiting',
          tallies: tallies({ agree: 1 }),
          version: 2,
          noAnswer: ['ada', 'bo'],
        },
        true,
      ),
    ).toEqual({
      outcome: 'waiting',
      label: 'Waiting for answers',
      detail: 'Version 2. 2 people have not answered yet; silence is not consent.',
      rework: false,
    });
    expect(verdictOf({ outcome: 'unanswered', tallies: tallies() }, true)).toEqual({
      outcome: 'unanswered',
      label: 'No one responded',
      detail: 'Nobody answered this card.',
      rework: false,
    });
  });

  it('explains a two-sided resolution still awaiting a clear or a confirmation', () => {
    expect(
      verdictOf(
        {
          outcome: 'awaiting',
          tallies: tallies({ agree: 2 }),
          version: 2,
          confirmed: false,
        },
        true,
      ),
    ).toEqual({
      outcome: 'awaiting',
      label: 'Awaiting resolution',
      detail: 'Version 2. The proposer has not confirmed the amended text yet.',
      rework: false,
      route: 'resolve',
    });
  });
});

describe('rework notes', () => {
  const artifacts = [
    { artifactId: 'proposals', kind: 'notes', label: 'Proposals' },
    { artifactId: 'amendments', kind: 'notes', attachTo: 'proposals', label: 'Amendments' },
    { artifactId: 'amendments', kind: 'notes', attachTo: 'proposals', label: 'Amendments' },
    {
      artifactId: 'framing',
      kind: 'notes',
      attachTo: 'proposals',
      label: 'Framing',
      writer: 'facilitator' as const,
    },
    { artifactId: 'self', kind: 'notes', attachTo: 'self', label: 'Self' },
  ];

  it('finds the participant notes artifact whose cards hang on the proposals', () => {
    expect(reworkArtifactOf(artifacts, 'proposals')).toEqual({
      artifactId: 'amendments',
      label: 'Amendments',
    });
    expect(reworkArtifactOf(artifacts, 'nothing')).toBeUndefined();
    expect(reworkArtifactOf(artifacts, 'self')).toBeUndefined();
  });

  it('lists only live rework notes attached to one card', () => {
    const notes = [
      { artifactId: 'amendments', noteId: 'n1', attachedTo: 'p1', text: 'Tighten the scope' },
      { artifactId: 'amendments', noteId: 'n2', attachedTo: 'p1', text: '   ' },
      { artifactId: 'amendments', noteId: 'n3', attachedTo: 'p2', text: 'Another card' },
      { artifactId: 'other', noteId: 'n4', attachedTo: 'p1', text: 'Elsewhere' },
    ];
    expect(reworkNotesFor(notes, 'amendments', 'p1').map((note) => note.noteId)).toEqual(['n1']);
  });
});
