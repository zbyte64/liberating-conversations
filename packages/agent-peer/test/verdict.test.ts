import { describe, expect, it } from 'vitest';

import {
  consentOptionLabel,
  consentOptions,
  consentOutcomeFromTallies,
  reworkArtifactOf,
  reworkNotesFor,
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

  it('finds one option tally and derives the outcome from the object count', () => {
    const card = { tallies: tallies({ agree: 2, notYet: 1, object: 0 }) };
    expect(tallyOf(card, 'agree')?.count).toBe(2);
    expect(tallyOf(card, 'missing')).toBeUndefined();
    expect(consentOutcomeFromTallies(card.tallies)).toBe('agreed');
    expect(consentOutcomeFromTallies(tallies({ object: 1 }))).toBe('objected');
    expect(consentOutcomeFromTallies(tallies())).toBe('unanswered');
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
  });

  it('agrees a card nobody objects to, naming whoever asked to be heard first', () => {
    expect(verdictOf({ outcome: 'agreed', tallies: tallies({ agree: 3 }) }, true)).toEqual({
      outcome: 'agreed',
      label: 'Agreed',
      detail: 'No objections.',
      rework: false,
    });
    expect(verdictOf({ outcome: 'agreed', tallies: tallies({ notYet: 1 }) }, true)).toEqual({
      outcome: 'agreed',
      label: 'Agreed',
      detail: 'No objections; 1 person asked to be heard first.',
      rework: false,
    });
    expect(verdictOf({ outcome: 'agreed', tallies: tallies({ notYet: 2 }) }, true).detail).toBe(
      'No objections; 2 people asked to be heard first.',
    );
  });

  it('objects a card with any objection and opens it for rework', () => {
    expect(verdictOf({ outcome: 'objected', tallies: tallies({ object: 1 }) }, true)).toEqual({
      outcome: 'objected',
      label: 'Objected',
      detail: '1 objection.',
      rework: true,
    });
    expect(
      verdictOf({ outcome: 'objected', tallies: tallies({ object: 2, notYet: 1 }) }, true),
    ).toEqual({
      outcome: 'objected',
      label: 'Objected',
      detail: '2 objections; 1 person asked to be heard first.',
      rework: true,
    });
  });

  it('marks a card nobody answered as unanswered, never agreed', () => {
    expect(consentOutcomeFromTallies(tallies())).toBe('unanswered');
    expect(verdictOf({ tallies: tallies() }, true)).toEqual({
      outcome: 'unanswered',
      label: 'No one responded',
      detail: 'Nobody answered this card.',
      rework: false,
    });
    expect(verdictOf({ outcome: 'unanswered', tallies: tallies() }, true).label).toBe(
      'No one responded',
    );
  });

  it('derives the outcome from the tallies when the card carries no outcome yet', () => {
    expect(verdictOf({ tallies: tallies({ agree: 2 }) }, true)).toMatchObject({
      outcome: 'agreed',
      label: 'Agreed',
    });
    expect(verdictOf({ outcome: 'pending', tallies: tallies({ object: 1 }) }, true)).toMatchObject({
      outcome: 'objected',
      label: 'Objected',
      rework: true,
    });
  });
});

describe('rework notes', () => {
  const artifacts = [
    { artifactId: 'proposals', kind: 'notes', label: 'Proposals' },
    { artifactId: 'rework', kind: 'notes', attachTo: 'proposals', label: 'Rework notes' },
    { artifactId: 'rework', kind: 'notes', attachTo: 'proposals', label: 'Rework notes' },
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
      artifactId: 'rework',
      label: 'Rework notes',
    });
    expect(reworkArtifactOf(artifacts, 'nothing')).toBeUndefined();
    expect(reworkArtifactOf(artifacts, 'self')).toBeUndefined();
  });

  it('lists only live rework notes attached to one card', () => {
    const notes = [
      { artifactId: 'rework', noteId: 'n1', attachedTo: 'p1', text: 'Tighten the scope' },
      { artifactId: 'rework', noteId: 'n2', attachedTo: 'p1', text: '   ' },
      { artifactId: 'rework', noteId: 'n3', attachedTo: 'p2', text: 'Another card' },
      { artifactId: 'other', noteId: 'n4', attachedTo: 'p1', text: 'Elsewhere' },
    ];
    expect(reworkNotesFor(notes, 'rework', 'p1').map((note) => note.noteId)).toEqual(['n1']);
  });
});
