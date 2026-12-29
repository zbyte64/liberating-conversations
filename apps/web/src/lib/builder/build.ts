/**
 * Validation and build: turn a draft into the published `LsString` shape, check it against the
 * schema, the tempo rules and the carry-over rules, and export the resolved string file. Every
 * problem comes back with the entry it belongs to (-1 for the string as a whole), so the
 * builder can show it beside the control that needs attention.
 */
import {
  checkCarryOvers,
  lsStringSchema,
  parseLsString,
  plansFor,
  resolveStructure,
  toStringFile,
  type LsString,
} from '@libcon/structures';

import { FULL_DURATION, copySideBoard, type BuilderDraft, type BuilderIssue } from './model.js';
import { cohortUnavailableReason, copyTempoRecord } from './tempo.js';

/** The result of `build`: the string, or the problems that stop it. */
export type BuildResult =
  | { readonly ok: true; readonly string: LsString }
  | { readonly ok: false; readonly issues: readonly BuilderIssue[] };

/** The draft as the published `LsString` shape (before validation), or undefined when empty. */
export function toStringInput(draft: BuilderDraft): unknown {
  if (draft.entries.length === 0) return undefined;
  return {
    id: draft.id,
    title: draft.title,
    summary: draft.summary,
    invitation: draft.invitation,
    ...(draft.cadence !== undefined
      ? {
          cadence: {
            every: draft.cadence.every,
            start: draft.cadence.start,
            ...(draft.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(draft.boards !== undefined && draft.boards.length > 0
      ? { boards: draft.boards.map(copySideBoard) }
      : {}),
    ...(draft.structures !== undefined && draft.structures.length > 0
      ? { structures: draft.structures.map((structure) => ({ ...structure })) }
      : {}),
    steps: draft.entries.map((entry) => ({
      structureId: entry.structureId,
      ...(entry.invitation !== undefined ? { invitation: entry.invitation } : {}),
      ...(entry.prompt !== undefined ? { prompt: entry.prompt } : {}),
      // The schema's `durationMs` is a per-use *scale*; 100 is the identity and is omitted so
      // an untouched entry round-trips exactly as the plain structure.
      ...(entry.durationMs !== FULL_DURATION ? { durationMs: entry.durationMs } : {}),
      ...(entry.tempo !== undefined && Object.keys(entry.tempo).length > 0
        ? { tempo: copyTempoRecord(entry.tempo) }
        : {}),
      run: 'full' as const,
      carryOver: entry.carryOver.map((carry) => ({ ...carry })),
      ...(entry.starterCards !== undefined && entry.starterCards.length > 0
        ? { starterCards: entry.starterCards.map((card) => ({ ...card })) }
        : {}),
    })),
  };
}

function stringInputOrNull(draft: BuilderDraft): unknown {
  return toStringInput(draft) ?? {};
}

/**
 * Validate the draft against the published schema and the carry-over rules. A string needs at
 * least one structure, a title and an invitation; every problem comes back with the entry it
 * belongs to, so the form can mark it.
 */
export function build(draft: BuilderDraft): BuildResult {
  if (draft.entries.length === 0) {
    return { ok: false, issues: [{ index: -1, message: 'Add at least one structure.' }] };
  }
  const parsed = lsStringSchema.safeParse(stringInputOrNull(draft));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const [field, index] = issue.path as [string | number, number | undefined];
      return {
        index: field === 'steps' && typeof index === 'number' ? index : -1,
        message: issue.message,
      };
    });
    return { ok: false, issues };
  }
  const string = parseLsString(parsed.data);
  const issues: BuilderIssue[] = [];
  for (const step of string.steps) {
    if (!resolveStructure(step.structureId, string)) {
      issues.push({ index: -1, message: `no structure ${step.structureId}` });
    }
  }
  for (const [index, step] of string.steps.entries()) {
    const structure = resolveStructure(step.structureId, string);
    if (!structure || step.tempo === undefined) continue;
    const stepIds = new Set(structure.steps.map((candidate) => candidate.id));
    for (const [stepId, tempo] of Object.entries(step.tempo)) {
      if (!stepIds.has(stepId)) {
        issues.push({
          index,
          message: `There is no step "${stepId}" in ${structure.title}.`,
        });
        continue;
      }
      if (tempo.kind !== 'cohort') continue;
      const stepIssue = cohortUnavailableReason(step.structureId, stepId, string);
      if (stepIssue !== undefined) issues.push({ index, message: `${stepId}: ${stepIssue}` });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  const plans = plansFor(string);
  const carryIssues = checkCarryOvers(string, plans);
  if (carryIssues.length > 0) {
    return {
      ok: false,
      issues: carryIssues.map((issue) => ({ index: issue.index, message: issue.message })),
    };
  }
  // A string that passes the schema and the carry-over rules must still name structures it
  // can resolve (inline custom or library); `plansFor` throws for an unknown one.
  return { ok: true, string };
}

/** The export document: the same file format the app downloads and stores. */
export function exportDraft(draft: BuilderDraft): string {
  const result = build(draft);
  if (!result.ok) {
    throw new Error(
      `the string is not valid yet: ${result.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return JSON.stringify(toStringFile(result.string), null, 2);
}
