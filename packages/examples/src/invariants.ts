/**
 * Pure data invariants for an LS-string session, checked over the engine's `SessionState` and
 * one `projectView` per viewer. These are the invariants that need no pixels: a facilitator can
 * always move the room on, the string runs its steps in order, a person's note stays visible in
 * their own view through later steps and the summary, private material never enters another
 * viewer's view, an anonymous survey never names a respondent, no rendered view field leaks a
 * raw `{slot}` token or `"undefined"`/`"NaN"`, and one note id appears once in a list of cards.
 *
 * `e2e/fuzz/walk.ts` keeps the screen invariants (occlusion, containment, contrast, target
 * sizes, the Face Rule, card size, and cards being visible on screen); everything here is
 * covered in-process by `packages/examples/test/invariants*.test.ts`.
 */
import {
  build,
  currentStep,
  isVisibleTo,
  listOf,
  roleHoldersOf,
  roleInGroup,
  spotlightOfStep,
  validateCommand,
  type Artifact,
  type ArtifactPlan,
  type Command,
  type SessionState,
  type StepPlan,
  type StructurePlan,
} from '@libcon/engine';
import type { FlowView } from '@libcon/agent-peer';

/** One viewer's projected view at one state. */
export interface ViewerProjection {
  readonly peer: string;
  readonly view: FlowView;
}

export type InvariantCheck =
  | 'advance'
  | 'transition'
  | 'view'
  | 'persistence'
  | 'privacy'
  | 'anonymous-score'
  | 'content'
  | 'note-once'
  | 'summary-parity';

export interface InvariantViolation {
  readonly check: InvariantCheck;
  readonly peer?: string;
  readonly message: string;
}

export interface InvariantOptions {
  /**
   * Text the test itself generated (hostile fuzz strings, builder title and invitations):
   * removed before the content scan so the fuzzer's own material is not mistaken for a bug.
   */
  readonly ignoreText?: readonly string[];
}

const RAW_SLOT = /\{[a-z][\w-]*\}/g;
const BAD_WORD = /\b(?:undefined|null|NaN)\b|\[object Object\]/g;

function currentStructure(state: SessionState): StructurePlan | undefined {
  if (state.current === null) return undefined;
  return state.string.structures.find((candidate) => candidate.id === state.current?.structureId);
}

function declarationIn(
  structure: StructurePlan | undefined,
  stepId: string,
  artifactId: string,
): ArtifactPlan | undefined {
  return structure?.steps
    .find((candidate) => candidate.id === stepId)
    ?.artifacts.find((candidate) => candidate.id === artifactId);
}

function declarationFor(state: SessionState, value: Artifact): ArtifactPlan | undefined {
  if (value.stepId === '@board') return undefined;
  const structure = currentStructure(state);
  const declared = declarationIn(structure, value.stepId, value.artifactId);
  if (declared !== undefined) return declared;
  for (const candidate of state.string.structures) {
    const found = declarationIn(candidate, value.stepId, value.artifactId);
    if (found !== undefined) return found;
  }
  return undefined;
}

function runningRound(state: SessionState): number {
  return state.stepRound ?? state.timer?.round ?? 1;
}

function skippable(step: StepPlan): boolean {
  return (
    step.skipWhenWhole === true ||
    step.skipWhenSettled !== undefined ||
    step.roles?.pick === 'rotate' ||
    step.grouping.kind === 'stations'
  );
}

// --- Cards and strings collected from a FlowView -----------------------------------------

interface ViewCard {
  readonly source: string;
  readonly label?: string;
  readonly noteId?: string;
  readonly owner?: string;
  readonly ownerName?: string;
  readonly text?: string;
  readonly items?: readonly string[];
  readonly onlyYou?: boolean;
}

function cardText(card: {
  readonly text?: string;
  readonly items?: readonly string[];
}): readonly string[] {
  const out: string[] = [];
  if (card.text !== undefined) out.push(card.text);
  if (card.items !== undefined) out.push(...card.items);
  return out;
}

/** Whether a view card renders this hidden fragment as its own content (not a substring). */
function cardShows(card: Pick<ViewCard, 'text' | 'items'>, fragment: string): boolean {
  if (card.text === fragment) return true;
  return (card.items ?? []).some(
    (item) =>
      item === fragment || item.startsWith(`${fragment} — `) || item.endsWith(`: ${fragment}`),
  );
}

function viewCards(view: FlowView): ViewCard[] {
  const cards: ViewCard[] = [];
  for (const artifact of view.artifacts) {
    cards.push({
      source: `artifacts:${artifact.artifactId}`,
      ...(artifact.noteId !== undefined ? { noteId: artifact.noteId } : {}),
      owner: artifact.owner,
      ownerName: artifact.ownerName,
      text: artifact.text,
    });
  }
  for (const card of view.myNotesBoard) {
    cards.push({
      source: 'myNotesBoard',
      noteId: card.noteId,
      owner: card.owner,
      ownerName: card.ownerName,
      text: card.text,
    });
  }
  for (const rung of view.priorRungs) {
    for (const entry of rung.entries) {
      cards.push({
        source: `priorRungs:${rung.stepId}:${rung.artifactId}`,
        ...(entry.noteId !== undefined ? { noteId: entry.noteId } : {}),
        owner: entry.owner,
        ownerName: entry.ownerName,
        text: entry.text,
      });
    }
  }
  for (const board of view.boards) {
    for (const note of board.notes) {
      cards.push({
        source: `boards:${board.id}`,
        noteId: note.noteId,
        owner: note.owner,
        ownerName: note.ownerName,
        text: note.text,
      });
    }
  }
  for (const review of view.dueForReview) {
    cards.push({
      source: `dueForReview:${review.boardId}`,
      noteId: review.noteId,
      owner: review.owner,
      ownerName: review.ownerName,
      text: review.text,
    });
  }
  for (const entry of view.openCommitments) {
    cards.push({
      source: `openCommitments:${entry.artifactId}`,
      owner: entry.owner,
      ownerName: entry.ownerName,
      text: entry.text,
    });
  }
  for (const entry of view.harvest) {
    cards.push({ source: 'harvest', ownerName: entry.name, text: entry.text });
  }
  for (const cluster of view.clusters) {
    for (const group of cluster.clusters) {
      for (const member of group.members) {
        cards.push({
          source: `clusters:${cluster.artifactId}`,
          ownerName: member.ownerName,
          text: member.text,
        });
      }
    }
  }
  for (const rating of view.ratings ?? []) {
    cards.push({
      source: 'ratings',
      noteId: rating.noteId,
      text: rating.text,
    });
  }
  for (const choice of view.choices) {
    for (const card of choice.cards) {
      cards.push({
        source: `choices:${choice.artifactId}`,
        noteId: card.noteId,
        owner: card.owner,
        ownerName: card.ownerName,
        text: card.text,
      });
    }
  }
  for (const placement of view.placements) {
    for (const card of placement.cards) {
      cards.push({
        source: `placements:${placement.artifactId}`,
        noteId: card.noteId,
        owner: card.owner,
        ownerName: card.ownerName,
        text: card.text,
      });
    }
  }
  for (const score of view.scores) {
    for (const item of score.items) {
      cards.push({
        source: `scores:${score.artifactId}`,
        noteId: item.key,
        ...(item.owner !== undefined ? { owner: item.owner } : {}),
        ...(item.ownerName !== undefined ? { ownerName: item.ownerName } : {}),
        text: item.text,
      });
    }
  }
  if (view.myCard !== null && view.myCard !== undefined) {
    cards.push({ source: 'myCard', noteId: view.myCard.noteId, text: view.myCard.text });
  }
  if (view.summary !== null) {
    for (const [source, list] of [
      ['summary.artifacts', view.summary.artifacts],
      ['summary.notes', view.summary.notes],
    ] as const) {
      for (const card of list) {
        cards.push({
          source,
          label: card.label,
          ...(card.noteId !== undefined ? { noteId: card.noteId } : {}),
          ...(card.owner !== undefined ? { owner: card.owner } : {}),
          ownerName: card.ownerName,
          items: card.items,
          ...(card.onlyYou === true ? { onlyYou: true } : {}),
        });
      }
    }
  }
  return cards;
}

interface ViewString {
  readonly path: string;
  readonly text: string;
}

/**
 * Every rendered string in a view, skipping plan documents and their template placeholders:
 * the running `stringPlan`, and the proposed and base `LsStringPlan` of each string proposal.
 */
function renderedStrings(view: FlowView): ViewString[] {
  const out: ViewString[] = [];
  const skip = new Set(['stringPlan', 'sentence', 'svg']);
  const proposal = /^proposals\[\d+\]$/;
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      if (value !== '') out.push({ path, text: value });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (skip.has(key)) continue;
      if ((key === 'string' || key === 'base') && proposal.test(path)) continue;
      walk(child, path === '' ? key : `${path}.${key}`);
    }
  };
  walk(view, '');
  return out;
}

// --- Visibility as the view contract defines it ------------------------------------------

function roleOfViewer(state: SessionState, step: StepPlan, peer: string): string | undefined {
  const group = state.groups.find((candidate) => candidate.members.includes(peer));
  const spotlight = spotlightOfStep(step, state.spotlights, state.stringIndex ?? 0);
  return roleInGroup(step, group?.members ?? [], peer, spotlight);
}

/**
 * Whether a viewer may see one value in the running step: the engine's privacy predicate plus
 * the view's group, `hiddenFrom` and agent boundaries. Deliberately written from the contract
 * rather than copied from `projectView`, so a regression in the view is caught here.
 */
function visibleInStep(state: SessionState, value: Artifact, viewer: string): boolean {
  const step = currentStep(state);
  const member = state.roster.find((candidate) => candidate.peer === viewer);
  const canOversee = member?.capabilities.includes('facilitate') ?? false;
  const mine = value.owner === viewer;
  if (canOversee) {
    // A facilitator oversees every group and sees cards a carryStatus filter left behind,
    // but a held ballot or an author-only card still belongs to its author.
    if (!mine) {
      if (value.held === true) return false;
      if (declarationFor(state, value)?.reveal === 'never') return false;
    }
  } else if (!isVisibleTo(state, value, viewer)) {
    return false;
  }
  if (step !== undefined) {
    const declared = declarationIn(currentStructure(state), step.id, value.artifactId);
    if (value.stepId === step.id) {
      if (declared?.hiddenFrom === 'role' && roleHoldersOf(state, step).includes(viewer)) {
        return false;
      }
      if (declared?.hiddenFrom === 'client' && roleOfViewer(state, step, viewer) === 'client') {
        return false;
      }
    }
    if (!canOversee && value.stepId === step.id) {
      if ((step.visibility ?? 'group') === 'group' && declared?.writer === undefined) {
        const group = state.groups.find((candidate) => candidate.members.includes(viewer));
        const ownCardIds = new Set(
          state.outputs
            .filter(
              (output) =>
                output.owner === viewer && output.noteId !== undefined && output.deleted !== true,
            )
            .map((output) => output.noteId),
        );
        const attachedToMine = value.attachedTo !== undefined && ownCardIds.has(value.attachedTo);
        if (
          value.owner !== viewer &&
          value.owner !== group?.id &&
          !(group?.members.includes(value.owner) ?? false) &&
          !attachedToMine
        ) {
          return false;
        }
      }
    }
  }
  if (member?.agent === true && value.owner !== viewer) {
    const visible = state.string.structures.some((structure) =>
      structure.steps.some(
        (step) =>
          step.id === value.stepId &&
          step.artifacts.some((artifact) => artifact.id === value.artifactId) &&
          step.visibility === 'all',
      ),
    );
    if (!visible) return false;
  }
  return true;
}

/** A value private to its solo author at a structure's summary (not shared with the room). */
function summaryPrivateToAuthor(
  structure: StructurePlan,
  value: Artifact,
  reachedIndex: number,
): boolean {
  const homeIndex = structure.steps.findIndex((candidate) => candidate.id === value.stepId);
  const home = structure.steps[homeIndex];
  if (home === undefined || home.visibility !== 'group' || home.grouping.kind !== 'solo') {
    return false;
  }
  const reached = Math.max(homeIndex, Math.min(reachedIndex, structure.steps.length - 1));
  return !structure.steps.slice(homeIndex + 1, reached + 1).some((candidate) =>
    candidate.artifacts.some((declared) => {
      if (declared.id !== value.artifactId || declared.carry === 'none') return false;
      if (declared.kind !== 'notes' && declared.kind !== 'links') return false;
      if (
        declared.carryStatus !== undefined &&
        (value.status === undefined || !declared.carryStatus.includes(value.status))
      ) {
        return false;
      }
      return !(value.status !== undefined && declared.dropStatus?.includes(value.status) === true);
    }),
  );
}

function summaryDropped(structure: StructurePlan, value: Artifact): boolean {
  const declared = [...structure.steps]
    .reverse()
    .flatMap((step) => step.artifacts)
    .find((artifact) => artifact.id === value.artifactId);
  return value.status !== undefined && declared?.dropStatus?.includes(value.status) === true;
}

/** Whether a viewer may see one value in the summary projection. */
function visibleInSummary(
  state: SessionState,
  structure: StructurePlan,
  value: Artifact,
  viewer: string,
): boolean {
  if (value.deleted === true) return false;
  if (!isVisibleTo(state, value, viewer)) return false;
  const member = state.roster.find((candidate) => candidate.peer === viewer);
  if (member?.agent === true && value.owner !== viewer) {
    const visibility =
      declarationIn(structure, value.stepId, value.artifactId)?.kind !== undefined
        ? (structure.steps.find((step) => step.id === value.stepId)?.visibility ?? 'group')
        : 'group';
    if (visibility !== 'all') return false;
  }
  const summary = state.summary;
  if (summary === null) return true;
  const reachedIndex = structure.steps.length - 1;
  const shared =
    isVisibleTo(state, value, null) &&
    !summaryPrivateToAuthor(structure, value, reachedIndex) &&
    !summaryDropped(structure, value);
  if (shared) return true;
  return value.owner === viewer;
}

/** A card's shared identity across its carried copies (or its step value for non-notes). */
function valueKey(value: Artifact): string {
  return value.noteId !== undefined
    ? `${value.artifactId}\u0000${value.owner}\u0000${value.noteId}`
    : `${value.stepId}\u0000${value.artifactId}\u0000${value.owner}`;
}

function valueFragments(state: SessionState, value: Artifact): string[] {
  const fragments: string[] = [];
  if (typeof value.text === 'string' && value.text.length >= 6) fragments.push(value.text);
  const declared = declarationFor(state, value);
  if (declared?.kind === 'list') {
    for (const entry of listOf(value)) {
      if (entry.length >= 6) fragments.push(entry);
    }
  }
  return fragments;
}

// --- The predicates ---------------------------------------------------------------------

function checkViewPlan(state: SessionState, projection: ViewerProjection): InvariantViolation[] {
  const { peer, view } = projection;
  const violations: InvariantViolation[] = [];
  const add = (message: string): void => {
    violations.push({ check: 'view', peer, message });
  };
  if (state.current !== null && !view.started) add('view says the session has not started');
  if (state.current !== null) {
    const structure = currentStructure(state);
    const entry = state.string.steps[state.stringIndex ?? 0];
    if (structure === undefined) {
      add(`state runs structure “${view.structureId}” that the string does not carry`);
    } else {
      if (view.summary !== null) add('a step state shows a summary');
      if (view.structureId !== structure.id) {
        add(`view runs “${view.structureId}” while the state runs “${structure.id}”`);
      }
      if (view.structureTitle !== structure.title) {
        add(`structure title “${view.structureTitle}” is not “${structure.title}”`);
      }
      if (view.structureCount !== state.string.steps.length) {
        add(
          `view counts ${view.structureCount} structures, the string has ${state.string.steps.length}`,
        );
      }
      if (entry !== undefined && entry.run !== 'next-step') {
        if (view.stepCount !== structure.steps.length) {
          add(
            `${structure.id} counts ${view.stepCount} steps, its plan has ${structure.steps.length}`,
          );
        }
        const step = structure.steps[view.stepIndex];
        if (step === undefined) {
          add(`view is on step ${view.stepIndex + 1}, which ${structure.id} has not got`);
        } else {
          if (view.stepTitle !== step.title) {
            add(`step ${view.stepIndex + 1} is titled “${view.stepTitle}”, not “${step.title}”`);
          }
          if (view.stepId !== step.id) {
            add(`step ${view.stepIndex + 1} is “${view.stepId}”, not “${step.id}”`);
          }
          if (view.rounds !== step.rounds) {
            add(`“${step.title}” runs ${view.rounds} rounds, its plan says ${step.rounds}`);
          }
        }
      }
      if (view.round < 1 || view.round > view.rounds) {
        add(`round ${view.round} of ${view.rounds}`);
      }
    }
  } else if (state.summary !== null) {
    const summary = state.summary;
    if (view.summary === null) {
      add('a summary state has no summary in the view');
    } else {
      if (view.summary.title !== summary.title) {
        add(`summary title “${view.summary.title}” is not “${summary.title}”`);
      }
      if (view.summary.prompt !== summary.prompt) {
        add(`summary prompt “${view.summary.prompt}” is not “${summary.prompt}”`);
      }
      if (view.summary.structureId !== summary.structureId) {
        add(`summary is for “${view.summary.structureId}”, not “${summary.structureId}”`);
      }
      if (view.summary.last !== summary.last) {
        add(`summary.last is ${String(view.summary.last)}, the state says ${String(summary.last)}`);
      }
    }
  }
  return violations;
}

function checkContent(
  projections: readonly ViewerProjection[],
  ignoreText: readonly string[],
): InvariantViolation[] {
  const ignored = [...new Set(ignoreText.filter((text) => text.length >= 3))].sort(
    (left, right) => right.length - left.length,
  );
  const scrub = (text: string): string => {
    let out = text;
    for (const token of ignored) {
      if (out.includes(token)) out = out.split(token).join(' ');
    }
    return out;
  };
  const violations: InvariantViolation[] = [];
  for (const { peer, view } of projections) {
    for (const { path, text } of renderedStrings(view)) {
      const clean = scrub(text);
      if (clean.trim() === '') continue;
      for (const match of clean.matchAll(RAW_SLOT)) {
        violations.push({
          check: 'content',
          peer,
          message: `raw template token ${match[0]} at ${path}: “${text.slice(0, 80)}”`,
        });
      }
      for (const match of clean.matchAll(BAD_WORD)) {
        violations.push({
          check: 'content',
          peer,
          message: `placeholder text “${match[0]}” at ${path}: “${text.slice(0, 80)}”`,
        });
      }
    }
  }
  return violations;
}

function checkNoteIdsOnce(projections: readonly ViewerProjection[]): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const lists = (view: FlowView): { readonly name: string; readonly ids: readonly string[] }[] => [
    {
      name: 'artifacts',
      ids: view.artifacts.flatMap((artifact) =>
        artifact.noteId === undefined ? [] : [artifact.noteId],
      ),
    },
    { name: 'myNotesBoard', ids: view.myNotesBoard.map((card) => card.noteId) },
    ...view.priorRungs.map((rung) => ({
      name: `priorRungs:${rung.stepId}:${rung.artifactId}`,
      ids: rung.entries.flatMap((entry) => (entry.noteId === undefined ? [] : [entry.noteId])),
    })),
    ...view.boards.map((board) => ({
      name: `boards:${board.id}`,
      ids: board.notes.map((note) => note.noteId),
    })),
    { name: 'dueForReview', ids: view.dueForReview.map((entry) => entry.noteId) },
    ...view.choices.map((choice) => ({
      name: `choices:${choice.artifactId}`,
      ids: choice.cards.map((card) => card.noteId),
    })),
    ...view.placements.map((placement) => ({
      name: `placements:${placement.artifactId}`,
      ids: placement.cards.map((card) => card.noteId),
    })),
    ...view.scores.map((score) => ({
      name: `scores:${score.artifactId}`,
      ids: score.items.map((item) => item.key),
    })),
    ...(view.summary === null
      ? []
      : [
          {
            // A vote or consent card in the summary carries the target note's id by design
            // (`SummaryArtifactView.noteId`), and has a badge; note cards themselves have none.
            name: 'summary.artifacts',
            ids: view.summary.artifacts.flatMap((card) =>
              card.noteId === undefined || card.badge !== undefined ? [] : [card.noteId],
            ),
          },
          {
            name: 'summary.notes',
            ids: view.summary.notes.flatMap((card) =>
              card.noteId === undefined ? [] : [card.noteId],
            ),
          },
        ]),
  ];
  for (const { peer, view } of projections) {
    for (const { name, ids } of lists(view)) {
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) {
          const detail =
            name === 'artifacts'
              ? ` (${view.artifacts
                  .filter((artifact) => artifact.noteId === id)
                  .map(
                    (artifact) =>
                      `${artifact.artifactId}/${artifact.owner}/${artifact.text.slice(0, 24)}`,
                  )
                  .join(' | ')})`
              : '';
          violations.push({
            check: 'note-once',
            peer,
            message: `note ${id} appears twice in ${name}${detail}`,
          });
        }
        seen.add(id);
      }
    }
  }
  return violations;
}

function liveOwnNotes(
  state: SessionState,
  structure: StructurePlan,
  viewer: string,
  entryIndex: number,
): Artifact[] {
  const stepIds = new Set(structure.steps.map((step) => step.id));
  const newest = new Map<string, Artifact>();
  for (const value of state.outputs) {
    if (
      value.deleted === true ||
      value.owner !== viewer ||
      value.noteId === undefined ||
      !stepIds.has(value.stepId) ||
      (value.entry !== undefined && value.entry !== entryIndex)
    ) {
      continue;
    }
    const declared = declarationIn(structure, value.stepId, value.artifactId);
    if (declared?.kind !== 'notes' || declared.writer === 'facilitator') continue;
    if (summaryDropped(structure, value)) continue;
    const key = `${value.artifactId}\u0000${value.noteId}`;
    const held = newest.get(key);
    if (held === undefined || value.updatedAt >= held.updatedAt) newest.set(key, value);
  }
  return [...newest.values()];
}

function checkPersistence(
  state: SessionState,
  projections: readonly ViewerProjection[],
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const push = (peer: string, message: string): void => {
    violations.push({ check: 'persistence', peer, message });
  };
  if (state.summary !== null) {
    const summary = state.summary;
    const structure = state.string.structures.find(
      (candidate) => candidate.id === summary.structureId,
    );
    if (structure === undefined) return violations;
    for (const { peer, view } of projections) {
      if (view.summary === null) continue;
      const cards = [...view.summary.artifacts, ...view.summary.notes];
      const shownIds = new Set(
        cards.flatMap((card) => (card.noteId === undefined ? [] : [card.noteId])),
      );
      const shownTexts = new Set(cards.flatMap((card) => card.items));
      for (const note of liveOwnNotes(state, structure, peer, summary.stringIndex)) {
        if (!isVisibleTo(state, note, peer)) continue;
        if (note.noteId !== undefined && shownIds.has(note.noteId)) {
          continue;
        }
        if (shownTexts.has(note.text) || [...shownTexts].some((text) => text.includes(note.text))) {
          continue;
        }
        push(
          peer,
          `${peer}'s note “${note.text.slice(0, 60)}” (${note.noteId ?? 'no id'}) is missing from the summary`,
        );
      }
      for (const card of cards) {
        if (card.onlyYou === true && card.owner !== undefined && card.owner !== peer) {
          push(peer, `summary marks “${card.label}” onlyYou for ${card.owner}, not ${peer}`);
        }
      }
    }
    return violations;
  }
  const structure = currentStructure(state);
  if (structure === undefined) return violations;
  for (const { peer, view } of projections) {
    const cards = viewCards(view);
    const shownIds = new Set(
      cards.flatMap((card) => (card.noteId === undefined ? [] : [card.noteId])),
    );
    const shownTexts = new Set(cards.flatMap((card) => cardText(card)));
    for (const note of liveOwnNotes(state, structure, peer, state.stringIndex ?? 0)) {
      if (!visibleInStep(state, note, peer)) continue;
      if (note.noteId !== undefined && shownIds.has(note.noteId)) continue;
      if (shownTexts.has(note.text) || [...shownTexts].some((text) => text.includes(note.text))) {
        continue;
      }
      push(
        peer,
        `${peer}'s note “${note.text.slice(0, 60)}” (${note.noteId ?? 'no id'}) is not in their view`,
      );
    }
  }
  return violations;
}

function checkPrivacy(
  state: SessionState,
  projections: readonly ViewerProjection[],
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const allValues = [...state.outputs, ...state.artifacts];
  const summary = state.summary;
  const summaryStructure =
    summary === null
      ? undefined
      : state.string.structures.find((candidate) => candidate.id === summary.structureId);
  for (const { peer, view } of projections) {
    const stepVisibleTexts = new Set<string>();
    const stepVisibleKeys = new Set<string>();
    for (const value of allValues) {
      if (!visibleInStep(state, value, peer)) continue;
      stepVisibleKeys.add(valueKey(value));
      for (const fragment of valueFragments(state, value)) stepVisibleTexts.add(fragment);
    }
    const summaryVisibleTexts = new Set<string>();
    const summaryVisibleKeys = new Set<string>();
    const summaryVisibleNoteIds = new Set<string>();
    if (summaryStructure !== undefined) {
      for (const value of allValues) {
        if (!visibleInSummary(state, summaryStructure, value, peer)) continue;
        summaryVisibleKeys.add(valueKey(value));
        if (value.noteId !== undefined) summaryVisibleNoteIds.add(value.noteId);
        for (const fragment of valueFragments(state, value)) summaryVisibleTexts.add(fragment);
      }
    }
    const hiddenStep = allValues.filter(
      (value) => !visibleInStep(state, value, peer) && !stepVisibleKeys.has(valueKey(value)),
    );
    const cards = viewCards(view);
    const cardIds = new Set(
      cards.flatMap((card) => (card.noteId === undefined ? [] : [card.noteId])),
    );
    for (const value of hiddenStep) {
      if (value.noteId !== undefined && cardIds.has(value.noteId)) {
        violations.push({
          check: 'privacy',
          peer,
          message: `hidden note ${value.noteId} (${value.owner}) appears in ${peer}'s view`,
        });
      }
      for (const fragment of valueFragments(state, value)) {
        if (stepVisibleTexts.has(fragment)) continue;
        const leaked = cards.find((card) => cardShows(card, fragment));
        if (leaked !== undefined) {
          violations.push({
            check: 'privacy',
            peer,
            message: `hidden ${value.artifactId} text from ${value.owner} (${value.noteId ?? 'no id'}: “${fragment.slice(0, 60)}”) appears in ${peer}'s ${leaked.source} (${leaked.noteId ?? 'no id'}, ${leaked.owner ?? leaked.ownerName ?? '?'}: “${(leaked.text ?? '').slice(0, 60)}”)`,
          });
          break;
        }
      }
    }
    if (summaryStructure !== undefined) {
      const hiddenSummary = allValues.filter((value) => {
        if (!state.string.steps.some((entry) => entry.structureId === summaryStructure.id)) {
          return false;
        }
        const inStructure = summaryStructure.steps.some((step) => step.id === value.stepId);
        return (
          inStructure &&
          !visibleInSummary(state, summaryStructure, value, peer) &&
          !summaryVisibleKeys.has(valueKey(value)) &&
          !(value.noteId !== undefined && summaryVisibleNoteIds.has(value.noteId))
        );
      });
      for (const value of hiddenSummary) {
        const summaryCards = cards.filter((card) => card.source.startsWith('summary.'));
        const leakedCard =
          value.noteId === undefined
            ? undefined
            : summaryCards.find((card) => card.noteId === value.noteId);
        if (leakedCard !== undefined) {
          violations.push({
            check: 'privacy',
            peer,
            message: `hidden summary note ${value.noteId} (${value.owner}) appears in ${peer}'s summary as “${leakedCard.source}:${leakedCard.label ?? leakedCard.ownerName ?? ''}:${(leakedCard.items ?? []).join(' / ')}”`,
          });
        }
        for (const fragment of valueFragments(state, value)) {
          if (stepVisibleTexts.has(fragment) || summaryVisibleTexts.has(fragment)) continue;
          const leaked = summaryCards.find((card) => cardShows(card, fragment));
          if (leaked !== undefined) {
            violations.push({
              check: 'privacy',
              peer,
              message: `hidden summary ${value.artifactId} text from ${value.owner} appears in ${peer}'s summary`,
            });
            break;
          }
        }
      }
      for (const card of view.summary?.artifacts ?? []) {
        if (card.onlyYou === true && card.owner !== undefined && card.owner !== peer) {
          violations.push({
            check: 'privacy',
            peer,
            message: `summary shows ${card.owner}'s private card “${card.label}” as onlyYou to ${peer}`,
          });
        }
      }
      for (const card of view.summary?.notes ?? []) {
        if (card.onlyYou === true && card.owner !== undefined && card.owner !== peer) {
          violations.push({
            check: 'privacy',
            peer,
            message: `summary shows ${card.owner}'s private card “${card.label}” as onlyYou to ${peer}`,
          });
        }
      }
    }
    // A hidden value's owner must not be counted in a visible tally of its artifact.
    const hiddenOwners = new Map<string, Set<string>>();
    for (const value of hiddenStep) {
      if (value.owner === peer) continue;
      const set = hiddenOwners.get(value.artifactId) ?? new Set<string>();
      set.add(value.owner);
      hiddenOwners.set(value.artifactId, set);
    }
    for (const choice of view.choices) {
      const hiddenForArtifact = hiddenOwners.get(choice.artifactId);
      if (hiddenForArtifact === undefined) continue;
      for (const card of choice.cards) {
        for (const tally of card.tallies) {
          for (const voter of tally.voters) {
            if (hiddenForArtifact.has(voter)) {
              violations.push({
                check: 'privacy',
                peer,
                message: `tally of ${choice.artifactId} on ${peer}'s view names hidden voter ${voter}`,
              });
            }
          }
        }
      }
    }
    for (const placement of view.placements) {
      const hiddenForArtifact = hiddenOwners.get(placement.artifactId);
      if (hiddenForArtifact === undefined) continue;
      for (const card of placement.cards) {
        for (const entry of card.placements) {
          if (hiddenForArtifact.has(entry.owner)) {
            violations.push({
              check: 'privacy',
              peer,
              message: `placement of ${placement.artifactId} on ${peer}'s view names hidden owner ${entry.owner}`,
            });
          }
        }
      }
    }
    for (const score of view.scores) {
      if (!score.anonymous) continue;
      for (const item of score.items) {
        if ('owner' in item || 'ownerName' in item) {
          violations.push({
            check: 'anonymous-score',
            peer,
            message: `anonymous survey ${score.artifactId} item ${item.key} names an owner`,
          });
        }
      }
    }
  }
  return violations;
}

/** The public item lines every viewer should see alike at a summary (private cards excluded). */
function publicSummaryItems(view: FlowView): string[] | undefined {
  if (view.summary === null) return undefined;
  const items = new Set<string>();
  for (const card of [...view.summary.artifacts, ...view.summary.notes]) {
    if (card.onlyYou === true) continue;
    for (const item of card.items) {
      const text = item.replace(/\s+/g, ' ').trim();
      if (text !== '') items.add(text);
    }
  }
  return [...items].sort();
}

function checkSummaryParity(
  state: SessionState,
  projections: readonly ViewerProjection[],
): InvariantViolation[] {
  if (state.summary === null) return [];
  const violations: InvariantViolation[] = [];
  let reference: { peer: string; items: readonly string[] } | undefined;
  for (const { peer, view } of projections) {
    const member = state.roster.find((candidate) => candidate.peer === peer);
    if (member?.agent === true) continue;
    const items = publicSummaryItems(view);
    if (items === undefined) continue;
    if (reference === undefined) {
      reference = { peer, items };
      continue;
    }
    if (reference.items.join('\u0000') !== items.join('\u0000')) {
      const other = reference;
      const onlyHere = items.filter((item) => !other.items.includes(item));
      const onlyThere = other.items.filter((item) => !items.includes(item));
      violations.push({
        check: 'summary-parity',
        peer,
        message: `${peer}'s public summary differs from ${other.peer}'s: only for ${peer}: ${onlyHere.join(' | ')}; only for ${other.peer}: ${onlyThere.join(' | ')}`,
      });
    }
  }
  return violations;
}

// --- Advance and transition --------------------------------------------------------------

/**
 * The next command the facilitator sends to move the room on, or undefined when the session is
 * over or nothing can move it. At a step it is Next when accepted, else Finish this structure
 * (the console's always-available escape); at a summary it is Next structure, else accepting
 * the open expansion proposal once the room has agreed to it, else rejecting it (which reopens
 * the agenda entry that produced it, ADR 0053).
 */
export function nextAdvanceCommand(
  state: SessionState,
  facilitator: string,
  now: number,
): Command | undefined {
  if (state.stopped) return undefined;
  const accepted = (command: Command): boolean =>
    validateCommand(state, facilitator, command, { now }).ok;
  if (state.summary !== null) {
    const next = build.nextStructure();
    if (accepted(next)) return next;
    const open = state.proposals.find(
      (proposal) =>
        proposal.kind === 'agenda-expansion' && proposal.entryIndex === state.summary?.stringIndex,
    );
    if (open !== undefined) {
      const accept = build.acceptProposal(open.id);
      if (accepted(accept)) return accept;
      const reject = build.rejectProposal(open.id);
      if (accepted(reject)) return reject;
    }
    return undefined;
  }
  if (state.current === null) return undefined;
  const advance = build.advance();
  if (accepted(advance)) return advance;
  const finish = build.finishStructure();
  return accepted(finish) ? finish : undefined;
}

/**
 * Check that one state follows the other the way the string runs: same structure without a
 * summary between, rounds counting up, only skippable steps passed over, the consent loop
 * allowed to go back, and a structure changing only after its summary. Returns a message when
 * the transition broke the rule.
 */
export function transitionViolation(
  previous: SessionState,
  next: SessionState,
): string | undefined {
  if (next.stopped && next.summary?.last !== true) {
    return 'stopped is set without the closing summary';
  }
  if (next.summary !== null && previous.summary === null) {
    if (previous.current === null) return 'a summary came without a step before it';
    const structure = currentStructure(previous);
    const summary = next.summary;
    if (structure === undefined) return 'the finished structure is not in the string';
    if (summary.structureId !== previous.current.structureId) {
      return `summary is for ${summary.structureId}, not ${previous.current.structureId}`;
    }
    if (summary.stringIndex !== (previous.stringIndex ?? 0)) {
      return 'summary names another string entry';
    }
    if (summary.last !== ((previous.stringIndex ?? 0) === previous.string.steps.length - 1)) {
      return summary.last
        ? 'a summary closed the session early'
        : 'the last summary did not close the session';
    }
    return undefined;
  }
  if (next.current !== null && previous.current === null) {
    if (previous.summary === null) return 'the room reached a step from nowhere';
    const sourceIndex = previous.summary.stringIndex;
    const objected = previous.proposals.find(
      (proposal) =>
        proposal.kind === 'agenda-expansion' &&
        proposal.entryIndex === sourceIndex &&
        !next.proposals.some((kept) => kept.id === proposal.id),
    );
    if (objected !== undefined) {
      // ADR 0053: rejecting an expansion reopens the first step of the entry that produced it.
      if ((next.stringIndex ?? 0) !== sourceIndex || next.current.stepIndex !== 0) {
        return 'a rejected expansion did not reopen the first step of its source entry';
      }
      if (runningRound(next) !== 1) return 'a reopened structure did not start on round 1';
      return undefined;
    }
    if ((next.stringIndex ?? 0) !== previous.summary.stringIndex + 1) {
      return `the next structure is entry ${next.stringIndex ?? 0}, not the one after ${previous.summary.stringIndex}`;
    }
    if (runningRound(next) !== 1) return 'a structure did not start on round 1';
    return undefined;
  }
  if (next.current !== null && previous.current !== null) {
    const previousStructure = currentStructure(previous);
    const nextStructure = currentStructure(next);
    if (previousStructure === undefined || nextStructure === undefined) {
      return 'a running step names a structure the string does not carry';
    }
    if ((previous.stringIndex ?? 0) === (next.stringIndex ?? 0)) {
      if (previousStructure.id !== nextStructure.id) {
        return `the room changed structure ${previousStructure.id} → ${nextStructure.id} without a summary`;
      }
      if (next.current.stepIndex === previous.current.stepIndex) {
        const step = previousStructure.steps[previous.current.stepIndex];
        const expected = runningRound(previous) + 1;
        if (step === undefined || runningRound(next) !== expected || expected > step.rounds) {
          return `round ${runningRound(previous)} was followed by round ${runningRound(next)}`;
        }
        return undefined;
      }
      if (next.current.stepIndex < previous.current.stepIndex) {
        const leaving = previousStructure.steps[previous.current.stepIndex];
        const landing = nextStructure.steps[next.current.stepIndex];
        const loop = leaving?.loop;
        const rework = leaving?.reworkLoop;
        const allowed =
          runningRound(previous) === leaving?.rounds &&
          runningRound(next) === 1 &&
          landing !== undefined &&
          ((loop?.while === 'consent-unresolved' &&
            (landing.id === loop.questions || landing.id === loop.resolve)) ||
            landing.id === rework?.back);
        if (!allowed) return 'the room went back a step';
        return undefined;
      }
      const between = previousStructure.steps.slice(
        previous.current.stepIndex + 1,
        next.current.stepIndex,
      );
      const skipped = between.find((step) => !skippable(step));
      if (skipped !== undefined) {
        return `step “${skipped.title}” was skipped`;
      }
      if (runningRound(next) !== 1) return 'a step did not start on round 1';
      return undefined;
    }
    if (previous.summary === null) {
      return 'the room changed structure without a summary';
    }
    if ((next.stringIndex ?? 0) !== (previous.stringIndex ?? 0) + 1) {
      return `the next structure is entry ${next.stringIndex ?? 0}, not the one after ${previous.stringIndex ?? 0}`;
    }
    if (runningRound(next) !== 1) return 'a structure did not start on round 1';
    return undefined;
  }
  return undefined;
}

/** Check that the facilitator can always move the room on (or the session is over). */
export function advanceViolation(
  state: SessionState,
  facilitator: string,
  now: number,
): string | undefined {
  if (state.stopped) return undefined;
  if (nextAdvanceCommand(state, facilitator, now) !== undefined) return undefined;
  if (state.summary !== null) return 'the summary cannot be left';
  if (state.current !== null) return 'neither Next nor Finish this structure is accepted';
  return 'the session has not started';
}

/** Every data invariant of one state, as a list of violations (empty means it holds). */
export function invariantViolations(
  state: SessionState,
  projections: readonly ViewerProjection[],
  options: InvariantOptions = {},
): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  for (const projection of projections) {
    violations.push(...checkViewPlan(state, projection));
  }
  const facilitator =
    state.roster.find((member) => member.capabilities.includes('facilitate'))?.peer ??
    state.stateHost;
  const advance = advanceViolation(state, facilitator, state.updatedAt);
  if (advance !== undefined) violations.push({ check: 'advance', message: advance });
  violations.push(...checkContent(projections, options.ignoreText ?? []));
  violations.push(...checkNoteIdsOnce(projections));
  violations.push(...checkPersistence(state, projections));
  violations.push(...checkPrivacy(state, projections));
  violations.push(...checkSummaryParity(state, projections));
  return violations;
}
