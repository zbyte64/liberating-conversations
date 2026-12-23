/**
 * The structure-definition schema (ROADMAP §3 "Core model", Phase 2; artifact kinds and the
 * "next step" transition in Phase 3).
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

/** The scales a `score` artifact may declare (ADR 0042): whole-number ranges or RAG words. */
export const SCORE_SCALES = ['1-3', '1-5', '0-10', 'rag'] as const;
export const scoreScaleSchema = z.enum(SCORE_SCALES).meta({ id: 'ScoreScale' });
export type ScoreScale = (typeof SCORE_SCALES)[number];
export function isScoreScale(value: unknown): value is ScoreScale {
  return typeof value === 'string' && (SCORE_SCALES as readonly string[]).includes(value);
}

/** The outcome an agenda topic asks of the meeting (ADR 0053). */
export const TOPIC_OUTCOMES = ['report', 'explore', 'decide'] as const;
export const topicOutcomeSchema = z.enum(TOPIC_OUTCOMES).meta({ id: 'TopicOutcome' });
export type TopicOutcome = (typeof TOPIC_OUTCOMES)[number];

/** The bounds of a topic's time box in minutes (ADR 0053). */
export const TOPIC_MINUTES_MIN = 1;
export const TOPIC_MINUTES_MAX = 120;

/** A card status a notes artifact may carry, e.g. `circled` or `struck`. */
export const statusIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'status ids are lower-case kebab-case')
  .meta({ id: 'StatusId' });

/** Stable identifier of an artifact carried from step to step, e.g. `notes`. */
export const artifactIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'artifact ids are lower-case kebab-case')
  .meta({ id: 'ArtifactId', description: 'Stable id of an artifact within one structure.' });

/** A structure id, as a string entry or an expansion route names it. */
const structureIdSchema = z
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
      report: structureIdSchema,
      explore: structureIdSchema,
      decide: structureIdSchema,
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
export type Expansion = z.infer<typeof expansionSchema>;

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
export type Zone = z.infer<typeof zoneSchema>;

/** The longest text a grid cell holds, in characters (ADR 0043). */
export const GRID_TEXT_MAX = 140;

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
export type GridColumn = z.infer<typeof gridColumnSchema>;

/** The small, declared scale a grid's score cells use (two to ten whole numbers; ADR 0043). */
export const gridScaleSchema = z
  .strictObject({
    min: z.number().int().min(0).max(9),
    max: z.number().int().min(1).max(10),
  })
  .refine((scale) => scale.min < scale.max, { message: 'scale min must be below max' })
  .meta({ id: 'GridScale' });
export type GridScale = z.infer<typeof gridScaleSchema>;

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
          .max(16),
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
export type GridRows = z.infer<typeof gridRowsSchema>;

/**
 * Who may write in which row of a `grid` (ADR 0043): `own-row` (a person writes only their own
 * row), `others-rows` (a person writes in everyone's row except their own: write-for-your-
 * neighbour), or `any` row. The first two need `people` rows.
 */
export const gridWriteSchema = z.enum(['own-row', 'any', 'others-rows']).meta({ id: 'GridWrite' });
export type GridWrite = z.infer<typeof gridWriteSchema>;

/**
 * The "Where is the group stuck?" ladder (ADR 0035 §10): the situations a structure can serve,
 * in the order a facilitator asks the questions. The first "no" is where a session starts.
 * `divided` is asked at any time, because a split group may need to hear its spread first.
 */
export const STUCK_RUNGS = [
  'connect',
  'purpose',
  'understand',
  'problem',
  'ideas',
  'test',
  'choose',
  'commit',
  'divided',
] as const;

/** One rung of the "Where is the group stuck?" ladder. */
export const stuckRungSchema = z.enum(STUCK_RUNGS).meta({ id: 'StuckRung' });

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
export type TeamCondition = z.infer<typeof teamConditionSchema>;

/** Milliseconds. Durations are always positive integers. */
const durationMsSchema = z.number().int().min(1_000).max(3_600_000);
// A structure's total is the sum of its steps, so it may run past one step's hour (Ecocycle: 75 min).
const totalDurationMsSchema = z.number().int().min(1_000).max(7_200_000);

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

/** The grouping kinds a cohort-tempo step may use. */
export const COHORT_GROUPING_KINDS = ['solo', 'pairs', 'groupsOf', 'merge'] as const;

/** The fields a cohort-tempo eligibility check reads from a step. */
export interface CohortEligibleStep {
  readonly grouping: { readonly kind: string };
  readonly rounds: number;
  readonly roles?: unknown;
  readonly routing?: unknown;
}

/**
 * Why a step cannot run with cohort tempo, or undefined when it can. A cohort step runs one
 * round, has no roles or routing, and groups people in a way a later level can merge
 * (`solo`, `pairs`, `groupsOf` or `merge`).
 */
export function cohortEligibilityIssue(step: CohortEligibleStep): string | undefined {
  const kind = step.grouping.kind;
  if (kind === 'rotatePairs' || kind === 'fold' || kind === 'stations') {
    return `cohort tempo cannot run a ${kind} grouping; use solo, pairs, groupsOf or merge`;
  }
  if (step.roles !== undefined) return 'cohort tempo cannot run a step with roles';
  if (step.routing !== undefined) return 'cohort tempo cannot run a step with routing';
  if (step.rounds !== 1)
    return `cohort tempo runs one round (rounds must be 1, got ${step.rounds})`;
  if (!(COHORT_GROUPING_KINDS as readonly string[]).includes(kind)) {
    return `cohort tempo cannot run a ${kind} grouping; use solo, pairs, groupsOf or merge`;
  }
  return undefined;
}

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
 * - `fold`: the line of a position artifact folded in half: the two ends pair, then the next two,
 *   and so on (`size: 4` folds the folded line again). See `packages/engine` `fold`.
 * - `stations`: a presenter's group at each station card of `from`, with the audience dealt
 *   into the stations and rotated by `round` (Shift & Share). See `packages/engine` `stationRound`.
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
        /**
         * `spotlight` (Wise Crowds' satellites): the round's client and consultants are left out
         * of the groups, so the rest of the room forms them. Needs the step's `roles`.
         */
        without: z.literal('spotlight').optional(),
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
        /** When true, a rota of pairs keeps rotating instead of re-forming the first round. */
        rotating: z.boolean().default(false),
        /** Partnerships from this many previous rounds are avoided (as far as possible). */
        avoidRounds: z.number().int().min(0).max(20).default(3),
      })
      .meta({ title: 'RotatePairsGrouping' }),
    z.object({ kind: z.literal('all') }).meta({ title: 'AllGrouping' }),
    z
      .object({
        kind: z.literal('fold'),
        /** The position artifact of the step before this one whose values order the line. */
        from: artifactIdSchema,
        /** Which of that artifact's axes orders the line (absent: its first axis). */
        axis: artifactIdSchema.optional(),
        /** 2 folds the line once (pairs and trios); 4 folds the folded line again (foursomes). */
        size: z.union([z.literal(2), z.literal(4)]).default(2),
      })
      .meta({ title: 'FoldGrouping' }),
    z
      .object({
        kind: z.literal('stations'),
        /** The notes artifact of the step before whose cards are the stations (one per presenter). */
        from: artifactIdSchema,
        /** The round this step is (1 to 7): audience group k sits at station (k + round − 1) mod N. */
        round: z.number().int().min(1).max(7),
      })
      .meta({ title: 'StationsGrouping' }),
  ])
  .refine((rule) => rule.kind !== 'groupsOf' || rule.min <= rule.max, {
    message: 'min must not exceed max',
  })
  .refine((rule) => rule.kind !== 'merge' || rule.max === undefined || rule.max >= rule.size, {
    message: 'max must not be below size',
  })
  .meta({ id: 'GroupingRule' });

/** The relations a `links` artifact may name between two cards (contract §1.2, ADR 0035 §14). */
export const LINK_RELATIONS = ['knows', 'influences', 'advises', 'depends-on'] as const;

/**
 * What a step collects (ROADMAP Phase 3, "Artifact types"). Every kind except `none` is
 * declared as an object `{ kind }` with the kind's own options, so the rules of one kind
 * cannot leak into another:
 *
 * - `notes` — sticky notes: short free text, by a person or for their group. A card can fill
 *   one `slots` column of a `sentence` template (the sentence composer, ADR 0035 §8).
 * - `list` — a short list: numbered entries, `list.ordered`, at most `list.maxLength` each.
 * - `votes` — dot voting: each voter spends `votes.allocation` points on the other lists and
 *   notes the same step collects, each dot worth `votes.step` points, at most
 *   `votes.maxPerEntry` points on any one (ADR 0035 §12).
 * - `choice` — categorical voting: one option per card of `of` (a notes artifact of the same
 *   step), optionally per-card consent with the fixed `agree` / `not-yet` / `object` options
 *   (ADR 0035 §7, §12).
 * - `placement` — each owner places the cards of `of` (a notes artifact of the same step) on
 *   one or two axes, as fractions 0–1 (ADR 0035 §2).
 * - `commitment` — "my next step": one line per person saying what they will do, optionally
 *   `commitment.basedOn` the id of the artifact it was started from.
 * - `position` — where each person stands on each of the step's `axes` (a fraction, 0–1, of the
 *   axis). Each person places themself with `setPosition`; the values drive `fold` and the
 *   `axis-board` surface.
 * - `links` — relations between two cards of the `between` notes artifact of the same step; each
 *   link is one card of its own, joined by `link` and removed by `deleteNote`.
 * - `drawing` — a person's freehand drawing on the step's page; marks are added with `draw`, and
 *   a later step reads it through `drawingsFrom`.
 * - `rating` — 25/10 Crowdsourcing's score: one value per person per step, a score from 1 to 5 on
 *   the card of `of` (a notes artifact of the same step) that the step's `routing` hands them.
 *   Ratings are held until a facilitator releases them, and a routing step must declare one.
 * - `score` — unrouted scoring (ADR 0042): each person scores every card of `of` on one to
 *   three named `criteria` (scale 1–3, 1–5, 0–10 or RAG), or answers fixed `questions` once
 *   each. Held by default; reveal shows the spread per criterion first, with an optional
 *   derived `total` (`sum` or `difference`) only as a sort key. A survey may declare
 *   `anonymous: true`, which reveals aggregate totals only, never per-person values.
 * - `grid` — a rows × columns table (ADR 0043): rows are the room's people, fixed labels or the
 *   cards of a notes artifact of the same step; columns hold a tick, a short text, a score on
 *   a declared scale, or a person picked from the room roster. Each author's cells live in
 *   their own value; `write` says whose rows they may fill (`own-row`, `any`, or `others-rows`).
 */
export const artifactKindSchema = z
  .discriminatedUnion('kind', [
    // Every member is strict: a declaration carries its own kind's options and nothing else,
    // so an option that belongs to `list` is a validation error on a `notes`.
    z.strictObject({ kind: z.literal('none') }).meta({ title: 'NoArtifact' }),
    z
      .strictObject({
        kind: z.literal('notes'),
        /**
         * Topic cards (ADR 0053): the author may tag a card with an outcome — report,
         * explore or decide — and a time box in minutes. The agenda expansion reads them.
         */
        topic: z.literal(true).optional(),
        /**
         * Each note attaches to one card of this other notes artifact of the same step
         * (Ecocycle's first steps on trapped items), or to another card of **this** artifact
         * (its own id) to form a chain or tree (ADR 0035 §4).
         */
        attachTo: artifactIdSchema.optional(),
        /**
         * A self-attaching board's maximum chain length, the root counting as 1 (2–12; ADR
         * 0035 §4). Only with `attachTo` naming the artifact itself; absent: no cap.
         */
        depth: z.number().int().min(2).max(12).optional(),
        /** The statuses a card may carry in this step (circled, kept/struck, we-do/stopped). Absent: no status. */
        statuses: z.array(statusIdSchema).min(1).max(4).optional(),
        /** Who may set a card's status: its `author` (the default) or anyone in the card's group (`group`). */
        marker: z.enum(['author', 'group']).optional(),
        /**
         * The zones cards of this artifact may be placed in (ADR 0040 §6): one to twelve unique
         * ids, with the words a board shows for each. `moveNote` stores a card's zone by id.
         */
        zones: z.array(zoneSchema).min(1).max(12).optional(),
        /**
         * The sentence starter the composer shows before the cursor (ADR 0035 §8); the stored
         * card is the full sentence, not just the tail.
         */
        prefix: z.string().min(1).max(60).optional(),
        /**
         * The columns a card fills when the step assembles a sentence from its cards (2–6,
         * unique ids; ADR 0035 §8). Each card names its column with the `slot` command field.
         */
        slots: z
          .array(
            z.strictObject({
              id: artifactIdSchema,
              label: z.string().min(1).max(64),
              /** Text shown before this slot's cards in the composer. */
              prefix: z.string().min(1).max(60).optional(),
            }),
          )
          .min(2)
          .max(6)
          .optional(),
        /**
         * The assembled sentence template: every slot used exactly once as `{slotId}`
         * (ADR 0035 §8). Requires `slots`.
         */
        sentence: z.string().min(1).max(300).optional(),
        /**
         * Proposal versioning (ADR 0049): an edit that changes the text creates a new version
         * (`Artifact.version`), and consent verdicts keep the version they were cast on.
         */
        versioned: z.boolean().optional(),
        /** Cards of this artifact may carry a review date (`YYYY-MM-DD`, ADR 0049). */
        review: z.boolean().optional(),
        /** Cards of this artifact may carry a driver line (ADR 0049). */
        driver: z.boolean().optional(),
        /** Rule tags a card of this artifact may carry (`lazy-consent`, ADR 0049). */
        rules: z
          .array(z.enum(['lazy-consent']))
          .min(1)
          .max(4)
          .optional(),
        /**
         * Proposal cards of this artifact may declare earlier board entries their decision
         * retires (`Artifact.retires`, ADR 0049, ADR 0051); versioned with the card.
         */
        retires: z.boolean().optional(),
      })
      .meta({ title: 'NotesArtifact' }),
    z
      .strictObject({
        kind: z.literal('list'),
        /** A numbered list (true) or a plain one (false). */
        ordered: z.boolean().default(true),
        maxLength: z.number().int().min(20).max(2000).default(280),
      })
      .meta({ title: 'ListArtifact' }),
    z
      .strictObject({
        kind: z.literal('votes'),
        /** Points each voter may spend in the step (dot counts are multiples of `step`). */
        allocation: z.number().int().min(1).max(100).default(3),
        /** Points allowed on one entry (absent: the whole allocation may go to one entry). */
        maxPerEntry: z.number().int().min(1).max(100).optional(),
        /** Points a single dot is worth (ADR 0035 §12): `{ allocation: 100, step: 10 }` is ten $10 chips. */
        step: z.number().int().min(1).max(100).default(1),
        /** Apply `allocation` to each slot of the step's slotted notes artifact separately (ADR 0035 §8). */
        perSlot: z.boolean().optional(),
      })
      .meta({ title: 'VotesArtifact' }),
    z
      .strictObject({
        kind: z.literal('choice'),
        /** The notes artifact of this step whose cards are chosen. */
        of: artifactIdSchema,
        /** The options a card may take (two to eight, unique ids; ADR 0044). */
        options: z
          .array(
            z.strictObject({
              id: artifactIdSchema,
              label: z.string().min(1).max(64),
            }),
          )
          .min(2)
          .max(8),
        /** Per-card consent (ADR 0035 §7): fixes the options to `agree`, `not-yet` and `object`. */
        consent: z.literal(true).optional(),
      })
      .refine(
        (choice) =>
          new Set(choice.options.map((option) => option.id)).size === choice.options.length,
        {
          message: 'options must be unique',
        },
      )
      .refine(
        (choice) =>
          choice.consent !== true ||
          (choice.options.length === 3 &&
            choice.options.every((option) => ['agree', 'not-yet', 'object'].includes(option.id)) &&
            ['agree', 'not-yet', 'object'].every((id) =>
              choice.options.some((option) => option.id === id),
            )),
        {
          message: 'consent options must be agree, not-yet and object',
        },
      )
      .meta({ title: 'ChoiceArtifact' }),
    z
      .strictObject({
        kind: z.literal('placement'),
        /** The notes artifact of this step whose cards are placed. */
        of: artifactIdSchema,
        /** The axes each card is placed on, in the order they are shown (one or two). */
        axes: z.array(artifactIdSchema).min(1).max(2),
      })
      .refine((placement) => new Set(placement.axes).size === placement.axes.length, {
        message: 'axes must be unique',
      })
      .meta({ title: 'PlacementArtifact' }),
    z
      .strictObject({
        kind: z.literal('commitment'),
        /** The artifact this commitment was started from, for the UI to show beside it. */
        basedOn: artifactIdSchema.optional(),
        /** Ask for a by-when date (`due: 'YYYY-MM-DD'`, ADR 0035 §11). */
        due: z.boolean().optional(),
        /** Others may join the commitment as helpers (ADR 0035 §11). */
        joinable: z.boolean().optional(),
        maxLength: z.number().int().min(20).max(2000).default(280),
      })
      .meta({ title: 'CommitmentArtifact' }),
    z
      .strictObject({
        kind: z.literal('position'),
        /** The axes each person places themself on, in the order they are shown (one to four). */
        axes: z.array(artifactIdSchema).min(1).max(4),
      })
      .meta({ title: 'PositionArtifact' }),
    z
      .strictObject({
        kind: z.literal('links'),
        /** The notes artifact of this step whose cards a link joins (exactly two ends are chosen from it). */
        between: artifactIdSchema,
        /** The relation names a person may give a link (one to three, unique). */
        relations: z.array(z.enum(LINK_RELATIONS)).min(1).max(3),
      })
      .refine((link) => new Set(link.relations).size === link.relations.length, {
        message: 'relations must be unique',
      })
      .meta({ title: 'LinksArtifact' }),
    z.strictObject({ kind: z.literal('drawing') }).meta({ title: 'DrawingArtifact' }),
    z
      .strictObject({
        kind: z.literal('rating'),
        /** The notes artifact of this step whose cards are rated (the cards `routing` deals out). */
        of: artifactIdSchema,
        /** Scores run from 1 (low) to 5 (high); declared so a client can say so. */
        scale: z.literal(5).default(5),
      })
      .meta({ title: 'RatingArtifact' }),
    z
      .strictObject({
        kind: z.literal('score'),
        /**
         * Scoring form: the notes artifact of this step whose cards are scored. Exactly one of
         * `of` and `questions` is set (ADR 0042).
         */
        of: artifactIdSchema.optional(),
        /**
         * Survey form: fixed questions answered once each, instead of cards. One to twelve,
         * unique ids (ADR 0042).
         */
        questions: z
          .array(
            z.strictObject({
              id: artifactIdSchema,
              label: z.string().min(1).max(160),
            }),
          )
          .min(1)
          .max(12)
          .optional(),
        /**
         * Scoring form: one to three named criteria, each optionally with the words at the low
         * and high ends of its scale (ADR 0042).
         */
        criteria: z
          .array(
            z.strictObject({
              id: artifactIdSchema,
              label: z.string().min(1).max(64),
              low: z.string().min(1).max(32).optional(),
              high: z.string().min(1).max(32).optional(),
            }),
          )
          .min(1)
          .max(3)
          .optional(),
        /** The scale every value takes: 1–3, 1–5, 0–10 or the named words red / amber / green. */
        scale: scoreScaleSchema,
        /**
         * Scoring form: a derived sort key per card (why the key is never a verdict). `sum`
         * adds every criterion; `difference` is the first criterion minus the second and needs
         * exactly two. Numeric scales only.
         */
        total: z.enum(['sum', 'difference']).optional(),
        /**
         * Survey form only: names are never shown, only totals; only the host's device and its
         * standby hold the raw answers (ADR 0042, amended).
         */
        anonymous: z.literal(true).optional(),
      })
      .superRefine((score, ctx) => {
        if ((score.of === undefined) === (score.questions === undefined)) {
          ctx.addIssue({
            code: 'custom',
            message: 'a score artifact needs either cards to score (of) or fixed questions',
            path: ['of'],
          });
        }
        if (score.questions !== undefined) {
          if (
            new Set(score.questions.map((question) => question.id)).size !== score.questions.length
          ) {
            ctx.addIssue({
              code: 'custom',
              message: 'question ids must be unique',
              path: ['questions'],
            });
          }
          if (score.criteria !== undefined) {
            ctx.addIssue({
              code: 'custom',
              message: 'criteria are for scored cards; a survey answers fixed questions',
              path: ['criteria'],
            });
          }
          if (score.total !== undefined) {
            ctx.addIssue({
              code: 'custom',
              message: 'total is a sort key for scored cards, not a survey',
              path: ['total'],
            });
          }
        } else if (score.criteria === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: 'a score artifact that scores cards needs 1 to 3 criteria',
            path: ['criteria'],
          });
        } else {
          if (
            new Set(score.criteria.map((criterion) => criterion.id)).size !== score.criteria.length
          ) {
            ctx.addIssue({
              code: 'custom',
              message: 'criteria ids must be unique',
              path: ['criteria'],
            });
          }
          if (score.anonymous === true) {
            ctx.addIssue({
              code: 'custom',
              message: 'anonymous is for a survey (questions), not a scored card set',
              path: ['anonymous'],
            });
          }
          if (score.total !== undefined && score.scale === 'rag') {
            ctx.addIssue({
              code: 'custom',
              message: 'a total needs a numeric scale, not rag',
              path: ['total'],
            });
          }
          if (score.total === 'difference' && score.criteria.length !== 2) {
            ctx.addIssue({
              code: 'custom',
              message: 'a difference total needs exactly two criteria',
              path: ['total'],
            });
          }
        }
      })
      .meta({ title: 'ScoreArtifact' }),
    z
      .strictObject({
        kind: z.literal('grid'),
        /** The rows: the room's people, fixed labels, or the live cards of a notes artifact. */
        rows: gridRowsSchema,
        /** The columns, in display order (one to eight; unique ids). */
        columns: z.array(gridColumnSchema).min(1).max(8),
        /** The scale score cells use (`min`–`max`, whole numbers); required when a column scores. */
        scale: gridScaleSchema.optional(),
        /** Whose rows a person may write in (ADR 0043); own-row and others-rows need people rows. */
        write: gridWriteSchema,
      })
      .meta({ title: 'GridArtifact' }),
  ])
  .refine(
    (artifact) =>
      artifact.kind !== 'votes' ||
      artifact.maxPerEntry === undefined ||
      artifact.maxPerEntry <= artifact.allocation,
    {
      message: 'maxPerEntry must not exceed allocation',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'votes' ||
      (artifact.allocation % artifact.step === 0 &&
        (artifact.maxPerEntry === undefined || artifact.maxPerEntry % artifact.step === 0)),
    {
      message: 'allocation and maxPerEntry must be multiples of step',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'position' || new Set(artifact.axes).size === artifact.axes.length,
    {
      message: 'axes must be unique',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'grid' ||
      new Set(artifact.columns.map((column) => column.id)).size === artifact.columns.length,
    {
      message: 'grid column ids must be unique',
    },
  )
  .refine(
    (artifact) => {
      if (artifact.kind !== 'grid') return true;
      const scores = artifact.columns.some((column) => column.cell === 'score');
      return scores ? artifact.scale !== undefined : artifact.scale === undefined;
    },
    {
      message: 'a grid with a score column needs a scale, and only then',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'grid' || artifact.write === 'any' || artifact.rows.kind === 'people',
    {
      message: 'own-row and others-rows need people rows',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' ||
      artifact.statuses === undefined ||
      new Set(artifact.statuses).size === artifact.statuses.length,
    {
      message: 'statuses must be unique',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' ||
      artifact.zones === undefined ||
      new Set(artifact.zones.map((zone) => zone.id)).size === artifact.zones.length,
    {
      message: 'zone ids must be unique',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' || artifact.marker === undefined || artifact.statuses !== undefined,
    {
      message: 'marker needs statuses',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' ||
      artifact.slots === undefined ||
      new Set(artifact.slots.map((slot) => slot.id)).size === artifact.slots.length,
    {
      message: 'slot ids must be unique',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' || artifact.sentence === undefined || artifact.slots !== undefined,
    {
      message: 'sentence needs slots',
    },
  )
  .refine(
    (artifact) =>
      artifact.kind !== 'notes' ||
      artifact.sentence === undefined ||
      artifact.slots === undefined ||
      sentenceUsesSlots(
        artifact.sentence,
        artifact.slots.map((slot) => slot.id),
      ),
    {
      message: 'sentence must use every slot exactly once as {id}',
    },
  )
  .meta({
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
    /**
     * A notes artifact takes many cards per person (`true`): the composer appends every card
     * and lists the person's cards under it. Absent (`false`), it keeps one answer per person,
     * edited in place only when born in the running step.
     */
    multiple: z.boolean().optional(),
    /**
     * Carry only the cards whose status is one of these (a notes artifact; `own` and `group`
     * carry). The uncircled cards never enter the step, so they stay private to their author.
     */
    carryStatus: z.array(statusIdSchema).min(1).max(4).optional(),
    /**
     * Carry every card except those whose status is one of these (a notes artifact; `own` and
     * `group` carry). The inverse of `carryStatus`: the unmarked cards still travel.
     */
    dropStatus: z.array(statusIdSchema).min(1).max(4).optional(),
    /**
     * Held submissions (Phase 7; ADR 0035 §3): a value is written immediately but stays visible
     * to its author alone until the artifact is released. Holding is a view contract, like
     * `agents-excluded` — the room key is still the trust boundary. Absent, it resolves through
     * {@link resolvedHold}: ballot kinds are held, every other kind is not.
     */
    held: z.boolean().optional(),
    /**
     * When a held artifact's values open (ADR 0035 §3): `release` waits for a facilitator's
     * `release`; `step-end` also opens them when the step is left; `gate` opens them when an
     * async step's gate closes and behaves like `step-end` in a sync step; `never` keeps them
     * the author's alone (the artifact can never be released). Absent, it resolves through
     * {@link resolvedReveal}: ballot kinds reveal at step end, every other kind on release.
     */
    reveal: z.enum(['release', 'step-end', 'gate', 'never']).optional(),
    /**
     * Who may write this artifact: `facilitator` (only a facilitator) or `role` (only the
     * step's role holders: the client of a rotate/chosen step, the seated people of an open
     * step, or the derived holder). A `role` writer requires the step to declare `roles`.
     */
    writer: z.enum(['facilitator', 'role']).optional(),
    /**
     * `client`: the step's client (its `roles`) cannot see these values and cannot write them;
     * `role`: the step's role holders cannot see or write them. Only a step that declares
     * `roles` may hide an artifact (checked on the step).
     */
    hiddenFrom: z.enum(['client', 'role']).optional(),
    /**
     * A frozen record, read in this step and written by nobody (engine `writerRefusal` refuses
     * every write, including a facilitator's): a carried grid or consent verdict whose text is
     * fixed once the step that collected it ended (ADR 0050).
     */
    readOnly: z.boolean().optional(),
    /** Label shown in the UI, e.g. "My notes". */
    label: z.string().min(1).max(64),
  })
  .superRefine((artifact, ctx) => {
    if (artifact.reveal === 'never' && artifact.held === false) {
      ctx.addIssue({
        code: 'custom',
        message: 'an artifact whose reveal is never cannot be unheld',
        path: ['reveal'],
      });
    }
    if (artifact.reveal === 'gate' && !resolvedHold(artifact)) {
      ctx.addIssue({
        code: 'custom',
        message: 'an artifact whose reveal is gate must be held',
        path: ['reveal'],
      });
    }
    if (artifact.multiple === true && artifact.kind.kind !== 'notes') {
      ctx.addIssue({
        code: 'custom',
        message: 'multiple is for notes only',
        path: ['multiple'],
      });
    }
    if (artifact.carryStatus !== undefined && artifact.dropStatus !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'carryStatus and dropStatus cannot both be set',
        path: ['dropStatus'],
      });
    }
    for (const filter of ['carryStatus', 'dropStatus'] as const) {
      const statuses = artifact[filter];
      if (statuses === undefined) continue;
      if (artifact.carry === 'none') {
        ctx.addIssue({
          code: 'custom',
          message: `${filter} needs an own or group carry`,
          path: [filter],
        });
      }
      if (artifact.kind.kind !== 'notes') {
        ctx.addIssue({
          code: 'custom',
          message: `${filter} is for notes only`,
          path: [filter],
        });
      }
      if (new Set(statuses).size !== statuses.length) {
        ctx.addIssue({
          code: 'custom',
          message: `${filter} must be unique`,
          path: [filter],
        });
      }
    }
    if (artifact.kind.kind === 'rating' && !resolvedHold(artifact)) {
      ctx.addIssue({
        code: 'custom',
        message: `rating artifact ${artifact.id} must be held until it is released`,
        path: ['held'],
      });
    }
    if (artifact.kind.kind === 'notes' && artifact.kind.depth !== undefined) {
      if (artifact.kind.attachTo !== artifact.id) {
        ctx.addIssue({
          code: 'custom',
          message: `depth on ${artifact.id} needs the artifact to attach to itself`,
          path: ['kind', 'depth'],
        });
      }
    }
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

/** Stable identifier of an SVG board within one structure (ADR 0040 §4). */
export const boardIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'board ids are lower-case kebab-case')
  .meta({ id: 'BoardId' });

/** One axis a board draws (ADR 0040 §6): its id and the three words the definition gives it. */
const boardAxisSchema = z
  .strictObject({
    id: boardIdSchema,
    label: z.string().min(1).max(80),
    low: z.string().min(1).max(80),
    high: z.string().min(1).max(80),
  })
  .meta({ title: 'BoardAxis' });

/** A slot on a board (ADR 0040 §6): fixed text, or the rank-th card of an earlier votes artifact. */
const boardSlotSchema = z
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

/** The largest SVG board a definition may carry (ADR 0040 §8), in UTF-8 bytes. */
export const MAX_BOARD_SVG_BYTES = 48 * 1024;

/** The largest total SVG size a string's boards may carry (ADR 0040 §8), in UTF-8 bytes. */
export const MAX_STRING_BOARD_BYTES = 192 * 1024;

/** The UTF-8 byte length of a set of boards' SVG markup. */
export function boardsBytes(boards: readonly { readonly svg: string }[]): number {
  const encoder = new TextEncoder();
  return boards.reduce((total, board) => total + encoder.encode(board.svg).length, 0);
}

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
      .optional(),
    /** The slots this board fills from fixed text or an earlier votes artifact (one to eight). */
    slots: z
      .array(boardSlotSchema)
      .min(1)
      .max(8)
      .refine((slots) => new Set(slots.map((slot) => slot.id)).size === slots.length, {
        message: 'board slot ids must be unique',
      })
      .optional(),
  })
  .meta({ id: 'Board', description: 'An SVG board a step draws, with its axes and slots.' });
export type Board = z.infer<typeof boardSchema>;
export type BoardAxis = z.infer<typeof boardAxisSchema>;
export type BoardSlot = z.infer<typeof boardSlotSchema>;

/**
 * The board a step names (`surface.board`), or undefined when the step names none or the
 * definition does not declare it. Works on a definition or any plan-like object carrying
 * `boards` and `surface.board` (ADR 0040 §4).
 */
export function stepBoard(
  definition: { readonly boards?: readonly Board[] },
  step: { readonly surface?: { readonly board?: string } },
): Board | undefined {
  const id = step.surface?.board;
  if (id === undefined) return undefined;
  return definition.boards?.find((board) => board.id === id);
}

/**
 * The purpose-built visual surface a step renders (Phase 7; ADR 0040 §4–§6). `component`
 * is the name of a view component the client knows how to draw — data the engine carries and
 * never interprets, like `visibility`, so declaring a surface cannot change what the engine
 * does. `artifacts` names the artifact ids the surface reads; absent, it reads every artifact
 * the step collects.
 */
export const surfaceSchema = z
  .strictObject({
    /** Which view component renders this step. Opaque to the engine. */
    component: z.enum([
      'merge-ladder',
      'chatterfall',
      'partner-card',
      'w3-ladder',
      'fifteen-card',
      'template-board',
      'axis-board',
      'network-map',
      'drawing-board',
      'spec-sieve',
      'reckoning-board',
      'troika-seats',
      'spotlight-stage',
      'station-map',
      'card-mill',
      'chain-ladder',
      'placement-board',
      'topic-queue',
      'verdict-board',
      'statement-builder',
      'grid-board',
      'score-board',
      'side-boards',
    ]),
    /** Artifact ids this surface reads (defaults to all the step's artifacts when absent). */
    artifacts: z.array(artifactIdSchema).max(8).optional(),
    /** The SVG board this step draws (ADR 0040 §4); an id declared in the structure's `boards`. */
    board: boardIdSchema.optional(),
    /** Template-board pages: one journal page per zone rather than a board people fill (ADR 0040 §6). */
    pages: z.literal(true).optional(),
    /** The step's zone ids that light up while a card sits in them (for example, traps). */
    highlight: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/))
      .max(8)
      .optional(),
    /** `drawing-board`: the drawing artifacts of earlier steps the board shows (one to four). */
    drawingsFrom: z.array(artifactIdSchema).min(1).max(4).optional(),
    /** `network-map`: the step whose links this map weaves (the step's id; defaults to this step). */
    weaveFrom: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,31}$/)
      .optional(),
    /** `template-board`: the zone new cards land in during this step; the other zones read as earlier pages. */
    activeZone: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,31}$/)
      .optional(),
    /** `chain-ladder`: the direction its chain grows (ADR 0040 §8); absent means down. */
    direction: z.enum(['down', 'up', 'left']).optional(),
    /** Client-only: draw the surface read-only (a chain's share step shows the chains, not the composer). */
    readOnly: z.boolean().optional(),
  })
  .superRefine((surface, ctx) => {
    const issue = (
      message: string,
      path:
        'board' | 'pages' | 'direction' | 'highlight' | 'drawingsFrom' | 'weaveFrom' | 'activeZone',
    ) => ctx.addIssue({ code: 'custom', message, path: [path] });
    const { component, board } = surface;
    if (surface.direction !== undefined && component !== 'chain-ladder') {
      issue('only a chain-ladder surface takes direction', 'direction');
    }
    if (surface.pages !== undefined && component !== 'template-board') {
      issue('only a template-board surface takes pages', 'pages');
    }
    if (surface.activeZone !== undefined && component !== 'template-board') {
      issue('only a template-board surface takes activeZone', 'activeZone');
    }
    if (component === 'axis-board') {
      if (board === undefined) issue('an axis-board surface needs a board', 'board');
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      if (surface.drawingsFrom !== undefined)
        issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
      if (surface.weaveFrom !== undefined)
        issue('only a network-map surface takes weaveFrom', 'weaveFrom');
      return;
    }
    if (component === 'drawing-board' || component === 'network-map') {
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      if (component === 'drawing-board' && surface.weaveFrom !== undefined)
        issue('only a network-map surface takes weaveFrom', 'weaveFrom');
      if (component === 'network-map' && surface.drawingsFrom !== undefined)
        issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
      return;
    }
    if (surface.drawingsFrom !== undefined)
      issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
    if (surface.weaveFrom !== undefined)
      issue('only a network-map surface takes weaveFrom', 'weaveFrom');
    if (component === 'chain-ladder') {
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      return;
    }
    if (component === 'topic-queue') {
      if (board === undefined) issue('a topic-queue surface needs a board', 'board');
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      return;
    }
    if (component === 'placement-board') {
      if (board === undefined) issue('a placement-board surface needs a board', 'board');
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      return;
    }
    if (component !== 'template-board') {
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      return;
    }
    if (board === undefined) issue('a template-board surface needs a board', 'board');
  })
  .meta({ id: 'StepSurface', description: 'The purpose-built visual surface a step renders.' });

/** A step id reference inside a structure (a loop target). */
const stepIdRefSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/, 'step ids are lower-case kebab-case');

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
    /**
     * The words the facilitator reads aloud for this step, verbatim. Distinct from
     * `facilitatorNote`, which is advice.
     */
    say: z
      .string()
      .max(300)
      .meta({ description: 'Words the facilitator reads aloud for this step, verbatim.' })
      .optional(),
    grouping: groupingRuleSchema,
    /** Per-round duration before the facilitator starts the first round. */
    durationMs: durationMsSchema,
    /** How this step runs; absent means `{ kind: 'sync' }` (a step timer). */
    tempo: tempoSchema.optional(),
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
    /** The purpose-built surface this step renders; absent, a client draws its generic panels. */
    surface: surfaceSchema.optional(),
    /**
     * A client role per round. `rotate` (Troika Consulting): in round `round` the group's
     * `round`-th member is the client, in group order. `chosen` (Wise Crowds): the facilitator
     * picks the round's client and consultants; `round` 0 marks the step that chooses every
     * round's client, and a round step names its own round (1–6). `open` (Fishbowl, ADR 0035
     * §13): nobody is chosen; people take one of `seats` free seats and leave it themselves,
     * so the step is a single sitting (`round` is 1) and the grouping is the whole room (`all`).
     * `derived` (Selection Process, ADR 0050): the holder is computed from a person column of
     * a revealed grid by the published rule (most nominations; a self-nominee breaks a tie;
     * then a deterministic lot); never a facilitator pick.
     */
    roles: z
      .object({
        round: z.number().int().min(0).max(6),
        pick: z.enum(['rotate', 'chosen', 'open', 'derived']).default('rotate'),
        /** For `pick: 'open'`: how many seats the circle holds (1–8); absent for other picks. */
        seats: z.number().int().min(1).max(8).optional(),
        /** For `pick: 'open'`: only a holder of that earlier open-seat step when it ended may sit (ADR 0055). */
        sameAs: stepIdRefSchema.optional(),
        /**
         * For `pick: 'derived'`: the grid artifact and its person column to tally, and
         * optionally a fallback grid and person column read per row when the first has no
         * nomination for that row (a change round). Both artifacts must be declared on the step.
         */
        from: z
          .strictObject({
            artifact: artifactIdSchema,
            column: artifactIdSchema,
            fallback: z
              .strictObject({
                artifact: artifactIdSchema,
                column: artifactIdSchema,
              })
              .optional(),
          })
          .optional(),
      })
      .optional(),
    /**
     * Blind routing (ADR 0035 §9): each card of `of` is handed to one author each round (see
     * `packages/engine` `routing.ts`). `round` is this step's place in the rounds (1–5).
     * `action: 'rate'` (the default, 25/10) hands each card out to be scored, and needs a
     * `rating` artifact. `action: 'build'` hands each card out to be built on by a notes
     * artifact whose `attachTo` is `of`, and must not declare a rating. `deal: 'rotate'` is
     * the seat shift; `deal: 'shuffle'` is a deterministic derangement per round.
     */
    routing: z
      .object({
        of: artifactIdSchema,
        round: z.number().int().min(1).max(5),
        action: z.enum(['rate', 'build']).default('rate'),
        deal: z.enum(['rotate', 'shuffle']).default('rotate'),
      })
      .optional(),
    /**
     * A widening step: the same conversation as the step after it, in smaller groups. When the
     * room is too small to split (this step's groups and the next step's both seat everyone),
     * the engine skips it, so a small room does not repeat a step with the same people.
     */
    skipWhenWhole: z.boolean().optional(),
    /**
     * A spoken round the step wants (ADR 0052): the room's speaking-order companion shows
     * pre-armed. `seconds` is the per-speaker time (5–3600); `noPass` forbids passing.
     * Declaring the field at all, even empty, says the step asks for a round.
     */
    speakingOrder: z
      .object({
        noPass: z.boolean().optional(),
        seconds: z.number().int().min(5).max(3600).optional(),
      })
      .meta({ id: 'SpeakingOrder', description: 'A spoken round a step asks for.' })
      .optional(),
    /**
     * The published re-consent rule (ADR 0049): when leaving this step, return to `questions`
     * while any proposal asks to be heard (`not-yet`) and to `resolve` while any proposal is
     * objected or its amendment awaits a clear/confirmation. Never facilitator judgement.
     * `onlyUnresolved` carries only amended or objected proposals into this step (re-consent).
     */
    loop: z
      .object({
        while: z.literal('consent-unresolved'),
        /** The proposals notes artifact of the round. */
        proposals: artifactIdSchema,
        /** The step to return to for proposals that asked to be heard (clarifying questions). */
        questions: stepIdRefSchema.optional(),
        /** The step to return to for objections and amendments (resolve objections). */
        resolve: stepIdRefSchema.optional(),
        /** Carry only the proposals that still need the loop into this step. */
        onlyUnresolved: z.boolean().optional(),
        /** Most times a looping step runs (passes); at the bound unresolved proposals stay unrecorded. */
        max: z.number().int().min(1).max(20).default(3),
      })
      .meta({ id: 'StepLoop', description: 'A published loop rule on a step.' })
      .optional(),
    /**
     * Record the agreed proposals as decisions when this step starts (ADR 0049, ADR 0051):
     * the proposals artifact id. With a Decisions side board the decisions go there; otherwise
     * into the step's `decisions` notes artifact, mechanically derived from the consent rule.
     */
    recordDecisions: artifactIdSchema.optional(),
  })
  .superRefine((step, ctx) => {
    if (step.roles !== undefined && step.grouping.kind === 'solo') {
      ctx.addIssue({
        code: 'custom',
        message: 'roles needs a group of two or more, not a solo grouping',
        path: ['roles'],
      });
    }
    if (step.roles?.pick === 'rotate' && step.roles.round < 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'a rotating client needs a round of 1 or more',
        path: ['roles', 'round'],
      });
    }
    if (step.roles?.pick === 'open') {
      if (step.roles.seats === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'open seats need a seat count (1–8)',
          path: ['roles', 'seats'],
        });
      }
      if (step.roles.round !== 1) {
        ctx.addIssue({
          code: 'custom',
          message: 'open seats are a single sitting, so round is 1',
          path: ['roles', 'round'],
        });
      }
      if (step.grouping.kind !== 'all') {
        ctx.addIssue({
          code: 'custom',
          message: 'open seats need the whole room in one group (grouping all)',
          path: ['roles'],
        });
      }
    } else if (step.roles?.seats !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'only open seats take a seat count',
        path: ['roles', 'seats'],
      });
    }
    if (step.roles !== undefined && step.roles.pick !== 'open' && step.roles.sameAs !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'only open seats take sameAs',
        path: ['roles', 'sameAs'],
      });
    }
    if (step.roles?.pick === 'derived') {
      if (step.roles.from === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'a derived role needs a tally source (from: { artifact, column })',
          path: ['roles', 'from'],
        });
      }
      if (step.roles.round !== 1) {
        ctx.addIssue({
          code: 'custom',
          message: 'a derived role is a single sitting, so round is 1',
          path: ['roles', 'round'],
        });
      }
      if (step.grouping.kind !== 'all') {
        ctx.addIssue({
          code: 'custom',
          message: 'a derived role needs the whole room in one group (grouping all)',
          path: ['roles'],
        });
      }
      const from = step.roles.from;
      for (const source of [from, from?.fallback]) {
        if (source === undefined) continue;
        const grid = step.artifacts.find((artifact) => artifact.id === source.artifact);
        if (grid?.kind.kind !== 'grid') {
          ctx.addIssue({
            code: 'custom',
            message: `derived role tally ${source.artifact} must name a grid artifact of step ${step.id}`,
            path: ['roles', 'from'],
          });
          continue;
        }
        if (!grid.kind.columns.some((column) => column.id === source.column)) {
          ctx.addIssue({
            code: 'custom',
            message: `derived role tally ${source.artifact} has no column ${source.column}`,
            path: ['roles', 'from'],
          });
          continue;
        }
        if (
          !grid.kind.columns.some(
            (column) => column.id === source.column && column.cell === 'person',
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            message: `derived role tally column ${source.column} must hold a person`,
            path: ['roles', 'from'],
          });
        }
      }
    } else if (step.roles?.from !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'only a derived role takes from',
        path: ['roles', 'from'],
      });
    }
    if (step.grouping.kind === 'groupsOf' && step.grouping.without !== undefined) {
      if (step.roles?.pick !== 'chosen') {
        ctx.addIssue({
          code: 'custom',
          message: 'a grouping without the spotlight needs a chosen client on this step',
          path: ['grouping', 'without'],
        });
      }
    }
    const { routing } = step;
    const ratings = step.artifacts.filter((artifact) => artifact.kind.kind === 'rating');
    if (routing !== undefined) {
      const routed = step.artifacts.find((artifact) => artifact.id === routing.of);
      if (routed?.kind.kind !== 'notes') {
        ctx.addIssue({
          code: 'custom',
          message: `routing ${routing.of} must name a notes artifact of step ${step.id}`,
          path: ['routing', 'of'],
        });
      }
      if (routing.action === 'build') {
        if (ratings.length > 0) {
          ctx.addIssue({
            code: 'custom',
            message: `step ${step.id} routes cards to build, so it must not declare a rating artifact`,
            path: ['artifacts'],
          });
        }
        const builder = step.artifacts.some(
          (artifact) => artifact.kind.kind === 'notes' && artifact.kind.attachTo === routing.of,
        );
        if (!builder) {
          ctx.addIssue({
            code: 'custom',
            message: `step ${step.id} routes cards to build, so it needs a notes artifact attaching to ${routing.of}`,
            path: ['artifacts'],
          });
        }
      } else if (ratings.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: `step ${step.id} routes cards, so it needs a rating artifact`,
          path: ['artifacts'],
        });
      }
    } else if (ratings.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: `step ${step.id} rates cards, so it needs routing`,
        path: ['artifacts'],
      });
    }
    for (const artifact of step.artifacts) {
      const kind = artifact.kind;
      if (
        kind.kind === 'rating' ||
        kind.kind === 'choice' ||
        kind.kind === 'placement' ||
        (kind.kind === 'score' && kind.of !== undefined)
      ) {
        const target = step.artifacts.find((other) => other.id === kind.of);
        if (target?.kind.kind !== 'notes') {
          ctx.addIssue({
            code: 'custom',
            message:
              kind.kind === 'rating'
                ? `rating ${artifact.id} rates ${kind.of}, which is not a notes artifact of step ${step.id}`
                : `${kind.kind} ${artifact.id} names ${kind.of}, which is not a notes artifact of step ${step.id}`,
            path: ['artifacts'],
          });
        }
      }
      if (artifact.kind.kind === 'votes' && artifact.kind.perSlot === true) {
        const slotted = step.artifacts.some(
          (other) => other.kind.kind === 'notes' && other.kind.slots !== undefined,
        );
        if (!slotted) {
          ctx.addIssue({
            code: 'custom',
            message: `votes ${artifact.id} applies per slot, so step ${step.id} needs a slotted notes artifact`,
            path: ['artifacts'],
          });
        }
      }
    }
    if (step.roles === undefined) {
      for (const artifact of step.artifacts) {
        if (artifact.hiddenFrom !== undefined) {
          ctx.addIssue({
            code: 'custom',
            message: `${artifact.id} is hidden from the ${artifact.hiddenFrom}, but the step declares no roles`,
            path: ['artifacts'],
          });
        }
        if (artifact.writer === 'role') {
          ctx.addIssue({
            code: 'custom',
            message: `${artifact.id} is written by the role, but the step declares no roles`,
            path: ['artifacts'],
          });
        }
      }
    }
    if (step.tempo?.kind === 'cohort') {
      const issue = cohortEligibilityIssue(step);
      if (issue !== undefined) {
        ctx.addIssue({ code: 'custom', message: issue, path: ['tempo'] });
      }
    }
    const consentTempo = consentTempoIssue(step);
    if (consentTempo !== undefined) {
      ctx.addIssue({ code: 'custom', message: consentTempo, path: ['tempo'] });
    }
    for (const artifact of step.artifacts) {
      if (
        artifact.kind.kind === 'notes' &&
        artifact.kind.retires === true &&
        artifact.kind.versioned !== true
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `${artifact.id} takes a retires list only when versioned`,
          path: ['artifacts'],
        });
      }
    }
    if (step.loop !== undefined) {
      for (const [key, id] of [
        ['questions', step.loop.questions],
        ['resolve', step.loop.resolve],
      ] as const) {
        if (id === undefined) continue;
        if (id === step.id) {
          ctx.addIssue({
            code: 'custom',
            message: `loop ${key} cannot point at the same step`,
            path: ['loop', key],
          });
        }
      }
      const hasConsent = step.artifacts.some(
        (artifact) =>
          artifact.kind.kind === 'choice' &&
          artifact.kind.consent === true &&
          artifact.kind.of === step.loop?.proposals,
      );
      if (!hasConsent) {
        ctx.addIssue({
          code: 'custom',
          message: `loop proposals ${step.loop.proposals} has no consent choice in step ${step.id}`,
          path: ['loop', 'proposals'],
        });
      }
    }
    if (step.recordDecisions !== undefined) {
      const proposals = step.artifacts.find(
        (artifact) => artifact.id === step.recordDecisions && artifact.kind.kind === 'notes',
      );
      if (proposals === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `recordDecisions ${step.recordDecisions} must name a notes artifact of step ${step.id}`,
          path: ['recordDecisions'],
        });
      }
    }
  })
  .meta({ id: 'StructureStep' });

/** The prefix every custom structure id carries (ADR 0040 §1); library ids never do. */
export const CUSTOM_STRUCTURE_PREFIX = 'x-';

/** True when an id names a custom structure defined inside an LS string. */
export function isCustomStructureId(id: string): boolean {
  return id.startsWith(CUSTOM_STRUCTURE_PREFIX);
}

/**
 * Attribution of a structure: our words, their idea, their page. A library structure names a
 * canonical `https://` page; for a custom `x-` structure the URL is optional and the authors
 * are free text (a person's or an agent's name). The definition schema enforces the URL for a
 * non-custom id, except for a pattern of our own (authors {@link OWN_PATTERN_AUTHORS}): it has
 * no original page to link, so "Read the original" does not appear for it.
 */
export const OWN_PATTERN_AUTHORS = 'Liberating Conversations';

export const attributionSchema = z
  .object({
    /** Who created the structure, e.g. "Henri Lipmanowicz and Keith McCandless". */
    authors: z.string().min(1).max(200),
    /** The canonical page of a library structure; optional for a custom structure. */
    url: z.string().url().startsWith('https://').optional(),
    /** How this definition relates to the original: original wording, or adapted LS text. */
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
    /**
     * One sentence saying what the structure makes possible, for the choose face. Absent, a
     * client falls back to the first sentence of `summary`.
     */
    promise: z
      .string()
      .min(1)
      .max(160)
      .meta({ description: 'One sentence on what the structure makes possible.' })
      .optional(),
    /** Two or three short traps and variations, adapted from the source page's tips. */
    tips: z
      .array(z.string().min(1).max(240))
      .max(3)
      .meta({ description: 'Up to three short tips: traps and variations.' })
      .optional(),
    attribution: attributionSchema,
    /** The invitation shown before the first step. */
    invitation: z.string().min(1).max(600),
    /**
     * The rungs of the "Where is the group stuck?" ladder this structure serves (ADR 0035 §10),
     * one to three unique rungs. Optional so an external definition may omit the browsing
     * hints; every shipped definition declares them.
     */
    serves: z
      .array(stuckRungSchema)
      .min(1)
      .max(3)
      .refine((rungs) => new Set(rungs).size === rungs.length, {
        message: 'serves must be unique',
      })
      .optional(),
    /**
     * The conditions of the team-conditions ladder this structure tends (ADR 0045), one to
     * three unique conditions. Optional so an external definition may omit it; the builder's
     * second picker reads it.
     */
    tends: z
      .array(teamConditionSchema)
      .min(1)
      .max(3)
      .refine((conditions) => new Set(conditions).size === conditions.length, {
        message: 'tends must be unique',
      })
      .optional(),
    /**
     * The artifact ids this structure finishes with, most important first (ADR 0035 §10). Only
     * artifacts the structure itself declares; the builder's carry-over and next-step
     * suggestions read this instead of a lookup table.
     */
    produces: z
      .array(artifactIdSchema)
      .min(1)
      .max(6)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'produces must be unique',
      })
      .optional(),
    /**
     * The artifact ids this structure is designed to receive from the structure before it,
     * most important first (ADR 0035 §10). The builder pre-wires a carry-over only for an id
     * listed here (and produced by that previous structure); absent means nothing is carried
     * automatically.
     */
    accepts: z
      .array(artifactIdSchema)
      .min(1)
      .max(12)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'accepts must be unique',
      })
      .optional(),
    /**
     * SVG boards the structure's steps draw (ADR 0040 §4), one to six with unique ids. A step
     * names one with `surface.board`.
     */
    boards: z
      .array(boardSchema)
      .min(1)
      .max(6)
      .refine((boards) => new Set(boards.map((board) => board.id)).size === boards.length, {
        message: 'board ids must be unique',
      })
      .optional(),
    /** Declared for validation; the engine derives it from the steps as well. */
    totalDurationMs: totalDurationMsSchema.optional(),
    /**
     * Phase 3: what the facilitator sees between this structure and the next one in an LS
     * string — a summary screen, filled by the engine from the session's own artifacts. The
     * sentence may use `{structure}` (this structure's title) and `{next}` (the next one).
     */
    summaryScreen: z
      .object({
        title: z.string().min(1).max(80).default('Looking back, looking ahead'),
        prompt: z
          .string()
          .min(1)
          .max(400)
          .default('Before we move on: what came out of {structure} that {next} should build on?'),
      })
      .optional(),
    /** Agenda expansion (ADR 0053): what happens after this structure's consent step. */
    expands: expansionSchema.optional(),
    steps: z.array(structureStepSchema).min(1).max(24),
  })
  .superRefine((structure, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['steps'] });
    if (
      !isCustomStructureId(structure.id) &&
      structure.attribution.authors !== OWN_PATTERN_AUTHORS &&
      structure.attribution.url === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'a library structure from another source needs a canonical https attribution URL',
        path: ['attribution', 'url'],
      });
    }
    const boards = new Map((structure.boards ?? []).map((board) => [board.id, board]));
    const declared = new Set(
      structure.steps.flatMap((step) => step.artifacts.map((artifact) => artifact.id)),
    );
    for (const id of structure.produces ?? []) {
      if (!declared.has(id)) {
        ctx.addIssue({
          code: 'custom',
          message: `produces ${id}, which no step declares`,
          path: ['produces'],
        });
      }
    }
    if (structure.expands !== undefined) {
      const artifacts = structure.steps.flatMap((step) =>
        step.artifacts.map((artifact) => ({ step: step.id, artifact })),
      );
      const topics = artifacts.find((entry) => entry.artifact.id === structure.expands?.topics);
      if (
        topics === undefined ||
        topics.artifact.kind.kind !== 'notes' ||
        topics.artifact.kind.topic !== true
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `expands names topics ${structure.expands.topics}, which is not a topic notes artifact`,
          path: ['expands', 'topics'],
        });
      }
      const consent = artifacts.find((entry) => entry.artifact.id === structure.expands?.consent);
      if (
        consent === undefined ||
        consent.artifact.kind.kind !== 'choice' ||
        consent.artifact.kind.consent !== true ||
        consent.artifact.kind.of !== structure.expands.topics
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `expands names consent ${structure.expands.consent}, which is not a consent choice over ${structure.expands.topics}`,
          path: ['expands', 'consent'],
        });
      }
    }
    const seen = new Set<string>();
    for (const step of structure.steps) {
      if (seen.has(step.id)) {
        ctx.addIssue({ code: 'custom', message: `duplicate step id ${step.id}`, path: ['steps'] });
      }
      seen.add(step.id);
      const artifacts = new Set<string>();
      for (const artifact of step.artifacts) {
        if (artifact.kind.kind === 'notes' && artifact.kind.attachTo !== undefined) {
          const attachTo = artifact.kind.attachTo;
          const target = step.artifacts.find((other) => other.id === attachTo);
          // A notes artifact may name itself: its cards hang on one another in a chain or
          // tree (ADR 0035 §4). Any other target must be a notes or links artifact of the step.
          if (
            attachTo !== artifact.id &&
            target?.kind.kind !== 'notes' &&
            target?.kind.kind !== 'links'
          ) {
            ctx.addIssue({
              code: 'custom',
              message: `artifact ${artifact.id} attaches to ${attachTo}, which is not a notes or links artifact of step ${step.id}`,
              path: ['steps'],
            });
          }
        }
        if (artifact.kind.kind === 'links') {
          const between = artifact.kind.between;
          const target = step.artifacts.find((other) => other.id === between);
          if (between === artifact.id || target?.kind.kind !== 'notes') {
            ctx.addIssue({
              code: 'custom',
              message: `links artifact ${artifact.id} joins ${between}, which is not a notes artifact of step ${step.id}`,
              path: ['steps'],
            });
          }
        }
        if (
          artifact.kind.kind === 'drawing' &&
          (artifact.scope !== 'participant' || artifact.carry !== 'none')
        ) {
          issue(
            `drawing artifact ${artifact.id} in step ${step.id} must be participant-scoped and not carried`,
          );
        }
        if (artifacts.has(artifact.id)) {
          ctx.addIssue({
            code: 'custom',
            message: `duplicate artifact id ${artifact.id} in step ${step.id}`,
            path: ['steps'],
          });
        }
        artifacts.add(artifact.id);
        if (artifact.kind.kind === 'position' && artifact.scope !== 'participant') {
          issue(`position artifact ${artifact.id} in step ${step.id} must be participant-scoped`);
        }
        if (artifact.kind.kind === 'choice' && artifact.scope !== 'participant') {
          issue(`choice artifact ${artifact.id} in step ${step.id} must be participant-scoped`);
        }
        if (artifact.kind.kind === 'score' && artifact.scope !== 'participant') {
          issue(`score artifact ${artifact.id} in step ${step.id} must be participant-scoped`);
        }
        if (artifact.kind.kind === 'grid' && artifact.scope !== 'participant') {
          issue(`grid artifact ${artifact.id} in step ${step.id} must be participant-scoped`);
        }
        if (artifact.kind.kind === 'grid' && artifact.kind.rows.kind === 'notes') {
          const rowsOf = artifact.kind.rows.of;
          const target = step.artifacts.find((other) => other.id === rowsOf);
          if (target?.kind.kind !== 'notes') {
            ctx.addIssue({
              code: 'custom',
              message: `grid ${artifact.id} builds its rows from ${rowsOf}, which is not a notes artifact of step ${step.id}`,
              path: ['artifacts'],
            });
          }
        }
      }
    }
    structure.steps.forEach((step, index) => {
      const previous = structure.steps[index - 1];
      if (step.roles?.sameAs !== undefined) {
        const targetIndex = structure.steps.findIndex(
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
        } else if (structure.steps[targetIndex]?.roles?.pick !== 'open') {
          ctx.addIssue({
            code: 'custom',
            message: `step ${step.id} sameAs target ${step.roles.sameAs} is not an open-seat step`,
            path: ['steps', index, 'roles', 'sameAs'],
          });
        }
      }
      if (step.loop !== undefined) {
        for (const [key, id] of [
          ['questions', step.loop.questions],
          ['resolve', step.loop.resolve],
        ] as const) {
          if (id === undefined) continue;
          if (!structure.steps.some((candidate) => candidate.id === id)) {
            ctx.addIssue({
              code: 'custom',
              message: `step ${step.id} loops back to unknown step ${id}`,
              path: ['steps', index, 'loop', key],
            });
          } else if (id === step.id) {
            ctx.addIssue({
              code: 'custom',
              message: `step ${step.id} cannot loop back to itself`,
              path: ['steps', index, 'loop', key],
            });
          }
        }
      }
      if (step.grouping.kind === 'fold') {
        const { from, axis } = step.grouping;
        const source = previous?.artifacts.find((artifact) => artifact.id === from);
        const axes = source ? positionAxes(source.kind) : undefined;
        if (previous === undefined) {
          issue(`step ${step.id} folds, so it cannot be the first step`);
        } else if (axes === undefined) {
          issue(
            `step ${step.id} folds ${from}, which is not a position artifact of step ${previous.id}`,
          );
        } else if (axis !== undefined && !axes.includes(axis)) {
          issue(`${axis} is not an axis of ${from}`);
        }
      }
      if (step.grouping.kind === 'stations') {
        const { from } = step.grouping;
        const declares = (declared: (typeof structure.steps)[number] | undefined): boolean =>
          declared?.artifacts.some(
            (artifact) => artifact.id === from && artifact.kind.kind === 'notes',
          ) === true;
        if (step.rounds !== 1) {
          issue(`step ${step.id} seats stations, so it runs one round`);
        }
        if (previous === undefined) {
          issue(`step ${step.id} seats stations, so it cannot be the first step`);
        } else if (!declares(previous)) {
          issue(
            `step ${step.id} seats stations from ${from}, a notes artifact of step ${previous.id}`,
          );
        } else if (!declares(step)) {
          issue(`step ${step.id} must declare ${from} to carry the stations into it`);
        }
      }
      const { surface } = step;
      if (surface?.board !== undefined) {
        const board = boards.get(surface.board);
        if (board === undefined) {
          issue(`step ${step.id} draws board ${surface.board}, which no step declares in boards`);
        } else {
          const zones = new Set(
            step.artifacts.flatMap((artifact) =>
              artifact.kind.kind === 'notes'
                ? (artifact.kind.zones ?? []).map((zone) => zone.id)
                : [],
            ),
          );
          for (const zone of surface.highlight ?? []) {
            if (!zones.has(zone)) {
              issue(`${zone} is not a zone of a notes artifact in step ${step.id}`);
            }
          }
          if (surface.activeZone !== undefined && !zones.has(surface.activeZone)) {
            issue(`${surface.activeZone} is not a zone of a notes artifact in step ${step.id}`);
          }
          const boardAxes = new Set((board.axes ?? []).map((axis) => axis.id));
          for (const artifact of step.artifacts) {
            const axes =
              artifact.kind.kind === 'position' || artifact.kind.kind === 'placement'
                ? artifact.kind.axes
                : undefined;
            for (const axis of axes ?? []) {
              if (!boardAxes.has(axis)) {
                issue(`axis ${axis} in step ${step.id} is not declared on board ${board.id}`);
              }
            }
          }
          for (const slot of board.slots ?? []) {
            if (!('from' in slot)) continue;
            const { artifact } = slot.from;
            const earlier = structure.steps
              .slice(0, index)
              .some((candidate) =>
                candidate.artifacts.some(
                  (value) => value.id === artifact && value.kind.kind === 'votes',
                ),
              );
            if (!earlier) {
              issue(
                `slot ${slot.id} on board ${board.id} must draw from a votes artifact of an earlier step`,
              );
            }
          }
          if (surface.component === 'axis-board') {
            const expected = (board.axes ?? []).map((axis) => axis.id);
            const named = surface.artifacts ?? step.artifacts.map((artifact) => artifact.id);
            const matches = step.artifacts.some((artifact) => {
              const axes = named.includes(artifact.id) ? positionAxes(artifact.kind) : undefined;
              return axes !== undefined && expected.length > 0 && sameAxes(axes, expected);
            });
            if (!matches) {
              issue(
                `axis-board in step ${step.id} needs a position artifact with the axes of board ${board.id}`,
              );
            }
          }
        }
      }
      if (surface?.drawingsFrom !== undefined) {
        const drawings = surface.drawingsFrom.map((id) =>
          structure.steps
            .slice(0, index)
            .flatMap((earlier) => earlier.artifacts)
            .find((artifact) => artifact.id === id),
        );
        if (drawings.some((artifact) => artifact?.kind.kind !== 'drawing')) {
          issue(`drawingsFrom in step ${step.id} must name drawing artifacts of earlier steps`);
        }
      }
      if (
        surface?.component === 'drawing-board' &&
        step.artifacts.filter((a) => a.kind.kind === 'drawing').length > 1
      ) {
        issue(`drawing-board in step ${step.id} takes at most one drawing artifact`);
      }
      if (surface?.weaveFrom !== undefined) {
        const weave = structure.steps.findIndex((other) => other.id === surface.weaveFrom);
        if (weave < 0 || weave > index) {
          issue(`weaveFrom ${surface.weaveFrom} must name this step or an earlier one`);
        }
      }
    });
  })
  .meta({ id: 'StructureDefinition' });

/** Whether a sentence uses every slot id exactly once as `{id}`, and no other placeholder. */
function sentenceUsesSlots(sentence: string, slotIds: readonly string[]): boolean {
  const seen = new Map<string, number>();
  const rest = sentence.replace(/\{([^{}]*)\}/g, (placeholder: string) => {
    const id = placeholder.slice(1, -1);
    seen.set(id, (seen.get(id) ?? 0) + 1);
    return '';
  });
  if (rest.includes('{') || rest.includes('}')) return false;
  return seen.size === slotIds.length && slotIds.every((id) => seen.get(id) === 1);
}

/** What an artifact declaration carries for its default hold and reveal (ADR 0035 §3). */
export interface HoldableArtifact {
  readonly kind: { readonly kind: string };
  readonly scope?: string;
  readonly held?: boolean;
  readonly reveal?: 'release' | 'step-end' | 'gate' | 'never';
}

/** When a held artifact's values open (ADR 0035 §3). `never` keeps them the author's alone. */
export type ArtifactReveal = 'release' | 'step-end' | 'gate' | 'never';

/** True for the ballot kinds: votes, choice, score and a participant-scoped placement. */
export function isBallotArtifact(artifact: HoldableArtifact): boolean {
  return (
    artifact.kind.kind === 'votes' ||
    artifact.kind.kind === 'choice' ||
    artifact.kind.kind === 'score' ||
    (artifact.kind.kind === 'placement' && artifact.scope === 'participant')
  );
}

/**
 * Whether an artifact is held (ADR 0035 §3): an explicit `held` wins; absent, ballot kinds are
 * held and every other kind is not. A `rating` is not a ballot, so it still declares
 * `held: true` to pass validation.
 */
export function resolvedHold(artifact: HoldableArtifact): boolean {
  return artifact.held ?? (artifact.reveal === 'never' || isBallotArtifact(artifact));
}

/** When a held artifact's values open (ADR 0035 §3): ballots at step end, the rest on release. */
export function resolvedReveal(artifact: HoldableArtifact): ArtifactReveal {
  return artifact.reveal ?? (isBallotArtifact(artifact) ? 'step-end' : 'release');
}

/** The axes a position artifact declares (undefined for every other kind). */
function positionAxes(kind: ArtifactKind): readonly string[] | undefined {
  return kind.kind === 'position' ? kind.axes : undefined;
}

/** Whether two axis lists name the same axes, in any order. */
function sameAxes(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && right.every((axis) => left.includes(axis));
}

export type GroupingRule = z.infer<typeof groupingRuleSchema>;
export type Gate = z.infer<typeof gateSchema>;
export type Tempo = z.infer<typeof tempoSchema>;
/** One rung of the "Where is the group stuck?" ladder. */
export type StuckRung = z.infer<typeof stuckRungSchema>;
export type ArtifactKind = z.infer<typeof artifactKindSchema>;
export type ArtifactKindName = ArtifactKind['kind'];
export type ArtifactScope = z.infer<typeof artifactScopeSchema>;
export type ArtifactCarry = z.infer<typeof carrySchema>;
export type StepArtifact = z.infer<typeof stepArtifactSchema>;
export type StepVisibility = z.infer<typeof stepVisibilitySchema>;
export type StepView = z.infer<typeof stepViewSchema>;
export type StepSurface = z.infer<typeof surfaceSchema>;
export type SummaryScreen = NonNullable<z.infer<typeof structureDefinitionSchema>['summaryScreen']>;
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

/**
 * The part of a definition the engine reads: metadata, the invitation and the steps. The
 * engine declares the same shape itself (`@libcon/structures` cannot be a runtime dependency
 * of the engine, or adding a structure could change engine behaviour). The same shape is
 * also what the engine's summary carries along an LS string, so a host can run a string
 * without looking anything up. A definition is wider than a plan, so it always fits.
 */
export interface StructurePlanLike {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly attribution: {
    readonly authors: string;
    readonly url: string;
    readonly note?: string;
  };
  readonly steps: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly prompt: string;
    readonly grouping: { readonly kind: string };
    readonly durationMs: number;
    /** The artifact's kind name (`notes`, `list`, `votes`, `commitment`). */
    readonly artifacts: ReadonlyArray<{ readonly id: string; readonly kind: string }>;
  }>;
}
