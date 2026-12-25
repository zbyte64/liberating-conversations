/**
 * Structure-shape subschemas shared by structure definitions and resolved plans.
 *
 * These lived in `packages/structures/src/schema.ts`; the resolved plan schema needs them
 * too, and the plan travels inside flow commands, so the protocol package owns the shape
 * once. Structures imports these schemas for its definition schema; the engine derives its
 * plan types from them.
 */
import { z } from 'zod';

/** Recursively readonly view of a plain-JSON schema output (the engine's plan guarantee). */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** The outcome an agenda topic asks of the meeting (ADR 0053). */
export const TOPIC_OUTCOMES = ['report', 'explore', 'decide'] as const;
export const topicOutcomeSchema = z.enum(TOPIC_OUTCOMES).meta({ id: 'TopicOutcome' });
export type TopicOutcome = DeepReadonly<z.infer<typeof topicOutcomeSchema>>;

/** The bounds of a topic's time box in minutes (ADR 0053). */
export const TOPIC_MINUTES_MIN = 1;
export const TOPIC_MINUTES_MAX = 120;

/** Stable identifier of an artifact carried from step to step, e.g. `notes`. */
export const artifactIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'artifact ids are lower-case kebab-case')
  .meta({ id: 'ArtifactId', description: 'Stable id of an artifact within one structure.' });

/** A structure id, as a string entry or an expansion route names it. */
const routeStructureIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'an identifier that is at least 2 characters long')
  .min(2);

/**
 * Agenda expansion (ADR 0053): when this structure finishes with a revealed consent choice
 * over its topic cards, the engine proposes one structure instance per agreed topic, in the
 * order the topics were written. Each outcome routes to a structure id by this published
 * table; the topic's outcome tag defaults to `defaultOutcome` (or `explore`) and its time box
 * defaults to `defaultMinutes` (or 5). The proposal is visible and any member may object
 * before it runs.
 */
export const expansionSchema = z
  .strictObject({
    topics: artifactIdSchema,
    consent: artifactIdSchema,
    routes: z.strictObject({
      report: routeStructureIdSchema,
      explore: routeStructureIdSchema,
      decide: routeStructureIdSchema,
    }),
    defaultOutcome: topicOutcomeSchema.optional(),
    defaultMinutes: z.number().int().min(TOPIC_MINUTES_MIN).max(TOPIC_MINUTES_MAX).optional(),
    /** Per-outcome floors for a topic's time box (ADR 0053). */
    minMinutes: z
      .strictObject({
        report: z.number().int().min(1).max(120).optional(),
        explore: z.number().int().min(1).max(120).optional(),
        decide: z.number().int().min(1).max(120).optional(),
      })
      .optional(),
  })
  .meta({ id: 'Expansion', description: 'The rule that expands a consented agenda into items.' });
export type Expansion = DeepReadonly<z.infer<typeof expansionSchema>>;

/**
 * A zone a notes artifact declares (ADR 0040 §6): its stable id, its name, an optional prompt
 * and an optional card capacity (WIP limit, ADR 0044). Cards stored in the zone carry its id.
 */
export const zoneSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'zone ids are lower-case kebab-case'),
    label: z.string().min(1).max(48),
    prompt: z.string().min(1).max(160).optional(),
    /**
     * The most cards this zone holds (1–50, ADR 0044). `moveNote` refuses a card moving into a
     * full zone; cards already there are never evicted if the limit is lowered.
     */
    capacity: z.number().int().min(1).max(50).optional(),
  })
  .meta({ id: 'Zone' });
export type Zone = DeepReadonly<z.infer<typeof zoneSchema>>;

/** One column of a `grid` artifact: its id, its words and the kind of cell it holds. */
export const gridColumnSchema = z
  .strictObject({
    id: artifactIdSchema,
    label: z.string().min(1).max(64),
    /** A short hint shown under the column label (optional). */
    prompt: z.string().min(1).max(140).optional(),
    /** What a cell in this column holds: a tick, a short text, a score on the grid's scale, or a person picked from the room roster. */
    cell: z.enum(['tick', 'text', 'score', 'person']).default('tick'),
  })
  .meta({ id: 'GridColumn' });
export type GridColumn = DeepReadonly<z.infer<typeof gridColumnSchema>>;

/** The small, declared scale a grid's score cells use (two to ten whole numbers; ADR 0043). */
export const gridScaleSchema = z
  .strictObject({
    min: z.number().int().min(0).max(9),
    max: z.number().int().min(1).max(10),
  })
  .refine((scale) => scale.min < scale.max, { message: 'scale min must be below max' })
  .meta({ id: 'GridScale' });
export type GridScale = DeepReadonly<z.infer<typeof gridScaleSchema>>;

/** How a `grid` artifact's rows are named: the room's people, fixed labels, or a notes artifact's cards. */
export const gridRowsSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('people') }).meta({ title: 'PeopleRows' }),
    z
      .strictObject({
        kind: z.literal('labels'),
        labels: z
          .array(
            z.strictObject({
              id: artifactIdSchema,
              label: z.string().min(1).max(80),
            }),
          )
          .min(1)
          .max(16)
          .readonly(),
      })
      .refine((rows) => new Set(rows.labels.map((label) => label.id)).size === rows.labels.length, {
        message: 'row labels must be unique',
      })
      .meta({ title: 'LabelRows' }),
    z
      .strictObject({
        kind: z.literal('notes'),
        /** The notes artifact of the same step whose live cards are the rows. */
        of: artifactIdSchema,
      })
      .meta({ title: 'NotesRows' }),
  ])
  .meta({ id: 'GridRows' });
export type GridRows = DeepReadonly<z.infer<typeof gridRowsSchema>>;

/**
 * Who may write in which row of a `grid` (ADR 0043): `own-row` (a person writes only their own
 * row), `others-rows` (a person writes in everyone's row except their own: write-for-your-
 * neighbour), or `any` row. The first two need `people` rows.
 */
export const gridWriteSchema = z.enum(['own-row', 'any', 'others-rows']).meta({ id: 'GridWrite' });
export type GridWrite = DeepReadonly<z.infer<typeof gridWriteSchema>>;

/**
 * The team-conditions ladder (ADR 0045): the operating conditions a structure can help with,
 * in the order a facilitator asks them when the question is "How is the team doing?" rather
 * than "Where is the group stuck?". The first "no" is where the work starts.
 */
export const TEAM_CONDITIONS = [
  'roles',
  'direction',
  'support',
  'health',
  'collaborate',
  'communicate',
  'recognition',
] as const;

/** One condition of the team-conditions ladder. */
export const teamConditionSchema = z.enum(TEAM_CONDITIONS).meta({ id: 'TeamCondition' });
export type TeamCondition = DeepReadonly<z.infer<typeof teamConditionSchema>>;

/**
 * What an asynchronous step's gate waits for. A gate closes when any of its conditions is met
 * (quorum, everyone done) or when a facilitator closes or advances it; the deadline closes it
 * unless the step's `silence` is `not-yet` and a quorum is still unmet.
 */
export const gateSchema = z
  .object({
    /** An absolute instant (ISO-8601) the gate closes at; per run in practice. */
    deadline: z.iso.datetime({ offset: true }).optional(),
    /** A deadline relative to the step's start, from one minute to thirty days. */
    afterMs: z
      .number()
      .int()
      .min(60_000)
      .max(30 * 24 * 60 * 60 * 1_000)
      .optional(),
    /** How many contributors close the gate: a count, everyone, or everyone but a few. */
    quorum: z
      .union([
        z.number().int().min(1).max(500),
        z.literal('all'),
        z.object({ allBut: z.number().int().min(0).max(500) }),
      ])
      .optional(),
    /** Close when every eligible member has marked themself done. */
    whenAllDone: z.boolean().optional(),
    /** True: a closed gate stays on its step until a facilitator advances it. */
    hand: z.boolean().optional(),
    /** What a deadline means for a member who has not contributed: abstained or still pending. */
    silence: z.enum(['abstain', 'not-yet']).default('abstain'),
  })
  .superRefine((gate, ctx) => {
    const waits =
      gate.deadline !== undefined ||
      gate.afterMs !== undefined ||
      gate.quorum !== undefined ||
      gate.whenAllDone === true ||
      gate.hand === true;
    if (!waits) {
      ctx.addIssue({
        code: 'custom',
        message: 'an async gate needs a deadline, a quorum, whenAllDone or hand',
        path: [],
      });
    }
    if (
      gate.silence === 'not-yet' &&
      (gate.deadline !== undefined || gate.afterMs !== undefined) &&
      gate.quorum === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'silence not-yet with a deadline needs a quorum to wait for',
        path: ['silence'],
      });
    }
  })
  .meta({ id: 'Gate' });
export type Gate = DeepReadonly<z.infer<typeof gateSchema>>;

/**
 * Why a step cannot run a consent choice at this tempo, or undefined when it can (ADR 0049):
 * an async or cohort consent step must use gate `silence: 'not-yet'` so silence can never be
 * recorded as consent by the gate itself.
 */
export function consentTempoIssue(step: {
  readonly artifacts: ReadonlyArray<{
    readonly kind: { readonly kind: string; readonly consent?: true };
  }>;
  readonly tempo?: { readonly kind: string; readonly gate?: { readonly silence?: string } };
}): string | undefined {
  const hasConsent = step.artifacts.some(
    (artifact) => artifact.kind.kind === 'choice' && artifact.kind.consent === true,
  );
  if (!hasConsent) return undefined;
  if (step.tempo?.kind !== 'async' && step.tempo?.kind !== 'cohort') return undefined;
  if (step.tempo.gate?.silence === 'not-yet') return undefined;
  return 'a consent choice step with async or cohort tempo must use gate silence not-yet';
}

/**
 * How a step runs: `sync` (a running step timer), `async` (a gate that closes the step), or
 * `cohort` (a gate per cohort node in a span of consecutive steps; see ADR 0039).
 */
export const tempoSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('sync') }),
    z.object({
      kind: z.literal('async'),
      gate: gateSchema,
      /** A personal timebox a participant may start themselves, 1 second to 1 hour. */
      personalTimerMs: z.number().int().min(1_000).max(3_600_000).optional(),
    }),
    z.object({
      kind: z.literal('cohort'),
      gate: gateSchema,
    }),
  ])
  .meta({ id: 'Tempo' });
export type Tempo = DeepReadonly<z.infer<typeof tempoSchema>>;

/**
 * Who may see a step's artifacts. `all` is the shared harvest; `group` keeps small-group
 * material to the group (and to the state host, which holds the state); `agents-excluded`
 * keeps it away from agent peers (ROADMAP Phase 6 privacy control, recorded from Phase 2 on).
 */
export const stepVisibilitySchema = z
  .enum(['all', 'group', 'agents-excluded'])
  .meta({ id: 'StepVisibility' });
export type StepVisibility = DeepReadonly<z.infer<typeof stepVisibilitySchema>>;

/** Stable identifier of an SVG board within one structure (ADR 0040 §4). */
export const boardIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'board ids are lower-case kebab-case')
  .meta({ id: 'BoardId' });

/** One axis a board draws (ADR 0040 §6): its id and the three words the definition gives it. */
export const boardAxisSchema = z
  .strictObject({
    id: boardIdSchema,
    label: z.string().min(1).max(80),
    low: z.string().min(1).max(80),
    high: z.string().min(1).max(80),
  })
  .meta({ title: 'BoardAxis' });
export type BoardAxis = DeepReadonly<z.infer<typeof boardAxisSchema>>;

/** A slot on a board (ADR 0040 §6): fixed text, or the rank-th card of an earlier votes artifact. */
export const boardSlotSchema = z
  .union([
    z.strictObject({
      id: boardIdSchema,
      text: z.string().min(1).max(80),
    }),
    z.strictObject({
      id: boardIdSchema,
      from: z.strictObject({
        artifact: artifactIdSchema,
        rank: z.number().int().min(1).max(4),
      }),
    }),
  ])
  .meta({ title: 'BoardSlot' });
export type BoardSlot = DeepReadonly<z.infer<typeof boardSlotSchema>>;

/** The largest SVG board a definition may carry (ADR 0040 §8), in UTF-8 bytes. */
export const MAX_BOARD_SVG_BYTES = 48 * 1024;

/** True when the markup starts with `<svg`, after optional whitespace, an XML declaration or comments. */
function startsWithSvg(svg: string): boolean {
  let rest = svg.startsWith('\uFEFF') ? svg.slice(1) : svg;
  for (;;) {
    rest = rest.trimStart();
    if (rest.startsWith('<?xml')) {
      const end = rest.indexOf('?>');
      if (end < 0) return false;
      rest = rest.slice(end + 2);
      continue;
    }
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end < 0) return false;
      rest = rest.slice(end + 3);
      continue;
    }
    break;
  }
  return /^<svg(?:[\s/>]|$)/.test(rest);
}

/** An SVG board drawn as written inside a sandboxed frame (ADR 0040 §4–§6). */
export const boardSchema = z
  .strictObject({
    id: boardIdSchema,
    title: z.string().min(1).max(64),
    /** The SVG markup, inserted verbatim into the board frame. */
    svg: z
      .string()
      .refine((svg) => new TextEncoder().encode(svg).length <= MAX_BOARD_SVG_BYTES, {
        message: `a board SVG may be at most ${MAX_BOARD_SVG_BYTES} UTF-8 bytes`,
      })
      .refine((svg) => startsWithSvg(svg), {
        message:
          'a board SVG must start with <svg (after optional whitespace, XML declaration or comments)',
      }),
    /** The axes this board draws, with the words `data-text` references (one to four). */
    axes: z
      .array(boardAxisSchema)
      .min(1)
      .max(4)
      .refine((axes) => new Set(axes.map((axis) => axis.id)).size === axes.length, {
        message: 'board axis ids must be unique',
      })
      .readonly()
      .optional(),
    /** The slots this board fills from fixed text or an earlier votes artifact (one to eight). */
    slots: z
      .array(boardSlotSchema)
      .min(1)
      .max(8)
      .refine((slots) => new Set(slots.map((slot) => slot.id)).size === slots.length, {
        message: 'board slot ids must be unique',
      })
      .readonly()
      .optional(),
  })
  .meta({ id: 'Board', description: 'An SVG board a step draws, with its axes and slots.' });
export type Board = DeepReadonly<z.infer<typeof boardSchema>>;
