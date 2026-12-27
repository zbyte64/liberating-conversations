import type { Zone } from '@libcon/protocol';

import type { BoardCard } from './board';

/** Where a topic sits in the queue this round (ADR 0035 §6). */
export type TopicStatus = 'to-discuss' | 'discussing' | 'discussed';

/** The outcome tags an agenda topic can carry, in display order (ADR 0053). */
export const TOPIC_OUTCOME_OPTIONS = [
  { id: 'report', label: 'Report' },
  { id: 'explore', label: 'Explore' },
  { id: 'decide', label: 'Decide' },
] as const;

/** The label for a topic outcome tag, or undefined when untagged. */
export function topicOutcomeLabel(outcome: string | undefined): string | undefined {
  return TOPIC_OUTCOME_OPTIONS.find((option) => option.id === outcome)?.label;
}

/** The one-line meta shown on a topic card: outcome tag and time box, when either is set. */
export function topicMetaLine(card: {
  readonly outcome?: string;
  readonly timeBoxMinutes?: number;
}): string | undefined {
  const parts: string[] = [];
  const outcome = topicOutcomeLabel(card.outcome);
  if (outcome !== undefined) parts.push(outcome);
  if (card.timeBoxMinutes !== undefined) parts.push(`${card.timeBoxMinutes} min`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** The outcome tag a select value names, or null for “No outcome” or an unknown value. */
export function topicOutcomeOf(raw: string): 'report' | 'explore' | 'decide' | null {
  return raw === 'report' || raw === 'explore' || raw === 'decide' ? raw : null;
}

/** The shortest and longest time box a topic may be given (minutes). */
export const TOPIC_MIN_MINUTES = 1;
export const TOPIC_MAX_MINUTES = 120;

/** What one change of the time-box input asks for: clear the box, set a clamped minutes value, or ignore it. */
export type TopicTimeBoxEdit =
  | { readonly kind: 'clear' }
  | { readonly kind: 'set'; readonly minutes: number }
  | { readonly kind: 'ignore' };

/**
 * Read the time-box input: an empty string clears the box, a finite number is rounded and clamped
 * to 1–120, and anything else is ignored so a half-typed value never writes nonsense.
 */
export function topicTimeBoxEdit(raw: string): TopicTimeBoxEdit {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'clear' };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return { kind: 'ignore' };
  return {
    kind: 'set',
    minutes: Math.min(TOPIC_MAX_MINUTES, Math.max(TOPIC_MIN_MINUTES, Math.round(parsed))),
  };
}

/** The defaults an agenda gives an untagged topic card (ADR 0053). */
export interface TopicDefaults {
  readonly defaultOutcome: 'report' | 'explore' | 'decide';
  readonly defaultMinutes: number;
  readonly minMinutes?: Readonly<Partial<Record<'report' | 'explore' | 'decide', number>>>;
}

/**
 * The topic card's meta line with the agenda's published defaults applied: an untagged card
 * shows the outcome and time box the room would consent to, marked as the default.
 */
export function effectiveTopicMeta(
  card: { readonly outcome?: string; readonly timeBoxMinutes?: number },
  defaults?: TopicDefaults | null,
): string | undefined {
  if (defaults === undefined || defaults === null) return topicMetaLine(card);
  const outcome = card.outcome ?? defaults.defaultOutcome;
  const key =
    outcome === 'report' || outcome === 'explore' || outcome === 'decide'
      ? outcome
      : defaults.defaultOutcome;
  const minutes =
    card.timeBoxMinutes ?? Math.max(defaults.defaultMinutes, defaults.minMinutes?.[key] ?? 0);
  const label = topicOutcomeLabel(outcome);
  const parts = [...(label === undefined ? [] : [label]), `${minutes} min`];
  const defaulted = card.outcome === undefined || card.timeBoxMinutes === undefined;
  return `${parts.join(' · ')}${defaulted ? ' (default)' : ''}`;
}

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

/**
 * The dot counts on each live topic from the step's own revealed dots: only dots cast for the
 * topic artifact and on one of its cards count, summed across voters.
 */
export function topicVotesFromDots(
  dots: readonly {
    readonly forId: string;
    readonly forNote?: string;
    readonly dots: number;
  }[],
  topicArtifactId: string | undefined,
  topicIds: ReadonlySet<string>,
): Record<string, number> {
  const votes: Record<string, number> = {};
  if (topicArtifactId === undefined) return votes;
  for (const count of dots) {
    if (count.forId !== topicArtifactId) continue;
    if (count.forNote === undefined || !topicIds.has(count.forNote)) continue;
    votes[count.forNote] = (votes[count.forNote] ?? 0) + count.dots;
  }
  return votes;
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

/**
 * The lane a topic sits in. Writing a topic puts it in To discuss and the rounds move it on
 * from there, so a stored To discuss zone never holds a ranked topic back: its rank's status
 * lane wins. A topic stored in any other declared lane (placed there by hand) stays there; a
 * topic with no stored lane takes its status lane. A queue that declares no lane for a status
 * (a lone queue lane) keeps the topic in its stored lane, else its To discuss or first lane,
 * so no topic ever drops off the board.
 */
export function topicLaneOf(
  entry: QueueTopic,
  columns: readonly TopicColumn[],
): string | undefined {
  const statusLane = columns.find((column) => column.role === entry.status)?.id;
  const stored = entry.card.zone;
  const storedColumn =
    stored === undefined ? undefined : columns.find((column) => column.id === stored);
  if (
    statusLane !== undefined &&
    (storedColumn === undefined || storedColumn.role === 'to-discuss')
  )
    return statusLane;
  return (
    storedColumn?.id ?? columns.find((column) => column.role === 'to-discuss')?.id ?? columns[0]?.id
  );
}

/** The queue's topics in one lane, in queue order. */
export function topicsInColumn(
  queue: TopicQueue,
  columns: readonly TopicColumn[],
  columnId: string,
): QueueTopic[] {
  return queue.topics.filter((entry) => topicLaneOf(entry, columns) === columnId);
}

/** The queue's topics in each lane, in queue order, keyed by lane id (empty lanes included). */
export function topicLaneEntries(
  queue: TopicQueue,
  columns: readonly TopicColumn[],
): Record<string, QueueTopic[]> {
  const entries: Record<string, QueueTopic[]> = {};
  for (const column of columns) entries[column.id] = [];
  for (const entry of queue.topics) {
    const lane = topicLaneOf(entry, columns);
    if (lane !== undefined) entries[lane]?.push(entry);
  }
  return entries;
}

/** The column heading a queue's ring uses: the column's own words. */
export function topicsInStatus(queue: TopicQueue, status: TopicStatus): QueueTopic[] {
  return queue.topics.filter((entry) => entry.status === status);
}

/**
 * True when any topic-queue step of the running structure runs a discussion round: a choice
 * poll over the queue's topics. A structure that never runs one never fills the Discussing or
 * Discussed lanes, so the queue does not draw them.
 */
export function topicStructureHasRounds(
  structures: readonly {
    readonly id: string;
    readonly steps: readonly {
      readonly artifacts: readonly { readonly id: string; readonly kind: string }[];
      readonly surface?:
        | {
            readonly component: string;
            readonly artifacts?: readonly string[] | undefined;
          }
        | undefined;
    }[];
  }[],
  structureId: string,
): boolean {
  const structure = structures.find((candidate) => candidate.id === structureId);
  if (structure === undefined) return false;
  return structure.steps.some((step) => {
    const surface = step.surface;
    return (
      surface !== undefined &&
      surface.component === 'topic-queue' &&
      step.artifacts.some(
        (artifact) =>
          artifact.kind === 'choice' &&
          (surface.artifacts === undefined || surface.artifacts.includes(artifact.id)),
      )
    );
  });
}

/**
 * The lanes a step draws: every declared lane once the structure runs rounds (they fill as the
 * session goes, and an empty one says how a card gets there), else only the lanes that can hold
 * a card — a lane the structure never fills is not shown.
 */
export function topicShownColumns(
  columns: readonly TopicColumn[],
  filled: (columnId: string) => boolean,
  fillsLater: boolean,
): TopicColumn[] {
  if (fillsLater) return [...columns];
  return columns.filter((column) => column.role === 'to-discuss' || filled(column.id));
}

/** The one sentence an empty lane shows instead of “Nothing here.”: how a card gets there. */
export function topicLaneGuide(role: TopicStatus): string {
  switch (role) {
    case 'discussing':
      return 'The facilitator moves a topic here when its round starts.';
    case 'discussed':
      return 'The facilitator moves a topic here when its round is over.';
    case 'to-discuss':
      return 'Topics land here as people write them.';
  }
}
