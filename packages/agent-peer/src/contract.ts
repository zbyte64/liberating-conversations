/**
 * The step contract: what the current step asks, as pure data for a surface with no room UI
 * (ADR 0037). It carries the ask, the re-entry lines, cost, visibility, tempo, the gate and one
 * input per artifact a person writes in the step. It names no presentation (no surface, layout
 * or board names): a surface decides how to show the ask.
 *
 * Derived from the view's already-computed visibility (so held values and agent exclusions are
 * never leaked) and the session state's current step plan (duration, declarations, options).
 * When a step declares an artifact kind the contract cannot express, `inputs` is empty and
 * `unsupported` says why. On an `agents-excluded` step the contract still states the ask, but
 * every `over` card list is empty (pointer-only).
 */
import {
  cadenceStatusOf,
  currentStep,
  isAssemblyMember,
  isGuestMember,
  statementReadOnly,
  type CadenceStatus,
  type ScoreCriterion,
  type ScoreQuestion,
  type ScoreScale,
  type ScoreTotal,
  type SessionState,
  type StepPlan,
} from '@libcon/engine';
import { GRID_TEXT_MAX } from '@libcon/structures';

import { stepPlaceText } from './step-place.js';
import type { FlowView, GateView } from './view/types.js';

/** One visible card a choice, vote or placement input is cast over. */
export interface ContractCard {
  readonly noteId: string;
  readonly text: string;
  readonly ownerName: string;
}

/** When an input's values open: immediately, or as the declaration seals them. */
export type ContractReveal = 'immediate' | 'release' | 'step-end' | 'gate' | 'never';

interface ContractInputBase {
  readonly artifactId: string;
  readonly label: string;
  readonly held: boolean;
  readonly reveal: ContractReveal;
}

/** One zone a card sits in, with the prompt and capacity the room declares. */
export interface ContractZone {
  readonly id: string;
  readonly label: string;
  readonly prompt?: string;
  readonly capacity?: number;
}

export interface ContractTextInput extends ContractInputBase {
  readonly kind: 'text';
  readonly prefix?: string;
  /** Maximum length of the text (characters). */
  readonly max: number;
  /** The slots a card names (who / what / why); `slotRequired` says a card must pick one. */
  readonly slots?: readonly { readonly id: string; readonly label: string }[];
  readonly slotRequired?: true;
  /** The sentence the slots fill, with `{slot}` placeholders (a statement's frame). */
  readonly sentence?: string;
  /** The zones a card sits in. */
  readonly zones?: readonly ContractZone[];
  /** Statuses a card may carry, and who may set them (`author`: the card's author; `group`: anyone). */
  readonly statuses?: readonly string[];
  readonly marker?: 'author' | 'group';
  /** The artifact a card hangs on; `attachRequired` says a card must hang on one. */
  readonly attachTo?: string;
  readonly attachRequired?: boolean;
  /** The cards of the `attachTo` artifact a card may hang on (pointer-only on agents-excluded steps). */
  readonly attachOver?: readonly ContractCard[];
  /** The `attachTo` card dealt to the viewer in a build round: the only card a build may hang on. */
  readonly routedToYou?: string;
  /** Whether a card must cite a source (`required`) or may (`optional`). */
  readonly sources?: 'optional' | 'required';
}

export interface ContractChooseInput extends ContractInputBase {
  readonly kind: 'choose';
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly over: readonly ContractCard[];
  /** True when the choice is per-card consent (agree / not-yet / object, ADR 0035 §7). */
  readonly consent?: true;
  /** The room's agreed lazy-consent rule, when this async/cohort consent step applies it (ADR 0049). */
  readonly lazyConsentRule?: { readonly text: string; readonly by?: string };
}

export interface ContractVoteInput extends ContractInputBase {
  readonly kind: 'vote';
  /** The points budget a voter may spend (in each slot when `perSlot`). */
  readonly budget: number;
  /** Points per chip when above 1: every `allocation` is a multiple of it. */
  readonly chip?: number;
  /** The budget applies to each slot of a slotted target separately. */
  readonly perSlot?: true;
  /** The most points one card may take. */
  readonly maxPerEntry?: number;
  readonly over: readonly ContractCard[];
  /** True when a voter may not spend points on their own cards. */
  readonly othersOnly?: true;
  /** Dots go only on cards in this zone (of the artifact `over` lists). */
  readonly ofZone?: string;
}

/** Links between the cards of one artifact (`between`), by the declared relations (ADR 0074). */
export interface ContractLinkInput extends ContractInputBase {
  readonly kind: 'link';
  readonly between: string;
  readonly relations: readonly string[];
  /** The `part-of` wholes artifact of `between`, when the step declares one. */
  readonly wholes?: string;
  readonly over: readonly ContractCard[];
}

export interface ContractPlaceInput extends ContractInputBase {
  readonly kind: 'place';
  readonly axes: readonly string[];
  /** Every axis value is a fraction of the axis, 0 (low) to 1 (high). */
  readonly range: { readonly min: 0; readonly max: 1 };
  readonly over: readonly ContractCard[];
  /**
   * Once the placements are open: each card's spread per axis (how many placed it, the lowest
   * and highest value), so a step that asks to read the spread can be done from the contract.
   */
  readonly spread?: readonly {
    readonly noteId: string;
    readonly axes: Readonly<
      Record<
        string,
        { readonly count: number; readonly min: number | null; readonly max: number | null }
      >
    >;
  }[];
}

/** Scoring cards on criteria, or answering a fixed-question survey (ADR 0042). */
export interface ContractScoreInput extends ContractInputBase {
  readonly kind: 'score';
  readonly form: 'cards' | 'questions';
  readonly scale: ScoreScale;
  readonly criteria: readonly ScoreCriterion[];
  readonly questions: readonly ScoreQuestion[];
  readonly total?: ScoreTotal;
  /** A survey whose reveal is aggregate-only, never per person. */
  readonly anonymous: boolean;
  readonly over: readonly ContractCard[];
}

/** One resolved row of a grid: a member's row, a fixed label, or a notes card. */
export interface ContractGridRow {
  readonly id: string;
  readonly label: string;
  /** Notes rows: the card's author. */
  readonly ownerName?: string;
}

export interface ContractGridInput extends ContractInputBase {
  readonly kind: 'grid';
  readonly write: 'own-row' | 'any' | 'others-rows';
  readonly rows: readonly ContractGridRow[];
  readonly columns: readonly {
    readonly id: string;
    readonly label: string;
    readonly prompt?: string;
    readonly cell: 'tick' | 'text' | 'score' | 'person';
  }[];
  readonly scale?: { readonly min: number; readonly max: number };
  /** Maximum length of a text cell (characters). */
  readonly maxText: number;
  /** The humans a person cell may pick (agents and guests excluded). */
  readonly people: readonly { readonly id: string; readonly label: string }[];
}

export type ContractInput =
  | ContractTextInput
  | ContractChooseInput
  | ContractVoteInput
  | ContractPlaceInput
  | ContractGridInput
  | ContractScoreInput
  | ContractLinkInput;

/** The current step's contract, as `libcon://contract` serves it. */
export interface StepContract {
  /** The room kind fixed at creation (ADR 0073 §1): `'agents'` for an agent assembly. */
  readonly assembly: 'agents' | null;
  readonly structureId: string;
  readonly structureName: string;
  readonly stepId: string;
  readonly stepTitle: string;
  /** The step how-to / question shown to people. */
  readonly prompt: string;
  /** 2–3 lines: where we are, what came before. */
  readonly reentry: readonly string[];
  /** How long the step takes and what it asks for, e.g. "about 4 minutes, one proposal". */
  readonly cost: string;
  readonly visibility: 'group' | 'all' | 'agents-excluded';
  readonly tempo: 'sync' | 'async';
  readonly gate: GateView | null;
  /** The string's cadence and current run, or null when it has no cadence (ADR 0048). */
  readonly cadence: CadenceStatus | null;
  /** One per artifact a person writes in this step. */
  readonly inputs: readonly ContractInput[];
  /** Set when the step cannot be expressed (`inputs` is empty then). */
  readonly unsupported?: string;
}

/** The engine's text ceiling for a note (characters). */
const NOTE_MAX_CHARS = 2000;

/**
 * The step the room came from: the one whose loop returned here, or else the nearest earlier
 * step that ran. A step the room passed over (a rework round nobody asked for) is never named.
 */
function stepBefore(
  state: SessionState,
  view: FlowView,
): { readonly title: string; readonly returned: boolean } | undefined {
  const entry = state.stringIndex;
  const steps =
    state.string.structures.find((structure) => structure.id === view.structureId)?.steps ?? [];
  const ran = (stepId: string): boolean =>
    (state.stepVisits ?? []).some(
      (visit) =>
        visit.stringIndex === entry &&
        visit.structureId === view.structureId &&
        visit.stepId === stepId,
    );
  const looped = steps.find(
    (step, index) =>
      index > view.stepIndex && step.reworkLoop?.back === view.stepId && ran(step.id),
  );
  if (looped !== undefined) return { title: looped.title, returned: true };
  const skipped = new Set(state.skipped.map((skip) => skip.stepIndex));
  for (let index = view.stepIndex - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step === undefined || (skipped.has(index) && !ran(step.id))) continue;
    return { title: step.title, returned: false };
  }
  return undefined;
}

/**
 * The steps the room went past because nothing was left open for them, in words. Without it a
 * member who planned to act in one of them sees the step numbers jump and no reason.
 */
function settledSkips(view: FlowView): string {
  const titles = view.skippedSteps
    .filter(
      (skip) => skip.settled === true && skip.onRequest !== true && skip.landedOn === view.stepId,
    )
    .map((skip) => `“${skip.title}”`);
  if (titles.length === 0) return '';
  const listed =
    titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}` : titles[0];
  return ` Skipped ${listed}: nothing was left open for ${titles.length > 1 ? 'them' : 'it'}.`;
}

/** Two or three lines: where we are, what came before. */
function reentryOf(state: SessionState, view: FlowView): string[] {
  const lines: string[] = [];
  if (view.stepTitle !== '') {
    lines.push(
      `Structure ${view.structureIndex + 1} of ${view.structureCount} (${view.structureTitle}), ` +
        `${stepPlaceText(view)}: ${view.stepTitle}.`,
    );
  } else {
    lines.push('No step is running yet.');
  }
  const before = stepBefore(state, view);
  if (before !== undefined) {
    lines.push(
      before.returned
        ? `Before this: ${before.title}, whose answers brought the room back here.`
        : `Before this: ${before.title}.${settledSkips(view)}`,
    );
  } else if (view.structureIndex > 0) {
    const previousEntry = state.string.steps[view.structureIndex - 1];
    const previousStructure = state.string.structures.find(
      (structure) => structure.id === previousEntry?.structureId,
    );
    lines.push(
      previousStructure !== undefined
        ? `Opens after ${previousStructure.title}.`
        : `Opens structure ${view.structureIndex + 1} of ${view.structureCount}.`,
    );
  } else {
    lines.push('This is the first step of the string.');
  }
  if (view.rounds > 1) {
    lines.push(`Round ${view.round} of ${view.rounds}.`);
  } else if (view.question !== '') {
    lines.push(`Invitation: ${view.question}`);
  }
  return lines.slice(0, 3);
}

/** What a vote lets one member spend, in words: how much, how it may be split, and on whose cards. */
function voteAsk(input: ContractVoteInput): string {
  // Points exist only where a chip is worth more than one: otherwise a member places dots.
  const unit = input.chip === undefined ? 'dot' : 'point';
  const amount = `${input.budget} ${unit}${input.budget === 1 ? '' : 's'}`;
  const split = [
    ...(input.chip !== undefined
      ? [`in chips of ${input.chip}, so each allocation is a multiple of ${input.chip}`]
      : []),
    input.maxPerEntry !== undefined
      ? `at most ${input.maxPerEntry} on one card`
      : input.chip === undefined
        ? 'at most one on a card'
        : 'as many as you like on one card',
    input.othersOnly === true ? 'on other members’ cards only' : 'your own cards count too',
  ];
  return `up to ${amount} ${input.perSlot === true ? 'in each slot' : 'in all'} for “${input.label}” (${split.join('; ')})`;
}

/** One readable phrase for an input in the cost line. */
function askOf(input: ContractInput): string {
  const label = `“${input.label}”`;
  switch (input.kind) {
    case 'text':
      return input.slots !== undefined
        ? `a card for each of ${input.slots.map((slot) => slot.label).join(', ')} in ${label}`
        : `something to write for ${label}`;
    case 'choose':
      return `one choice per card for ${label}`;
    case 'vote':
      return voteAsk(input);
    case 'place':
      return `one placement per card for ${label}, each axis a fraction from 0 to 1`;
    case 'grid':
      return `one grid of cells for ${label}`;
    case 'link':
      return `links between cards for ${label}`;
    case 'score':
      return input.form === 'questions'
        ? `one answer per question for ${label}`
        : `one score per criterion per card for ${label}`;
  }
}

/** The cost line: approximate minutes and what the step asks for. */
function costOf(step: StepPlan, inputs: readonly ContractInput[]): string {
  const minutes = Math.max(1, Math.round(step.durationMs / 60_000));
  const duration = `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const asks = inputs.map(askOf);
  return asks.length === 0 ? duration : `${duration}, ${asks.join('; ')}`;
}

/** Visible cards of one artifact (or of every note artifact when `artifactId` is omitted). */
function cardsOf(
  view: FlowView,
  artifactId: string | undefined,
  excludeArtifactId?: string,
  keep: (artifact: FlowView['artifacts'][number]) => boolean = () => true,
): ContractCard[] {
  const seen = new Set<string>();
  const cards: ContractCard[] = [];
  for (const artifact of view.artifacts) {
    if (artifact.noteId === undefined || !keep(artifact)) continue;
    if (artifactId !== undefined) {
      if (artifact.artifactId !== artifactId) continue;
    } else if (artifact.artifactId === excludeArtifactId) {
      continue;
    }
    if (seen.has(artifact.noteId)) continue;
    seen.add(artifact.noteId);
    cards.push({
      noteId: artifact.noteId,
      text: artifact.text,
      ownerName: artifact.ownerName,
    });
  }
  return cards;
}

/**
 * The step contract derived from the viewer's step (a cohort node's step inside a span).
 * `self`, the reader's peer id, keeps the reader's own cards off an others-only vote list.
 */
export function stepContractOf(state: SessionState, view: FlowView, self?: string): StepContract {
  const structure = state.current
    ? state.string.structures.find((candidate) => candidate.id === state.current?.structureId)
    : undefined;
  const step =
    structure?.steps.find((candidate) => candidate.id === view.stepId) ?? currentStep(state);
  const base = {
    assembly: state.assembly ?? null,
    structureId: view.structureId,
    structureName: view.structureTitle,
    stepId: view.stepId,
    stepTitle: view.stepTitle,
    prompt: view.prompt,
    visibility: view.visibility,
    tempo: view.tempo,
    gate: view.gate,
    cadence: cadenceStatusOf(state),
  };
  const reentry = reentryOf(state, view);
  if (step === undefined || view.stepId === '') {
    return {
      ...base,
      reentry,
      cost: 'no step is running',
      inputs: [],
      unsupported: 'No step is running.',
    };
  }

  const pointersOnly = step.visibility === 'agents-excluded';
  const links = new Set(
    step.artifacts.filter((artifact) => artifact.kind === 'links').map((artifact) => artifact.id),
  );
  const inputs: ContractInput[] = [];
  const unsupported: string[] = [];
  for (const declared of step.artifacts) {
    if (
      declared.kind === 'none' ||
      declared.writer !== undefined ||
      declared.readOnly === true ||
      statementReadOnly(state, declared, structure?.steps.indexOf(step))
    ) {
      continue;
    }
    const label = declared.label ?? declared.id;
    const held = declared.held === true;
    const reveal: ContractReveal = held ? (declared.reveal ?? 'release') : 'immediate';
    switch (declared.kind) {
      case 'notes':
      case 'list':
      case 'commitment':
        inputs.push({
          kind: 'text',
          artifactId: declared.id,
          label,
          ...(declared.prefix !== undefined ? { prefix: declared.prefix } : {}),
          max: NOTE_MAX_CHARS,
          ...(declared.slots !== undefined
            ? {
                slots: declared.slots.map((slot) => ({ id: slot.id, label: slot.label })),
                slotRequired: true as const,
                ...(declared.sentence !== undefined ? { sentence: declared.sentence } : {}),
              }
            : {}),
          ...(declared.zones !== undefined
            ? { zones: declared.zones.map((zone) => ({ ...zone })) }
            : {}),
          ...(declared.statuses !== undefined
            ? { statuses: [...declared.statuses], marker: declared.marker ?? 'author' }
            : {}),
          ...(declared.attachTo !== undefined
            ? {
                attachTo: declared.attachTo,
                attachRequired: declared.attachTo !== declared.id,
                attachOver: pointersOnly ? [] : cardsOf(view, declared.attachTo),
                ...(view.routing?.action === 'build' &&
                view.routing.of === declared.attachTo &&
                view.myCard
                  ? { routedToYou: view.myCard.noteId }
                  : {}),
              }
            : {}),
          ...(declared.sources !== undefined ? { sources: declared.sources } : {}),
          held,
          reveal,
        });
        break;
      case 'choice': {
        const choiceView = view.choices.find((candidate) => candidate.artifactId === declared.id);
        inputs.push({
          kind: 'choose',
          artifactId: declared.id,
          label,
          options: (declared.options ?? []).map((option) => ({
            id: option.id,
            label: option.label,
          })),
          over: pointersOnly ? [] : cardsOf(view, declared.of),
          ...(declared.consent === true ? { consent: true as const } : {}),
          ...(choiceView?.lazyConsentRule !== undefined
            ? { lazyConsentRule: choiceView.lazyConsentRule }
            : {}),
          held,
          reveal,
        });
        break;
      }
      case 'votes':
        inputs.push({
          kind: 'vote',
          artifactId: declared.id,
          label,
          budget: declared.jar ?? 3,
          ...((declared.step ?? 1) > 1 ? { chip: declared.step as number } : {}),
          ...(declared.perSlot === true ? { perSlot: true as const } : {}),
          ...(declared.maxPerEntry !== undefined ? { maxPerEntry: declared.maxPerEntry } : {}),
          // The cards a dot may go on: never link records; only `of`'s cards in `ofZone` when set.
          over: pointersOnly
            ? []
            : cardsOf(
                view,
                declared.of,
                declared.id,
                (artifact) =>
                  !links.has(artifact.artifactId) &&
                  // A per-slot vote takes cards that sit in a slot, never notes beside them.
                  (declared.perSlot !== true || artifact.slot !== undefined) &&
                  (declared.ofZone === undefined || artifact.zone === declared.ofZone) &&
                  // An others-only vote never lists the reader's own cards: they take no dots.
                  !(declared.othersOnly === true && self !== undefined && artifact.owner === self),
              ),
          ...(declared.ofZone !== undefined ? { ofZone: declared.ofZone } : {}),
          ...(declared.othersOnly === true ? { othersOnly: true as const } : {}),
          held,
          reveal,
        });
        break;
      case 'links': {
        if (declared.between === undefined) {
          unsupported.push(`${label} is links without a between artifact`);
          break;
        }
        inputs.push({
          kind: 'link',
          artifactId: declared.id,
          label,
          between: declared.between,
          relations: [...(declared.relations ?? [])],
          ...(declared.wholes !== undefined ? { wholes: declared.wholes } : {}),
          over: pointersOnly ? [] : cardsOf(view, declared.between),
          held,
          reveal,
        });
        break;
      }
      case 'placement': {
        const open = view.placements.find(
          (placement) => placement.artifactId === declared.id && placement.revealed,
        );
        inputs.push({
          kind: 'place',
          artifactId: declared.id,
          label,
          axes: [...(declared.axes ?? [])],
          range: { min: 0, max: 1 },
          over: pointersOnly ? [] : cardsOf(view, declared.of),
          ...(open !== undefined && !pointersOnly
            ? {
                spread: open.cards.map((card) => ({
                  noteId: card.noteId,
                  axes: Object.fromEntries(
                    Object.entries(card.spread).map(([axis, spread]) => [
                      axis,
                      { count: spread.count, min: spread.min, max: spread.max },
                    ]),
                  ),
                })),
              }
            : {}),
          held,
          reveal,
        });
        break;
      }
      case 'score': {
        if (declared.scale === undefined) {
          unsupported.push(`${label} is score without a declared scale`);
          break;
        }
        inputs.push({
          kind: 'score',
          artifactId: declared.id,
          label,
          form: declared.questions !== undefined ? 'questions' : 'cards',
          scale: declared.scale,
          criteria: (declared.criteria ?? []).map((criterion) => ({ ...criterion })),
          questions: (declared.questions ?? []).map((question) => ({ ...question })),
          ...(declared.total !== undefined ? { total: declared.total } : {}),
          anonymous: declared.anonymous === true,
          over: pointersOnly || declared.questions !== undefined ? [] : cardsOf(view, declared.of),
          held,
          reveal,
        });
        break;
      }
      case 'grid': {
        const grid = declared.grid;
        if (grid === undefined) {
          unsupported.push(`${label} is grid without a grid declaration`);
          break;
        }
        const rows: ContractGridRow[] =
          grid.rows.kind === 'people'
            ? [...state.roster]
                .sort(
                  (first, second) =>
                    first.joinedAt - second.joinedAt || first.peer.localeCompare(second.peer),
                )
                .map((member) => ({ id: member.peer, label: member.name }))
            : grid.rows.kind === 'labels'
              ? grid.rows.labels.map((row) => ({ id: row.id, label: row.label }))
              : pointersOnly
                ? []
                : cardsOf(view, grid.rows.of).map((card) => ({
                    id: card.noteId,
                    label: card.text,
                    ownerName: card.ownerName,
                  }));
        inputs.push({
          kind: 'grid',
          artifactId: declared.id,
          label,
          write: grid.write,
          rows,
          columns: grid.columns.map((column) => ({
            id: column.id,
            label: column.label,
            cell: column.cell,
            ...(column.prompt !== undefined ? { prompt: column.prompt } : {}),
          })),
          ...(grid.scale !== undefined ? { scale: { ...grid.scale } } : {}),
          maxText: GRID_TEXT_MAX,
          // Participation (ADR 0073 §2): a person cell may pick the room's deciding members.
          people: [...state.roster]
            .filter((member) => isAssemblyMember(state, member) && !isGuestMember(member))
            .sort(
              (first, second) =>
                first.joinedAt - second.joinedAt || first.peer.localeCompare(second.peer),
            )
            .map((member) => ({ id: member.peer, label: member.name })),
          held,
          reveal,
        });
        break;
      }
      default:
        unsupported.push(`${label} is ${declared.kind}, which the step contract cannot express`);
        break;
    }
  }
  if (unsupported.length > 0) {
    return {
      ...base,
      reentry,
      cost: costOf(step, []),
      inputs: [],
      unsupported: unsupported.join('; '),
    };
  }
  return { ...base, reentry, cost: costOf(step, inputs), inputs };
}
