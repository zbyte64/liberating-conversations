/**
 * Signs of escalation, as counts (ADR 0064 §3). A pure reading of the running step: reply
 * exchanges between the same two authors, withheld cards, need flags by need, repeated
 * not-yet/object answers on the same consent question, seconds past the step timer and humans
 * who left during the step. No names, no forecast and no action: `heatOf` never closes a gate,
 * moves a step, withholds a card or names a person.
 */
import { parseChoiceValue } from './consent.js';
import type { Artifact, FlagNeed, SessionState } from './model.js';

/** The counts the facilitator console and `libcon://step` show for the current step. */
export interface HeatOf {
  /** Reply stacks where the same two authors alternated 4 or more times. */
  readonly exchanges: number;
  /** Withheld cards currently in the room. */
  readonly withheld: number;
  /** Open flags in the current step, by need. */
  readonly flags: Readonly<Record<FlagNeed, number>>;
  /** Consent questions with repeated not-yet or object answers. */
  readonly objections: number;
  /** Seconds past the step's running timer, or 0. */
  readonly overrun: number;
  /** Humans who left during the step. */
  readonly departures: number;
}

function zeroHeat(): HeatOf {
  return {
    exchanges: 0,
    withheld: 0,
    flags: { safety: 0, respect: 0, 'on-topic': 0, privacy: 0 },
    objections: 0,
    overrun: 0,
    departures: 0,
  };
}

function cardOrder(card: Artifact): number {
  const match = /^n(\d+)$/.exec(card.noteId ?? '');
  return match ? Number(match[1]) : card.updatedAt;
}

/** Whether a sequence of authors strictly alternates between the same two people 4+ times. */
function alternatesFourTimes(authors: readonly string[]): boolean {
  let previousPair = '';
  let run = 0;
  for (let index = 1; index < authors.length; index += 1) {
    const before = authors[index - 1] ?? '';
    const after = authors[index] ?? '';
    if (before === after) {
      previousPair = '';
      run = 0;
      continue;
    }
    const pair = before < after ? `${before}\u0000${after}` : `${after}\u0000${before}`;
    if (pair === previousPair) run += 1;
    else {
      previousPair = pair;
      run = 1;
    }
    if (run >= 4) return true;
  }
  return false;
}

/** Count reply stacks in the current step where the same two authors alternated 4+ times. */
function exchangeStacks(artifacts: readonly Artifact[], stepId: string): number {
  const stacks = new Map<string, Artifact[]>();
  for (const card of artifacts) {
    if (card.stepId !== stepId || card.noteId === undefined || card.deleted === true) continue;
    const root = card.replyTo ?? card.noteId;
    const key = `${card.artifactId}\u0000${root}`;
    const list = stacks.get(key) ?? [];
    list.push(card);
    stacks.set(key, list);
  }
  let count = 0;
  for (const cards of stacks.values()) {
    if (cards.length < 5) continue;
    const ordered = [...cards].sort((first, second) => cardOrder(first) - cardOrder(second));
    if (alternatesFourTimes(ordered.map((card) => card.owner))) count += 1;
  }
  return count;
}

/** Consent questions in the current step with two or more not-yet/object answers. */
function repeatedObjections(
  state: SessionState,
  stepId: string,
  stepArtifacts: readonly {
    readonly id: string;
    readonly kind: string;
    readonly consent?: boolean;
  }[],
): number {
  let count = 0;
  for (const declared of stepArtifacts) {
    if (declared.kind !== 'choice' || declared.consent !== true) continue;
    const perQuestion = new Map<string, number>();
    for (const value of state.artifacts) {
      if (value.stepId !== stepId || value.artifactId !== declared.id || value.deleted === true) {
        continue;
      }
      for (const record of parseChoiceValue(value.text).history) {
        if (record.option !== 'not-yet' && record.option !== 'object') continue;
        perQuestion.set(record.noteId, (perQuestion.get(record.noteId) ?? 0) + 1);
      }
    }
    for (const answers of perQuestion.values()) {
      if (answers >= 2) count += 1;
    }
  }
  return count;
}

/** Signs of escalation in the running step, as counts with no names (ADR 0064 §3). */
export function heatOf(state: SessionState, now: number): HeatOf {
  if (state.current === null || state.summary !== null) return zeroHeat();
  const structure = state.string.structures.find(
    (candidate) => candidate.id === state.current?.structureId,
  );
  const step = structure?.steps[state.current.stepIndex];
  if (step === undefined) return zeroHeat();
  const flags: Record<FlagNeed, number> = { safety: 0, respect: 0, 'on-topic': 0, privacy: 0 };
  for (const flag of state.flags ?? []) {
    if (flag.stepId === step.id) flags[flag.need] += 1;
  }
  const withheld = state.artifacts.filter(
    (artifact) => artifact.withheld !== undefined && artifact.deleted !== true,
  ).length;
  const overrun =
    state.timer?.endsAt !== undefined && now > state.timer.endsAt
      ? Math.floor((now - state.timer.endsAt) / 1000)
      : 0;
  return {
    exchanges: exchangeStacks(state.artifacts, step.id),
    withheld,
    flags,
    objections: repeatedObjections(state, step.id, step.artifacts),
    overrun,
    departures: state.stepDepartures ?? 0,
  };
}
