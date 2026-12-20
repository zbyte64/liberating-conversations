import type { Zone } from '@libcon/structures';

import type { BoardCard } from './board';

/** Where a topic sits in the queue this round (ADR 0035 §6). */
export type TopicStatus = 'to-discuss' | 'discussing' | 'discussed';

/** One topic card ranked by its revealed votes. */
export interface RankedTopic {
  readonly card: BoardCard;
  readonly votes: number;
  /** 1-based place in vote order; 0 while the votes are still sealed. */
  readonly rank: number;
}

/** One topic card in the queue, with the column it belongs to this round. */
export interface QueueTopic extends RankedTopic {
  readonly status: TopicStatus;
}

/** The queue as a surface draws it. */
export interface TopicQueue {
  readonly topics: readonly QueueTopic[];
  /** The note id of round k's k-th ranked card, when there is one. */
  readonly currentNoteId?: string;
  /** True while the step's votes are still held: the topics are unordered. */
  readonly sealed: boolean;
  /** The round number k (0 when the step is not a discussion round). */
  readonly round: number;
}

/** One lane of the topic queue, drawn over a zone of its notes artifact. */
export interface TopicColumn {
  readonly id: string;
  readonly label: string;
  readonly role: TopicStatus;
}

/**
 * Order topics by their revealed votes, most first. Ties keep write order; with no votes at all
 * the board's write order stays. The sort is stable in every modern JS engine, and the index
 * tie-break makes that explicit.
 */
export function rankTopics(
  cards: readonly BoardCard[],
  votesByNote: Readonly<Record<string, number>>,
): RankedTopic[] {
  return cards
    .map((card, index) => ({ card, index, votes: votesByNote[card.noteId] ?? 0 }))
    .sort((a, b) => b.votes - a.votes || a.index - b.index)
    .map((entry, index) => ({
      card: entry.card,
      votes: entry.votes,
      rank: index + 1,
    }));
}

/** The column a topic rank belongs to in round k: earlier ranks are discussed, k is discussing. */
export function topicStatusAt(rank: number, round: number): TopicStatus {
  if (round < 1) return 'to-discuss';
  if (rank < round) return 'discussed';
  if (rank === round) return 'discussing';
  return 'to-discuss';
}

/**
 * The discussion round k for a step. A step that repeats its rounds (`rounds > 1`) uses its
 * running round; a structure whose discussion steps are named `r1`…`r5` uses the step id; a
 * single discussion step is round 1. Any other step is not a discussion round (0).
 */
export function topicRoundOf(
  info: {
    readonly round: number;
    readonly rounds: number;
    readonly stepId: string;
  },
  discussion: boolean,
): number {
  if (!discussion) return 0;
  if (info.rounds > 1) return info.round;
  const match = /^r(\d+)(?:-|$)/.exec(info.stepId);
  if (match !== null) return Number(match[1]);
  return Math.max(1, info.round);
}

/**
 * The queue for one step: sealed votes show the unordered topics; revealed votes order them and
 * (in a discussion round) mark earlier ranks discussed and round k's k-th ranked card current.
 */
export function topicQueue(input: {
  readonly cards: readonly BoardCard[];
  readonly votesByNote: Readonly<Record<string, number>>;
  readonly revealed: boolean;
  readonly round: number;
}): TopicQueue {
  if (!input.revealed) {
    const topics: QueueTopic[] = input.cards.map((card) => ({
      card,
      votes: 0,
      rank: 0,
      status: 'to-discuss',
    }));
    return { topics, sealed: true, round: 0 };
  }
  const ranked = rankTopics(input.cards, input.votesByNote);
  const round = input.round;
  const topics: QueueTopic[] = ranked.map((entry) => ({
    ...entry,
    status: topicStatusAt(entry.rank, round),
  }));
  const current = round >= 1 ? ranked.find((entry) => entry.rank === round) : undefined;
  return {
    topics,
    ...(current !== undefined ? { currentNoteId: current.card.noteId } : {}),
    sealed: false,
    round,
  };
}

/** The dot counts on topic cards from the structure's earlier vote rung (revealed at step end). */
export function topicVotesFromRungs(
  rungs: readonly {
    readonly artifactId: string;
    readonly entries: readonly {
      readonly noteId?: string;
      readonly dots?: number;
    }[];
  }[],
  topicNoteIds: ReadonlySet<string>,
  artifactId?: string,
): Record<string, number> {
  const votes: Record<string, number> = {};
  for (const rung of rungs) {
    if (artifactId !== undefined && rung.artifactId !== artifactId) continue;
    for (const entry of rung.entries) {
      if (
        entry.noteId === undefined ||
        entry.dots === undefined ||
        !topicNoteIds.has(entry.noteId)
      ) {
        continue;
      }
      votes[entry.noteId] = entry.dots;
    }
  }
  return votes;
}

/** The role a declared zone plays for the queue, by id, label, then position. */
export function topicColumns(zones: readonly Zone[] | undefined): TopicColumn[] {
  const fallback: TopicColumn[] = [
    { id: 'to-discuss', label: 'To discuss', role: 'to-discuss' },
    { id: 'discussing', label: 'Discussing', role: 'discussing' },
    { id: 'discussed', label: 'Discussed', role: 'discussed' },
  ];
  if (zones === undefined || zones.length === 0) return fallback;
  const byPosition: TopicStatus[] = ['to-discuss', 'discussing', 'discussed'];
  return zones.map((zone, index) => {
    const id = zone.id.toLowerCase();
    const label = zone.label.toLowerCase();
    let role: TopicStatus;
    if (id === 'to-discuss' || label.startsWith('to discuss')) role = 'to-discuss';
    else if (id === 'discussing' || label.includes('discussing')) role = 'discussing';
    else if (id === 'discussed' || label.includes('discussed')) role = 'discussed';
    else role = byPosition[index] ?? 'to-discuss';
    return { id: zone.id, label: zone.label, role };
  });
}

/** The lane a topic sits in: its stored zone when declared, else its rank's status lane. */
export function topicLaneOf(
  entry: QueueTopic,
  columns: readonly TopicColumn[],
): string | undefined {
  const stored = entry.card.zone;
  if (stored !== undefined && columns.some((column) => column.id === stored)) return stored;
  return columns.find((column) => column.role === entry.status)?.id;
}

/** The queue's topics in one lane, in queue order. */
export function topicsInColumn(
  queue: TopicQueue,
  columns: readonly TopicColumn[],
  columnId: string,
): QueueTopic[] {
  return queue.topics.filter((entry) => topicLaneOf(entry, columns) === columnId);
}

/** The column heading a queue's ring uses: the column's own words. */
export function topicsInStatus(queue: TopicQueue, status: TopicStatus): QueueTopic[] {
  return queue.topics.filter((entry) => entry.status === status);
}
