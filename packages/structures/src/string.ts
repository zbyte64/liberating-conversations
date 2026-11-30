/**
 * The LS **string** schema: an ordered list of structures run back to back in one session,
 * with carry-over mappings (ROADMAP §3 "Core model", Phase 2 publishes the schema; Phase 3
 * builds the builder that edits it).
 *
 * A string is data too: the session-wide question, the structures in order, and how material
 * from one structure reaches the next. This is the reference for the shape, in the same style
 * as the wire protocol's definitions (try many variants and refine).
 */
import { z } from 'zod';

import { structureDefinitionSchema } from './schema.js';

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

/** One entry in a string: a structure and how long its facilitator may take. */
export const stringStepSchema = z
  .object({
    structureId: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'an identifier that is at least 2 characters long')
      .min(2),
    /** Optional per-use override of the structure's own invitation. */
    invitation: z.string().min(1).max(600).optional(),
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
  })
  .superRefine((string, ctx) => {
    if (string.steps[0] && string.steps[0].carryOver.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'the first structure has nothing to carry from',
        path: ['steps', 0, 'carryOver'],
      });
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
  .meta({ id: 'ExpandedLsString' });

export type CarryOver = z.infer<typeof carryOverSchema>;
export type StringStep = z.infer<typeof stringStepSchema>;
export type LsString = z.infer<typeof lsStringSchema>;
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
