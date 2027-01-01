import { describe, expect, it } from 'vitest';

import type { BoardCard } from '#lib/surfaces/board';
import { sealedSentence, sealedOf } from '#lib/surfaces/sealed';
import {
  effectiveTopicMeta,
  rankTopics,
  topicColumns,
  topicLaneEntries,
  topicLaneGuide,
  topicLaneOf,
  topicMetaLine,
  topicOutcomeLabel,
  topicOutcomeOf,
  topicQueue,
  topicRoundOf,
  topicShownColumns,
  topicStatusAt,
  topicStructureHasRounds,
  topicTimeBoxEdit,
  topicVotesFromDots,
  topicVotesFromRungs,
} from '#lib/surfaces/topics';

function card(noteId: string): BoardCard {
  return {
    artifactId: 'topics',
    noteId,
    owner: 'ada',
    ownerName: 'Ada',
    text: noteId,
    stepId: 'vote',
    bornStepId: 'topics',
    held: false,
  };
}

const cards = [card('a'), card('b'), card('c'), card('d')];

describe('the topic queue helper', () => {
  it('keeps write order and reports no current topic while votes are sealed', () => {
    const queue = topicQueue({
      cards,
      votesByNote: { a: 3, b: 1, c: 2 },
      revealed: false,
      round: 2,
    });
    expect(queue.sealed).toBe(true);
    expect(queue.round).toBe(0);
    expect(queue.currentNoteId).toBeUndefined();
    expect(queue.topics.map((entry) => entry.card.noteId)).toEqual(['a', 'b', 'c', 'd']);
    expect(queue.topics.every((entry) => entry.status === 'to-discuss')).toBe(true);
  });

  it('orders topics by revealed votes, most first', () => {
    const ranked = rankTopics(cards, { a: 1, b: 3, c: 2, d: 4 });
    expect(ranked.map((entry) => entry.card.noteId)).toEqual(['d', 'b', 'c', 'a']);
    expect(ranked.map((entry) => entry.rank)).toEqual([1, 2, 3, 4]);
    expect(ranked.map((entry) => entry.votes)).toEqual([4, 3, 2, 1]);
  });

  it('keeps write order on ties', () => {
    expect(rankTopics(cards, { a: 2, b: 2, c: 1, d: 2 }).map((entry) => entry.card.noteId)).toEqual(
      ['a', 'b', 'd', 'c'],
    );
    expect(rankTopics(cards, { a: 0, b: 0, c: 0, d: 0 }).map((entry) => entry.card.noteId)).toEqual(
      ['a', 'b', 'c', 'd'],
    );
  });

  it('keeps write order when nobody voted at all', () => {
    expect(rankTopics(cards, {}).map((entry) => entry.card.noteId)).toEqual(['a', 'b', 'c', 'd']);
    const queue = topicQueue({ cards, votesByNote: {}, revealed: true, round: 0 });
    expect(queue.sealed).toBe(false);
    expect(queue.topics.map((entry) => entry.card.noteId)).toEqual(['a', 'b', 'c', 'd']);
    expect(queue.topics.every((entry) => entry.status === 'to-discuss')).toBe(true);
  });

  it('marks earlier ranks discussed and round k’s k-th ranked card as discussing', () => {
    const votes = { a: 1, b: 4, c: 2, d: 3 };
    const first = topicQueue({ cards, votesByNote: votes, revealed: true, round: 1 });
    expect(first.topics.map((entry) => entry.card.noteId)).toEqual(['b', 'd', 'c', 'a']);
    expect(first.topics.map((entry) => entry.status)).toEqual([
      'discussing',
      'to-discuss',
      'to-discuss',
      'to-discuss',
    ]);
    expect(first.currentNoteId).toBe('b');

    const second = topicQueue({ cards, votesByNote: votes, revealed: true, round: 2 });
    expect(second.currentNoteId).toBe('d');
    expect(second.topics.map((entry) => entry.status)).toEqual([
      'discussed',
      'discussing',
      'to-discuss',
      'to-discuss',
    ]);

    const fourth = topicQueue({ cards, votesByNote: votes, revealed: true, round: 4 });
    expect(fourth.currentNoteId).toBe('a');
    expect(fourth.topics.map((entry) => entry.status)).toEqual([
      'discussed',
      'discussed',
      'discussed',
      'discussing',
    ]);
  });

  it('marks every topic discussed and names no current topic past the last rank', () => {
    const queue = topicQueue({
      cards,
      votesByNote: { a: 4, b: 3, c: 2, d: 1 },
      revealed: true,
      round: 6,
    });
    expect(queue.currentNoteId).toBeUndefined();
    expect(queue.topics.every((entry) => entry.status === 'discussed')).toBe(true);
    expect(topicStatusAt(1, 6)).toBe('discussed');
  });

  it('derives round k from multi-round steps and rN step ids, and 0 outside discussion', () => {
    expect(topicRoundOf({ round: 2, rounds: 4, stepId: 'discuss' }, true)).toBe(2);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'r3' }, true)).toBe(3);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'r5' }, true)).toBe(5);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'r2-debate' }, true)).toBe(2);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'poll' }, true)).toBe(1);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'vote' }, false)).toBe(0);
    expect(topicRoundOf({ round: 1, rounds: 1, stepId: 'r3' }, false)).toBe(0);
  });

  it('reads dot counts from an earlier vote rung, never from unrelated rungs', () => {
    const notes = new Set(['a', 'b', 'c']);
    const votes = topicVotesFromRungs(
      [
        { artifactId: 'topics', entries: [{ noteId: 'a' }, { noteId: 'b' }] },
        {
          artifactId: 'topics',
          entries: [
            { noteId: 'a', dots: 2 },
            { noteId: 'b', dots: 1 },
          ],
        },
        { artifactId: 'other', entries: [{ noteId: 'c', dots: 9 }] },
      ],
      notes,
      'topics',
    );
    expect(votes).toEqual({ a: 2, b: 1 });
  });

  it('maps declared zones to queue roles by id, label, then position', () => {
    const byId = [
      { id: 'discussed', label: 'Done' },
      { id: 'to-discuss', label: 'Queue' },
      { id: 'discussing', label: 'Now' },
    ];
    expect(topicColumns(byId).map((column) => column.role)).toEqual([
      'discussed',
      'to-discuss',
      'discussing',
    ]);
    const byLabel = [
      { id: 'first', label: 'To discuss' },
      { id: 'second', label: 'Discussing' },
      { id: 'third', label: 'Discussed' },
    ];
    expect(topicColumns(byLabel).map((column) => column.role)).toEqual([
      'to-discuss',
      'discussing',
      'discussed',
    ]);
    const byPosition = [
      { id: 'one', label: 'One' },
      { id: 'two', label: 'Two' },
      { id: 'three', label: 'Three' },
    ];
    expect(topicColumns(byPosition).map((column) => column.role)).toEqual([
      'to-discuss',
      'discussing',
      'discussed',
    ]);
    expect(topicColumns(undefined).map((column) => column.role)).toEqual([
      'to-discuss',
      'discussing',
      'discussed',
    ]);
  });

  it('uses a topic’s stored zone when it names a lane, else its rank’s status lane', () => {
    const columns = topicColumns([
      { id: 'to-discuss', label: 'To discuss' },
      { id: 'discussing', label: 'Discussing' },
      { id: 'discussed', label: 'Discussed' },
    ]);
    const queue = topicQueue({
      cards: [{ ...card('a'), zone: 'discussed' }, card('b')],
      votesByNote: { a: 1, b: 3 },
      revealed: true,
      round: 1,
    });
    const [first, second] = queue.topics;
    if (first === undefined || second === undefined) throw new Error('the queue has both topics');
    expect(first.card.noteId).toBe('b');
    expect(topicLaneOf(first, columns)).toBe('discussing');
    expect(topicLaneOf(second, columns)).toBe('discussed');
  });
});

describe('topic outcomes and time boxes', () => {
  it('names each outcome and reads only the declared tags from a select value', () => {
    expect(topicOutcomeLabel('report')).toBe('Report');
    expect(topicOutcomeLabel('explore')).toBe('Explore');
    expect(topicOutcomeLabel('decide')).toBe('Decide');
    expect(topicOutcomeLabel(undefined)).toBeUndefined();
    expect(topicOutcomeLabel('other')).toBeUndefined();
    expect(topicOutcomeOf('report')).toBe('report');
    expect(topicOutcomeOf('explore')).toBe('explore');
    expect(topicOutcomeOf('decide')).toBe('decide');
    expect(topicOutcomeOf('')).toBeNull();
    expect(topicOutcomeOf('other')).toBeNull();
  });

  it('builds the meta line from whichever of outcome and time box is set', () => {
    expect(topicMetaLine({})).toBeUndefined();
    expect(topicMetaLine({ outcome: 'decide' })).toBe('Decide');
    expect(topicMetaLine({ timeBoxMinutes: 15 })).toBe('15 min');
    expect(topicMetaLine({ outcome: 'report', timeBoxMinutes: 10 })).toBe('Report · 10 min');
  });

  it('applies agenda defaults to an untagged topic and marks them as defaults', () => {
    const defaults = {
      defaultOutcome: 'explore' as const,
      defaultMinutes: 10,
      minMinutes: { explore: 15 },
    };
    expect(effectiveTopicMeta({}, defaults)).toBe('Explore · 15 min (default)');
    expect(effectiveTopicMeta({ outcome: 'decide' }, defaults)).toBe('Decide · 10 min (default)');
    expect(effectiveTopicMeta({ timeBoxMinutes: 5 }, defaults)).toBe('Explore · 5 min (default)');
    expect(effectiveTopicMeta({ outcome: 'report', timeBoxMinutes: 20 }, defaults)).toBe(
      'Report · 20 min',
    );
    expect(effectiveTopicMeta({}, null)).toBeUndefined();
  });

  it('reads a time-box edit as clear, clamped minutes, or ignored', () => {
    expect(topicTimeBoxEdit('')).toEqual({ kind: 'clear' });
    expect(topicTimeBoxEdit('   ')).toEqual({ kind: 'clear' });
    expect(topicTimeBoxEdit('15')).toEqual({ kind: 'set', minutes: 15 });
    expect(topicTimeBoxEdit(' 7.6 ')).toEqual({ kind: 'set', minutes: 8 });
    expect(topicTimeBoxEdit('0')).toEqual({ kind: 'set', minutes: 1 });
    expect(topicTimeBoxEdit('-9')).toEqual({ kind: 'set', minutes: 1 });
    expect(topicTimeBoxEdit('999')).toEqual({ kind: 'set', minutes: 120 });
    expect(topicTimeBoxEdit('nope')).toEqual({ kind: 'ignore' });
  });

  it('sums revealed dots per live topic artifact and ignores other targets', () => {
    const notes = new Set(['a', 'b']);
    const dots = [
      { forId: 'topics', forNote: 'a', dots: 2 },
      { forId: 'topics', forNote: 'a', dots: 1 },
      { forId: 'topics', forNote: 'b', dots: 1 },
      { forId: 'topics', dots: 5 },
      { forId: 'other', forNote: 'a', dots: 4 },
      { forId: 'topics', forNote: 'gone', dots: 3 },
    ];
    expect(topicVotesFromDots(dots, 'topics', notes)).toEqual({ a: 3, b: 1 });
    expect(topicVotesFromDots(dots, undefined, notes)).toEqual({});
  });
});

describe('topic lane grouping', () => {
  it('groups topics into their lanes in queue order and keeps empty lanes', () => {
    const columns = topicColumns(undefined);
    const queue = topicQueue({
      cards: [card('a'), card('b'), card('c')],
      votesByNote: { a: 1, b: 3, c: 2 },
      revealed: true,
      round: 1,
    });
    const lanes = topicLaneEntries(queue, columns);
    expect(Object.keys(lanes)).toEqual(['to-discuss', 'discussing', 'discussed']);
    expect(lanes['discussing']?.map((entry) => entry.card.noteId)).toEqual(['b']);
    expect(lanes['to-discuss']?.map((entry) => entry.card.noteId)).toEqual(['c', 'a']);
    expect(lanes['discussed']).toEqual([]);
  });

  it('keeps a stored zone over the rank lane when grouping', () => {
    const columns = topicColumns(undefined);
    const queue = topicQueue({
      cards: [{ ...card('a'), zone: 'discussed' }, card('b')],
      votesByNote: { a: 1, b: 3 },
      revealed: true,
      round: 1,
    });
    const lanes = topicLaneEntries(queue, columns);
    expect(lanes['discussing']?.map((entry) => entry.card.noteId)).toEqual(['b']);
    expect(lanes['discussed']?.map((entry) => entry.card.noteId)).toEqual(['a']);
  });

  it('moves topics written into To discuss on through the rounds in vote order', () => {
    const columns = topicColumns([
      { id: 'to-discuss', label: 'To discuss' },
      { id: 'discussing', label: 'Discussing' },
      { id: 'discussed', label: 'Discussed' },
    ]);
    const written = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
      ...card(id),
      zone: 'to-discuss',
    }));
    const votesByNote = { a: 1, b: 6, c: 4, d: 5, e: 3, f: 2 };
    const laneIds = (round: number, revealed = true): Record<string, string[]> =>
      Object.fromEntries(
        Object.entries(
          topicLaneEntries(topicQueue({ cards: written, votesByNote, revealed, round }), columns),
        ).map(([lane, entries]) => [lane, entries.map((entry) => entry.card.noteId)]),
      );

    expect(laneIds(0, false)).toEqual({
      'to-discuss': ['a', 'b', 'c', 'd', 'e', 'f'],
      discussing: [],
      discussed: [],
    });
    expect(laneIds(1)).toEqual({
      'to-discuss': ['d', 'c', 'e', 'f', 'a'],
      discussing: ['b'],
      discussed: [],
    });
    expect(laneIds(5)).toEqual({
      'to-discuss': ['a'],
      discussing: ['f'],
      discussed: ['b', 'd', 'c', 'e'],
    });
  });

  it('keeps a lone queue lane holding every topic in a discussion round', () => {
    const columns = topicColumns([{ id: 'queue', label: 'Agenda labels' }]);
    const queue = topicQueue({
      cards: [{ ...card('a'), zone: 'queue' }, card('b')],
      votesByNote: { a: 1, b: 3 },
      revealed: true,
      round: 1,
    });
    expect(topicLaneEntries(queue, columns)['queue']?.map((entry) => entry.card.noteId)).toEqual([
      'b',
      'a',
    ]);
  });

  it('reads whether a structure runs a topic-queue discussion round from its steps', () => {
    const leanCoffee = {
      id: 'lean-coffee',
      steps: [
        {
          artifacts: [{ id: 'topics', kind: 'notes' }],
          surface: { component: 'topic-queue', artifacts: ['topics'] },
        },
        {
          artifacts: [
            { id: 'topics', kind: 'notes' },
            { id: 'poll', kind: 'choice' },
          ],
          surface: { component: 'topic-queue', artifacts: ['topics', 'poll'] },
        },
      ],
    };
    const agenda = {
      id: 'agenda',
      steps: [
        {
          artifacts: [{ id: 'topics', kind: 'notes' }],
          surface: { component: 'topic-queue', artifacts: ['topics'] },
        },
        {
          artifacts: [
            { id: 'topics', kind: 'notes' },
            { id: 'verdict', kind: 'choice' },
          ],
          surface: { component: 'verdict-board', artifacts: ['topics', 'verdict'] },
        },
      ],
    };
    expect(topicStructureHasRounds([leanCoffee, agenda], 'lean-coffee')).toBe(true);
    expect(topicStructureHasRounds([leanCoffee, agenda], 'agenda')).toBe(false);
    expect(topicStructureHasRounds([leanCoffee, agenda], 'missing')).toBe(false);
  });

  it('shows only fillable lanes when the structure never runs rounds, and all once it does', () => {
    const columns = topicColumns(undefined);
    const occupied: Record<string, readonly string[]> = {
      'to-discuss': ['a', 'b'],
      discussing: [],
      discussed: [],
    };
    expect(
      topicShownColumns(columns, (id) => (occupied[id]?.length ?? 0) > 0, false).map(
        (column) => column.role,
      ),
    ).toEqual(['to-discuss']);
    expect(
      topicShownColumns(columns, (id) => (occupied[id]?.length ?? 0) > 0, true).map(
        (column) => column.role,
      ),
    ).toEqual(['to-discuss', 'discussing', 'discussed']);
    const stored: Record<string, readonly string[]> = {
      'to-discuss': [],
      discussing: [],
      discussed: ['a'],
    };
    expect(
      topicShownColumns(columns, (id) => (stored[id]?.length ?? 0) > 0, false).map(
        (column) => column.role,
      ),
    ).toEqual(['to-discuss', 'discussed']);
  });

  it('says in one sentence how a card gets into an empty state lane', () => {
    expect(topicLaneGuide('to-discuss')).toBe('Topics land here as people write them.');
    expect(topicLaneGuide('discussing')).toBe(
      'The facilitator moves a topic here when its round starts.',
    );
    expect(topicLaneGuide('discussed')).toBe(
      'The facilitator moves a topic here when its round is over.',
    );
  });
});

describe('the sealed ballot sentence', () => {
  it('names the vote count and when the ballot opens, never a tally', () => {
    expect(sealedSentence({ cast: 2, reveal: 'step-end' })).toBe(
      '2 members have voted · opens when this step ends',
    );
    expect(sealedSentence({ cast: 1, reveal: 'step-end' })).toBe(
      '1 member has voted · opens when this step ends',
    );
    expect(sealedSentence({ cast: 0, reveal: 'step-end' }, 'answered')).toBe(
      'Nobody has answered yet · opens when this step ends',
    );
    expect(sealedSentence({ cast: 3, reveal: 'release' })).toBe(
      '3 members have voted · opens when the facilitator releases it',
    );
    expect(sealedSentence({ cast: 3, reveal: 'gate' })).toBe(
      '3 members have voted · opens when the gate closes',
    );
    expect(sealedOf([], 'votes')).toBeUndefined();
    expect(
      sealedOf([{ artifactId: 'votes', kind: 'votes', cast: 2, reveal: 'step-end' }], 'votes')
        ?.cast,
    ).toBe(2);
  });
});
