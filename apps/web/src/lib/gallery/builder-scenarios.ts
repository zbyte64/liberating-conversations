/**
 * The builder's gallery scenarios, rendered as non-room frames in the design review gallery:
 *
 * - the walk (`building`): a facilitator building one string, a frame per move, from naming the
 *   session through the picker and its ladder to wiring, tempo and side boards;
 * - four drafts as they stand (empty, one structure, a four-structure string, and one with
 *   validation problems).
 *
 * Each scenario is built deterministically from the shipped library and the example fixtures,
 * and a walk frame replays its taps on the real builder, so a frame renders the same screen
 * every reload.
 */
import { STRUCTURE_EXAMPLES } from '@libcon/examples';
import { findStructure } from '@libcon/structures';

import {
  add,
  addAfter,
  move,
  setDuration,
  setInvitation,
  setStringField,
} from '#lib/builder/draft';
import { newBuilder, type BuilderDraft } from '#lib/builder/model';
import type { BuilderStorage } from '#lib/builder/storage';
import { setStepTempoMode } from '#lib/builder/tempo';

export interface BuilderScenario {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly draft: BuilderDraft;
  /**
   * What the planner tapped after the draft loaded, replayed in order by the frame: CSS
   * selectors of the controls (open the picker, pick a rung, open a fold).
   */
  readonly taps?: readonly string[];
  /** The element the frame scrolls to the top of the view once the taps are done. */
  readonly focus?: string;
}

/** One sidebar entry of the gallery's Builder section: its frames, one row each. */
export interface BuilderPage {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly scenarios: readonly BuilderScenario[];
}

/** The first example structure's id: every scenario is built from the shipped example fixtures. */
function exampleStructureId(index: number): string {
  return STRUCTURE_EXAMPLES[index]?.structureId ?? '1-2-4-all';
}

function emptyDraft(): BuilderDraft {
  return newBuilder({ id: 'gallery-empty' });
}

function oneStructureDraft(): BuilderDraft {
  let draft = add(newBuilder({ id: 'gallery-one-structure' }), exampleStructureId(0));
  draft = setStringField(draft, 'title', 'One structure');
  draft = setDuration(draft, 0, 1500);
  draft = setInvitation(draft, 0, 'What do you want from this work?');
  return draft;
}

function fourStructuresDraft(): BuilderDraft {
  const ids = [0, 1, 2, 3].map(exampleStructureId);
  const draft = ids.reduce(
    (current, id) => add(current, id),
    newBuilder({ id: 'gallery-four-structures' }),
  );
  return setStringField(draft, 'title', 'Four structures');
}

function problemsDraft(): BuilderDraft {
  const id = exampleStructureId(0);
  let draft = add(add(newBuilder({ id: 'gallery-problems' }), id), id);
  draft = setStringField(draft, 'title', '');
  // The empty title flags the string as a whole, and a scale below the schema's minimum
  // flags the second entry inline.
  return {
    ...draft,
    entries: draft.entries.map((entry, index) =>
      index === 1 ? { ...entry, durationMs: 10 } : entry,
    ),
  };
}

// The walk: one kickoff string, built the way a facilitator builds it in the builder. The
// first structure comes from the "ideas" rung; its "Goes well next" brings the second with a
// carry-over wired; a warm-up picked last is moved to the front.
const WALK_FIRST = '1-2-4-all';
const WALK_SECOND = 'fifteen-percent-solutions';
const WALK_OPENER = 'impromptu-networking';
const PICKER_TOGGLE = '[data-testid="builder-picker-toggle"]';
const IDEAS_RUNG = '[data-testid="builder-rung"][data-rung="ideas"]';

function entryOf(structureId: string): string {
  return `[data-testid="builder-entry"][data-structure="${structureId}"]`;
}

const WALK_NAMED = setStringField(
  setStringField(newBuilder({ id: 'gallery-building' }), 'title', 'Team kickoff'),
  'invitation',
  'What do we want to get done together this quarter?',
);
const WALK_ONE = add(WALK_NAMED, WALK_FIRST);
const WALK_TWO = addAfter(WALK_ONE, 0, WALK_SECOND);
// The first structure gets more time, and its think-alone step runs async before the call.
const WALK_TUNED = setStepTempoMode(
  setDuration(WALK_TWO, 0, 1250),
  0,
  findStructure(WALK_FIRST)?.steps[0]?.id ?? '',
  'async',
);
const WALK_THREE = move(add(WALK_TUNED, WALK_OPENER), 2, 0);

export const BUILDER_WALK: readonly BuilderScenario[] = Object.freeze([
  {
    id: 'build-name',
    label: 'Name the session',
    summary: 'A new string: the title and what the room works on come first.',
    draft: WALK_NAMED,
  },
  {
    id: 'build-picker',
    label: 'Open the picker',
    summary: 'Add a structure opens the picker on its two question ladders.',
    draft: WALK_NAMED,
    taps: [PICKER_TOGGLE],
    focus: '[data-testid="builder-picker"]',
  },
  {
    id: 'build-stuck',
    label: 'Say where the group is stuck',
    summary: 'A rung of the ladder narrows the picker to the structures that serve it.',
    draft: WALK_NAMED,
    taps: [PICKER_TOGGLE, IDEAS_RUNG],
    focus: '[data-testid="builder-rung-count"]',
  },
  {
    id: 'build-preview',
    label: 'Preview before adding',
    summary: 'A choice opens its card: when to use it and how each step runs.',
    draft: WALK_NAMED,
    taps: [
      PICKER_TOGGLE,
      IDEAS_RUNG,
      `[data-testid="builder-preview-toggle"][data-structure="${WALK_FIRST}"]`,
    ],
    focus: `[data-testid="builder-choice"][data-structure="${WALK_FIRST}"]`,
  },
  {
    id: 'build-first',
    label: 'The first structure is in',
    summary: 'The card reads as a line of the string and offers what goes well next.',
    draft: WALK_ONE,
    focus: entryOf(WALK_FIRST),
  },
  {
    id: 'build-next',
    label: 'Add what goes well next',
    summary: 'Taken from “Goes well next”, the second structure arrives with its carry-over wired.',
    draft: WALK_TWO,
    focus: entryOf(WALK_SECOND),
  },
  {
    id: 'build-tempo',
    label: 'Set time and tempo',
    summary: 'More time for the first structure, and its think-alone step runs async.',
    draft: WALK_TUNED,
    taps: [`${entryOf(WALK_FIRST)} [data-testid="builder-tempo"] > summary`],
    focus: entryOf(WALK_FIRST),
  },
  {
    id: 'build-opener',
    label: 'Open with a warm-up',
    summary: 'A warm-up picked last and moved to the front: the string reads at a glance.',
    draft: WALK_THREE,
    focus: 'section[aria-labelledby="string-heading"]',
  },
  {
    id: 'build-keep',
    label: 'Side boards and the file',
    summary: 'Boards anyone can post to all session, then export or start from it.',
    draft: WALK_THREE,
    focus: 'section[aria-labelledby="boards-heading"]',
  },
]);

export const BUILDER_SCENARIOS: readonly BuilderScenario[] = Object.freeze([
  {
    id: 'empty',
    label: 'Empty string',
    summary: 'A new draft with no structures yet.',
    draft: emptyDraft(),
  },
  {
    id: 'one-structure',
    label: 'One structure',
    summary: 'One structure with a scaled duration and an invitation override.',
    draft: oneStructureDraft(),
  },
  {
    id: 'four-structures',
    label: 'Four structures',
    summary: 'A four-structure string built from the example structures.',
    draft: fourStructuresDraft(),
  },
  {
    id: 'problems',
    label: 'Validation problems',
    summary: 'A draft the builder refuses, with string and entry issues.',
    draft: problemsDraft(),
  },
]);

/** The Builder section's pages: the walk first, then each draft on a page of its own. */
export const BUILDER_PAGES: readonly BuilderPage[] = Object.freeze([
  {
    id: 'building',
    label: 'Building a string',
    summary: 'One string built move by move, a frame per move.',
    scenarios: BUILDER_WALK,
  },
  ...BUILDER_SCENARIOS.map((scenario) => ({
    id: scenario.id,
    label: scenario.label,
    summary: scenario.summary,
    scenarios: [scenario],
  })),
]);

/** One builder page by id, if the gallery has it. */
export function builderPage(id: string): BuilderPage | undefined {
  return BUILDER_PAGES.find((page) => page.id === id);
}

/** The page a scenario's frame sits on. */
export function builderPageOf(scenarioId: string): BuilderPage | undefined {
  return BUILDER_PAGES.find((page) =>
    page.scenarios.some((scenario) => scenario.id === scenarioId),
  );
}

/** One builder scenario by id (walk or draft), if the gallery has it. */
export function builderScenario(id: string): BuilderScenario | undefined {
  return builderPageOf(id)?.scenarios.find((scenario) => scenario.id === id);
}

/** A fresh in-memory builder storage: an autosave copy that never touches browser storage. */
export function memoryBuilderStorage(): BuilderStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}
