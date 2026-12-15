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

/** Milliseconds. Durations are always positive integers. */
const durationMsSchema = z.number().int().min(1_000).max(3_600_000);
// A structure's total is the sum of its steps, so it may run past one step's hour (Ecocycle: 75 min).
const totalDurationMsSchema = z.number().int().min(1_000).max(7_200_000);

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

/** The relations a `links` artifact may name between two cards (contract §1.2). */
export const LINK_RELATIONS = ['knows', 'influences', 'advises'] as const;

/**
 * What a step collects (ROADMAP Phase 3, "Artifact types"). Every kind except `none` is
 * declared as an object `{ kind }` with the kind's own options, so the rules of one kind
 * cannot leak into another:
 *
 * - `notes` — sticky notes: short free text, by a person or for their group.
 * - `list` — a short list: numbered entries, `list.ordered`, at most `list.maxLength` each.
 * - `votes` — dot voting: each voter spends `votes.allocation` dots on the other lists and
 *   notes the same step collects, at most `votes.maxPerEntry` on any one.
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
 */
export const artifactKindSchema = z
  .discriminatedUnion('kind', [
    // Every member is strict: a declaration carries its own kind's options and nothing else,
    // so an option that belongs to `list` is a validation error on a `notes`.
    z.strictObject({ kind: z.literal('none') }).meta({ title: 'NoArtifact' }),
    z
      .strictObject({
        kind: z.literal('notes'),
        /** Each note attaches to one card of this other notes artifact of the same step (Ecocycle's first steps on trapped items). */
        attachTo: artifactIdSchema.optional(),
        /** The statuses a card may carry in this step (circled, kept/struck, we-do/stopped). Absent: no status. */
        statuses: z.array(statusIdSchema).min(1).max(4).optional(),
        /** Who may set a card's status: its `author` (the default) or anyone in the card's group (`group`). */
        marker: z.enum(['author', 'group']).optional(),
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
        /** Dots each voter may spend in the step. */
        allocation: z.number().int().min(1).max(20).default(3),
        /** Dots allowed on one entry (absent: the whole allocation may go to one entry). */
        maxPerEntry: z.number().int().min(1).max(20).optional(),
      })
      .meta({ title: 'VotesArtifact' }),
    z
      .strictObject({
        kind: z.literal('commitment'),
        /** The artifact this commitment was started from, for the UI to show beside it. */
        basedOn: artifactIdSchema.optional(),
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
      artifact.kind !== 'position' || new Set(artifact.axes).size === artifact.axes.length,
    {
      message: 'axes must be unique',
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
      artifact.kind !== 'notes' || artifact.marker === undefined || artifact.statuses !== undefined,
    {
      message: 'marker needs statuses',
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
     * Held submissions (Phase 7): a value is written immediately but stays visible to its
     * author alone until a facilitator releases the artifact. Holding is a view contract, like
     * `agents-excluded` — the room key is still the trust boundary.
     */
    held: z.boolean().default(false),
    /** `facilitator`: only a facilitator may write it (cards, moves, tear-offs and positions). */
    writer: z.enum(['facilitator']).optional(),
    /**
     * `client`: the step's client (its `roles`) cannot see these values and cannot write them.
     * Only a step that declares `roles` may hide an artifact (checked on the step).
     */
    hiddenFrom: z.enum(['client']).optional(),
    /** Label shown in the UI, e.g. "My notes". */
    label: z.string().min(1).max(64),
  })
  .superRefine((artifact, ctx) => {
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
    if (artifact.kind.kind === 'rating' && artifact.held !== true) {
      ctx.addIssue({
        code: 'custom',
        message: `rating artifact ${artifact.id} must be held until it is released`,
        path: ['held'],
      });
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

/** The fixed diagrams a `template-board` surface can draw, and the zone ids each one has. */
export const BOARD_TEMPLATES = {
  ecocycle: [
    'birth',
    'maturity',
    'creative-destruction',
    'renewal',
    'rigidity-trap',
    'scarcity-trap',
  ],
  'agreement-certainty': ['simple', 'complicated', 'complex', 'chaotic'],
  'scenario-matrix': ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'robust'],
  'spiral-journal': ['top-left', 'top-right', 'bottom-right', 'bottom-left'],
} as const satisfies Record<string, readonly string[]>;
/** The axes an `axis-board` surface draws, one per position axis its artifact declares. */
export const AXIS_TEMPLATES = {
  spectrum: ['stance'],
  star: ['separateness', 'tuning', 'action', 'reason'],
} as const satisfies Record<string, readonly string[]>;
export const boardTemplateSchema = z
  .enum([
    'ecocycle',
    'agreement-certainty',
    'scenario-matrix',
    'spiral-journal',
    'spectrum',
    'star',
  ])
  .meta({ id: 'BoardTemplate' });
export type BoardTemplateId = z.infer<typeof boardTemplateSchema>;

const isBoardTemplate = (template: BoardTemplateId): template is keyof typeof BOARD_TEMPLATES =>
  Object.keys(BOARD_TEMPLATES).includes(template);
const isAxisTemplate = (template: BoardTemplateId): template is keyof typeof AXIS_TEMPLATES =>
  Object.keys(AXIS_TEMPLATES).includes(template);

/**
 * The purpose-built visual surface a step renders (Phase 7). `component` is the name of a view
 * component the client knows how to draw — data the engine carries and never interprets, like
 * `visibility`, so declaring a surface cannot change what the engine does. `artifacts` names
 * the artifact ids the surface reads; absent, it reads every artifact the step collects.
 */
export const surfaceSchema = z
  .object({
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
    ]),
    /** Artifact ids this surface reads (defaults to all the step's artifacts when absent). */
    artifacts: z.array(artifactIdSchema).max(8).optional(),
    /** The fixed diagram a `template-board` draws. */
    template: boardTemplateSchema.optional(),
    /** The template's zone ids that light up while a card sits in them (for example, traps). */
    highlight: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/))
      .max(8)
      .optional(),
    /**
     * `template-board` with `scenario-matrix`: the votes artifact of an earlier step whose top
     * two cards name the two axes of the matrix.
     */
    axesFrom: artifactIdSchema.optional(),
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
  })
  .superRefine((surface, ctx) => {
    const issue = (
      message: string,
      path: 'template' | 'highlight' | 'axesFrom' | 'drawingsFrom' | 'weaveFrom' | 'activeZone',
    ) => ctx.addIssue({ code: 'custom', message, path: [path] });
    if (surface.activeZone !== undefined && surface.component !== 'template-board') {
      issue('only a template-board surface takes activeZone', 'activeZone');
    }
    if (surface.component === 'axis-board') {
      if (surface.template === undefined || !isAxisTemplate(surface.template)) {
        issue('an axis-board surface needs a spectrum or star template', 'template');
      }
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      if (surface.axesFrom !== undefined)
        issue('only a scenario-matrix surface takes axesFrom', 'axesFrom');
      if (surface.drawingsFrom !== undefined)
        issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
      if (surface.weaveFrom !== undefined)
        issue('only a network-map surface takes weaveFrom', 'weaveFrom');
      return;
    }
    if (surface.component === 'drawing-board' || surface.component === 'network-map') {
      if (surface.template !== undefined)
        issue('only a template-board or axis-board surface takes a template', 'template');
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      if (surface.axesFrom !== undefined)
        issue('only a scenario-matrix surface takes axesFrom', 'axesFrom');
      if (surface.component === 'drawing-board' && surface.weaveFrom !== undefined)
        issue('only a network-map surface takes weaveFrom', 'weaveFrom');
      if (surface.component === 'network-map' && surface.drawingsFrom !== undefined)
        issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
      return;
    }
    if (surface.drawingsFrom !== undefined)
      issue('only a drawing-board surface takes drawingsFrom', 'drawingsFrom');
    if (surface.weaveFrom !== undefined)
      issue('only a network-map surface takes weaveFrom', 'weaveFrom');
    if (surface.component !== 'template-board') {
      if (surface.template !== undefined)
        issue('only a template-board or axis-board surface takes a template', 'template');
      if (surface.highlight !== undefined)
        issue('only a template-board surface takes highlight', 'highlight');
      if (surface.axesFrom !== undefined)
        issue('only a scenario-matrix surface takes axesFrom', 'axesFrom');
      return;
    }
    if (surface.template === undefined || !isBoardTemplate(surface.template)) {
      issue(
        'a template-board surface needs an ecocycle, agreement-certainty, scenario-matrix or spiral-journal template',
        'template',
      );
      return;
    }
    const zones: readonly string[] = BOARD_TEMPLATES[surface.template];
    for (const zone of surface.highlight ?? []) {
      if (!zones.includes(zone)) issue(`${zone} is not a zone of ${surface.template}`, 'highlight');
    }
    if (surface.activeZone !== undefined && !zones.includes(surface.activeZone)) {
      issue(`${surface.activeZone} is not a zone of ${surface.template}`, 'activeZone');
    }
    if (surface.template === 'scenario-matrix' && surface.axesFrom === undefined) {
      issue('a scenario-matrix surface needs axesFrom', 'axesFrom');
    }
    if (surface.template !== 'scenario-matrix' && surface.axesFrom !== undefined) {
      issue('only a scenario-matrix surface takes axesFrom', 'axesFrom');
    }
  })
  .meta({ id: 'StepSurface', description: 'The purpose-built visual surface a step renders.' });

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
    /** The purpose-built surface this step renders; absent, a client draws its generic panels. */
    surface: surfaceSchema.optional(),
    /**
     * A client role per round. `rotate` (Troika Consulting): in round `round` the group's
     * `round`-th member is the client, in group order. `chosen` (Wise Crowds): the facilitator
     * picks the round's client and consultants; `round` 0 marks the step that chooses every
     * round's client, and a round step names its own round (1–6).
     */
    roles: z
      .object({
        round: z.number().int().min(0).max(6),
        pick: z.enum(['rotate', 'chosen']).default('rotate'),
      })
      .optional(),
    /**
     * 25/10 Crowdsourcing's blind routing: each round every card of `of` is handed to one author
     * to rate (the engine deals the cards; see `packages/engine` `routeRound`). `round` is this
     * step's place in the five rounds.
     */
    routing: z
      .object({
        of: artifactIdSchema,
        round: z.number().int().min(1).max(5),
      })
      .optional(),
    /**
     * A widening step: the same conversation as the step after it, in smaller groups. When the
     * room is too small to split (this step's groups and the next step's both seat everyone),
     * the engine skips it, so a small room does not repeat a step with the same people.
     */
    skipWhenWhole: z.boolean().optional(),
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
      if (ratings.length === 0) {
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
      if (kind.kind !== 'rating') continue;
      const rated = step.artifacts.find((other) => other.id === kind.of);
      if (rated?.kind.kind !== 'notes') {
        ctx.addIssue({
          code: 'custom',
          message: `rating ${artifact.id} rates ${kind.of}, which is not a notes artifact of step ${step.id}`,
          path: ['artifacts'],
        });
      }
    }
    if (step.roles === undefined) {
      for (const artifact of step.artifacts) {
        if (artifact.hiddenFrom === undefined) continue;
        ctx.addIssue({
          code: 'custom',
          message: `${artifact.id} is hidden from the client, but the step declares no roles`,
          path: ['artifacts'],
        });
      }
    }
  })
  .meta({ id: 'StructureStep' });

/** Attribution of a Liberating Structures structure: our words, their idea, their page. */
export const attributionSchema = z
  .object({
    /** Who created the structure, e.g. "Henri Lipmanowicz and Keith McCandless". */
    authors: z.string().min(1).max(200),
    /** The canonical Liberating Structures page. */
    url: z.string().url().startsWith('https://'),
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
    attribution: attributionSchema,
    /** The invitation shown before the first step. */
    invitation: z.string().min(1).max(600),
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
    steps: z.array(structureStepSchema).min(1).max(24),
  })
  .superRefine((structure, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['steps'] });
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
          if (
            attachTo === artifact.id ||
            (target?.kind.kind !== 'notes' && target?.kind.kind !== 'links')
          ) {
            ctx.addIssue({
              code: 'custom',
              message: `artifact ${artifact.id} attaches to ${attachTo}, which is not another notes or links artifact of step ${step.id}`,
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
      }
    }
    structure.steps.forEach((step, index) => {
      const previous = structure.steps[index - 1];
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
      if (surface?.axesFrom !== undefined) {
        const votes = structure.steps
          .slice(0, index)
          .flatMap((earlier) => earlier.artifacts)
          .find((artifact) => artifact.id === surface.axesFrom);
        if (votes?.kind.kind !== 'votes') {
          issue(`axesFrom ${surface.axesFrom} must name a votes artifact of an earlier step`);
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
      if (surface?.component === 'axis-board' && surface.template !== undefined) {
        const expected = isAxisTemplate(surface.template)
          ? AXIS_TEMPLATES[surface.template]
          : undefined;
        const named = surface.artifacts ?? step.artifacts.map((artifact) => artifact.id);
        const matches = step.artifacts.some((artifact) => {
          const axes = named.includes(artifact.id) ? positionAxes(artifact.kind) : undefined;
          return axes !== undefined && expected !== undefined && sameAxes(axes, expected);
        });
        if (!matches) {
          issue(
            `axis-board in step ${step.id} needs a position artifact with the axes of ${surface.template}`,
          );
        }
      }
    });
  })
  .meta({ id: 'StructureDefinition' });

/** The axes a position artifact declares (undefined for every other kind). */
function positionAxes(kind: ArtifactKind): readonly string[] | undefined {
  return kind.kind === 'position' ? kind.axes : undefined;
}

/** Whether two axis lists name the same axes, in any order. */
function sameAxes(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && right.every((axis) => left.includes(axis));
}

export type GroupingRule = z.infer<typeof groupingRuleSchema>;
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
