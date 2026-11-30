/**
 * The structure-definition schema (ROADMAP §3 "Core model", Phase 2).
 *
 * A structure is **data**: metadata, an invitation prompt and an ordered list of steps that
 * one engine interprets (ROADMAP §1 principle 6). This module is the single definition of
 * that data. It validates every structure at load, it is what the engine reads, and it is
 * what `spec/schemas/structure.schema.json` is generated from, so the published spec cannot
 * drift from the definitions that ship.
 *
 * It lives in `packages/structures` rather than `packages/protocol` because a structure never
 * travels over the wire as such; it is bundled into the client, and only its *identifier*,
 * steps and current state are exchanged (inside sealed envelopes, so the server never sees
 * it either).
 *
 * Versioning: additive fields are minor changes; removing or retyping a field is major (see
 * `spec/README.md`).
 */
import { z } from 'zod';

/** Stable identifier of an artifact carried from step to step, e.g. `notes`. */
export const artifactIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'artifact ids are lower-case kebab-case')
  .meta({ id: 'ArtifactId', description: 'Stable id of an artifact within one structure.' });

/** Milliseconds. Durations are always positive integers. */
const durationMsSchema = z.number().int().min(1_000).max(3_600_000);

/**
 * How a step divides the participants into groups.
 *
 * - `solo`: one group per participant.
 * - `pairs`: pairs, with one trio when the count is odd.
 * - `groupsOf`: groups of between `min` and `max`, as even as the count allows.
 * - `merge`: fold consecutive smaller groups into larger ones (the 1-2-4 move). By default
 *   the previous step's groups are the units, so nobody is separated from their partner.
 * - `rotatePairs`: a fresh round of pairs that avoids repeating earlier partnerships.
 * - `all`: everybody in one group.
 */
export const groupingRuleSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('solo'),
        /** `own`: what each person wrote themselves. `merge`: the previous step's group. */
        source: z.enum(['own', 'merge']).default('own'),
      })
      .meta({ title: 'SoloGrouping' }),
    z
      .object({
        kind: z.literal('pairs'),
        /** `adjacent`: keep current groups together, pair across them. `free`: anyone. */
        across: z.enum(['adjacent', 'free']).default('adjacent'),
      })
      .meta({ title: 'PairsGrouping' }),
    z
      .object({
        kind: z.literal('groupsOf'),
        min: z.number().int().min(1).max(30),
        max: z.number().int().min(1).max(30),
      })
      .meta({ title: 'GroupsOfGrouping' }),
    z
      .object({
        kind: z.literal('merge'),
        /** Target size: a 1-2-4-All merges pairs into foursomes with `size: 4`. */
        size: z.number().int().min(2).max(30),
        /** Never fold a group into a merged group larger than this. */
        max: z.number().int().min(2).max(30).optional(),
      })
      .meta({ title: 'MergeGrouping' }),
    z
      .object({
        kind: z.literal('rotatePairs'),
        /** Partnerships from this many previous rounds are avoided (as far as possible). */
        avoidRounds: z.number().int().min(0).max(20).default(3),
      })
      .meta({ title: 'RotatePairsGrouping' }),
    z.object({ kind: z.literal('all') }).meta({ title: 'AllGrouping' }),
  ])
  .refine((rule) => rule.kind !== 'groupsOf' || rule.min <= rule.max, {
    message: 'min must not exceed max',
  })
  .refine((rule) => rule.kind !== 'merge' || rule.max === undefined || rule.max >= rule.size, {
    message: 'max must not be below size',
  })
  .meta({ id: 'GroupingRule' });

/** How a step collects artifacts. `none` is a step that gathers nothing. */
export const artifactKindSchema = z.enum(['none', 'notes', 'votes', 'ranked']).meta({
  id: 'ArtifactKind',
  description: 'What a step collects from participants.',
});

/** Per-participant artifacts: written alone or inside the person's current group. */
export const artifactScopeSchema = z.enum(['participant', 'group']).meta({ id: 'ArtifactScope' });

/**
 * How an artifact travels into later steps.
 *
 * - `none`: it stays in the step that collected it.
 * - `own`: each participant carries what *they* wrote into the next step's version of the
 *   artifact (`notes` collected in solo reflection show as "my notes" in the pair step).
 * - `group`: the whole previous group's material travels together into the group that
 *   contains its members.
 */
export const carrySchema = z.enum(['none', 'own', 'group']).meta({ id: 'ArtifactCarry' });

/** One artifact a step collects and may carry forward. */
export const stepArtifactSchema = z
  .object({
    id: artifactIdSchema,
    kind: artifactKindSchema,
    scope: artifactScopeSchema.default('participant'),
    carry: carrySchema.default('own'),
    /** Label shown in the UI, e.g. "My notes". */
    label: z.string().min(1).max(64),
  })
  .meta({ id: 'StepArtifact' });

/**
 * Who may see a step's artifacts. `all` is the shared harvest; `group` keeps small-group
 * material to the group (and to the state host, which holds the state); `agents-excluded`
 * keeps it away from agent peers (ROADMAP Phase 6 privacy control, recorded from Phase 2 on).
 */
export const stepVisibilitySchema = z
  .enum(['all', 'group', 'agents-excluded'])
  .meta({ id: 'StepVisibility' });

/** One declared view, so a client knows what to render without inferring it from the rule. */
export const stepViewSchema = z
  .enum(['facilitator', 'participant', 'all'])
  .meta({ id: 'StepView' });

/** One step of a structure. */
export const structureStepSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,31}$/, 'step ids are lower-case kebab-case')
      .meta({ description: 'Stable id within the structure, e.g. `solo`.' }),
    title: z.string().min(1).max(80),
    /** The prompt shown to participants for this step. */
    prompt: z.string().min(1).max(600),
    /** Extra guidance for the facilitator, never shown to participants by default. */
    facilitatorNote: z.string().max(600).optional(),
    grouping: groupingRuleSchema,
    /** Per-round duration before the facilitator starts the first round. */
    durationMs: durationMsSchema,
    /** How many rounds `durationMs` each lasts; a merge rounds a pair round up to foursomes. */
    rounds: z.number().int().min(1).max(20).default(1),
    /** What the facilitator may do with the timer of a round. */
    timer: z
      .object({
        pausable: z.boolean().default(true),
        extendable: z.boolean().default(true),
        skippable: z.boolean().default(true),
      })
      .default({ pausable: true, extendable: true, skippable: true }),
    artifacts: z.array(stepArtifactSchema).max(8).default([]),
    visibility: stepVisibilitySchema.default('group'),
    /** Views this step appears in; defaults are filled in by the engine when absent. */
    views: z.array(stepViewSchema).min(1).max(3).optional(),
  })
  .meta({ id: 'StructureStep' });

/** Attribution of a Liberating Structures structure: our words, their idea, their page. */
export const attributionSchema = z
  .object({
    /** Who created the structure, e.g. "Henri Lipmanowicz and Keith McCandless". */
    authors: z.string().min(1).max(200),
    /** The canonical Liberating Structures page. */
    url: z.string().url().startsWith('https://'),
    /** How this definition relates to the original, in our own words. */
    note: z.string().min(1).max(400).optional(),
  })
  .meta({ id: 'Attribution' });

/** A complete structure definition. */
export const structureDefinitionSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'structure ids are lower-case kebab-case')
      .meta({ description: 'Stable id, e.g. `1-2-4-all`.' }),
    title: z.string().min(1).max(80),
    /** Our own summary of the structure, never copied text. */
    summary: z.string().min(1).max(400),
    attribution: attributionSchema,
    /** The invitation shown before the first step. */
    invitation: z.string().min(1).max(600),
    /** Declared for validation; the engine derives it from the steps as well. */
    totalDurationMs: durationMsSchema.optional(),
    steps: z.array(structureStepSchema).min(1).max(20),
  })
  .superRefine((structure, ctx) => {
    const seen = new Set<string>();
    for (const step of structure.steps) {
      if (seen.has(step.id)) {
        ctx.addIssue({ code: 'custom', message: `duplicate step id ${step.id}`, path: ['steps'] });
      }
      seen.add(step.id);
      const artifacts = new Set<string>();
      for (const artifact of step.artifacts) {
        if (artifacts.has(artifact.id)) {
          ctx.addIssue({
            code: 'custom',
            message: `duplicate artifact id ${artifact.id} in step ${step.id}`,
            path: ['steps'],
          });
        }
        artifacts.add(artifact.id);
      }
    }
  })
  .meta({ id: 'StructureDefinition' });

export type GroupingRule = z.infer<typeof groupingRuleSchema>;
export type ArtifactKind = z.infer<typeof artifactKindSchema>;
export type ArtifactScope = z.infer<typeof artifactScopeSchema>;
export type ArtifactCarry = z.infer<typeof carrySchema>;
export type StepArtifact = z.infer<typeof stepArtifactSchema>;
export type StepVisibility = z.infer<typeof stepVisibilitySchema>;
export type StepView = z.infer<typeof stepViewSchema>;
/**
 * The shape a definition file is written in: optional fields may be left out, and a parsed
 * definition is the input type with every default filled in.
 */
export type StepInput = z.input<typeof structureStepSchema>;
export type StructureInput = z.input<typeof structureDefinitionSchema>;
/** A validated step, with every default present. */
export type StructureStep = z.output<typeof structureStepSchema>;
export type Attribution = z.infer<typeof attributionSchema>;
/** A validated definition, with every default present (what the engine runs). */
export type StructureDefinition = z.output<typeof structureDefinitionSchema>;
