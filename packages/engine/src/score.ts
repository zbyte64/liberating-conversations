/**
 * Scoring and survey helpers (ADR 0042).
 *
 * A `score` artifact is either a per-card score on one to three named criteria (spread per
 * criterion, optional derived sort key) or a survey of fixed questions answered once each on
 * one scale. Values are stored as one JSON record per owner, or — after redaction of an
 * anonymous survey — as one aggregate record per artifact. Every read-side rule lives here so
 * the engine, views and exports agree on spread and total without ever averaging.
 */

export const SCORE_SCALES = ['1-3', '1-5', '0-10', 'rag'] as const;
export type ScoreScale = (typeof SCORE_SCALES)[number];

export const RAG_LEVELS = ['red', 'amber', 'green'] as const;
export type RagLevel = (typeof RAG_LEVELS)[number];

export type ScoreValue = number | RagLevel;
export type ScoreTotal = 'sum' | 'difference';

/**
 * The floor below which an anonymous survey hides a question's totals (ADR 0042): fewer
 * answers could single out a respondent in a small room. One constant for every consumer.
 */
export const ANONYMOUS_SURVEY_MIN_RESPONSES = 3;

/** What an anonymous survey shows instead of totals below the floor. */
export function anonymousSurveyHiddenLine(): string {
  return `Fewer than ${ANONYMOUS_SURVEY_MIN_RESPONSES} answers; totals stay hidden so nobody is singled out.`;
}

export interface ScoreCriterion {
  readonly id: string;
  readonly label: string;
  readonly low?: string;
  readonly high?: string;
}

export interface ScoreQuestion {
  readonly id: string;
  readonly label: string;
}

/** The score declaration fields the helpers read (an `ArtifactPlan` satisfies it). */
export interface ScoreDeclaration {
  readonly of?: string;
  readonly criteria?: readonly ScoreCriterion[];
  readonly questions?: readonly ScoreQuestion[];
  readonly scale: ScoreScale;
  readonly total?: ScoreTotal;
  readonly anonymous?: true;
}

/** The numeric bounds of a score scale; null for the worded RAG scale. */
export function scoreBounds(
  scale: ScoreScale,
): { readonly min: number; readonly max: number } | null {
  switch (scale) {
    case '1-3':
      return { min: 1, max: 3 };
    case '1-5':
      return { min: 1, max: 5 };
    case '0-10':
      return { min: 0, max: 10 };
    case 'rag':
      return null;
  }
}

export function isScoreScale(value: unknown): value is ScoreScale {
  return typeof value === 'string' && (SCORE_SCALES as readonly string[]).includes(value);
}

export function isRagLevel(value: unknown): value is RagLevel {
  return typeof value === 'string' && (RAG_LEVELS as readonly string[]).includes(value);
}

/** Whether `value` is a whole level on `scale`. */
export function isScoreValue(scale: ScoreScale, value: unknown): value is ScoreValue {
  if (scale === 'rag') return isRagLevel(value);
  const bounds = scoreBounds(scale);
  return (
    bounds !== null &&
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= bounds.min &&
    value <= bounds.max
  );
}

/** Every level a scale offers, in order (red → amber → green for RAG). */
export function scoreLevels(scale: ScoreScale): readonly ScoreValue[] {
  if (scale === 'rag') return RAG_LEVELS;
  const bounds = scoreBounds(scale);
  if (bounds === null) return [];
  return Array.from({ length: bounds.max - bounds.min + 1 }, (_, index) => bounds.min + index);
}

/** A level's display word: the number as text, or the named RAG word. */
export function scoreValueLabel(value: ScoreValue): string {
  if (typeof value === 'number') return String(value);
  return value === 'red' ? 'Red' : value === 'amber' ? 'Amber' : 'Green';
}

/** The level key used in JSON (`"3"`, `"amber"`). */
export function scoreLevelKey(value: ScoreValue): string {
  return typeof value === 'number' ? String(value) : value;
}

/** The level a key names on `scale`, or undefined when it names none. */
export function scoreLevelFromKey(scale: ScoreScale, key: string): ScoreValue | undefined {
  if (scale === 'rag') return isRagLevel(key) ? key : undefined;
  if (!/^-?\d+$/.test(key)) return undefined;
  const value = Number(key);
  return isScoreValue(scale, value) ? value : undefined;
}

/** The stored shape of one score artifact value, as parsed from its JSON text. */
export interface ParsedScore {
  /** Card scores: noteId → criterionId → level. */
  readonly scores: Readonly<Record<string, Readonly<Record<string, ScoreValue>>>>;
  /** Survey answers: questionId → level. */
  readonly answers: Readonly<Record<string, ScoreValue>>;
  /** Redacted aggregate counts, when this value stands for a whole artifact. */
  readonly aggregate: {
    readonly cards: Readonly<
      Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>
    >;
    readonly answers: Readonly<Record<string, Readonly<Record<string, number>>>>;
    /** How many people contributed to this aggregate, when the writer recorded it. */
    readonly respondents: number | null;
  } | null;
}

/** The key/value pairs of a JSON object; none for arrays and non-objects. */
function entriesOf(value: unknown): [string, unknown][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>);
}

function readValue(raw: unknown): ScoreValue | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (isRagLevel(raw)) return raw;
  return undefined;
}

/** Read one stored score value (a per-person record or a redacted aggregate record). */
export function parseScoreText(text: string): ParsedScore | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  const top = entriesOf(raw);
  if (top.length === 0) return null;
  const scores: Record<string, Record<string, ScoreValue>> = {};
  const answers: Record<string, ScoreValue> = {};
  let aggregate: ParsedScore['aggregate'] = null;
  const scoresRaw = top.find(([key]) => key === 'scores')?.[1];
  for (const [noteId, byCriterion] of entriesOf(scoresRaw)) {
    const clean: Record<string, ScoreValue> = {};
    for (const [criterion, rawValue] of entriesOf(byCriterion)) {
      const value = readValue(rawValue);
      if (value !== undefined) clean[criterion] = value;
    }
    if (Object.keys(clean).length > 0) scores[noteId] = clean;
  }
  const answersRawTop = top.find(([key]) => key === 'answers')?.[1];
  for (const [question, rawValue] of entriesOf(answersRawTop)) {
    const value = readValue(rawValue);
    if (value !== undefined) answers[question] = value;
  }
  const aggregateRaw = top.find(([key]) => key === 'aggregate')?.[1];
  const aggregateFields = entriesOf(aggregateRaw);
  if (aggregateFields.length > 0) {
    const counts: {
      cards: Record<string, Record<string, Record<string, number>>>;
      answers: Record<string, Record<string, number>>;
      respondents: number | null;
    } = { cards: {}, answers: {}, respondents: null };
    const respondentsRaw = aggregateFields.find(([key]) => key === 'respondents')?.[1];
    if (
      typeof respondentsRaw === 'number' &&
      Number.isFinite(respondentsRaw) &&
      respondentsRaw >= 0
    ) {
      counts.respondents = Math.floor(respondentsRaw);
    }
    const cardsRaw = aggregateFields.find(([key]) => key === 'cards')?.[1];
    for (const [noteId, byCriterion] of entriesOf(cardsRaw)) {
      const criteria: Record<string, Record<string, number>> = {};
      for (const [criterion, byKey] of entriesOf(byCriterion)) {
        const levels: Record<string, number> = {};
        for (const [key, count] of entriesOf(byKey)) {
          if (typeof count === 'number' && Number.isFinite(count) && count > 0) levels[key] = count;
        }
        if (Object.keys(levels).length > 0) criteria[criterion] = levels;
      }
      if (Object.keys(criteria).length > 0) counts.cards[noteId] = criteria;
    }
    const answersRaw = aggregateFields.find(([key]) => key === 'answers')?.[1];
    for (const [question, byKey] of entriesOf(answersRaw)) {
      const levels: Record<string, number> = {};
      for (const [key, count] of entriesOf(byKey)) {
        if (typeof count === 'number' && Number.isFinite(count) && count > 0) levels[key] = count;
      }
      if (Object.keys(levels).length > 0) counts.answers[question] = levels;
    }
    aggregate = counts;
  }
  if (Object.keys(scores).length === 0 && Object.keys(answers).length === 0 && aggregate === null) {
    return null;
  }
  return { scores, answers, aggregate };
}

type Counts = Map<string, Map<string, Map<string, number>>>;

function addCount(counts: Counts, outer: string, inner: string, key: string, amount: number): void {
  let byInner = counts.get(outer);
  if (byInner === undefined) {
    byInner = new Map();
    counts.set(outer, byInner);
  }
  let byKey = byInner.get(inner);
  if (byKey === undefined) {
    byKey = new Map();
    byInner.set(inner, byKey);
  }
  byKey.set(key, (byKey.get(key) ?? 0) + amount);
}

/** Fold per-person records and aggregate records into counts:
 * scoring → noteId → criterion → level key → count; survey → question → level key → count. */
function scoreCounts(
  declared: ScoreDeclaration,
  values: readonly { readonly text: string }[],
): { readonly cards: Counts; readonly questions: Map<string, Map<string, number>> } {
  const cards: Counts = new Map();
  const questions = new Map<string, Map<string, number>>();
  const addQuestion = (question: string, key: string, amount: number): void => {
    const levels = questions.get(question) ?? new Map<string, number>();
    levels.set(key, (levels.get(key) ?? 0) + amount);
    questions.set(question, levels);
  };
  for (const value of values) {
    const parsed = parseScoreText(value.text);
    if (parsed === null) continue;
    if (parsed.aggregate !== null) {
      for (const [noteId, byCriterion] of Object.entries(parsed.aggregate.cards)) {
        for (const [criterion, byKey] of Object.entries(byCriterion)) {
          for (const [key, count] of Object.entries(byKey))
            addCount(cards, noteId, criterion, key, count);
        }
      }
      for (const [question, byKey] of Object.entries(parsed.aggregate.answers)) {
        for (const [key, count] of Object.entries(byKey)) addQuestion(question, key, count);
      }
      continue;
    }
    if (declared.questions !== undefined) {
      for (const [question, level] of Object.entries(parsed.answers)) {
        addQuestion(question, scoreLevelKey(level), 1);
      }
    } else {
      for (const [noteId, byCriterion] of Object.entries(parsed.scores)) {
        for (const [criterion, level] of Object.entries(byCriterion)) {
          addCount(cards, noteId, criterion, scoreLevelKey(level), 1);
        }
      }
    }
  }
  return { cards, questions };
}

/** One level's count in a spread. */
export interface ScoreDistributionEntry {
  readonly value: ScoreValue;
  readonly label: string;
  readonly count: number;
}

/** The spread of one criterion or one survey question: counts per level, never a mean. */
export interface ScoreSpread {
  readonly count: number;
  readonly min: number | null;
  readonly max: number | null;
  readonly distribution: readonly ScoreDistributionEntry[];
}

function spreadOf(scale: ScoreScale, levels: Map<string, number> | undefined): ScoreSpread {
  const seen: Array<{ readonly value: ScoreValue; readonly count: number }> = [];
  if (levels !== undefined) {
    for (const level of scoreLevels(scale)) {
      const count = levels.get(scoreLevelKey(level));
      if (count !== undefined && count > 0) seen.push({ value: level, count });
    }
  }
  const numeric = seen.flatMap((entry) => (typeof entry.value === 'number' ? [entry.value] : []));
  return {
    count: seen.reduce((sum, entry) => sum + entry.count, 0),
    min: numeric.length > 0 ? Math.min(...numeric) : null,
    max: numeric.length > 0 ? Math.max(...numeric) : null,
    distribution: seen.map((entry) => ({
      value: entry.value,
      label: scoreValueLabel(entry.value),
      count: entry.count,
    })),
  };
}

/** The aggregated read of a score artifact's values. */
export interface ScoreSummary {
  /** Scoring form: noteId → criterionId → spread. */
  readonly cards: Readonly<Record<string, Readonly<Record<string, ScoreSpread>>>>;
  /** Survey form: questionId → spread. */
  readonly answers: Readonly<Record<string, ScoreSpread>>;
  /** Derived sort key per card (numeric scales only), computed from the spreads. */
  readonly totals: Readonly<Record<string, number>>;
  /** True once at least one value is open (unheld), never while every value is still held. */
  readonly released: boolean;
}

/** Aggregate the values of one score artifact into per-criterion spreads and derived totals. */
export function summarizeScores(
  declared: ScoreDeclaration,
  values: readonly {
    readonly text: string;
    readonly held?: boolean;
    readonly deleted?: boolean;
  }[],
): ScoreSummary {
  const live = values.filter((value) => value.deleted !== true);
  const counts = scoreCounts(declared, live);
  const cards: Record<string, Record<string, ScoreSpread>> = {};
  for (const [noteId, byCriterion] of counts.cards) {
    const spreads: Record<string, ScoreSpread> = {};
    for (const criterion of declared.criteria ?? []) {
      spreads[criterion.id] = spreadOf(declared.scale, byCriterion.get(criterion.id));
    }
    cards[noteId] = spreads;
  }
  const answers: Record<string, ScoreSpread> = {};
  for (const question of declared.questions ?? []) {
    answers[question.id] = spreadOf(declared.scale, counts.questions.get(question.id));
  }
  const totals: Record<string, number> = {};
  if (declared.total !== undefined && declared.scale !== 'rag' && declared.criteria !== undefined) {
    const criteria =
      declared.total === 'difference' ? declared.criteria.slice(0, 2) : declared.criteria;
    for (const [noteId, spreads] of Object.entries(cards)) {
      const values: number[] = [];
      for (const criterion of criteria) {
        const spread = spreads[criterion.id];
        if (spread === undefined) continue;
        let sum = 0;
        for (const entry of spread.distribution) {
          if (typeof entry.value === 'number') sum += entry.value * entry.count;
        }
        values.push(sum);
      }
      let total: number;
      if (declared.total === 'difference') {
        if (values.length < 2) continue;
        total = (values[0] ?? 0) - (values[1] ?? 0);
      } else {
        total = values.reduce((sum, value) => sum + value, 0);
      }
      if (values.length > 0) totals[noteId] = total;
    }
  }
  return {
    cards,
    answers,
    totals,
    released: live.some((value) => value.held !== true),
  };
}

/** Options for aggregating one anonymous survey's other respondents' records. */
export interface AggregateScoreOptions {
  /**
   * Answer counts that belong to the viewer's own per-person record and are not in `values`.
   * They count towards the minimum-respondents floor without being folded into the counts.
   */
  readonly extraAnswerCounts?: Readonly<Record<string, number>>;
}

/** One stored score record's aggregate text, with per-person records folded into counts. */
export function aggregateScoreText(
  declared: ScoreDeclaration,
  values: readonly { readonly text: string; readonly owner?: string }[],
  options: AggregateScoreOptions = {},
): string {
  const counts = scoreCounts(declared, values);
  const cards: Record<string, Record<string, Record<string, number>>> = {};
  for (const [noteId, byCriterion] of counts.cards) {
    const criteria: Record<string, Record<string, number>> = {};
    for (const [criterion, byKey] of byCriterion) {
      criteria[criterion] = Object.fromEntries(byKey);
    }
    cards[noteId] = criteria;
  }
  const answers: Record<string, Record<string, number>> = {};
  for (const [question, byKey] of counts.questions) {
    const own = options.extraAnswerCounts?.[question] ?? 0;
    const total = [...byKey.values()].reduce((sum, count) => sum + count, 0) + own;
    if (
      declared.anonymous === true &&
      declared.questions !== undefined &&
      total < ANONYMOUS_SURVEY_MIN_RESPONSES
    ) {
      continue;
    }
    answers[question] = Object.fromEntries(byKey);
  }
  const owners = new Set(
    values.flatMap((value) => (value.owner === undefined ? [] : [value.owner])),
  );
  const respondents = owners.size > 0 ? owners.size : undefined;
  const aggregate =
    declared.questions !== undefined
      ? { ...(respondents !== undefined ? { respondents } : {}), answers }
      : { ...(respondents !== undefined ? { respondents } : {}), cards };
  return JSON.stringify({ aggregate });
}

/** "1 answer" or "4 answers": how many people a spread counts. */
export function answersText(count: number): string {
  return `${count} ${count === 1 ? 'answer' : 'answers'}`;
}

/** A survey question with what was answered: a label that ends in its own mark takes no colon. */
export function questionLine(label: string, answer: string): string {
  return /[?!.:]$/.test(label.trim()) ? `${label.trim()} ${answer}` : `${label}: ${answer}`;
}

/** A spread in plain words, never a mean: range (numeric) or named counts (RAG). */
export function formatSpread(scale: ScoreScale, spread: ScoreSpread): string {
  if (spread.count === 0) return 'no answers';
  const distribution = spread.distribution
    .map((entry) => `${entry.label}×${entry.count}`)
    .join(', ');
  if (scale === 'rag' || spread.min === null || spread.max === null) {
    return `${distribution} (${answersText(spread.count)})`;
  }
  const range =
    spread.min === spread.max ? `all at ${spread.min}` : `range ${spread.min}–${spread.max}`;
  return `${range} (${answersText(spread.count)}: ${distribution})`;
}
