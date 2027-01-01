import { describe, expect, it } from 'vitest';

import {
  assembleStatement,
  assembleSentence,
  canAddDot,
  cardDotCount,
  cardVoters,
  dotsUsedInSlot,
  myCardDots,
  rankSlotCards,
  sentenceParts,
  slotAllocation,
  slotDotCounts,
  slotFullText,
  slotPicks,
  slotPrefix,
  slotTail,
  type DotCountLike,
  type DotLike,
  type SlotLike,
  type StatementCardInput,
} from '../src/statement.js';
import { planForStructure } from '../src/flow-session.js';
import type { Artifact } from '@libcon/engine';

const SLOTS: SlotLike[] = [
  { id: 'who', label: 'Who', prefix: 'will ' },
  { id: 'what', label: 'What', prefix: 'do ' },
];

const card = (
  noteId: string,
  slot: string,
  text: string,
  dots = 0,
  owner = 'ada',
  ownerName = 'Ada',
): StatementCardInput => ({
  artifactId: 'lines',
  noteId,
  owner,
  ownerName,
  text,
  slot,
  dots,
});

describe('sentence composer prefixes and tails', () => {
  it('joins the artifact prefix and the slot prefix in order', () => {
    expect(slotPrefix({ prefix: 'We ', slots: SLOTS }, 'who')).toBe('We will ');
    expect(slotPrefix({ slots: SLOTS }, 'what')).toBe('do ');
    expect(slotPrefix({ prefix: 'We ' }, 'who')).toBe('We ');
    expect(slotPrefix({}, 'who')).toBe('');
  });

  it('shows only the tail in the field and stores the full sentence once', () => {
    expect(slotTail('We will Ada', 'We will ')).toBe('Ada');
    expect(slotTail('Ada', 'We will ')).toBe('Ada');
    expect(slotTail('We will Ada', '')).toBe('We will Ada');
    expect(slotFullText(' Ada ', 'We will ')).toBe('We will Ada');
    expect(slotFullText('We will Ada', 'We will ')).toBe('We will Ada');
    expect(slotFullText('   ', 'We will ')).toBe('');
    expect(slotFullText(' Ada ', '')).toBe('Ada');
  });
});

const TARGET = { artifactId: 'lines', noteId: 'n1', owner: 'ada' };

describe('per-slot dots', () => {
  const totals: DotCountLike[] = [
    { forOwner: 'ada', forId: 'lines', forNote: 'n1', dots: 2, voters: ['ada', 'bo'] },
    { forOwner: 'bo', forId: 'lines', forNote: 'n2', dots: 1, voters: ['bo'] },
  ];
  const mine: DotLike[] = [
    { forOwner: 'ada', forId: 'lines', forNote: 'n1' },
    { forOwner: 'ada', forId: 'lines', forNote: 'n1' },
  ];

  it('reads a card dot total and its voters', () => {
    expect(cardDotCount(TARGET, totals)).toBe(2);
    expect(cardVoters(TARGET, totals)).toEqual(['ada', 'bo']);
    expect(cardDotCount({ artifactId: 'lines', noteId: 'n9', owner: 'ada' }, totals)).toBe(0);
    expect(cardVoters({ artifactId: 'lines', noteId: 'n9', owner: 'ada' }, totals)).toEqual([]);
  });

  it('counts only my dots on a card and within a slot', () => {
    expect(myCardDots(TARGET, mine)).toBe(2);
    expect(myCardDots({ artifactId: 'lines', noteId: 'n2', owner: 'ada' }, mine)).toBe(0);
    const cards = [
      { artifactId: 'lines', noteId: 'n1', owner: 'ada', slot: 'who' },
      { artifactId: 'lines', noteId: 'n2', owner: 'bo', slot: 'what' },
    ];
    expect(dotsUsedInSlot('who', cards, mine)).toBe(2);
    expect(dotsUsedInSlot('what', cards, mine)).toBe(0);
  });

  it('turns a votes declaration into dots per slot and per card', () => {
    expect(slotAllocation({})).toEqual({ dots: 3, perCard: null });
    expect(slotAllocation({ jar: 10, step: 5 })).toEqual({ dots: 2, perCard: null });
    expect(slotAllocation({ jar: 7, step: 2, maxPerEntry: 5 })).toEqual({
      dots: 3,
      perCard: 2,
    });
    expect(slotAllocation({ jar: 4, step: 2, maxPerEntry: 2 })).toEqual({
      dots: 2,
      perCard: 1,
    });
  });

  it('refuses another dot when the slot allocation or the card cap is spent', () => {
    expect(canAddDot({ usedInSlot: 2, allowedInSlot: 2, myOnCard: 0, perCard: null })).toBe(false);
    expect(canAddDot({ usedInSlot: 1, allowedInSlot: 2, myOnCard: 1, perCard: 1 })).toBe(false);
    expect(canAddDot({ usedInSlot: 1, allowedInSlot: 2, myOnCard: 1, perCard: 2 })).toBe(true);
    expect(canAddDot({ usedInSlot: 0, allowedInSlot: 0, myOnCard: 0, perCard: null })).toBe(false);
  });
});

describe('the per-slot vote that decides the statement', () => {
  const steps = planForStructure('statement-builder').structures[0]?.steps ?? [];
  const ballot = (
    stepId: string,
    artifactId: string,
    owner: string,
    notes: string[],
  ): Artifact => ({
    stepId,
    artifactId,
    owner,
    scope: 'participant',
    text: JSON.stringify(notes.map((note) => ({ for: 'bo', entry: 'pieces', note, side: 'yes' }))),
    updatedAt: 1,
  });

  it('lets a rework round’s vote replace the first one instead of adding to it', () => {
    const first = [
      ballot('choose', 'slot-dots', 'ada', ['n1']),
      ballot('choose', 'slot-dots', 'bo', ['n1']),
    ];
    expect(slotDotCounts(steps, 'pieces', first)).toEqual(new Map([['n1', 2]]));
    const reworked = [...first, ballot('rework', 'rework-dots', 'ada', ['n2'])];
    expect(slotDotCounts(steps, 'pieces', reworked)).toEqual(new Map([['n2', 1]]));
  });

  it('keeps the first vote when nobody voted in the rework round', () => {
    const values = [
      ballot('choose', 'slot-dots', 'ada', ['n1']),
      ballot('rework', 'rework-dots', 'bo', []),
    ];
    expect(slotDotCounts(steps, 'pieces', values)).toEqual(new Map([['n1', 1]]));
  });
});

describe('ranking cards within a slot', () => {
  it('puts the most dotted first and keeps write order on ties', () => {
    const cards = [
      card('a', 'who', 'Ada', 1),
      card('b', 'who', 'Bo', 3),
      card('c', 'who', 'Cy', 1),
    ];
    expect(rankSlotCards(cards).map((entry) => entry.noteId)).toEqual(['b', 'a', 'c']);
    expect(rankSlotCards(cards).map((entry) => entry.order)).toEqual([1, 0, 2]);
  });
});

describe('assembling the sentence', () => {
  it('fills every placeholder with its slot most-voted card', () => {
    const cards = [
      card('a', 'who', 'Ada', 1),
      card('b', 'who', 'Bo', 2),
      card('c', 'what', 'run', 3),
      card('d', 'what', 'rest', 1),
    ];
    const result = assembleStatement('We will {who} do {what}', SLOTS, cards);
    expect(result.complete).toBe(true);
    expect(result.sentence).toBe('We will Bo do run');
    expect(result.missing).toEqual([]);
    expect(result.tiedSlots).toEqual([]);
    expect(result.slots.map((pick) => pick.winner?.noteId)).toEqual(['b', 'c']);
  });

  it('breaks a tie at the top by write order, and says which slots tied', () => {
    const cards = [
      card('first', 'who', 'Ada', 2),
      card('second', 'who', 'Bo', 2),
      card('third', 'what', 'run', 2),
      card('fourth', 'what', 'rest', 3),
    ];
    const result = assembleStatement('We will {who} do {what}', SLOTS, cards);
    expect(result.sentence).toBe('We will Ada do rest');
    expect(result.tiedSlots).toEqual(['who']);
    const who = result.slots[0];
    expect(who?.winner?.noteId).toBe('first');
    expect(who?.tied.map((entry) => entry.noteId)).toEqual(['first', 'second']);
  });

  it('says a connecting word once when a card repeats it', () => {
    const template = '{who} do {what} so that all';
    const said = (text: string) =>
      assembleStatement(`We so that {who}`, SLOTS, [card('a', 'who', text)]).sentence;
    expect(said('So that more are heard')).toBe('We so that more are heard');
    expect(said('that day comes')).toBe('We so that day comes');
    expect(said('so much is heard')).toBe('We so that so much is heard');
    // A card that says nothing else keeps its words, and words elsewhere in it are left alone.
    expect(said('so that')).toBe('We so that so that');
    expect(assembleStatement(template, SLOTS, [card('b', 'what', 'we do so')]).sentence).toBe(
      '[Who] do we do so so that all',
    );
  });

  it('settles a tie with no votes yet by write order too', () => {
    const cards = [card('first', 'who', 'Ada'), card('second', 'who', 'Bo')];
    const result = assembleStatement('{who} do {what}', SLOTS, cards);
    expect(result.slots[0]?.winner?.noteId).toBe('first');
    expect(result.tiedSlots).toEqual(['who']);
    expect(result.sentence).toBe('Ada do [What]');
  });

  it('shows the slot label as a gap for an empty slot, never a raw token', () => {
    const cards = [card('b', 'who', 'Bo', 2)];
    const result = assembleStatement('We will {who} do {what}', SLOTS, cards);
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual(['what']);
    expect(result.sentence).toBe('We will Bo do [What]');
    expect(result.parts).toEqual([
      { kind: 'text', text: 'We will ' },
      { kind: 'slot', slot: 'who', label: 'Who', text: 'Bo', missing: false },
      { kind: 'text', text: ' do ' },
      { kind: 'slot', slot: 'what', label: 'What', text: '[What]', missing: true },
    ]);
    expect(result.slots[1]?.winner).toBeNull();
    expect(result.slots[1]?.cards).toEqual([]);
  });

  it('leaves the template untouched when every slot is empty', () => {
    const result = assembleStatement('We will {who} do {what}', SLOTS, []);
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual(['who', 'what']);
    expect(result.tiedSlots).toEqual([]);
    expect(result.sentence).toBe('We will [Who] do [What]');
  });

  it('splits a templated sentence into text and slot parts', () => {
    const picks = slotPicks(SLOTS, [card('a', 'who', 'Ada', 1), card('b', 'what', 'run', 1)]);
    expect(sentenceParts('We will {who} do {what}', picks)).toEqual([
      { kind: 'text', text: 'We will ' },
      { kind: 'slot', slot: 'who', label: 'Who', text: 'Ada', missing: false },
      { kind: 'text', text: ' do ' },
      { kind: 'slot', slot: 'what', label: 'What', text: 'run', missing: false },
    ]);
    expect(
      sentenceParts(undefined, picks)
        .map((part) => part.text)
        .join(''),
    ).toBe('Ada run');
  });

  it('ignores cards in slots the statement does not declare', () => {
    const cards = [card('a', 'who', 'Ada', 2), card('b', 'when', 'Ignored', 99)];
    const picks = slotPicks(SLOTS, cards);
    expect(picks[0]?.winner?.noteId).toBe('a');
    expect(picks[1]?.winner).toBeNull();
    expect(picks.flatMap((pick) => pick.cards).map((entry) => entry.noteId)).toEqual(['a']);
  });

  it('falls back to joining the winners when there is no sentence template', () => {
    const pick = slotPicks(SLOTS, [card('a', 'who', 'Ada', 1), card('b', 'what', 'run', 1)]);
    expect(assembleSentence(undefined, pick)).toBe('Ada run');
    expect(assembleSentence('  ', pick)).toBe('Ada run');
  });
});
