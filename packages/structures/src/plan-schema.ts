/**
 * The resolved structure plan schema (ADR 0040 §2): the shape a host receives in `start`,
 * `proposeString` and `changeNext` commands, and the shape a string file records. The engine
 * stays structure-agnostic; this schema lives beside the definitions so hosts can check every
 * plan before handing it to the engine.
 */
import { z } from 'zod';

import {
  artifactIdSchema,
  boardIdSchema,
  boardSchema,
  gridColumnSchema,
  gridRowsSchema,
  gridScaleSchema,
  gridWriteSchema,
  stepVisibilitySchema,
  teamConditionSchema,
  tempoSchema,
  zoneSchema,
} from './schema.js';

const stepIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'step ids are lower-case kebab-case');

const planAttributionSchema = z.object({
  authors: z.string().min(1).max(200),
  url: z.string().url().startsWith('https://').optional(),
  note: z.string().min(1).max(400).optional(),
});

const groupingPlanSchema = z.object({
  kind: z.enum([
    'solo',
    'pairs',
    'groupsOf',
    'merge',
    'rotatePairs',
    'all',
    'fold',
    'stations',
    'exact',
    'callout',
  ]),
  min: z.number().int().min(1).max(30).optional(),
  max: z.number().int().min(1).max(30).optional(),
  size: z.number().int().min(1).max(30).optional(),
  count: z.number().int().min(1).max(30).optional(),
  from: artifactIdSchema.optional(),
  axis: artifactIdSchema.optional(),
  round: z.number().int().min(1).max(7).optional(),
  without: z.literal('spotlight').optional(),
});

const planSlotsSchema = z
  .array(
    z.object({
      id: artifactIdSchema,
      label: z.string().min(1).max(64),
      prefix: z.string().min(1).max(60).optional(),
    }),
  )
  .max(8);

const gridPlanSchema = z
  .object({
    rows: gridRowsSchema,
    columns: z.array(gridColumnSchema).min(1).max(8),
    scale: gridScaleSchema.optional(),
    write: gridWriteSchema,
  })
  .refine((grid) => new Set(grid.columns.map((column) => column.id)).size === grid.columns.length, {
    message: 'grid column ids must be unique',
  })
  .refine(
    (grid) => {
      const scores = grid.columns.some((column) => column.cell === 'score');
      return scores ? grid.scale !== undefined : grid.scale === undefined;
    },
    { message: 'a grid with a score column needs a scale, and only then' },
  )
  .refine((grid) => grid.write === 'any' || grid.rows.kind === 'people', {
    message: 'own-row and others-rows need people rows',
  });

const artifactPlanSchema = z.object({
  id: artifactIdSchema,
  kind: z.enum([
    'none',
    'notes',
    'list',
    'votes',
    'choice',
    'placement',
    'commitment',
    'position',
    'links',
    'drawing',
    'rating',
    'grid',
    'score',
  ]),
  scope: z.enum(['participant', 'group']),
  carry: z.enum(['none', 'own', 'group']),
  label: z.string().min(1).max(64).optional(),
  held: z.boolean().optional(),
  reveal: z.enum(['release', 'step-end', 'gate', 'never']).optional(),
  jar: z.number().int().min(1).max(100).optional(),
  step: z.number().int().min(1).max(100).optional(),
  maxPerEntry: z.number().int().min(1).max(100).optional(),
  perSlot: z.boolean().optional(),
  of: artifactIdSchema.optional(),
  scale: z.enum(['1-3', '1-5', '0-10', 'rag']).optional(),
  criteria: z
    .array(
      z.object({
        id: artifactIdSchema,
        label: z.string().min(1).max(64),
        low: z.string().min(1).max(32).optional(),
        high: z.string().min(1).max(32).optional(),
      }),
    )
    .min(1)
    .max(3)
    .optional(),
  questions: z
    .array(z.object({ id: artifactIdSchema, label: z.string().min(1).max(160) }))
    .min(1)
    .max(12)
    .optional(),
  total: z.enum(['sum', 'difference']).optional(),
  anonymous: z.literal(true).optional(),
  options: z
    .array(z.object({ id: artifactIdSchema, label: z.string().min(1).max(64) }))
    .min(2)
    .max(8)
    .optional(),
  consent: z.literal(true).optional(),
  prefix: z.string().min(1).max(60).optional(),
  slots: planSlotsSchema.optional(),
  sentence: z.string().min(1).max(300).optional(),
  attachTo: artifactIdSchema.optional(),
  depth: z.number().int().min(2).max(12).optional(),
  due: z.boolean().optional(),
  joinable: z.boolean().optional(),
  writer: z.literal('facilitator').optional(),
  hiddenFrom: z.literal('client').optional(),
  axes: z.array(artifactIdSchema).min(1).max(4).optional(),
  between: artifactIdSchema.optional(),
  relations: z
    .array(z.enum(['knows', 'influences', 'advises', 'depends-on']))
    .max(3)
    .optional(),
  statuses: z.array(z.string()).max(4).optional(),
  marker: z.enum(['author', 'group']).optional(),
  zones: z.array(zoneSchema).max(12).optional(),
  carryStatus: z.array(z.string()).max(4).optional(),
  dropStatus: z.array(z.string()).max(4).optional(),
  multiple: z.boolean().optional(),
  grid: gridPlanSchema.optional(),
});

const surfacePlanSchema = z.object({
  component: z.string().min(1).max(64),
  artifacts: z.array(artifactIdSchema).max(8).optional(),
  board: boardIdSchema.optional(),
  pages: z.literal(true).optional(),
  direction: z.enum(['down', 'up', 'left']).optional(),
  highlight: z.array(z.string()).max(8).optional(),
  drawingsFrom: z.array(artifactIdSchema).min(1).max(4).optional(),
  weaveFrom: stepIdSchema.optional(),
  activeZone: z.string().min(1).max(32).optional(),
  readOnly: z.boolean().optional(),
});

const stepPlanSchema = z.object({
  id: stepIdSchema,
  title: z.string().min(1).max(80),
  prompt: z.string().min(1).max(600),
  facilitatorNote: z.string().max(600).optional(),
  say: z.string().max(300).optional(),
  grouping: groupingPlanSchema,
  durationMs: z.number().int().min(1_000),
  rounds: z.number().int().min(1).max(20).default(1),
  timer: z
    .object({
      pausable: z.boolean(),
      extendable: z.boolean(),
      skippable: z.boolean(),
    })
    .optional(),
  tempo: tempoSchema.optional(),
  visibility: stepVisibilitySchema.optional(),
  roles: z
    .object({
      round: z.number().int().min(0).max(6),
      pick: z.enum(['rotate', 'chosen', 'open']),
      seats: z.number().int().min(3).max(8).optional(),
    })
    .optional(),
  routing: z
    .object({
      of: artifactIdSchema,
      round: z.number().int().min(1).max(20),
      action: z.enum(['rate', 'build']).optional(),
      deal: z.enum(['rotate', 'shuffle']).optional(),
    })
    .optional(),
  skipWhenWhole: z.boolean().optional(),
  surface: surfacePlanSchema.optional(),
  artifacts: z.array(artifactPlanSchema).max(8).default([]),
});

/** One structure plan as a host or string file receives it. */
export const structurePlanSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'structure ids are lower-case kebab-case'),
    title: z.string().min(1).max(80),
    summary: z.string().min(1).max(400),
    promise: z.string().min(1).max(160).optional(),
    tips: z.array(z.string().min(1).max(240)).max(3).optional(),
    tends: z
      .array(teamConditionSchema)
      .min(1)
      .max(3)
      .refine((conditions) => new Set(conditions).size === conditions.length, {
        message: 'tends must be unique',
      })
      .optional(),
    invitation: z.string().min(1).max(600),
    attribution: planAttributionSchema,
    summaryScreen: z
      .object({
        title: z.string().min(1).max(80),
        prompt: z.string().min(1).max(400),
      })
      .optional(),
    boards: z
      .array(boardSchema)
      .min(1)
      .max(6)
      .refine((boards) => new Set(boards.map((board) => board.id)).size === boards.length, {
        message: 'board ids must be unique',
      })
      .optional(),
    steps: z.array(stepPlanSchema).min(1).max(24),
  })
  .superRefine((plan, ctx) => {
    for (const [index, step] of plan.steps.entries()) {
      if (step.surface?.board === undefined) continue;
      const exists = plan.boards?.some((board) => board.id === step.surface?.board);
      if (!exists) {
        ctx.addIssue({
          code: 'custom',
          message: `step ${step.id} draws board ${step.surface.board}, which the plan does not declare`,
          path: ['steps', index, 'surface', 'board'],
        });
      }
    }
  })
  .meta({
    id: 'StructurePlan',
    description: 'A resolved structure plan a host runs: the summary and boards its steps need.',
  });

export type StructurePlanData = z.infer<typeof structurePlanSchema>;
