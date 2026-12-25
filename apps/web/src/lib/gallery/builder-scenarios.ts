/**
 * The builder's gallery scenarios: example drafts (empty, one structure, a four-structure
 * string, and one with validation problems) rendered as non-room frames in the design review
 * gallery. Each scenario is built deterministically from the shipped library and the example
 * fixtures, so a frame renders the same draft every reload.
 */
import { STRUCTURE_EXAMPLES } from '@libcon/examples';

import { add, setDuration, setInvitation, setStringField } from '#lib/builder/draft';
import { newBuilder, type BuilderDraft } from '#lib/builder/model';
import type { BuilderStorage } from '#lib/builder/storage';

export interface BuilderScenario {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly draft: BuilderDraft;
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

/** One builder scenario by id, if the gallery has it. */
export function builderScenario(id: string): BuilderScenario | undefined {
  return BUILDER_SCENARIOS.find((scenario) => scenario.id === id);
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
