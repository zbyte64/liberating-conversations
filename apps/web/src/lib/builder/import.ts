/**
 * Reading a builder draft back from text or from a resolved session plan: the exported string
 * file, an expanded string document (a string plus its definitions), a bare LS string with
 * inline custom definitions (ADR 0040 §1), or the plan an accepted proposal carries.
 */
import {
  isCustomStructureId,
  lsStringSchema,
  migrateLegacyTempoOverrides,
  parseLsString,
  readStringFile,
  resolveStructure,
  type Cadence,
  type CarryOver,
  type SideBoard,
  type StructureInput,
} from '@libcon/structures';
import type { StarterCard, Tempo } from '@libcon/protocol';

import { structureDefinitionFromPlan, type PlanStructureLike } from '#lib/plan-definition';

import {
  DURATION_MAX,
  DURATION_MIN,
  FULL_DURATION,
  copySideBoard,
  type BuilderDraft,
} from './model.js';
import { copyTempoRecord, overrideTempoRecord } from './tempo.js';

/** What an import did: the draft, or why the text is not a builder document. */
export type ImportResult =
  | { readonly ok: true; readonly draft: BuilderDraft }
  | {
      readonly ok: false;
      /** A plain sentence for the screen. */
      readonly error: string;
      /** The technical detail behind it, for a disclosure. */
      readonly detail?: string;
    };

/**
 * Read a builder document (the JSON `exportDraft` writes, or a stored browser value) back into
 * a draft. The document is the published string file: its string and its plans are checked,
 * and the draft is rebuilt from the string, so an import never carries anything the export
 * could not have written.
 */
export function importDraft(text: string): ImportResult {
  const read = readStringFile(text);
  if (read.ok) return { ok: true, draft: draftOf(read.file.string) };
  if (read.error === 'That file is not an LS string.') {
    const document = readStringDocument(text);
    if (document !== undefined) return document;
  }
  if (read.error.startsWith('That string does not validate')) {
    return {
      ok: false,
      error: 'The string in that file has a setting this app cannot read.',
      detail: read.error,
    };
  }
  return { ok: false, error: read.error };
}

/**
 * A string document that is not the builder's own file format: an expanded string (a string
 * plus its definitions) or a bare LS string with inline custom definitions (ADR 0040 §1).
 * Custom `x-` definitions are kept; library ids resolve to this app's library.
 */
function readStringDocument(text: string): ImportResult | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const wrapped = typeof record['string'] === 'object' && record['string'] !== null;
  const rawString = (wrapped ? record['string'] : record) as Record<string, unknown>;
  if (!Array.isArray(rawString['steps'])) return undefined;
  const existing = Array.isArray(rawString['structures']) ? rawString['structures'] : [];
  const custom = new Map<string, unknown>();
  const consider = (entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null) continue;
      const id = (entry as Record<string, unknown>)['id'];
      if (typeof id === 'string' && isCustomStructureId(id) && !custom.has(id)) {
        custom.set(id, entry);
      }
    }
  };
  consider(existing);
  if (wrapped && Array.isArray(record['structures'])) consider(record['structures']);
  const stringInput = {
    ...rawString,
    ...(custom.size > 0 ? { structures: [...custom.values()] } : {}),
  };
  const parsed = lsStringSchema.safeParse(stringInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'The string in that file has a setting this app cannot read.',
      detail: `That string does not validate: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }
  return { ok: true, draft: draftOf(parseLsString(parsed.data)) };
}

/** Rebuild a draft from a validated string. */
export function draftOf(input: {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly cadence?: Cadence;
  readonly boards?: readonly SideBoard[];
  readonly structures?: readonly StructureInput[];
  readonly steps: readonly {
    readonly structureId: string;
    readonly invitation?: string;
    readonly prompt?: string;
    readonly durationMs?: number;
    readonly tempo?: Readonly<Record<string, Tempo>>;
    readonly carryOver: readonly CarryOver[];
    readonly starterCards?: readonly StarterCard[];
  }[];
}): BuilderDraft {
  const string = migrateLegacyTempoOverrides(input);
  return {
    id: string.id,
    title: string.title,
    summary: string.summary,
    invitation: string.invitation,
    ...(string.cadence !== undefined
      ? {
          cadence: {
            every: string.cadence.every,
            start: string.cadence.start,
            ...(string.cadence.asker === 'rotate' ? { asker: 'rotate' as const } : {}),
          },
        }
      : {}),
    ...(string.boards !== undefined && string.boards.length > 0
      ? { boards: string.boards.map(copySideBoard) }
      : {}),
    ...(string.structures !== undefined && string.structures.length > 0
      ? { structures: string.structures.map((structure) => ({ ...structure })) }
      : {}),
    entries: string.steps.map((step, index) => ({
      key: `${step.structureId}-${index + 1}`,
      structureId: step.structureId,
      ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
      ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
      durationMs: step.durationMs ?? FULL_DURATION,
      ...(step.tempo !== undefined
        ? (() => {
            const tempo = overrideTempoRecord(step.tempo, step.structureId, string);
            return tempo === undefined ? {} : { tempo };
          })()
        : {}),
      carryOver: step.carryOver.map((carry) => ({ ...carry })),
      ...(step.starterCards !== undefined
        ? { starterCards: step.starterCards.map((card) => ({ ...card })) }
        : {}),
    })),
  };
}

/** The duration scale that reproduces a plan structure's already-scaled step lengths. */
function durationScaleOf(
  definition: { readonly steps: readonly { readonly durationMs: number }[] },
  planned: { readonly steps: readonly { readonly durationMs: number }[] },
): number {
  if (definition.steps.length === 0 || definition.steps.length !== planned.steps.length) {
    return FULL_DURATION;
  }
  const matches = (scale: number): boolean =>
    definition.steps.every((step, index) => {
      const wanted = planned.steps[index]?.durationMs;
      if (wanted === undefined) return false;
      const actual = Math.max(5_000, Math.round((step.durationMs * scale) / 1000));
      return actual === wanted;
    });
  for (let scale = DURATION_MIN; scale <= DURATION_MAX; scale += 50) {
    if (matches(scale)) return scale;
  }
  for (let scale = DURATION_MIN; scale <= DURATION_MAX; scale += 1) {
    if (matches(scale)) return scale;
  }
  return FULL_DURATION;
}

/**
 * Rebuild a builder draft from a resolved session plan (the string an accepted proposal
 * carries). A plan's entries no longer hold a duration scale — each planned structure's steps
 * already have it applied — so the scale is recovered from the planned step lengths.
 */
export function draftFromPlan(plan: {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly cadence?: Cadence;
  readonly boards?: readonly SideBoard[];
  readonly steps: readonly {
    readonly structureId: string;
    readonly invitation?: string;
    readonly prompt?: string;
    readonly tempo?: Readonly<Record<string, Tempo>>;
    readonly carryOver: readonly CarryOver[];
    readonly starterCards?: readonly StarterCard[];
  }[];
  readonly structures?: readonly PlanStructureLike[];
}): BuilderDraft {
  const migrated = migrateLegacyTempoOverrides(plan);
  const customDefinitions = (migrated.structures ?? []).flatMap((structure) => {
    const definition = structureDefinitionFromPlan(structure);
    return definition === undefined ? [] : [definition];
  });
  return draftOf({
    id: migrated.id,
    title: migrated.title,
    summary: migrated.summary,
    invitation: migrated.invitation,
    ...(migrated.cadence !== undefined ? { cadence: migrated.cadence } : {}),
    ...(migrated.boards !== undefined ? { boards: migrated.boards } : {}),
    ...(customDefinitions.length > 0 ? { structures: customDefinitions } : {}),
    steps: migrated.steps.map((step, index) => {
      const planned =
        migrated.structures?.[index] ??
        migrated.structures?.find((structure) => structure.id === step.structureId);
      const definition = resolveStructure(step.structureId);
      return {
        structureId: step.structureId,
        ...(step.invitation !== undefined ? { invitation: step.invitation } : {}),
        ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
        durationMs: definition && planned ? durationScaleOf(definition, planned) : FULL_DURATION,
        ...(step.tempo !== undefined && Object.keys(step.tempo).length > 0
          ? { tempo: copyTempoRecord(step.tempo) }
          : {}),
        carryOver: step.carryOver.map((carry) => ({ ...carry })),
        ...(step.starterCards !== undefined
          ? { starterCards: step.starterCards.map((card) => ({ ...card })) }
          : {}),
      };
    }),
  });
}
