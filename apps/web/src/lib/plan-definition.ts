/**
 * Rebuild a custom structure definition from a resolved plan (ADR 0040 §1, §3). A proposal
 * carries plans, not inline definitions; accepting one turns the plan back into the inline
 * definition the builder edits, keeping the custom structure usable after acceptance.
 */
import { TEAM_CONDITIONS, type TeamCondition } from '@libcon/protocol';
import {
  isCustomStructureId,
  structureDefinitionSchema,
  type StructureInput,
} from '@libcon/structures';

/** The parts of a plan step the reconstruction reads (a resolved engine plan satisfies it). */
export interface PlanStepLike {
  readonly id?: string;
  readonly title?: string;
  readonly prompt?: string;
  readonly assemblyPrompt?: string;
  readonly facilitatorNote?: string;
  readonly say?: string;
  readonly grouping?: {
    readonly kind?: string;
    readonly min?: number;
    readonly max?: number;
    readonly size?: number;
    readonly count?: number;
    readonly from?: string;
    readonly axis?: string;
    readonly round?: number;
    readonly without?: string;
  };
  readonly durationMs: number;
  readonly rounds?: number;
  readonly timer?: {
    readonly pausable?: boolean;
    readonly extendable?: boolean;
    readonly skippable?: boolean;
  };
  readonly tempo?: unknown;
  readonly visibility?: string;
  readonly roles?: {
    readonly round?: number;
    readonly pick?: string;
    readonly seats?: number;
    readonly sameAs?: string;
    readonly from?: {
      readonly artifact?: string;
      readonly column?: string;
      readonly fallback?: { readonly artifact?: string; readonly column?: string };
    };
  };
  readonly routing?: {
    readonly of?: string;
    readonly round?: number;
    readonly action?: string;
    readonly deal?: string;
  };
  readonly skipWhenWhole?: boolean;
  readonly skipWhenSettled?: string;
  readonly speakingOrder?: {
    readonly noPass?: boolean;
    readonly seconds?: number;
  };
  readonly surface?: {
    readonly component?: string;
    readonly artifacts?: readonly string[];
    readonly board?: string;
    readonly pages?: true;
    readonly direction?: string;
    readonly highlight?: readonly string[];
    readonly drawingsFrom?: readonly string[];
    readonly weaveFrom?: string;
    readonly activeZone?: string;
    readonly readOnly?: boolean;
  };
  readonly artifacts?: readonly PlanArtifactLike[];
}

interface PlanArtifactLike {
  readonly id?: string;
  readonly kind?: string;
  readonly label?: string;
  readonly scope?: string;
  readonly carry?: string;
  readonly held?: boolean;
  readonly reveal?: string;
  readonly jar?: number;
  readonly step?: number;
  readonly maxPerEntry?: number;
  readonly perSlot?: boolean;
  readonly othersOnly?: true;
  readonly of?: string;
  readonly ofZone?: string;
  readonly scale?: string;
  readonly criteria?: readonly {
    readonly id?: string;
    readonly label?: string;
    readonly low?: string;
    readonly high?: string;
  }[];
  readonly questions?: readonly { readonly id?: string; readonly label?: string }[];
  readonly total?: string;
  readonly anonymous?: true;
  readonly options?: readonly { readonly id?: string; readonly label?: string }[];
  readonly consent?: true;
  readonly prefix?: string;
  readonly slots?: readonly {
    readonly id?: string;
    readonly label?: string;
    readonly prefix?: string;
  }[];
  readonly sentence?: string;
  readonly attachTo?: string;
  readonly depth?: number;
  readonly due?: boolean;
  readonly joinable?: boolean;
  readonly writer?: string;
  readonly hiddenFrom?: string;
  readonly readOnly?: boolean;
  readonly versioned?: boolean;
  readonly axes?: readonly string[];
  readonly between?: string;
  readonly relations?: readonly string[];
  readonly wholes?: string;
  readonly sources?: string;
  readonly statuses?: readonly string[];
  readonly marker?: string;
  readonly zones?: readonly {
    readonly id?: string;
    readonly label?: string;
    readonly prompt?: string;
    readonly capacity?: number;
  }[];
  readonly carryStatus?: readonly string[];
  readonly dropStatus?: readonly string[];
  readonly multiple?: boolean;
  readonly grid?: {
    readonly rows?: {
      readonly kind?: string;
      readonly of?: string;
      readonly labels?: readonly { readonly id?: string; readonly label?: string }[];
    };
    readonly columns?: readonly {
      readonly id?: string;
      readonly label?: string;
      readonly prompt?: string;
      readonly cell?: string;
    }[];
    readonly scale?: { readonly min?: number; readonly max?: number };
    readonly write?: string;
  };
}

export interface PlanStructureLike {
  readonly id?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly promise?: string;
  readonly tips?: readonly string[];
  readonly tends?: readonly string[];
  readonly invitation?: string;
  readonly attribution?: {
    readonly authors?: string;
    readonly url?: string;
    readonly note?: string;
  };
  readonly summaryScreen?: { readonly title?: string; readonly prompt?: string };
  readonly boards?: readonly {
    readonly id?: string;
    readonly title?: string;
    readonly svg?: string;
    readonly axes?: readonly {
      readonly id?: string;
      readonly label?: string;
      readonly low?: string;
      readonly high?: string;
    }[];
    readonly slots?: readonly unknown[];
  }[];
  readonly steps: readonly PlanStepLike[];
}

function artifactKindFromPlan(artifact: PlanArtifactLike): Record<string, unknown> {
  switch (artifact.kind) {
    case 'notes':
      return {
        kind: 'notes',
        ...(artifact.attachTo !== undefined ? { attachTo: artifact.attachTo } : {}),
        ...(artifact.depth !== undefined ? { depth: artifact.depth } : {}),
        ...(artifact.statuses !== undefined ? { statuses: [...artifact.statuses] } : {}),
        ...(artifact.marker === 'author' || artifact.marker === 'group'
          ? { marker: artifact.marker }
          : {}),
        ...(artifact.zones !== undefined
          ? {
              zones: artifact.zones.flatMap((zone) =>
                zone.id !== undefined && zone.label !== undefined
                  ? [
                      {
                        id: zone.id,
                        label: zone.label,
                        ...(zone.prompt !== undefined ? { prompt: zone.prompt } : {}),
                        ...(zone.capacity !== undefined ? { capacity: zone.capacity } : {}),
                      },
                    ]
                  : [],
              ),
            }
          : {}),
        ...(artifact.prefix !== undefined ? { prefix: artifact.prefix } : {}),
        ...(artifact.versioned === true ? { versioned: true } : {}),
        ...(artifact.sources === 'optional' || artifact.sources === 'required'
          ? { sources: artifact.sources }
          : {}),
        ...(artifact.slots !== undefined
          ? {
              slots: artifact.slots.flatMap((slot) =>
                slot.id !== undefined && slot.label !== undefined
                  ? [
                      {
                        id: slot.id,
                        label: slot.label,
                        ...(slot.prefix !== undefined ? { prefix: slot.prefix } : {}),
                      },
                    ]
                  : [],
              ),
            }
          : {}),
        ...(artifact.sentence !== undefined ? { sentence: artifact.sentence } : {}),
      };
    case 'list':
      return { kind: 'list' };
    case 'votes':
      return {
        kind: 'votes',
        ...(artifact.jar !== undefined ? { allocation: artifact.jar } : {}),
        ...(artifact.step !== undefined ? { step: artifact.step } : {}),
        ...(artifact.maxPerEntry !== undefined ? { maxPerEntry: artifact.maxPerEntry } : {}),
        ...(artifact.perSlot === true ? { perSlot: true } : {}),
        ...(artifact.othersOnly === true ? { othersOnly: true } : {}),
        ...(artifact.of !== undefined ? { of: artifact.of } : {}),
        ...(artifact.ofZone !== undefined ? { ofZone: artifact.ofZone } : {}),
      };
    case 'choice':
      return {
        kind: 'choice',
        of: artifact.of ?? '',
        options: (artifact.options ?? []).flatMap((option) =>
          option.id !== undefined && option.label !== undefined
            ? [{ id: option.id, label: option.label }]
            : [],
        ),
        ...(artifact.consent === true ? { consent: true } : {}),
      };
    case 'placement':
      return {
        kind: 'placement',
        of: artifact.of ?? '',
        axes: artifact.axes ?? [],
      };
    case 'commitment':
      return {
        kind: 'commitment',
        ...(artifact.due === true ? { due: true } : {}),
        ...(artifact.joinable === true ? { joinable: true } : {}),
      };
    case 'position':
      return { kind: 'position', axes: artifact.axes ?? [] };
    case 'links':
      return {
        kind: 'links',
        between: artifact.between ?? '',
        relations: artifact.relations ?? [],
        ...(artifact.wholes !== undefined ? { wholes: artifact.wholes } : {}),
      };
    case 'drawing':
      return { kind: 'drawing' };
    case 'rating':
      return { kind: 'rating', of: artifact.of ?? '' };
    case 'score': {
      const criteria = (artifact.criteria ?? []).flatMap((criterion) =>
        criterion.id !== undefined && criterion.label !== undefined
          ? [
              {
                id: criterion.id,
                label: criterion.label,
                ...(criterion.low !== undefined ? { low: criterion.low } : {}),
                ...(criterion.high !== undefined ? { high: criterion.high } : {}),
              },
            ]
          : [],
      );
      const questions = (artifact.questions ?? []).flatMap((question) =>
        question.id !== undefined && question.label !== undefined
          ? [{ id: question.id, label: question.label }]
          : [],
      );
      return {
        kind: 'score',
        ...(artifact.of !== undefined ? { of: artifact.of } : {}),
        ...(criteria.length > 0 ? { criteria } : {}),
        ...(questions.length > 0 ? { questions } : {}),
        scale: artifact.scale ?? '',
        ...(artifact.total === 'sum' || artifact.total === 'difference'
          ? { total: artifact.total }
          : {}),
        ...(artifact.anonymous === true ? { anonymous: true } : {}),
      };
    }
    case 'grid': {
      const grid = artifact.grid;
      if (grid === undefined) return { kind: 'none' };
      const rows =
        grid.rows?.kind === 'labels'
          ? {
              kind: 'labels' as const,
              labels: (grid.rows.labels ?? []).flatMap((label) =>
                label.id !== undefined && label.label !== undefined
                  ? [{ id: label.id, label: label.label }]
                  : [],
              ),
            }
          : grid.rows?.kind === 'notes'
            ? { kind: 'notes' as const, of: grid.rows.of ?? '' }
            : { kind: 'people' as const };
      return {
        kind: 'grid',
        rows,
        columns: (grid.columns ?? []).flatMap((column) =>
          column.id !== undefined && column.label !== undefined
            ? [
                {
                  id: column.id,
                  label: column.label,
                  cell:
                    column.cell === 'text'
                      ? 'text'
                      : column.cell === 'score'
                        ? 'score'
                        : column.cell === 'person'
                          ? 'person'
                          : 'tick',
                  ...(column.prompt !== undefined ? { prompt: column.prompt } : {}),
                },
              ]
            : [],
        ),
        ...(grid.scale?.min !== undefined && grid.scale.max !== undefined
          ? { scale: { min: grid.scale.min, max: grid.scale.max } }
          : {}),
        write:
          grid.write === 'any' ? 'any' : grid.write === 'others-rows' ? 'others-rows' : 'own-row',
      };
    }
    default:
      return { kind: 'none' };
  }
}

function boardFromPlan(board: {
  readonly id?: string;
  readonly title?: string;
  readonly svg?: string;
  readonly axes?: readonly {
    readonly id?: string;
    readonly label?: string;
    readonly low?: string;
    readonly high?: string;
  }[];
  readonly slots?: readonly unknown[];
}): Record<string, unknown> | undefined {
  if (board.id === undefined || board.title === undefined || board.svg === undefined) {
    return undefined;
  }
  const axes = board.axes?.flatMap((axis) =>
    axis.id !== undefined &&
    axis.label !== undefined &&
    axis.low !== undefined &&
    axis.high !== undefined
      ? [{ id: axis.id, label: axis.label, low: axis.low, high: axis.high }]
      : [],
  );
  const slots = board.slots?.flatMap((slot): Record<string, unknown>[] => {
    if (typeof slot !== 'object' || slot === null) return [];
    if (!('id' in slot) || typeof slot.id !== 'string') return [];
    if ('text' in slot && typeof slot.text === 'string') {
      return [{ id: slot.id, text: slot.text }];
    }
    if ('from' in slot && typeof slot.from === 'object' && slot.from !== null) {
      if ('artifact' in slot.from && 'rank' in slot.from) {
        if (typeof slot.from.artifact === 'string' && typeof slot.from.rank === 'number') {
          return [{ id: slot.id, from: { artifact: slot.from.artifact, rank: slot.from.rank } }];
        }
      }
    }
    return [];
  });
  return {
    id: board.id,
    title: board.title,
    svg: board.svg,
    ...(axes !== undefined && axes.length > 0 ? { axes } : {}),
    ...(slots !== undefined && slots.length > 0 ? { slots } : {}),
  };
}

/** Turn a resolved plan structure back into an inline custom definition, when it is one. */
export function structureDefinitionFromPlan(
  structure: PlanStructureLike,
): StructureInput | undefined {
  if (structure.id === undefined || !isCustomStructureId(structure.id)) return undefined;
  if (
    structure.title === undefined ||
    structure.summary === undefined ||
    structure.invitation === undefined
  ) {
    return undefined;
  }
  const steps = structure.steps.flatMap((step) => {
    if (step.id === undefined || step.title === undefined || step.prompt === undefined) return [];
    const grouping = {
      kind: step.grouping?.kind ?? 'solo',
      ...(step.grouping?.min !== undefined ? { min: step.grouping.min } : {}),
      ...(step.grouping?.max !== undefined ? { max: step.grouping.max } : {}),
      ...(step.grouping?.size !== undefined ? { size: step.grouping.size } : {}),
      ...(step.grouping?.count !== undefined ? { count: step.grouping.count } : {}),
      ...(step.grouping?.from !== undefined ? { from: step.grouping.from } : {}),
      ...(step.grouping?.axis !== undefined ? { axis: step.grouping.axis } : {}),
      ...(step.grouping?.round !== undefined ? { round: step.grouping.round } : {}),
      ...(step.grouping?.without === 'spotlight' ? { without: 'spotlight' as const } : {}),
    };
    const surface =
      step.surface?.component === undefined
        ? undefined
        : {
            component: step.surface.component,
            ...(step.surface.artifacts !== undefined
              ? { artifacts: [...step.surface.artifacts] }
              : {}),
            ...(step.surface.board !== undefined ? { board: step.surface.board } : {}),
            ...(step.surface.pages === true ? { pages: true as const } : {}),
            ...(step.surface.highlight !== undefined
              ? { highlight: [...step.surface.highlight] }
              : {}),
            ...(step.surface.drawingsFrom !== undefined
              ? { drawingsFrom: [...step.surface.drawingsFrom] }
              : {}),
            ...(step.surface.weaveFrom !== undefined ? { weaveFrom: step.surface.weaveFrom } : {}),
            ...(step.surface.activeZone !== undefined
              ? { activeZone: step.surface.activeZone }
              : {}),
            ...(step.surface.direction === 'down' ||
            step.surface.direction === 'up' ||
            step.surface.direction === 'left'
              ? { direction: step.surface.direction }
              : {}),
            ...(step.surface.readOnly === true ? { readOnly: true } : {}),
          };
    return [
      {
        id: step.id,
        title: step.title,
        prompt: step.prompt,
        ...(step.assemblyPrompt !== undefined ? { assemblyPrompt: step.assemblyPrompt } : {}),
        ...(step.facilitatorNote !== undefined ? { facilitatorNote: step.facilitatorNote } : {}),
        ...(step.say !== undefined ? { say: step.say } : {}),
        grouping,
        durationMs: step.durationMs,
        ...(step.rounds !== undefined ? { rounds: step.rounds } : {}),
        ...(step.timer !== undefined
          ? {
              timer: {
                pausable: step.timer.pausable ?? true,
                extendable: step.timer.extendable ?? true,
                skippable: step.timer.skippable ?? true,
              },
            }
          : {}),
        ...(step.tempo !== undefined ? { tempo: step.tempo } : {}),
        ...(step.visibility === 'all' ||
        step.visibility === 'group' ||
        step.visibility === 'agents-excluded'
          ? { visibility: step.visibility }
          : {}),
        ...(step.roles?.round !== undefined &&
        (step.roles.pick === 'rotate' ||
          step.roles.pick === 'chosen' ||
          step.roles.pick === 'open' ||
          step.roles.pick === 'derived')
          ? {
              roles: {
                round: step.roles.round,
                pick: step.roles.pick,
                ...(step.roles.seats !== undefined ? { seats: step.roles.seats } : {}),
                ...(typeof step.roles.sameAs === 'string' && step.roles.sameAs !== ''
                  ? { sameAs: step.roles.sameAs }
                  : {}),
                ...(step.roles.from?.artifact !== undefined && step.roles.from.column !== undefined
                  ? {
                      from: {
                        artifact: step.roles.from.artifact,
                        column: step.roles.from.column,
                        ...(step.roles.from.fallback?.artifact !== undefined &&
                        step.roles.from.fallback.column !== undefined
                          ? {
                              fallback: {
                                artifact: step.roles.from.fallback.artifact,
                                column: step.roles.from.fallback.column,
                              },
                            }
                          : {}),
                      },
                    }
                  : {}),
              },
            }
          : {}),
        ...(step.routing?.of !== undefined && step.routing.round !== undefined
          ? {
              routing: {
                of: step.routing.of,
                round: step.routing.round,
                ...(step.routing.action === 'rate' || step.routing.action === 'build'
                  ? { action: step.routing.action }
                  : {}),
                ...(step.routing.deal === 'rotate' || step.routing.deal === 'shuffle'
                  ? { deal: step.routing.deal }
                  : {}),
              },
            }
          : {}),
        ...(step.skipWhenWhole === true ? { skipWhenWhole: true } : {}),
        ...(step.skipWhenSettled !== undefined ? { skipWhenSettled: step.skipWhenSettled } : {}),
        ...(step.speakingOrder !== undefined
          ? {
              speakingOrder: {
                ...(step.speakingOrder.noPass !== undefined
                  ? { noPass: step.speakingOrder.noPass }
                  : {}),
                ...(step.speakingOrder.seconds !== undefined
                  ? { seconds: step.speakingOrder.seconds }
                  : {}),
              },
            }
          : {}),
        ...(surface !== undefined ? { surface } : {}),
        artifacts: (step.artifacts ?? []).flatMap((artifact) =>
          artifact.id === undefined
            ? []
            : [
                {
                  id: artifact.id,
                  kind: artifactKindFromPlan(artifact),
                  scope: artifact.scope === 'group' ? 'group' : 'participant',
                  carry: artifact.carry ?? 'own',
                  label: artifact.label ?? artifact.id,
                  ...(artifact.held !== undefined ? { held: artifact.held } : {}),
                  ...(artifact.reveal === 'release' ||
                  artifact.reveal === 'step-end' ||
                  artifact.reveal === 'gate' ||
                  artifact.reveal === 'never'
                    ? { reveal: artifact.reveal }
                    : {}),
                  ...(artifact.multiple === true ? { multiple: true } : {}),
                  ...(artifact.carryStatus !== undefined
                    ? { carryStatus: [...artifact.carryStatus] }
                    : {}),
                  ...(artifact.dropStatus !== undefined
                    ? { dropStatus: [...artifact.dropStatus] }
                    : {}),
                  ...(artifact.writer === 'facilitator'
                    ? { writer: 'facilitator' as const }
                    : artifact.writer === 'role'
                      ? { writer: 'role' as const }
                      : {}),
                  ...(artifact.hiddenFrom === 'client'
                    ? { hiddenFrom: 'client' as const }
                    : artifact.hiddenFrom === 'role'
                      ? { hiddenFrom: 'role' as const }
                      : {}),
                  ...(artifact.readOnly === true ? { readOnly: true } : {}),
                },
              ],
        ),
      },
    ];
  });
  if (steps.length === 0) return undefined;
  const boards = structure.boards?.flatMap((board) => {
    const rebuilt = boardFromPlan(board);
    return rebuilt === undefined ? [] : [rebuilt];
  });
  const summaryScreen =
    structure.summaryScreen?.title !== undefined && structure.summaryScreen.prompt !== undefined
      ? { title: structure.summaryScreen.title, prompt: structure.summaryScreen.prompt }
      : undefined;
  const parsed = structureDefinitionSchema.safeParse({
    id: structure.id,
    title: structure.title,
    summary: structure.summary,
    ...(structure.promise !== undefined ? { promise: structure.promise } : {}),
    ...(structure.tips !== undefined ? { tips: [...structure.tips] } : {}),
    ...(structure.tends !== undefined
      ? {
          tends: structure.tends.filter((condition): condition is TeamCondition =>
            (TEAM_CONDITIONS as readonly string[]).includes(condition),
          ),
        }
      : {}),
    invitation: structure.invitation,
    attribution: {
      authors: structure.attribution?.authors ?? structure.title,
      ...(structure.attribution?.url !== undefined ? { url: structure.attribution.url } : {}),
      ...(structure.attribution?.note !== undefined ? { note: structure.attribution.note } : {}),
    },
    ...(summaryScreen !== undefined ? { summaryScreen } : {}),
    ...(boards !== undefined && boards.length > 0 ? { boards } : {}),
    steps,
  });
  return parsed.success ? parsed.data : undefined;
}
