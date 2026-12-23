/**
 * The LS **string** schema: an ordered list of structures run back to back in one session,
 * with carry-over mappings (ROADMAP §3 "Core model", Phase 2 publishes the schema; Phase 3
 * builds the builder that edits it and the engine support that runs it).
 *
 * A string is data too: the session-wide question, the structures in order, and how material
 * from one structure reaches the next. This is the reference for the shape, in the same style
 * as the wire protocol's definitions (try many variants and refine).
 *
 * Phase 3 additions, all optional and so minor changes: a per-use `durationMs` scale on an
 * entry (set by the builder, so a planner can shorten a structure without editing it), a
 * per-entry `prompt` (set by the builder and shown to the facilitator), and a `progress` list
 * so an entry can be followed by a **next step**: a structure whose one step is handed the
 * previous structure's next-step commitments, in place of starting from nothing.
 */
import { z } from 'zod';

import {
  MAX_STRING_BOARD_BYTES,
  boardsBytes,
  cohortEligibilityIssue,
  isCustomStructureId,
  structureDefinitionSchema,
  tempoSchema,
  type StructureInput,
} from './schema.js';

/**
 * How often a string runs again, and whether the next run starts by hand or on its own
 * (ADR 0048). `start` defaults to `hand`: nothing starts without a facilitator until the
 * builder or the string asks for `auto`. `asker: 'rotate'` names a different human member as
 * the asker each run.
 */
export const cadenceSchema = z
  .object({
    every: z.enum(['day', 'week', 'fortnight', 'month']),
    start: z.enum(['hand', 'auto']).default('hand'),
    asker: z.literal('rotate').optional(),
  })
  .meta({ id: 'Cadence' });

/**
 * One string-level side board (ADR 0035 §5): a free-standing note board that outlives every
 * step and structure of the string (a parking lot, the agreements, the decisions). Its notes
 * are ordinary note cards on the pseudo-step `@board` under the board's id.
 */
export const sideBoardSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'board ids are lower-case kebab-case'),
    label: z.string().min(1).max(48),
    prompt: z.string().min(1).max(200).optional(),
    /** A ledger board (ADR 0046): entries their author marks Keep outlive the run. */
    keep: z.boolean().optional(),
  })
  .meta({ id: 'SideBoard' });

/** What one structure hands to the next. */
export const carryOverSchema = z
  .object({
    /** Artifact id from the earlier structure's last step (or any step). */
    fromArtifact: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    /** Artifact id in the later structure that receives it. */
    toArtifact: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    /** `own`: each participant's version travels; `group`: the group's version travels. */
    scope: z.enum(['own', 'group']).default('own'),
  })
  .meta({ id: 'CarryOver' });

/**
 * One step of a string: a structure, and what happens after running it.
 *
 * `run: 'full'` (the default) is the structure's own steps. `run: 'next-step'` is the
 * follow-up step of the same name: the previous entry's "my next step" commitments arrive
 * there as the step's starting artifacts, so a group decides how to keep going rather than
 * starting over.
 */
export const stringStepSchema = z
  .object({
    structureId: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'an identifier that is at least 2 characters long')
      .min(2),
    /** Optional per-use override of the structure's own invitation. */
    invitation: z.string().min(1).max(600).optional(),
    /** Phase 3: optional per-use prompt, shown to the facilitator beside the structure. */
    prompt: z.string().min(1).max(600).optional(),
    /**
     * Phase 3: a per-use scale of every step duration of this structure (the builder's
     * "duration" control), in tenths of a percent: 1000 is the definition as written (100%),
     * 250 a quarter as long, 3000 three times as long. The planner holds each scaled step to at
     * least five seconds; the engine never sees the scale.
     */
    durationMs: z.number().int().min(250).max(3_600_000).optional(),
    /**
     * Per-use tempo overrides, keyed by the step id of the structure this entry runs. The
     * builder writes these for a run that overrides a step's tempo; the planner applies them
     * into the step plan and checks each key names a step of that structure.
     */
    tempo: z
      .record(
        z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'step ids are lower-case kebab-case'),
        tempoSchema,
      )
      .optional(),
    /** `full`: every step; `next-step`: the entry's own next-step screen only. */
    run: z.enum(['full', 'next-step']).default('full'),
    /** Carries from the previous entry. Empty for the first. */
    carryOver: z.array(carryOverSchema).max(8).default([]),
  })
  .meta({ id: 'StringStep' });

/** A complete LS string. */
export const lsStringSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .min(2)
      .max(64),
    title: z.string().min(1).max(80),
    summary: z.string().min(1).max(400),
    /** The session-wide question this string works on. */
    invitation: z.string().min(1).max(600),
    steps: z.array(stringStepSchema).min(1).max(12),
    /** How often the string runs again and who starts the next run (ADR 0048). */
    cadence: cadenceSchema.optional(),
    /** Up to three side boards carried across the whole string (ADR 0035 §5). */
    boards: z.array(sideBoardSchema).max(3).optional(),
    /**
     * Custom structure definitions carried inside the string (ADR 0040 §1), at most six.
     * Every id starts with `x-`, so no custom definition can shadow a library structure.
     */
    structures: z.array(structureDefinitionSchema).max(6).optional(),
  })
  .superRefine((string, ctx) => {
    const customBytes = boardsBytes(
      (string.structures ?? []).flatMap((structure) => structure.boards ?? []),
    );
    if (customBytes > MAX_STRING_BOARD_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: `the string's boards total ${customBytes} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`,
        path: ['structures'],
      });
    }
    const customIds = new Set<string>();
    for (const [index, structure] of (string.structures ?? []).entries()) {
      if (!isCustomStructureId(structure.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `custom structure ${structure.id} must have an id starting with x-`,
          path: ['structures', index, 'id'],
        });
      }
      if (customIds.has(structure.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `duplicate custom structure id ${structure.id}`,
          path: ['structures', index, 'id'],
        });
      }
      customIds.add(structure.id);
    }
    for (const [index, step] of string.steps.entries()) {
      if (isCustomStructureId(step.structureId) && !customIds.has(step.structureId)) {
        ctx.addIssue({
          code: 'custom',
          message: `no inline definition for custom structure ${step.structureId}`,
          path: ['steps', index, 'structureId'],
        });
      }
    }
    const boardIds = new Set<string>();
    for (const [index, board] of (string.boards ?? []).entries()) {
      if (boardIds.has(board.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `duplicate board id ${board.id}`,
          path: ['boards', index, 'id'],
        });
      }
      boardIds.add(board.id);
    }
    const first = string.steps[0];
    if (first && first.carryOver.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'the first structure has nothing to carry from',
        path: ['steps', 0, 'carryOver'],
      });
    }
    for (const [index, step] of string.steps.entries()) {
      if (step.run !== 'next-step') continue;
      if (index === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'a next step needs a structure before it to continue from',
          path: ['steps', index, 'run'],
        });
      }
    }
  })
  .meta({ id: 'LsString' });

/**
 * The materialised form: inline definitions. Useful for export/import and the public spec,
 * because it does not depend on a particular library version.
 */
export const expandedLsStringSchema = z
  .object({
    string: lsStringSchema,
    structures: z.array(structureDefinitionSchema),
  })
  .superRefine((expanded, ctx) => {
    const byId = new Map(expanded.structures.map((structure) => [structure.id, structure]));
    const definitions = new Map<
      string,
      { readonly boards?: readonly { readonly svg: string }[] }
    >();
    for (const structure of expanded.string.structures ?? [])
      definitions.set(structure.id, structure);
    for (const structure of expanded.structures) definitions.set(structure.id, structure);
    const totalBytes = boardsBytes(
      [...definitions.values()].flatMap((structure) => structure.boards ?? []),
    );
    if (totalBytes > MAX_STRING_BOARD_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: `the string's boards total ${totalBytes} bytes, over the ${MAX_STRING_BOARD_BYTES}-byte limit`,
        path: ['structures'],
      });
    }
    for (const [index, entry] of expanded.string.steps.entries()) {
      if (entry.tempo === undefined) continue;
      const structure = byId.get(entry.structureId);
      if (structure === undefined) continue;
      for (const [stepId, tempo] of Object.entries(entry.tempo)) {
        const step = structure.steps.find((candidate) => candidate.id === stepId);
        if (step === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `unknown step ${stepId} in ${entry.structureId}`,
            path: ['string', 'steps', index, 'tempo', stepId],
          });
          continue;
        }
        if (tempo.kind !== 'cohort') continue;
        const issue = cohortEligibilityIssue(step);
        if (issue !== undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `${stepId}: ${issue}`,
            path: ['string', 'steps', index, 'tempo', stepId],
          });
        }
      }
    }
  })
  .meta({ id: 'ExpandedLsString' });

export type SideBoard = z.infer<typeof sideBoardSchema>;
export type Cadence = z.infer<typeof cadenceSchema>;
export type CarryOver = z.infer<typeof carryOverSchema>;
export type StringStep = z.infer<typeof stringStepSchema>;
/** The parsed string shape, with custom definitions accepted as their input form. */
export type LsString = Omit<z.infer<typeof lsStringSchema>, 'structures'> & {
  readonly structures?: readonly StructureInput[];
};
export type ExpandedLsString = z.infer<typeof expandedLsStringSchema>;

/**
 * Parse an LS string. Validated strings come back deeply frozen, because a session's
 * definition never changes while the session runs.
 */
export function parseLsString(input: unknown): LsString {
  return deepFreeze(lsStringSchema.parse(input)) as LsString;
}

/** Freeze a value and everything reachable from it (plain objects and arrays only). */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  return Object.freeze(value);
}
