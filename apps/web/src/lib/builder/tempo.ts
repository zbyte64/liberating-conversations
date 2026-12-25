/**
 * Per-step tempo and gate rules: the sync/async/cohort tempo a step runs at, how its gate is
 * patched, the deadline controls' conversions, and the plain-language consequences shown
 * under each control. A step keeps the definition's own tempo unless the planner changes it,
 * so an entry records only the overrides that differ.
 */
import type { Gate, Tempo } from '@libcon/protocol';
import { resolveStructure, type StructureSource } from '@libcon/structures';

import { replaceEntry } from './draft.js';
import type { BuilderDraft, DraftEntry } from './model.js';

/** A tempo's gate and quorum copied into fresh plain objects. */
export function copyTempo(tempo: Tempo): Tempo {
  if (tempo.kind === 'sync') return { kind: 'sync' };
  const { gate } = tempo;
  const copiedGate: Gate = {
    ...(gate.deadline !== undefined ? { deadline: gate.deadline } : {}),
    ...(gate.afterMs !== undefined ? { afterMs: gate.afterMs } : {}),
    ...(gate.quorum !== undefined
      ? { quorum: typeof gate.quorum === 'object' ? { allBut: gate.quorum.allBut } : gate.quorum }
      : {}),
    ...(gate.whenAllDone !== undefined ? { whenAllDone: gate.whenAllDone } : {}),
    ...(gate.hand !== undefined ? { hand: gate.hand } : {}),
    silence: gate.silence ?? 'abstain',
  };
  if (tempo.kind === 'cohort') return { kind: 'cohort', gate: copiedGate };
  return {
    kind: 'async',
    gate: copiedGate,
    ...(tempo.personalTimerMs !== undefined ? { personalTimerMs: tempo.personalTimerMs } : {}),
  };
}

/** A tempo record with every value copied. */
export function copyTempoRecord(record: Readonly<Record<string, Tempo>>): Record<string, Tempo> {
  return Object.fromEntries(
    Object.entries(record).map(([stepId, tempo]) => [stepId, copyTempo(tempo)]),
  );
}

/** Keep only the overrides that differ from the structure step's own tempo. */
export function overrideTempoRecord(
  record: Readonly<Record<string, Tempo>>,
  structureId: string,
  source?: StructureSource | null,
): Record<string, Tempo> | undefined {
  const kept: Record<string, Tempo> = {};
  for (const [stepId, tempo] of Object.entries(record)) {
    if (!tempoEquals(tempo, definitionTempo(structureId, stepId, source))) {
      kept[stepId] = copyTempo(tempo);
    }
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/** The tempo a structure's step declares; absent means sync. */
function definitionTempo(
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): Tempo {
  const step = resolveStructure(structureId, source)?.steps.find(
    (candidate) => candidate.id === stepId,
  );
  return step?.tempo ?? { kind: 'sync' };
}

/** A canonical key for a tempo, so equality ignores omitted defaults and key order. */
function tempoKey(tempo: Tempo): string {
  const copy = copyTempo(tempo);
  if (copy.kind === 'sync') return 'sync';
  const { gate } = copy;
  return JSON.stringify({
    kind: copy.kind,
    deadline: gate.deadline ?? null,
    afterMs: gate.afterMs ?? null,
    quorum: gate.quorum ?? null,
    whenAllDone: gate.whenAllDone === true,
    hand: gate.hand === true,
    silence: gate.silence ?? 'abstain',
    personalTimerMs: copy.kind === 'async' ? (copy.personalTimerMs ?? null) : null,
  });
}

/** True when two tempos mean the same thing (a gate's omitted defaults match its explicit ones). */
export function tempoEquals(left: Tempo, right: Tempo): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'sync') return true;
  return tempoKey(left) === tempoKey(right);
}

/** The start of a new async step's gate: it closes once everyone has marked done. */
export function defaultAsyncTempo(): Tempo {
  return { kind: 'async', gate: { whenAllDone: true, silence: 'abstain' } };
}

/** The start of a cohort span's gate: each node closes once its members have marked done. */
export function defaultCohortTempo(): { readonly kind: 'cohort'; readonly gate: Gate } {
  return { kind: 'cohort', gate: { whenAllDone: true, silence: 'abstain' } };
}

/**
 * Why a structure step cannot run with cohort tempo, or undefined when it can. The builder
 * offers Cohort only where this says nothing; elsewhere the reason is shown beside the control.
 */
export function cohortUnavailableReason(
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): string | undefined {
  const step = resolveStructure(structureId, source)?.steps.find(
    (candidate) => candidate.id === stepId,
  );
  if (step === undefined) return undefined;
  const kind = step.grouping.kind;
  if (kind !== 'solo' && kind !== 'pairs' && kind !== 'groupsOf' && kind !== 'merge') {
    return 'Each group cannot have its own gate with this grouping; use each person alone, pairs, groups of a set size, or merging groups instead.';
  }
  if (step.roles !== undefined) {
    return 'This step gives people roles, so its groups cannot move on independently.';
  }
  if (step.routing !== undefined) {
    return 'This step hands cards between people, so its groups cannot move on independently.';
  }
  if (step.rounds !== 1) {
    return 'This step runs more than one round, so each group cannot have its own gate.';
  }
  return undefined;
}

/** The tempo a draft entry runs a step at: its override, else the structure's own tempo. */
export function tempoOfStep(
  entry: Pick<DraftEntry, 'tempo'>,
  structureId: string,
  stepId: string,
  source?: StructureSource | null,
): Tempo {
  const override = entry.tempo?.[stepId];
  return copyTempo(override ?? definitionTempo(structureId, stepId, source));
}

/**
 * Set one entry's tempo for one of its steps. A tempo matching the structure step's own tempo
 * removes the override, so the entry only records what the planner changed.
 */
export function setStepTempo(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  tempo: Tempo,
): BuilderDraft {
  const entry = draft.entries[index];
  if (
    !entry ||
    !resolveStructure(entry.structureId, draft)?.steps.some((step) => step.id === stepId)
  ) {
    return draft;
  }
  const next: Record<string, Tempo> = { ...(entry.tempo ?? {}) };
  if (tempoEquals(tempo, definitionTempo(entry.structureId, stepId, draft))) delete next[stepId];
  else next[stepId] = copyTempo(tempo);
  return replaceEntry(draft, index, {
    ...entry,
    tempo: Object.keys(next).length === 0 ? undefined : next,
  });
}

/** Switch one step between the sitting timer (sync), the gate (async) and cohort tempo. */
export function setStepTempoMode(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  mode: 'sync' | 'async' | 'cohort',
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const current = tempoOfStep(entry, entry.structureId, stepId, draft);
  if (mode === 'sync') return setStepTempo(draft, index, stepId, { kind: 'sync' });
  if (mode === 'cohort') {
    if (cohortUnavailableReason(entry.structureId, stepId, draft) !== undefined) return draft;
    if (current.kind === 'cohort') return draft;
    const gate = current.kind === 'async' ? current.gate : defaultCohortTempo().gate;
    return setStepTempo(draft, index, stepId, { kind: 'cohort', gate });
  }
  if (current.kind === 'async') return draft;
  if (current.kind === 'cohort') {
    return setStepTempo(draft, index, stepId, { kind: 'async', gate: current.gate });
  }
  return setStepTempo(draft, index, stepId, defaultAsyncTempo());
}

/** A change to one async step's gate; `null` clears an optional field. */
export interface GatePatch {
  readonly deadline?: string | null;
  readonly afterMs?: number | null;
  readonly quorum?: Gate['quorum'] | null;
  readonly whenAllDone?: boolean;
  readonly hand?: boolean;
  readonly silence?: Gate['silence'];
  readonly personalTimerMs?: number | null;
}

/** Change fields of an async or cohort step's gate, keeping the rest as they were. */
export function patchStepGate(
  draft: BuilderDraft,
  index: number,
  stepId: string,
  patch: GatePatch,
): BuilderDraft {
  const entry = draft.entries[index];
  if (!entry) return draft;
  const current = tempoOfStep(entry, entry.structureId, stepId, draft);
  if (current.kind === 'sync') return draft;
  const deadline = patch.deadline !== undefined ? patch.deadline : (current.gate.deadline ?? null);
  const afterMs = patch.afterMs !== undefined ? patch.afterMs : (current.gate.afterMs ?? null);
  const quorum = patch.quorum !== undefined ? patch.quorum : (current.gate.quorum ?? null);
  const whenAllDone =
    patch.whenAllDone !== undefined ? patch.whenAllDone : current.gate.whenAllDone === true;
  const hand = patch.hand !== undefined ? patch.hand : current.gate.hand === true;
  const silence = patch.silence ?? current.gate.silence ?? 'abstain';
  const gate: Gate = {
    ...(deadline !== null ? { deadline } : {}),
    ...(afterMs !== null ? { afterMs } : {}),
    ...(quorum !== null ? { quorum } : {}),
    ...(whenAllDone ? { whenAllDone: true } : {}),
    ...(hand ? { hand: true } : {}),
    silence,
  };
  if (current.kind === 'cohort') {
    return setStepTempo(draft, index, stepId, { kind: 'cohort', gate });
  }
  const personalTimerMs =
    patch.personalTimerMs !== undefined ? patch.personalTimerMs : (current.personalTimerMs ?? null);
  return setStepTempo(draft, index, stepId, {
    kind: 'async',
    gate,
    ...(personalTimerMs !== null ? { personalTimerMs } : {}),
  });
}

/** A `datetime-local` input value as the ISO instant the schema stores; null when empty or bad. */
export function localInputToIso(value: string): string | null {
  if (value.trim() === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** An ISO instant as the local `datetime-local` input value (YYYY-MM-DDTHH:mm). */
export function isoToLocalInput(iso: string | undefined): string {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** A default deadline input value: a day from now, to the minute. */
export function defaultDeadlineInput(now: number = Date.now()): string {
  const date = new Date(now + 86_400_000);
  date.setSeconds(0, 0);
  return isoToLocalInput(date.toISOString());
}

/** The current instant as the ISO string the schema stores. */
export function currentIsoInstant(): string {
  return new Date().toISOString();
}

/** The unit the "after" deadline control edits in. */
export type DeadlineUnit = 'hours' | 'days';

/** An `afterMs` delay as the amount and unit the builder shows ("1.5 days", "36 hours"). */
export function afterParts(ms: number): { readonly amount: number; readonly unit: DeadlineUnit } {
  if (ms >= 86_400_000) {
    return { amount: Math.round((ms / 86_400_000) * 100) / 100, unit: 'days' };
  }
  return { amount: Math.round((ms / 3_600_000) * 100) / 100, unit: 'hours' };
}

/** An amount in hours or days as milliseconds, matching the schema's `afterMs`. */
export function afterFromParts(amount: number, unit: DeadlineUnit): number {
  const ms = unit === 'days' ? amount * 86_400_000 : amount * 3_600_000;
  return Number.isFinite(ms) ? Math.round(ms) : 0;
}

/** The plain-language condition(s) that close a gate, joined with "or". */
function gateConditions(gate: Gate): string[] {
  const conditions: string[] = [];
  if (gate.deadline !== undefined || gate.afterMs !== undefined) {
    conditions.push('the deadline passes');
  }
  if (gate.quorum === 'all') conditions.push('everyone has contributed');
  else if (typeof gate.quorum === 'number') {
    conditions.push(
      `${gate.quorum} ${gate.quorum === 1 ? 'person has' : 'people have'} contributed`,
    );
  } else if (gate.quorum !== undefined) {
    const allBut = gate.quorum.allBut;
    conditions.push(
      allBut === 0 ? 'everyone has contributed' : `everyone but ${allBut} has contributed`,
    );
  }
  if (gate.whenAllDone === true) conditions.push('everyone has marked done');
  if (gate.hand === true) conditions.push('a facilitator moves on');
  return conditions;
}

function joinOr(parts: readonly string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`;
}

/**
 * What a step's tempo means in plain words, for the line under the tempo control. Derived
 * only from what the tempo already holds.
 */
export function tempoConsequence(tempo: Tempo): string {
  if (tempo.kind === 'sync') return 'Next step opens when the step timer runs out.';
  const conditions = gateConditions(tempo.gate);
  const subject = tempo.kind === 'cohort' ? 'Each group moves on' : 'Next step opens';
  if (conditions.length === 0) return `${subject} when a facilitator moves on.`;
  return `${subject} when ${joinOr(conditions)}.`;
}

/** What the selected deadline mode means for the gate, in one line. */
export function deadlineModeConsequence(mode: 'none' | 'after' | 'datetime', gate?: Gate): string {
  if (mode === 'none') return 'No deadline closes this gate.';
  if (mode === 'datetime') return 'This gate closes at the date and time you set.';
  const { amount, unit } = afterParts(gate?.afterMs ?? 86_400_000);
  const name = unit === 'days' ? (amount === 1 ? 'day' : 'days') : amount === 1 ? 'hour' : 'hours';
  return `This gate closes ${amount} ${name} after the step starts.`;
}

/** What the selected quorum means for the gate, in one line. */
export function quorumConsequence(quorum: Gate['quorum']): string {
  if (quorum === undefined) return 'The gate does not wait for contributors.';
  if (quorum === 'all') return 'The gate closes once everyone has contributed.';
  if (typeof quorum === 'number') {
    return `The gate closes once ${quorum} ${quorum === 1 ? 'person has' : 'people have'} contributed.`;
  }
  const allBut = quorum.allBut;
  if (allBut === 0) return 'The gate closes once everyone has contributed.';
  return `The gate closes once everyone but ${allBut} ${allBut === 1 ? 'person has' : 'people have'} contributed.`;
}

/** What silence at the deadline means, in one line. */
export function silenceConsequence(silence: Gate['silence']): string {
  return silence === 'not-yet'
    ? 'The gate keeps waiting for its quorum after the deadline.'
    : 'People who add nothing by the deadline are recorded as abstaining.';
}
