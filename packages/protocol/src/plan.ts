/**
 * The resolved structure plan schema (ADR 0040 §2): the shape a host receives in `start`,
 * `proposeString`, `changeNext` and `proposeProcessChange` commands, and the shape an LS
 * string file records. The engine stays structure-agnostic; it derives its plan types from
 * this schema, and every transport validates a plan against it.
 */
import { z } from 'zod';

import {
  artifactIdSchema,
  boardIdSchema,
  boardSchema,
  consentTempoIssue,
  type DeepReadonly,
  expansionSchema,
  gridColumnSchema,
  gridRowsSchema,
  gridScaleSchema,
  gridWriteSchema,
  stepVisibilitySchema,
  teamConditionSchema,
  tempoSchema,
  zoneSchema,
} from './structure-schema.js';

/** Step ids are lower-case kebab-case (`solo`, `pair-share`). */
const stepIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'step ids are lower-case kebab-case');

const planAttributionSchema = z.object({
  authors: z.string().min(1).max(200),
  url: z.string().url().startsWith('https://').optional(),
  note: z.string().min(1).max(400).optional(),
});

export const groupingPlanSchema = z.object({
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
  .max(8)
  .readonly();

export const gridPlanSchema = z
  .object({
    rows: gridRowsSchema,
    columns: z.array(gridColumnSchema).min(1).max(8).readonly(),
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

export const artifactPlanSchema = z.object({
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
  othersOnly: z.literal(true).optional(),
  of: artifactIdSchema.optional(),
  /** `votes`: dots go only to cards of `of` in this zone. */
  ofZone: artifactIdSchema.optional(),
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
    .readonly()
    .optional(),
  questions: z
    .array(z.object({ id: artifactIdSchema, label: z.string().min(1).max(160) }))
    .min(1)
    .max(12)
    .readonly()
    .optional(),
  total: z.enum(['sum', 'difference']).optional(),
  anonymous: z.literal(true).optional(),
  options: z
    .array(z.object({ id: artifactIdSchema, label: z.string().min(1).max(64) }))
    .min(2)
    .max(8)
    .readonly()
    .optional(),
  consent: z.literal(true).optional(),
  topic: z.literal(true).optional(),
  prefix: z.string().min(1).max(60).optional(),
  slots: planSlotsSchema.optional(),
  sentence: z.string().min(1).max(300).optional(),
  attachTo: artifactIdSchema.optional(),
  depth: z.number().int().min(2).max(12).optional(),
  due: z.boolean().optional(),
  joinable: z.boolean().optional(),
  writer: z.enum(['facilitator', 'role']).optional(),
  hiddenFrom: z.enum(['client', 'role']).optional(),
  readOnly: z.boolean().optional(),
  axes: z.array(artifactIdSchema).min(1).max(4).readonly().optional(),
  between: artifactIdSchema.optional(),
  relations: z
    .array(z.enum(['knows', 'influences', 'advises', 'depends-on', 'part-of']))
    .max(3)
    .readonly()
    .optional(),
  /** A `part-of` links artifact's wholes zone of its `between` artifact (ADR 0074 §2). */
  wholes: artifactIdSchema.optional(),
  /** Whether cards of this notes artifact may, or must, name a source (ADR 0074 §1). */
  sources: z.enum(['optional', 'required']).optional(),
  /** Whether proposal cards of this notes artifact may, or must, name who follows them up (ADR 0079). */
  followUp: z.enum(['optional', 'required']).optional(),
  statuses: z.array(z.string()).max(4).readonly().optional(),
  marker: z.enum(['author', 'group']).optional(),
  zones: z.array(zoneSchema).max(12).readonly().optional(),
  carryStatus: z.array(z.string()).max(4).readonly().optional(),
  dropStatus: z.array(z.string()).max(4).readonly().optional(),
  multiple: z.boolean().optional(),
  versioned: z.boolean().optional(),
  review: z.boolean().optional(),
  driver: z.boolean().optional(),
  rules: z
    .array(z.enum(['lazy-consent']))
    .min(1)
    .max(4)
    .readonly()
    .optional(),
  /** Proposal cards of this notes artifact may carry a consented room rule (ADR 0063). */
  roomRules: z.literal(true).optional(),
  /** Proposal cards of this notes artifact may carry a consented charter field (ADR 0071). */
  charter: z.literal(true).optional(),
  retires: z.boolean().optional(),
  grid: gridPlanSchema.optional(),
});

export const timerPlanSchema = z.object({
  pausable: z.boolean(),
  extendable: z.boolean(),
  skippable: z.boolean(),
});

export const surfacePlanSchema = z.object({
  component: z.string().min(1).max(64),
  artifacts: z.array(artifactIdSchema).max(8).readonly().optional(),
  board: boardIdSchema.optional(),
  pages: z.literal(true).optional(),
  direction: z.enum(['down', 'up', 'left']).optional(),
  highlight: z.array(z.string()).max(8).readonly().optional(),
  drawingsFrom: z.array(artifactIdSchema).min(1).max(4).readonly().optional(),
  weaveFrom: stepIdSchema.optional(),
  activeZone: z.string().min(1).max(32).optional(),
  readOnly: z.boolean().optional(),
});

export const stepPlanSchema = z.object({
  id: stepIdSchema,
  title: z.string().min(1).max(80),
  prompt: z.string().min(1).max(600),
  /** The prompt an agent assembly shows instead of `prompt` (the same ask, in writing). */
  assemblyPrompt: z.string().min(1).max(600).optional(),
  facilitatorNote: z.string().max(600).optional(),
  say: z.string().max(300).optional(),
  grouping: groupingPlanSchema,
  durationMs: z.number().int().min(1_000),
  rounds: z.number().int().min(1).max(20).default(1),
  timer: timerPlanSchema.optional(),
  tempo: tempoSchema.optional(),
  visibility: stepVisibilitySchema.optional(),
  roles: z
    .object({
      round: z.number().int().min(0).max(6),
      pick: z.enum(['rotate', 'chosen', 'open', 'derived']),
      seats: z.number().int().min(1).max(8).optional(),
      sameAs: stepIdSchema.optional(),
      from: z
        .object({
          artifact: artifactIdSchema,
          column: artifactIdSchema,
          fallback: z
            .object({
              artifact: artifactIdSchema,
              column: artifactIdSchema,
            })
            .optional(),
        })
        .optional(),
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
  skipWhenSettled: z.string().min(1).optional(),
  speakingOrder: z
    .object({
      noPass: z.boolean().optional(),
      seconds: z.number().int().min(5).max(3600).optional(),
    })
    .optional(),
  loop: z
    .object({
      while: z.literal('consent-unresolved'),
      proposals: artifactIdSchema,
      questions: stepIdSchema.optional(),
      resolve: stepIdSchema.optional(),
      onlyUnresolved: z.boolean().optional(),
      max: z.number().int().min(1).max(20).default(3),
    })
    .optional(),
  reworkLoop: z
    .object({
      survey: artifactIdSchema,
      back: stepIdSchema,
      max: z.number().int().min(2).max(5).default(2),
    })
    .optional(),
  recordDecisions: artifactIdSchema.optional(),
  surface: surfacePlanSchema.optional(),
  artifacts: z.array(artifactPlanSchema).max(8).readonly().default([]),
});

/** One structure plan as a host or string file receives it. */
export const structurePlanSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'structure ids are lower-case kebab-case'),
    title: z.string().min(1).max(80),
    summary: z.string().min(1).max(400),
    promise: z.string().min(1).max(160).optional(),
    tips: z.array(z.string().min(1).max(240)).max(3).readonly().optional(),
    tends: z
      .array(teamConditionSchema)
      .min(1)
      .max(3)
      .refine((conditions) => new Set(conditions).size === conditions.length, {
        message: 'tends must be unique',
      })
      .readonly()
      .optional(),
    invitation: z.string().min(1).max(600),
    attribution: planAttributionSchema,
    summaryScreen: z
      .object({
        title: z.string().min(1).max(80),
        prompt: z.string().min(1).max(400),
      })
      .optional(),
    expands: expansionSchema.optional(),
    boards: z
      .array(boardSchema)
      .min(1)
      .max(6)
      .refine((boards) => new Set(boards.map((board) => board.id)).size === boards.length, {
        message: 'board ids must be unique',
      })
      .readonly()
      .optional(),
    steps: z.array(stepPlanSchema).min(1).max(24).readonly(),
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
    for (const [index, step] of plan.steps.entries()) {
      if (step.roles?.sameAs !== undefined) {
        if (step.roles.pick !== 'open') {
          ctx.addIssue({
            code: 'custom',
            message: 'only open seats take sameAs',
            path: ['steps', index, 'roles', 'sameAs'],
          });
        } else {
          const targetIndex = plan.steps.findIndex(
            (candidate) => candidate.id === step.roles?.sameAs,
          );
          if (targetIndex < 0) {
            ctx.addIssue({
              code: 'custom',
              message: `step ${step.id} sameAs names unknown step ${step.roles.sameAs}`,
              path: ['steps', index, 'roles', 'sameAs'],
            });
          } else if (targetIndex >= index) {
            ctx.addIssue({
              code: 'custom',
              message: `step ${step.id} sameAs must name an earlier step`,
              path: ['steps', index, 'roles', 'sameAs'],
            });
          } else if (plan.steps[targetIndex]?.roles?.pick !== 'open') {
            ctx.addIssue({
              code: 'custom',
              message: `step ${step.id} sameAs target ${step.roles.sameAs} is not an open-seat step`,
              path: ['steps', index, 'roles', 'sameAs'],
            });
          }
        }
      }
      for (const artifact of step.artifacts) {
        if (artifact.kind === 'notes' && artifact.retires === true && artifact.versioned !== true) {
          ctx.addIssue({
            code: 'custom',
            message: `${artifact.id} takes a retires list only when versioned`,
            path: ['steps', index, 'artifacts'],
          });
        }
        if (artifact.sources !== undefined && artifact.kind !== 'notes') {
          ctx.addIssue({
            code: 'custom',
            message: `${artifact.id} takes sources only as a notes artifact`,
            path: ['steps', index, 'artifacts'],
          });
        }
        if (artifact.wholes !== undefined) {
          const between = step.artifacts.find((other) => other.id === artifact.between);
          if (
            artifact.kind !== 'links' ||
            artifact.relations?.includes('part-of') !== true ||
            between?.zones?.some((zone) => zone.id === artifact.wholes) !== true
          ) {
            ctx.addIssue({
              code: 'custom',
              message: `${artifact.id} names wholes ${artifact.wholes}, which needs part-of and a zone of ${artifact.between ?? 'its between artifact'}`,
              path: ['steps', index, 'artifacts'],
            });
          }
        }
      }
      const consent = consentTempoIssue({
        artifacts: step.artifacts.map((artifact) => ({
          kind: {
            kind: artifact.kind,
            ...(artifact.consent === true ? { consent: true as const } : {}),
          },
        })),
        ...(step.tempo !== undefined ? { tempo: step.tempo } : {}),
      });
      if (consent !== undefined) {
        ctx.addIssue({ code: 'custom', message: consent, path: ['steps', index, 'tempo'] });
      }
      if (step.loop !== undefined) {
        if (
          !step.artifacts.some(
            (artifact) =>
              artifact.kind === 'choice' &&
              artifact.consent === true &&
              artifact.of === step.loop?.proposals,
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            message: `loop proposals ${step.loop.proposals} has no consent choice in step ${step.id}`,
            path: ['steps', index, 'loop', 'proposals'],
          });
        }
        for (const [key, id] of [
          ['questions', step.loop.questions],
          ['resolve', step.loop.resolve],
        ] as const) {
          if (id === undefined) continue;
          if (!plan.steps.some((candidate) => candidate.id === id)) {
            ctx.addIssue({
              code: 'custom',
              message: `loop ${key} names unknown step ${id}`,
              path: ['steps', index, 'loop', key],
            });
          }
        }
      }
      if (step.reworkLoop !== undefined) {
        const back = step.reworkLoop.back;
        const survey = step.reworkLoop.survey;
        if (plan.steps.findIndex((candidate) => candidate.id === back) >= index) {
          ctx.addIssue({
            code: 'custom',
            message: `reworkLoop back must name an earlier step than ${step.id}`,
            path: ['steps', index, 'reworkLoop', 'back'],
          });
        } else if (!plan.steps.some((candidate) => candidate.id === back)) {
          ctx.addIssue({
            code: 'custom',
            message: `reworkLoop back names unknown step ${back}`,
            path: ['steps', index, 'reworkLoop', 'back'],
          });
        }
        if (
          !step.artifacts.some(
            (artifact) =>
              artifact.id === survey && artifact.kind === 'score' && artifact.scale === 'rag',
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            message: `reworkLoop survey ${survey} is not a red / amber / green score of step ${step.id}`,
            path: ['steps', index, 'reworkLoop', 'survey'],
          });
        }
      }
      if (
        step.recordDecisions !== undefined &&
        !step.artifacts.some(
          (artifact) => artifact.id === step.recordDecisions && artifact.kind === 'notes',
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `recordDecisions ${step.recordDecisions} must name a notes artifact of step ${step.id}`,
          path: ['steps', index, 'recordDecisions'],
        });
      }
    }
  })
  .meta({
    id: 'StructurePlan',
    description: 'A resolved structure plan a host runs: the summary and boards its steps need.',
  });

export type GroupingPlan = DeepReadonly<z.infer<typeof groupingPlanSchema>>;
export type GridPlan = DeepReadonly<z.infer<typeof gridPlanSchema>>;
export type ArtifactPlan = DeepReadonly<z.infer<typeof artifactPlanSchema>>;
export type SurfacePlan = DeepReadonly<z.infer<typeof surfacePlanSchema>>;
export type TimerPlan = DeepReadonly<z.infer<typeof timerPlanSchema>>;
export type StepPlan = DeepReadonly<z.infer<typeof stepPlanSchema>>;
export type StructurePlan = DeepReadonly<z.infer<typeof structurePlanSchema>>;
