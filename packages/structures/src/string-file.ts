/**
 * LS strings as files: the JSON a planner exports from the builder and imports back, and
 * the materialised form the engine runs (Phase 3, "save locally as JSON, import and export").
 *
 * Two documents and what they are for:
 *
 * - {@link toStringFile} / {@link readStringFile}: the **builder file**. It carries the
 *   validated string, a summary of every definition it was written against, and nothing
 *   else that has to match — so a file written today reads back to a deeply equal result,
 *   and a file whose structure has changed under it is caught rather than silently
 *   reinterpreted.
 * - {@link toExpandedString}: the **expanded form** from the Phase 2 spec
 *   (`expanded-string.schema.json`), with definitions inlined. A host runs this without
 *   looking anything up.
 *
 * Everything here is pure; the builder UI and the room both call it.
 */
import { deepFreeze, expandedLsStringSchema, lsStringSchema } from './string.js';
import type { LsString, StringStep } from './string.js';

/** The `format` written at the top of a string file. */
export const STRING_FILE_FORMAT = 'libcon.ls-string';

/** The version of that file format (additive changes bump the minor part). */
export const STRING_FILE_VERSION = '0.1';

/** One step of a structure, as a string file records it. */
export interface StructureStepSummary {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  /** The grouping rule: its kind and the numbers the engine's algorithm reads. */
  readonly grouping: {
    readonly kind: string;
    readonly min?: number;
    readonly max?: number;
    readonly size?: number;
    readonly count?: number;
    /** A fold grouping's source position artifact and the axis it folds on; a stations grouping's notes artifact. */
    readonly from?: string;
    readonly axis?: string;
    /** A stations grouping's round (1-based). */
    readonly round?: number;
    /** `groupsOf` left out of the groups: the round's spotlight (Wise Crowds). */
    readonly without?: 'spotlight';
  };
  /** Length of one round. */
  readonly durationMs: number;
  /** How many rounds the step runs (a rotation of pairs may run three). */
  readonly rounds: number;
  /** Which timer actions the step allows; absent means every action is allowed. */
  readonly timer?: {
    readonly pausable: boolean;
    readonly extendable: boolean;
    readonly skippable: boolean;
  };
  /** Who may see what this step writes; written explicitly by the summariser. */
  readonly visibility?: 'all' | 'group' | 'agents-excluded';
  /** The client rotation this step runs (Troika Consulting); absent for an ordinary step. */
  readonly roles?: { readonly round: number; readonly pick: 'rotate' | 'chosen' };
  /** The blind routing this step runs (25/10 Crowdsourcing); absent for an ordinary step. */
  readonly routing?: { readonly of: string; readonly round: number };
  /** A widening step the engine skips when the room is too small to split (written when true). */
  readonly skipWhenWhole?: true;
  /**
   * The purpose-built visual surface this step renders (Phase 7). Recorded only when the
   * definition declares one, so an older plan and a generic step stay byte-identical.
   */
  readonly surface?: {
    readonly component: string;
    readonly artifacts?: readonly string[];
    readonly template?: string;
    readonly highlight?: readonly string[];
    readonly axesFrom?: string;
    readonly drawingsFrom?: readonly string[];
    readonly weaveFrom?: string;
    readonly activeZone?: string;
  };
  /** What the step collects: id, kind, who owns a value, and how it carries. */
  readonly artifacts: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly scope: 'participant' | 'group';
    readonly carry: 'none' | 'own' | 'group';
    /** The definition's own label ("My 15%"), so a client need not render the raw id. */
    readonly label?: string;
    /** Held until a facilitator releases the artifact (Phase 7). */
    readonly held?: boolean;
    /** A notes artifact whose cards each hang on a card of this artifact (Ecocycle first steps). */
    readonly attachTo?: string;
    /** Only the facilitator may write this artifact (Folding Spectrogram statements). */
    readonly writer?: 'facilitator';
    /** Hidden from the step's client, and refused to them as a write (Troika Consulting). */
    readonly hiddenFrom?: 'client';
    /** A position artifact's axes, in declaration order. */
    readonly axes?: readonly string[];
    /** A links artifact: the notes artifact its cards join, and the relations a link may name. */
    readonly between?: string;
    readonly relations?: readonly string[];
    /** A notes artifact's card statuses, and who may mark them (`author` unless `group`). */
    readonly statuses?: readonly string[];
    readonly marker?: 'author' | 'group';
    /** Only the cards with one of these statuses carry into the step. */
    readonly carryStatus?: readonly string[];
    /** The cards with one of these statuses do not carry into the step. */
    readonly dropStatus?: readonly string[];
  }>;
}

/**
 * The definition summary a string file records for every structure it uses: what the engine
 * needs, and enough metadata for a reader to know which structure it was.
 */
export interface StructurePlan {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly attribution: { readonly authors: string; readonly url: string };
  /**
   * The screen shown between this structure and the next one (Phase 3). Optional: a structure
   * that declares none gets the engine's own default wording.
   */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  readonly steps: ReadonlyArray<StructureStepSummary>;
}

/** What a resolver (the library, or a design-mode draft) hands back for an id. */
export interface ResolvableStructure {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly invitation: string;
  readonly attribution: { readonly authors: string; readonly url: string };
  /** The screen between this structure and the next, when the definition declares one. */
  readonly summaryScreen?: {
    readonly title: string;
    readonly prompt: string;
  };
  readonly steps: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly prompt: string;
    readonly grouping: {
      readonly kind: string;
      readonly min?: number;
      readonly max?: number;
      readonly size?: number;
      readonly count?: number;
      readonly from?: string;
      readonly axis?: string;
      /** `groupsOf` left out of the groups: the round's spotlight (Wise Crowds). */
      readonly without?: 'spotlight';
    };
    readonly durationMs: number;
    readonly rounds: number;
    /** Which timer actions the step allows; absent means every action is allowed. */
    readonly timer?: {
      readonly pausable: boolean;
      readonly extendable: boolean;
      readonly skippable: boolean;
    };
    /** Who may see what this step writes; absent means `group`. */
    readonly visibility?: 'all' | 'group' | 'agents-excluded';
    /** The client rotation this step runs (Troika Consulting). */
    readonly roles?: { readonly round: number; readonly pick: 'rotate' | 'chosen' };
    /** The blind routing this step runs (25/10 Crowdsourcing). */
    readonly routing?: { readonly of: string; readonly round: number };
    /** A widening step, skipped when the room is too small to split. */
    readonly skipWhenWhole?: boolean;
    /** The purpose-built surface this step renders; absent means generic panels. */
    readonly surface?: {
      readonly component: string;
      readonly artifacts?: readonly string[];
      readonly template?: string;
      readonly highlight?: readonly string[];
      readonly axesFrom?: string;
      readonly drawingsFrom?: readonly string[];
      readonly weaveFrom?: string;
      readonly activeZone?: string;
    };
    readonly artifacts: ReadonlyArray<{
      readonly id: string;
      readonly kind: {
        readonly kind: string;
        readonly allocation?: number;
        readonly attachTo?: string;
        readonly axes?: readonly string[];
        readonly between?: string;
        readonly relations?: readonly string[];
        readonly statuses?: readonly string[];
        readonly marker?: 'author' | 'group';
      };
      readonly scope: 'participant' | 'group';
      readonly carry: 'none' | 'own' | 'group';
      readonly carryStatus?: readonly string[];
      readonly dropStatus?: readonly string[];
      readonly writer?: 'facilitator';
      /** Hidden from the step's client, and refused to them as a write (Troika Consulting). */
      readonly hiddenFrom?: 'client';
      /** The label a client shows beside the artifact, e.g. "My 15%". */
      readonly label?: string;
      /** Values stay private to their author until a facilitator releases them. */
      readonly held?: boolean;
    }>;
  }>;
}

/** Look a definition up by id. */
export type StructureResolver = (id: string) => ResolvableStructure | undefined;

/** A string file as written to disk (and to the browser's local storage). */
export interface StringFile {
  readonly format: typeof STRING_FILE_FORMAT;
  readonly version: string;
  /** The string itself. */
  readonly string: LsString;
  /** One plan per distinct structure the string uses, in first-use order. */
  readonly structures: readonly StructurePlan[];
}

/** Reduce a full definition to the plan a string file records (drops text a plan never needs). */
export function summarizeStructure(structure: ResolvableStructure): StructurePlan {
  return {
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    invitation: structure.invitation,
    attribution: { authors: structure.attribution.authors, url: structure.attribution.url },
    ...(structure.summaryScreen
      ? {
          summaryScreen: {
            title: structure.summaryScreen.title,
            prompt: structure.summaryScreen.prompt,
          },
        }
      : {}),
    steps: structure.steps.map((step) => ({
      id: step.id,
      title: step.title,
      prompt: step.prompt,
      grouping: groupingOf(step.grouping),
      durationMs: step.durationMs,
      rounds: step.rounds ?? 1,
      // Written only when declared: the client rotation a step runs (Troika Consulting).
      ...(step.roles ? { roles: { round: step.roles.round, pick: step.roles.pick } } : {}),
      ...(step.routing ? { routing: { of: step.routing.of, round: step.routing.round } } : {}),
      ...(step.skipWhenWhole === true ? { skipWhenWhole: true as const } : {}),
      timer: {
        pausable: step.timer?.pausable ?? true,
        extendable: step.timer?.extendable ?? true,
        skippable: step.timer?.skippable ?? true,
      },
      // Always written, so a plan is explicit about what its reader may assume: a step that
      // declares nothing is group-scoped, never "whatever the reader defaults to".
      visibility: step.visibility ?? 'group',
      // Written only when declared: a step with no surface renders the generic panels, and a
      // plan that carries no surface stays identical to one written before Phase 7.
      ...(step.surface
        ? {
            surface: {
              component: step.surface.component,
              ...(step.surface.artifacts ? { artifacts: [...step.surface.artifacts] } : {}),
              ...(step.surface.template ? { template: step.surface.template } : {}),
              ...(step.surface.highlight ? { highlight: [...step.surface.highlight] } : {}),
              ...(step.surface.axesFrom ? { axesFrom: step.surface.axesFrom } : {}),
              ...(step.surface.drawingsFrom
                ? { drawingsFrom: [...step.surface.drawingsFrom] }
                : {}),
              ...(step.surface.weaveFrom ? { weaveFrom: step.surface.weaveFrom } : {}),
              ...(step.surface.activeZone ? { activeZone: step.surface.activeZone } : {}),
            },
          }
        : {}),
      artifacts: step.artifacts.map((artifact) => ({
        id: artifact.id,
        kind: artifact.kind.kind,
        scope: artifact.scope,
        carry: artifact.carry,
        ...(artifact.label !== undefined ? { label: artifact.label } : {}),
        ...(artifact.held === true ? { held: true } : {}),
        ...(artifact.writer !== undefined ? { writer: artifact.writer } : {}),
        ...(artifact.hiddenFrom !== undefined ? { hiddenFrom: artifact.hiddenFrom } : {}),
        ...(artifact.carryStatus !== undefined ? { carryStatus: [...artifact.carryStatus] } : {}),
        ...(artifact.dropStatus !== undefined ? { dropStatus: [...artifact.dropStatus] } : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.statuses !== undefined
          ? { statuses: [...artifact.kind.statuses] }
          : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.marker !== undefined
          ? { marker: artifact.kind.marker }
          : {}),
        ...(artifact.kind.kind === 'votes' ? { jar: artifact.kind.allocation } : {}),
        ...(artifact.kind.kind === 'notes' && artifact.kind.attachTo !== undefined
          ? { attachTo: artifact.kind.attachTo }
          : {}),
        ...(artifact.kind.axes !== undefined ? { axes: [...artifact.kind.axes] } : {}),
        ...(artifact.kind.between !== undefined ? { between: artifact.kind.between } : {}),
        ...(artifact.kind.relations !== undefined
          ? { relations: [...artifact.kind.relations] }
          : {}),
      })),
    })),
  };
}

/** The numbers of a grouping rule, without the rule's own descriptive fields. */
function groupingOf(rule: {
  readonly kind: string;
  readonly min?: number;
  readonly max?: number;
  readonly size?: number;
  readonly count?: number;
  readonly from?: string;
  readonly axis?: string;
  readonly round?: number;
  readonly without?: 'spotlight';
}): StructureStepSummary['grouping'] {
  // Only the numbers the rule kind means; `exact` and `merge` use `size`, `groupsOf` `min`/`max`,
  // `fold` its `from` position artifact, the `axis` it folds on and its `size`, and `stations`
  // its `from` notes artifact and `round`.
  return {
    kind: rule.kind,
    ...(rule.min !== undefined ? { min: rule.min } : {}),
    ...(rule.max !== undefined ? { max: rule.max } : {}),
    ...(rule.size !== undefined ? { size: rule.size } : {}),
    ...(rule.count !== undefined ? { count: rule.count } : {}),
    ...(rule.from !== undefined ? { from: rule.from } : {}),
    ...(rule.axis !== undefined ? { axis: rule.axis } : {}),
    ...(rule.round !== undefined ? { round: rule.round } : {}),
    ...(rule.without !== undefined ? { without: rule.without } : {}),
  };
}

/** The plans an LS string needs, in first-use order; throws with the id when one is missing. */
export function plansFor(string: LsString, resolve: StructureResolver): StructurePlan[] {
  const seen = new Map<string, StructurePlan>();
  for (const step of string.steps) {
    if (seen.has(step.structureId)) continue;
    const structure = resolve(step.structureId);
    if (!structure) throw new Error(`unknown structure ${step.structureId}`);
    seen.set(step.structureId, summarizeStructure(structure));
  }
  return [...seen.values()];
}

/** Build the export document for a string. Validates both halves before returning them. */
export function toStringFile(string: LsString, resolve: StructureResolver): StringFile {
  const validated = lsStringSchema.parse(string) as LsString;
  return deepFreeze({
    format: STRING_FILE_FORMAT,
    version: STRING_FILE_VERSION,
    string: validated,
    structures: plansFor(validated, resolve),
  });
}

/** The result of reading a string file: either the string and its plans, or why not. */
export type StringFileResult =
  { readonly ok: true; readonly file: StringFile } | { readonly ok: false; readonly error: string };

/** Read the plan array of a file, rejecting duplicates and missing ids. */
function readPlans(
  input: unknown,
): { readonly plans: StructurePlan[] } | { readonly error: string } {
  if (!Array.isArray(input)) return { error: 'That string file lists no structures.' };
  const plans: StructurePlan[] = [];
  const ids = new Set<string>();
  for (const entry of input) {
    if (typeof entry !== 'object' || entry === null) {
      return { error: 'A structure in that file is not an object.' };
    }
    const record = entry as Record<string, unknown>;
    const id = record['id'];
    if (typeof id !== 'string' || id === '') {
      return { error: 'A structure in that file has no id.' };
    }
    if (ids.has(id)) return { error: `That file lists ${id} twice.` };
    ids.add(id);
    const steps = record['steps'];
    if (!Array.isArray(steps)) return { error: `The structure ${id} has no steps.` };
    const normalized = steps.map((step, index) => {
      const value = step as Record<string, unknown>;
      const grouping = (value['grouping'] ?? {}) as Record<string, unknown>;
      const artifacts = Array.isArray(value['artifacts']) ? value['artifacts'] : [];
      const number = (key: string): number | undefined => {
        const raw = grouping[key];
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
      };
      const routingRecord = value['routing'];
      const routing =
        typeof routingRecord === 'object' && routingRecord !== null
          ? {
              of: String((routingRecord as Record<string, unknown>)['of'] ?? ''),
              round: Number((routingRecord as Record<string, unknown>)['round'] ?? 1),
            }
          : undefined;
      const visibility: 'all' | 'group' | 'agents-excluded' =
        value['visibility'] === 'all'
          ? 'all'
          : value['visibility'] === 'agents-excluded'
            ? 'agents-excluded'
            : 'group';
      // A surface is recorded only when the writer declared one; a missing component means no
      // surface, so the reader falls back to the generic panels rather than drawing a blank.
      const rawSurface = value['surface'];
      const surfaceRecord =
        typeof rawSurface === 'object' && rawSurface !== null
          ? (rawSurface as Record<string, unknown>)
          : undefined;
      const component = surfaceRecord?.['component'];
      const template = surfaceRecord?.['template'];
      const surface: StructureStepSummary['surface'] =
        typeof component === 'string' && component !== ''
          ? {
              component,
              ...(Array.isArray(surfaceRecord?.['artifacts'])
                ? {
                    artifacts: (surfaceRecord['artifacts'] as unknown[]).filter(
                      (entry): entry is string => typeof entry === 'string',
                    ),
                  }
                : {}),
              ...(typeof template === 'string' && template !== '' ? { template } : {}),
              ...(typeof surfaceRecord?.['axesFrom'] === 'string'
                ? { axesFrom: surfaceRecord['axesFrom'] }
                : {}),
              ...(Array.isArray(surfaceRecord?.['drawingsFrom'])
                ? {
                    drawingsFrom: (surfaceRecord['drawingsFrom'] as unknown[]).filter(
                      (entry): entry is string => typeof entry === 'string',
                    ),
                  }
                : {}),
              ...(typeof surfaceRecord?.['weaveFrom'] === 'string'
                ? { weaveFrom: surfaceRecord['weaveFrom'] }
                : {}),
              ...(Array.isArray(surfaceRecord?.['highlight'])
                ? {
                    highlight: (surfaceRecord['highlight'] as unknown[]).filter(
                      (entry): entry is string => typeof entry === 'string',
                    ),
                  }
                : {}),
              ...(typeof surfaceRecord?.['activeZone'] === 'string'
                ? { activeZone: surfaceRecord['activeZone'] }
                : {}),
            }
          : undefined;
      return {
        id: String(value['id'] ?? `${id}-${index}`),
        title: String(value['title'] ?? ''),
        prompt: String(value['prompt'] ?? ''),
        grouping: {
          kind: String(grouping['kind'] ?? ''),
          min: number('min'),
          max: number('max'),
          size: number('size'),
          count: number('count'),
          ...(typeof grouping['from'] === 'string' ? { from: grouping['from'] } : {}),
          ...(typeof grouping['axis'] === 'string' ? { axis: grouping['axis'] } : {}),
          ...(number('round') !== undefined ? { round: number('round') } : {}),
          ...(grouping['without'] === 'spotlight' ? { without: 'spotlight' as const } : {}),
        },
        durationMs: Number(value['durationMs'] ?? 0),
        rounds: Number(value['rounds'] ?? 1),
        // A step that records no timer policy allows every action, which is what the writer
        // means when it omits the field.
        timer: readTimer(value['timer']),
        visibility,
        ...(routing !== undefined ? { routing } : {}),
        ...(value['skipWhenWhole'] === true ? { skipWhenWhole: true as const } : {}),
        ...(surface !== undefined ? { surface } : {}),
        artifacts: artifacts.map((artifact) => {
          const item = artifact as Record<string, unknown>;
          const carry: 'none' | 'own' | 'group' =
            item['carry'] === 'none' ? 'none' : item['carry'] === 'group' ? 'group' : 'own';
          const label = item['label'];
          return {
            id: String(item['id'] ?? ''),
            kind: String(item['kind'] ?? ''),
            scope: item['scope'] === 'group' ? ('group' as const) : ('participant' as const),
            carry,
            ...(typeof label === 'string' && label !== '' ? { label } : {}),
            ...(item['held'] === true ? { held: true } : {}),
            ...(typeof item['jar'] === 'number' ? { jar: item['jar'] } : {}),
            ...(typeof item['attachTo'] === 'string' && item['attachTo'] !== ''
              ? { attachTo: item['attachTo'] }
              : {}),
            ...(typeof item['between'] === 'string' ? { between: item['between'] } : {}),
            ...(Array.isArray(item['relations'])
              ? {
                  relations: (item['relations'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(Array.isArray(item['statuses'])
              ? {
                  statuses: (item['statuses'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(item['marker'] === 'author' ? { marker: 'author' as const } : {}),
            ...(item['marker'] === 'group' ? { marker: 'group' as const } : {}),
            ...(Array.isArray(item['carryStatus'])
              ? {
                  carryStatus: (item['carryStatus'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(Array.isArray(item['dropStatus'])
              ? {
                  dropStatus: (item['dropStatus'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
            ...(item['writer'] === 'facilitator' ? { writer: 'facilitator' as const } : {}),
            ...(Array.isArray(item['axes'])
              ? {
                  axes: (item['axes'] as unknown[]).filter(
                    (a): a is string => typeof a === 'string',
                  ),
                }
              : {}),
          };
        }),
      };
    });
    const attribution = (record['attribution'] ?? {}) as Record<string, unknown>;
    const screen = record['summaryScreen'];
    plans.push({
      id,
      title: String(record['title'] ?? id),
      summary: String(record['summary'] ?? ''),
      invitation: String(record['invitation'] ?? ''),
      attribution: {
        authors: String(attribution['authors'] ?? ''),
        url: String(attribution['url'] ?? ''),
      },
      // A structure file records the screen only when the definition declared one; absent, the
      // engine's own default wording is used.
      ...(typeof screen === 'object' && screen !== null
        ? {
            summaryScreen: {
              title: String((screen as Record<string, unknown>)['title'] ?? ''),
              prompt: String((screen as Record<string, unknown>)['prompt'] ?? ''),
            },
          }
        : {}),
      steps: normalized,
    });
  }
  return { plans };
}

/**
 * The timer policy a step file records. A missing policy means every action is allowed — which
 * is what the writer means when it omits the field — and an explicitly `false` flag is kept.
 */
function readTimer(raw: unknown): NonNullable<StructureStepSummary['timer']> {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    pausable: value['pausable'] !== false,
    extendable: value['extendable'] !== false,
    skippable: value['skippable'] !== false,
  };
}

/**
 * Read a string file from text (a file the planner picked, or a clipboard paste).
 *
 * The check is structural first and then semantic: the document must be a string file of
 * this format, the string must match the string schema, and every structure the string names
 * must have exactly one plan in the file. Unknown extra keys are ignored, so a newer minor
 * version of the file still imports.
 */
export function readStringFile(text: string): StringFileResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not JSON.' };
  }
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'That file is empty.' };
  const record = raw as Record<string, unknown>;
  if (record['format'] !== STRING_FILE_FORMAT) {
    return { ok: false, error: 'That file is not an LS string.' };
  }
  const version = record['version'];
  if (typeof version !== 'string' || !/^0\.\d+$/.test(version)) {
    return { ok: false, error: `Unsupported string file version ${String(version)}.` };
  }
  const parsed = lsStringSchema.safeParse(record['string']);
  if (!parsed.success) {
    return {
      ok: false,
      error: `That string does not validate: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }
  const string = parsed.data as LsString;
  const read = readPlans(record['structures']);
  if ('error' in read) return { ok: false, error: read.error };
  const ids = new Set(read.plans.map((plan) => plan.id));
  const missing = string.steps.map((step) => step.structureId).find((id) => !ids.has(id));
  if (missing !== undefined)
    return { ok: false, error: `That file is missing the structure ${missing}.` };
  return {
    ok: true,
    file: deepFreeze({
      format: STRING_FILE_FORMAT,
      version,
      string,
      structures: read.plans,
    }),
  };
}

/**
 * The expanded form the Phase 2 spec describes: the string plus definitions inlined. This is
 * what a host runs, and what a third party needs to replay a string without our library.
 */
export function toExpandedString(
  string: LsString,
  resolve: StructureResolver,
): ReturnType<typeof expandedLsStringSchema.parse> {
  return expandedLsStringSchema.parse({
    string,
    structures: string.steps.map((step) => {
      const structure = resolve(step.structureId);
      if (!structure) throw new Error(`unknown structure ${step.structureId}`);
      return structure;
    }),
  });
}

/** One entry of an instantiated string: the string entry and the plan it runs. */
export interface InstantiatedEntry {
  readonly index: number;
  readonly step: StringStep;
  readonly plan: StructurePlan;
}

/**
 * Pair every entry of a string with its plan. Returns the entries in order; throws when a
 * plan is missing, which cannot happen for a string read by {@link readStringFile}.
 */
export function instantiateString(
  string: LsString,
  plans: readonly StructurePlan[],
): InstantiatedEntry[] {
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  return string.steps.map((step, index) => {
    const plan = byId.get(step.structureId);
    if (!plan) throw new Error(`no plan for ${step.structureId}`);
    return { index, step, plan };
  });
}

/** A problem with one carry-over mapping. */
export interface CarryOverIssue {
  /** The entry the mapping sits on (the receiving structure). */
  readonly index: number;
  readonly message: string;
}

/**
 * Check every carry-over mapping of a string against its plans: the earlier structure must
 * collect the artifact, the later one must collect it too, and a commitment can only travel
 * as a person's own (not as a group's). This is what the builder shows beside the mapping
 * controls.
 */
export function checkCarryOvers(
  string: LsString,
  plans: readonly StructurePlan[],
): CarryOverIssue[] {
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  const kinds = new Map<string, Map<string, string>>();
  for (const [id, plan] of byId) {
    const artifacts = new Map<string, string>();
    for (const step of plan.steps) {
      for (const artifact of step.artifacts) artifacts.set(artifact.id, artifact.kind);
    }
    kinds.set(id, artifacts);
  }
  const issues: CarryOverIssue[] = [];
  for (const [index, entry] of string.steps.entries()) {
    const previous = index > 0 ? string.steps[index - 1] : undefined;
    for (const carry of entry.carryOver) {
      const before = previous ? kinds.get(previous.structureId) : undefined;
      const after = kinds.get(entry.structureId);
      if (previous && !before?.has(carry.fromArtifact)) {
        issues.push({
          index,
          message: `${previous.structureId} collects no ${carry.fromArtifact}`,
        });
      }
      if (!after?.has(carry.toArtifact)) {
        issues.push({ index, message: `${entry.structureId} collects no ${carry.toArtifact}` });
      }
      if (carry.scope === 'group' && after?.get(carry.toArtifact) === 'commitment') {
        issues.push({ index, message: 'a commitment belongs to a person, not to a group' });
      }
    }
  }
  return issues;
}
