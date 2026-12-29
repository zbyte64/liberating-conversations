/**
 * The LS string builder's store (`lib/builder/`), one rule per test.
 *
 * The builder is the piece of Phase 3 that most easily goes subtly wrong (a reordered entry
 * keeps a carry-over that no longer points at its neighbour; a duration scale is lost on
 * export; an import trusts a file it should refuse), so it is tested here rather than through
 * the browser: `e2e/ls-string-builder.spec.ts` only confirms the wiring afterwards.
 *
 * The rules:
 *
 * 1. a draft starts empty and an empty draft does not build;
 * 2. adding a structure appends it, keeps repeats distinct, and ignores an unknown id;
 * 3. a reorder moves the entry and re-maps carry-overs from the new neighbours;
 * 4. removing an entry drops a mapping that pointed through it;
 * 5. duration and invitation edits are per entry, clamped and optional;
 * 6. `build` validates through the published schema and reports what stops it;
 * 7. export → import round-trips to a deeply equal draft, and a foreign document is refused;
 * 8. the two starter templates load into the builder ready to build.
 */
import { TEAM_CONDITIONS, type Tempo } from '@libcon/protocol';
import {
  GOVERNANCE_BOARD,
  SHIPPED_BOARDS,
  SIDE_BOARD_PRESETS,
  STUCK_RUNGS,
  parseLsString,
  toStringFile,
} from '@libcon/structures';
import { describe, expect, it } from 'vitest';

import { build, exportDraft } from '#lib/builder/build';
import {
  artifactsOf,
  newMapping,
  noCarryTargetsReason,
  suggestCarryOvers,
  suggestionFor,
} from '#lib/builder/carry-over';
import {
  durationLabel,
  formatDuration,
  stringTimeMs,
  structureTimeMs,
} from '#lib/builder/describe';
import {
  add,
  addAfter,
  move,
  remove,
  renameBoard,
  setBoard,
  setBoardPrompt,
  setCadenceAsker,
  setCadenceEvery,
  setCadenceStart,
  setCarryOver,
  setDuration,
  setInvitation,
  setStringField,
} from '#lib/builder/draft';
import { draftFromPlan, importDraft } from '#lib/builder/import';
import { conditionLabels, STUCK_LADDER, TEAM_LADDER } from '#lib/builder/ladders';
import {
  canAdd,
  DURATION_MAX,
  DURATION_MIN,
  FULL_DURATION,
  MAX_BOARDS,
  MAX_ENTRIES,
  newBuilder,
  structureOf,
} from '#lib/builder/model';
import { palette } from '#lib/builder/palette';
import {
  builderStorageKey,
  clearLocally,
  loadLocally,
  saveLocally,
  type BuilderStorage,
} from '#lib/builder/storage';
import { nextSuggestions } from '#lib/builder/suggestions';
import {
  applyTemplate,
  draftFromTemplate,
  startFresh,
  templateDrafts,
} from '#lib/builder/templates';
import {
  afterFromParts,
  afterParts,
  cohortUnavailableReason,
  deadlineModeConsequence,
  defaultCohortTempo,
  isoToLocalInput,
  localInputToIso,
  patchStepGate,
  quorumConsequence,
  setStepTempoMode,
  silenceConsequence,
  tempoConsequence,
  tempoOfStep,
} from '#lib/builder/tempo';

const ONE_TWO_FOUR_ALL = '1-2-4-all';
const IMPROMPTU = 'impromptu-networking';

describe('builder: duration labels', () => {
  it('formats a duration in minutes and seconds, dropping what is zero', () => {
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(900_000)).toBe('15 min');
    expect(formatDuration(750_000)).toBe('12 min 30 s');
  });

  it('labels the written scale as written, and a scaled one by its actual time', () => {
    expect(durationLabel(ONE_TWO_FOUR_ALL, FULL_DURATION)).toBe('19 min (as written)');
    expect(durationLabel(ONE_TWO_FOUR_ALL, 2000)).toBe('38 min (written 19 min)');
    expect(durationLabel(ONE_TWO_FOUR_ALL, 1500)).toBe('28 min 30 s (written 19 min)');
  });

  it('labels nothing for a structure the draft does not name', () => {
    expect(durationLabel('no-such-structure', FULL_DURATION)).toBe('');
  });
});
const FIFTEEN = 'fifteen-percent-solutions';
const WHAT_SO_WHAT = 'what-so-what-now-what';

/** A draft of the given structure ids, in order. */
function draftOf(...ids: string[]) {
  return ids.reduce((draft, id) => add(draft, id), newBuilder());
}

describe('builder: an empty draft', () => {
  it('starts with no structures', () => {
    expect(newBuilder().entries).toEqual([]);
  });

  it('starts with the three shipped side boards', () => {
    expect(newBuilder().boards).toEqual(SHIPPED_BOARDS);
    expect(MAX_BOARDS).toBe(3);
  });

  it('does not build, and says what is missing', () => {
    const result = build(newBuilder());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain('at least one structure');
  });
});

describe('builder: adding structures', () => {
  it('appends the structure with the full duration and no carry-over', () => {
    const draft = add(newBuilder(), ONE_TWO_FOUR_ALL);
    expect(draft.entries).toHaveLength(1);
    expect(draft.entries[0]?.structureId).toBe(ONE_TWO_FOUR_ALL);
    expect(draft.entries[0]?.durationMs).toBe(FULL_DURATION);
    expect(draft.entries[0]?.carryOver).toEqual([]);
    expect(draft.boards).toEqual(SHIPPED_BOARDS);
  });

  it('gives a repeated structure its own entry', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL, ONE_TWO_FOUR_ALL);
    expect(draft.entries).toHaveLength(2);
    expect(draft.entries[0]?.key).not.toBe(draft.entries[1]?.key);
  });

  it('ignores a structure the library does not have', () => {
    const draft = add(newBuilder(), 'no-such-structure');
    expect(draft.entries).toEqual([]);
  });

  it('offers every shipped structure in the palette', () => {
    const ids = palette().map((entry) => entry.id);
    for (const id of [ONE_TWO_FOUR_ALL, IMPROMPTU, WHAT_SO_WHAT, FIFTEEN]) {
      expect(ids, id).toContain(id);
    }
  });

  it('suggests the previous structure’s harvest output, not every raw note', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL, FIFTEEN);
    const suggestion = suggestionFor(draft, 1);
    expect(suggestion).toEqual({
      fromArtifact: 'ideas',
      toArtifact: 'solo-notes',
      scope: 'own',
    });
    // `add` fills the suggestion for the entry it appends.
    expect(draft.entries[1]?.carryOver).toEqual([suggestion]);
    expect(suggestion?.scope).toBe('own');
  });

  it('suggests nothing when the next structure opens on facilitator framing', () => {
    // Spiral Journal's insights must not be carried into Creative Destruction's worst result;
    // Shift & Share's inspired notes must not be carried into Min Specs' purpose.
    expect(suggestionFor(draftOf('spiral-journal', 'creative-destruction'), 1)).toBeUndefined();
    expect(suggestionFor(draftOf('shift-and-share', 'min-specs'), 1)).toBeUndefined();
    // Impromptu Networking's harvest is a list; 1-2-4-All's first step collects only notes.
    expect(suggestionFor(draftOf(IMPROMPTU, ONE_TWO_FOUR_ALL), 1)).toBeUndefined();
  });

  it('suggests nothing when the next structure does not accept the previous output', () => {
    expect(
      suggestionFor(draftOf('generative-relationships-star', 'critical-uncertainties'), 1),
    ).toBeUndefined();
    expect(suggestionFor(draftOf('troika-consulting', 'wise-crowds'), 1)).toBeUndefined();
    expect(suggestionFor(draftOf('impact-effort-map', 'statement-builder'), 1)).toBeUndefined();
  });

  it('never suggests a carry-over for the first entry', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL);
    expect(suggestionFor(draft, 0)).toBeUndefined();
    expect(draft.entries[0]?.carryOver).toEqual([]);
  });
});

describe('builder: reordering', () => {
  it('moves an entry to the requested position', () => {
    const draft = move(draftOf(ONE_TWO_FOUR_ALL, IMPROMPTU, FIFTEEN), 2, 0);
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([
      FIFTEEN,
      ONE_TWO_FOUR_ALL,
      IMPROMPTU,
    ]);
  });

  it('leaves the draft alone for an out-of-range or no-op move', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL, IMPROMPTU);
    expect(move(draft, 5, 0)).toBe(draft);
    expect(move(draft, 0, 0)).toBe(draft);
  });

  it('re-maps the carry-over of the entry that gained a new neighbour', () => {
    const draft = move(draftOf(ONE_TWO_FOUR_ALL, FIFTEEN, ONE_TWO_FOUR_ALL), 2, 1);
    // After the move the order is 1-2-4-All, 1-2-4-All, 15% Solutions: the middle entry now
    // carries from the first 1-2-4-All rather than from 15% Solutions.
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([
      ONE_TWO_FOUR_ALL,
      ONE_TWO_FOUR_ALL,
      FIFTEEN,
    ]);
    for (const carry of draft.entries[1]?.carryOver ?? []) {
      expect(artifactsOf(ONE_TWO_FOUR_ALL).map((artifact) => artifact.id)).toContain(
        carry.fromArtifact,
      );
    }
  });

  it('never leaves a first entry carrying from nowhere', () => {
    const draft = move(draftOf(ONE_TWO_FOUR_ALL, FIFTEEN), 1, 0);
    expect(draft.entries[0]?.carryOver).toEqual([]);
  });
});

describe('builder: removing', () => {
  it('drops the entry and closes the gap', () => {
    const draft = remove(draftOf(ONE_TWO_FOUR_ALL, IMPROMPTU, FIFTEEN), 1);
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([ONE_TWO_FOUR_ALL, FIFTEEN]);
  });

  it('drops a carry-over that pointed through the removed entry', () => {
    // 1-2-4-All → 15% Solutions carries the released ideas; with 15% removed nothing carries from the pair.
    const draft = remove(draftOf(ONE_TWO_FOUR_ALL, FIFTEEN), 0);
    expect(draft.entries).toHaveLength(1);
    expect(draft.entries[0]?.carryOver).toEqual([]);
  });

  it('ignores an out-of-range index', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL);
    expect(remove(draft, 4)).toBe(draft);
  });
});

describe('builder: per-entry edits', () => {
  it('sets an invitation override and clears it with an empty string', () => {
    let draft = setInvitation(draftOf(ONE_TWO_FOUR_ALL), 0, '  What is on your mind?  ');
    expect(draft.entries[0]?.invitation).toBe('What is on your mind?');
    draft = setInvitation(draft, 0, '   ');
    expect(draft.entries[0]?.invitation).toBeUndefined();
  });

  it('clamps the duration scale to the control range and rounds it', () => {
    let draft = setDuration(draftOf(ONE_TWO_FOUR_ALL), 0, 1);
    expect(draft.entries[0]?.durationMs).toBe(DURATION_MIN);
    draft = setDuration(draft, 0, 10_000_000);
    expect(draft.entries[0]?.durationMs).toBe(DURATION_MAX);
    draft = setDuration(draft, 0, 1499.6);
    expect(draft.entries[0]?.durationMs).toBe(1500);
  });

  it('offers a quarter of the written time up to three times as long', () => {
    const draft = setDuration(draftOf(ONE_TWO_FOUR_ALL), 0, 10_000_000);
    expect(draft.entries[0]?.durationMs).toBe(3 * FULL_DURATION);
    const shortest = setDuration(draftOf(ONE_TWO_FOUR_ALL), 0, 1);
    expect(shortest.entries[0]?.durationMs).toBe(250);
    const structure = structureOf(ONE_TWO_FOUR_ALL);
    if (!structure) throw new Error('the structure should exist');
    expect(structureTimeMs(structure, 250)).toBeLessThan(structureTimeMs(structure, FULL_DURATION));
  });

  it('adds each entry’s time at its own duration scale into the string total', () => {
    const one = structureOf(ONE_TWO_FOUR_ALL);
    const two = structureOf(IMPROMPTU);
    if (!one || !two) throw new Error('the library lacks a structure the test needs');
    const draft = add(add(newBuilder(), ONE_TWO_FOUR_ALL), IMPROMPTU);
    expect(stringTimeMs(draft)).toBe(
      structureTimeMs(one, FULL_DURATION) + structureTimeMs(two, FULL_DURATION),
    );
    const longer = setDuration(draft, 1, 2000);
    expect(stringTimeMs(longer)).toBe(
      structureTimeMs(one, FULL_DURATION) + structureTimeMs(two, 2000),
    );
  });

  it('sets the string-wide title, summary and invitation', () => {
    let draft = setStringField(newBuilder(), 'title', 'Retro, March');
    draft = setStringField(draft, 'invitation', 'What shall we change?');
    expect(draft.title).toBe('Retro, March');
    expect(draft.invitation).toBe('What shall we change?');
  });

  it('adds, replaces and removes a carry-over mapping', () => {
    let draft = draftOf(ONE_TWO_FOUR_ALL, FIFTEEN);
    const carry = { fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' as const };
    draft = setCarryOver(draft, 1, carry, true);
    expect(draft.entries[1]?.carryOver).toContainEqual(carry);
    const replaced = { ...carry, toArtifact: 'group-notes' };
    draft = setCarryOver(draft, 1, replaced, true);
    expect(draft.entries[1]?.carryOver).toContainEqual(replaced);
    expect(draft.entries[1]?.carryOver).toContainEqual(carry);
    draft = setCarryOver(draft, 1, replaced, false);
    expect(draft.entries[1]?.carryOver).not.toContainEqual(replaced);
  });

  it('leaves a carry-over already set by the planner alone', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL, FIFTEEN);
    const custom = { fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' as const };
    const edited = setCarryOver(draft, 1, custom, true);
    const filled = suggestCarryOvers(edited);
    // The planner's own mapping is kept and the automatic suggestion is not added on top.
    expect(filled.entries[1]?.carryOver).toEqual(edited.entries[1]?.carryOver);
    expect(filled.entries[1]?.carryOver).toContainEqual(custom);
  });
});

describe('builder: building', () => {
  it('builds a string that validates against the published schema', () => {
    const result = build(draftOf(ONE_TWO_FOUR_ALL, FIFTEEN));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.string.steps.map((step) => step.structureId)).toEqual([
      ONE_TWO_FOUR_ALL,
      FIFTEEN,
    ]);
  });

  it('reports an empty title as a problem on the string, not on an entry', () => {
    const draft = setStringField(draftOf(ONE_TWO_FOUR_ALL), 'title', '');
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.every((issue) => issue.index === -1)).toBe(true);
  });

  it('refuses a carry-over into a later step of the next structure', () => {
    const draft = setCarryOver(
      draftOf(ONE_TWO_FOUR_ALL, ONE_TWO_FOUR_ALL),
      1,
      { fromArtifact: 'ideas', toArtifact: 'harvest', scope: 'own' },
      true,
    );
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toContain('opening step');
  });

  it('keeps a duration of 1000 (the definition unchanged) out of the string', () => {
    const result = build(draftOf(ONE_TWO_FOUR_ALL));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.string.steps[0]?.durationMs).toBeUndefined();
  });

  it('writes a duration scale and an invitation override into the string', () => {
    let draft = draftOf(ONE_TWO_FOUR_ALL);
    draft = setDuration(draft, 0, 1500);
    draft = setInvitation(draft, 0, 'What matters now?');
    const result = build(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.string.steps[0]?.durationMs).toBe(1500);
    expect(result.string.steps[0]?.invitation).toBe('What matters now?');
  });
});

describe('builder: per-step tempo', () => {
  const SOLO = 'solo';

  it('defaults every step to sync and writes an override only when it differs', () => {
    let draft = draftOf(ONE_TWO_FOUR_ALL);
    const entry = draft.entries[0];
    if (!entry) throw new Error('the draft should have an entry');
    expect(tempoOfStep(entry, ONE_TWO_FOUR_ALL, SOLO)).toEqual({ kind: 'sync' });
    let result = build(draft);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.string.steps[0]?.tempo).toBeUndefined();

    draft = setStepTempoMode(draft, 0, SOLO, 'async');
    expect(draft.entries[0]?.tempo?.[SOLO]?.kind).toBe('async');
    result = build(draft);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.string.steps[0]?.tempo?.[SOLO]?.kind).toBe('async');

    draft = setStepTempoMode(draft, 0, SOLO, 'sync');
    expect(draft.entries[0]?.tempo).toBeUndefined();
    result = build(draft);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.string.steps[0]?.tempo).toBeUndefined();
  });

  it('edits gate fields and writes them into the string', () => {
    let draft = setStepTempoMode(draftOf(ONE_TWO_FOUR_ALL), 0, SOLO, 'async');
    draft = patchStepGate(draft, 0, SOLO, {
      whenAllDone: false,
      afterMs: 2 * 86_400_000,
      quorum: { allBut: 1 },
      hand: true,
      silence: 'not-yet',
      personalTimerMs: 600_000,
    });
    const result = build(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.string.steps[0]?.tempo).toEqual({
      solo: {
        kind: 'async',
        gate: {
          afterMs: 172_800_000,
          quorum: { allBut: 1 },
          hand: true,
          silence: 'not-yet',
        },
        personalTimerMs: 600_000,
      },
    });
  });

  it('round-trips a tempo override through export and import', () => {
    let draft = setStepTempoMode(draftOf(ONE_TWO_FOUR_ALL), 0, SOLO, 'async');
    draft = patchStepGate(draft, 0, SOLO, {
      whenAllDone: false,
      deadline: '2026-12-20T14:30:00.000Z',
      quorum: 2,
      hand: true,
    });
    const text = exportDraft(draft);
    const read = importDraft(text);
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.draft.entries[0]?.tempo).toEqual(draft.entries[0]?.tempo);
    expect(exportDraft(read.draft)).toBe(text);
  });

  it('keeps a tempo override when a draft is rebuilt from a plan', () => {
    const tempo: Tempo = { kind: 'async', gate: { quorum: 2, silence: 'abstain' } };
    const draft = draftFromPlan({
      id: 'plan',
      title: 'Plan',
      summary: 'A plan',
      invitation: 'What is next?',
      steps: [{ structureId: ONE_TWO_FOUR_ALL, tempo: { solo: tempo }, carryOver: [] }],
    });
    expect(draft.entries[0]?.tempo).toEqual({ solo: tempo });
  });

  it('reports an async gate with nothing to wait for inline on the entry', () => {
    let draft = setStepTempoMode(draftOf(ONE_TWO_FOUR_ALL), 0, SOLO, 'async');
    draft = patchStepGate(draft, 0, SOLO, { whenAllDone: false });
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.index).toBe(0);
      expect(result.issues[0]?.message).toMatch(/gate/);
    }
  });

  it('reports not-yet silence with a deadline and no quorum inline on the entry', () => {
    let draft = setStepTempoMode(draftOf(ONE_TWO_FOUR_ALL), 0, SOLO, 'async');
    draft = patchStepGate(draft, 0, SOLO, {
      whenAllDone: false,
      afterMs: 3_600_000,
      silence: 'not-yet',
    });
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.index).toBe(0);
      expect(result.issues[0]?.message).toMatch(/quorum/);
    }
  });

  it('sets cohort tempo only on eligible steps and edits its gate like async', () => {
    expect(cohortUnavailableReason(ONE_TWO_FOUR_ALL, SOLO)).toBeUndefined();
    expect(cohortUnavailableReason(ONE_TWO_FOUR_ALL, 'pairs')).toBeUndefined();
    expect(cohortUnavailableReason(ONE_TWO_FOUR_ALL, 'foursomes')).toBeUndefined();
    const groupingIssue = cohortUnavailableReason(ONE_TWO_FOUR_ALL, 'all');
    expect(groupingIssue).toMatch(/grouping/);
    expect(groupingIssue).not.toMatch(/groupsOf|cohort tempo|cannot run a all/);

    let draft = draftOf(ONE_TWO_FOUR_ALL);
    draft = setStepTempoMode(draft, 0, 'all', 'cohort');
    expect(draft.entries[0]?.tempo).toBeUndefined();

    draft = setStepTempoMode(draft, 0, SOLO, 'cohort');
    expect(tempoOfStep(draft.entries[0]!, ONE_TWO_FOUR_ALL, SOLO)).toEqual(defaultCohortTempo());
    draft = patchStepGate(draft, 0, SOLO, {
      whenAllDone: true,
      quorum: 2,
      hand: true,
      personalTimerMs: 600_000,
    });
    const result = build(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.string.steps[0]?.tempo?.[SOLO]).toEqual({
      kind: 'cohort',
      gate: { quorum: 2, whenAllDone: true, hand: true, silence: 'abstain' },
    });
  });

  it('round-trips a cohort override and keeps it when rebuilt from a plan', () => {
    let draft = setStepTempoMode(draftOf(ONE_TWO_FOUR_ALL), 0, 'pairs', 'cohort');
    draft = patchStepGate(draft, 0, 'pairs', {
      afterMs: 3_600_000,
      quorum: 1,
      silence: 'not-yet',
    });
    const text = exportDraft(draft);
    const read = importDraft(text);
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.draft.entries[0]?.tempo?.['pairs']).toEqual(draft.entries[0]?.tempo?.['pairs']);
    const plan = build(draft);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const fromPlan = draftFromPlan({
      id: 'plan',
      title: 'Plan',
      summary: 'A plan',
      invitation: 'What is next?',
      steps: [{ structureId: ONE_TWO_FOUR_ALL, tempo: plan.string.steps[0]?.tempo, carryOver: [] }],
    });
    expect(fromPlan.entries[0]?.tempo?.['pairs']?.kind).toBe('cohort');
  });

  it('reports an ineligible cohort override inline on the entry', () => {
    const base = draftOf(ONE_TWO_FOUR_ALL);
    const entry = base.entries[0];
    if (!entry) throw new Error('the draft should have an entry');
    const draft = {
      ...base,
      entries: [
        {
          ...entry,
          tempo: {
            all: {
              kind: 'cohort' as const,
              gate: { whenAllDone: true as const, silence: 'abstain' as const },
            },
          },
        },
      ],
    };
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.index).toBe(0);
      expect(result.issues[0]?.message).toMatch(/all: Each group cannot have its own gate/);
    }
  });

  it('reports a tempo key that is not a step of the structure', () => {
    const base = draftOf(ONE_TWO_FOUR_ALL);
    const entry = base.entries[0];
    if (!entry) throw new Error('the draft should have an entry');
    const draft = { ...base, entries: [{ ...entry, tempo: { nope: { kind: 'sync' as const } } }] };
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.index).toBe(0);
      expect(result.issues[0]?.message).toContain('nope');
    }
  });

  it('converts local deadline inputs and after-delay amounts', () => {
    const iso = localInputToIso('2026-12-19T14:30');
    expect(iso).not.toBeNull();
    expect(isoToLocalInput(iso ?? '')).toBe('2026-12-19T14:30');
    expect(localInputToIso('')).toBeNull();
    expect(afterParts(86_400_000)).toEqual({ amount: 1, unit: 'days' });
    expect(afterParts(36 * 3_600_000)).toEqual({ amount: 1.5, unit: 'days' });
    expect(afterParts(90 * 60_000)).toEqual({ amount: 1.5, unit: 'hours' });
    expect(afterFromParts(1.5, 'days')).toBe(129_600_000);
    expect(afterFromParts(2, 'hours')).toBe(7_200_000);
  });
});

describe('builder: export and import', () => {
  it('round-trips a builder-made draft to a deeply equal draft', () => {
    let draft = draftOf(IMPROMPTU, WHAT_SO_WHAT, FIFTEEN);
    draft = setStringField(draft, 'title', 'Kickoff, shaped');
    draft = setDuration(draft, 1, 75);
    draft = setInvitation(draft, 0, 'Who do I not know yet?');
    const text = exportDraft(draft);
    const read = importDraft(text);
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    // The string fields and the entries round-trip exactly; entry `key`s are rebuilt from the
    // string (they are a UI concern and are never written to the file).
    expect(read.draft.id).toBe(draft.id);
    expect(read.draft.title).toBe(draft.title);
    expect(read.draft.summary).toBe(draft.summary);
    expect(read.draft.invitation).toBe(draft.invitation);
    expect(read.draft.entries.map((entry) => entry.structureId)).toEqual(
      draft.entries.map((entry) => entry.structureId),
    );
    expect(read.draft.entries.map((entry) => entry.durationMs)).toEqual(
      draft.entries.map((entry) => entry.durationMs),
    );
    expect(read.draft.entries.map((entry) => entry.invitation)).toEqual(
      draft.entries.map((entry) => entry.invitation),
    );
    expect(read.draft.entries.map((entry) => entry.carryOver)).toEqual(
      draft.entries.map((entry) => entry.carryOver),
    );
    // And exporting the imported draft gives the same document again.
    expect(exportDraft(read.draft)).toBe(text);
  });

  it('refuses a document that is not an LS string', () => {
    expect(importDraft('{"hello":1}').ok).toBe(false);
    expect(importDraft('not json').ok).toBe(false);
  });

  it('explains a string that does not validate in plain words and keeps the detail', () => {
    const file = JSON.parse(exportDraft(add(newBuilder(), IMPROMPTU))) as {
      string: { steps: unknown[] };
    };
    file.string.steps = [];
    const read = importDraft(JSON.stringify(file));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error).not.toMatch(/validate/);
    expect(read.detail).toMatch(/does not validate/);
  });

  it('refuses to export a draft that does not build', () => {
    expect(() => exportDraft(newBuilder())).toThrow(/at least one structure/);
  });

  it('round-trips a string with a group-scoped carry-over', () => {
    let draft = draftOf(WHAT_SO_WHAT, FIFTEEN);
    const carry = { fromArtifact: 'what-list', toArtifact: 'solo-notes', scope: 'group' as const };
    draft = setCarryOver(draft, 1, carry, true);
    const read = importDraft(exportDraft(draft));
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.draft.entries[1]?.carryOver).toContainEqual(carry);
  });
});

describe('builder: the browser copy', () => {
  /** An in-memory `Storage`, so the test never touches a real browser. */
  function memoryStorage(): BuilderStorage & { readonly values: Map<string, string> } {
    const values = new Map<string, string>();
    return {
      values,
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    };
  }

  it('saves a draft and loads it back as the same draft', () => {
    const storage = memoryStorage();
    let draft = draftOf(ONE_TWO_FOUR_ALL, FIFTEEN);
    draft = setStringField(draft, 'title', 'Saved string');
    expect(saveLocally(draft, storage, 'room_a')).toBeUndefined();
    const loaded = loadLocally(storage, 'room_a');
    expect(loaded?.title).toBe('Saved string');
    expect(loaded?.entries.map((entry) => entry.structureId)).toEqual([ONE_TWO_FOUR_ALL, FIFTEEN]);
  });

  it('keeps each room’s draft separately, so a new room starts clean', () => {
    const storage = memoryStorage();
    const draft = setStringField(draftOf(ONE_TWO_FOUR_ALL), 'title', 'Room one');
    saveLocally(draft, storage, 'room_a');
    expect(loadLocally(storage, 'room_b')).toBeUndefined();
    expect(loadLocally(storage, 'room_a')?.title).toBe('Room one');
    expect(storage.getItem(builderStorageKey('room_a'))).not.toBeNull();
    expect(storage.getItem(builderStorageKey('room_b'))).toBeNull();
  });

  it('loads a saved Consent Round draft whose override names the removed rework step', () => {
    const tempo: Tempo = { kind: 'async', gate: { hand: true, silence: 'not-yet' } };
    const modern = toStringFile(
      parseLsString({
        id: 'legacy-draft',
        title: 'Legacy draft',
        summary: 'A saved draft with an old Consent Round override.',
        invitation: 'What do we propose?',
        steps: [{ structureId: 'consent-round', tempo: { resolve: tempo } }],
      }),
    );
    interface RawLegacyFile {
      string: { steps: Array<{ tempo?: Record<string, unknown> }> };
      structures: Array<{
        id: string;
        steps: Array<{ id: string; loop?: { resolve?: string } }>;
      }>;
    }
    const raw = JSON.parse(JSON.stringify(modern)) as RawLegacyFile;
    const plan = raw.structures.find((structure) => structure.id === 'consent-round');
    if (plan === undefined) throw new Error('missing consent-round plan');
    for (const step of plan.steps) {
      if (step.id === 'resolve') step.id = 'rework';
      if (step.loop?.resolve === 'resolve') step.loop.resolve = 'rework';
    }
    const entry = raw.string.steps[0];
    if (entry === undefined) throw new Error('missing string entry');
    entry.tempo = { rework: tempo };
    const storage = memoryStorage();
    storage.setItem(builderStorageKey('room_legacy'), JSON.stringify(raw));
    const loaded = loadLocally(storage, 'room_legacy');
    expect(loaded?.entries[0]?.tempo).toEqual({ resolve: tempo });
  });

  it('loads nothing when nothing was saved', () => {
    expect(loadLocally(memoryStorage(), 'room_a')).toBeUndefined();
  });

  it('loads nothing from a value that is not a string file', () => {
    const storage = memoryStorage();
    storage.setItem(builderStorageKey('room_a'), '{"nonsense":true}');
    expect(loadLocally(storage, 'room_a')).toBeUndefined();
  });

  it('forgets the saved draft', () => {
    const storage = memoryStorage();
    saveLocally(draftOf(ONE_TWO_FOUR_ALL), storage, 'room_a');
    clearLocally(storage, 'room_a');
    expect(loadLocally(storage, 'room_a')).toBeUndefined();
  });

  it('reports a storage that refuses to write instead of throwing', () => {
    const storage: BuilderStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded');
      },
      removeItem: () => undefined,
    };
    expect(saveLocally(draftOf(ONE_TWO_FOUR_ALL), storage, 'room_a')).toBe('quota exceeded');
  });
});

describe('builder: the twelve-structure limit', () => {
  it('takes no thirteenth structure, and says so through canAdd', () => {
    let draft = newBuilder();
    for (let count = 0; count < MAX_ENTRIES; count += 1) draft = add(draft, IMPROMPTU);
    expect(draft.entries).toHaveLength(MAX_ENTRIES);
    expect(canAdd(draft)).toBe(false);
    expect(add(draft, IMPROMPTU).entries).toHaveLength(MAX_ENTRIES);
  });
});

describe('builder: the picker', () => {
  it('describes each structure by its group sizes, its time and its original page', () => {
    const entry = palette().find((candidate) => candidate.id === ONE_TWO_FOUR_ALL);
    if (!entry) throw new Error('1-2-4-All is not in the palette');
    expect(entry.groups).toContain('groups of 4');
    const structure = structureOf(ONE_TWO_FOUR_ALL);
    if (!structure) throw new Error('1-2-4-All is not in the library');
    expect(entry.timeMs).toBe(structureTimeMs(structure, FULL_DURATION));
    expect(entry.originalUrl).toMatch(/^https:\/\//);
  });

  it('names each carry-over artifact by its kind and the step that collects it', () => {
    const artifacts = artifactsOf(ONE_TWO_FOUR_ALL);
    expect(artifacts.length).toBeGreaterThan(0);
    for (const artifact of artifacts) expect(artifact.label).toMatch(/^[a-z]+ from .+/);
  });

  it('keeps every carry-over option distinguishable, even two notes from one step', () => {
    const labels = artifactsOf(ONE_TWO_FOUR_ALL).map((artifact) => artifact.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('notes from All — Harvest together (Harvest)');
    expect(labels).toContain('notes from All — Harvest together (Our idea)');
  });

  it('offers only the opening step as a carry-over target', () => {
    expect(artifactsOf(ONE_TWO_FOUR_ALL, 'first').map((artifact) => artifact.id)).toEqual([
      'notes',
    ]);
  });

  it('leaves facilitator framing and unconsumable artifacts out of the targets', () => {
    expect(artifactsOf('fishbowl', 'first')).toEqual([]);
    expect(artifactsOf('folding-spectrogram', 'first').map((artifact) => artifact.id)).toEqual([
      'stance',
    ]);
  });

  it('never pre-fills a mapping into a facilitator-only artifact', () => {
    const draft = draftOf('nine-whys', 'fishbowl');
    expect(newMapping(draft, 1)).toBeUndefined();
    expect(noCarryTargetsReason('fishbowl')).toMatch(/facilitator’s framing/);
  });

  it('prefers the previous structure’s produced artifacts, in produces order, for a new mapping', () => {
    // Fishbowl’s produces list is insights, though observations comes earlier in step order.
    const draft = draftOf('fishbowl', 'value-chain-map');
    expect(newMapping(draft, 1)).toEqual({
      fromArtifact: 'insights',
      toArtifact: 'components',
      scope: 'own',
    });
  });

  it('refuses a manual mapping into a facilitator-only artifact when building', () => {
    const draft = setCarryOver(
      draftOf('nine-whys', 'fishbowl'),
      1,
      { fromArtifact: 'whys', toArtifact: 'question', scope: 'own' },
      true,
    );
    const result = build(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toMatch(/facilitator’s framing/);
  });
});

describe('builder: side boards', () => {
  it('adds, removes, renames and re-prompts boards, capped at three', () => {
    const parking = SHIPPED_BOARDS[0];
    if (!parking) throw new Error('the shipped boards should include a parking lot');
    let draft = newBuilder();
    draft = setBoard(draft, parking, false);
    expect(draft.boards?.map((board) => board.id)).toEqual(['agreements', 'decisions']);
    draft = renameBoard(draft, 'agreements', 'Promises');
    expect(draft.boards?.find((board) => board.id === 'agreements')?.label).toBe('Promises');
    draft = setBoardPrompt(draft, 'agreements', 'What we said we would do.');
    expect(draft.boards?.find((board) => board.id === 'agreements')?.prompt).toBe(
      'What we said we would do.',
    );
    draft = setBoardPrompt(draft, 'agreements', '');
    expect(draft.boards?.find((board) => board.id === 'agreements')).toEqual({
      id: 'agreements',
      label: 'Promises',
    });
    draft = setBoard(draft, parking, true);
    expect(draft.boards?.map((board) => board.id)).toEqual([
      'agreements',
      'decisions',
      'parking-lot',
    ]);
    expect(setBoard(draft, { id: 'extra', label: 'Extra' }, true)).toBe(draft);
  });

  it('writes the boards into the string and omits them when all are removed', () => {
    const withBoards = build(draftOf(ONE_TWO_FOUR_ALL));
    expect(withBoards.ok).toBe(true);
    if (withBoards.ok) expect(withBoards.string.boards).toEqual(SHIPPED_BOARDS);
    let none = draftOf(ONE_TWO_FOUR_ALL);
    for (const board of SHIPPED_BOARDS) none = setBoard(none, board, false);
    expect(none.boards).toEqual([]);
    const built = build(none);
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.string.boards).toBeUndefined();
  });

  it('offers the Governance backlog preset with its pipeline zones and keep on', () => {
    expect(SIDE_BOARD_PRESETS.map((board) => board.id)).toEqual([
      'parking-lot',
      'agreements',
      'decisions',
      'governance-backlog',
    ]);
    expect(GOVERNANCE_BOARD).toMatchObject({
      id: 'governance-backlog',
      label: 'Governance backlog',
      keep: true,
    });
    expect(GOVERNANCE_BOARD.zones?.map((zone) => zone.label)).toEqual([
      'Driver',
      'Requirement',
      'Proposal',
      'Decision',
      'Review',
    ]);
    let draft = draftOf(ONE_TWO_FOUR_ALL);
    draft = setBoard(draft, SHIPPED_BOARDS[0]!, false);
    draft = setBoard(draft, GOVERNANCE_BOARD, true);
    const built = build(draft);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const board = built.string.boards?.find((entry) => entry.id === 'governance-backlog');
    expect(board).toEqual(GOVERNANCE_BOARD);
    expect(board?.zones?.map((zone) => zone.id)).toEqual([
      'driver',
      'requirement',
      'proposal',
      'decision',
      'review',
    ]);
    // The added preset's zones are a copy, not the frozen preset array itself.
    expect(board?.zones).not.toBe(GOVERNANCE_BOARD.zones);
  });
});

describe('builder: cadence settings', () => {
  it('sets the repeat, start mode and rotating asker on the string', () => {
    let draft = draftOf(ONE_TWO_FOUR_ALL);
    expect(draft.cadence).toBeUndefined();
    expect(setCadenceStart(draft, 'auto')).toBe(draft);
    expect(setCadenceAsker(draft, true)).toBe(draft);

    draft = setCadenceEvery(draft, 'week');
    expect(draft.cadence).toEqual({ every: 'week', start: 'hand' });
    draft = setCadenceStart(draft, 'auto');
    draft = setCadenceAsker(draft, true);
    expect(draft.cadence).toEqual({ every: 'week', start: 'auto', asker: 'rotate' });

    const built = build(draft);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.string.cadence).toEqual({ every: 'week', start: 'auto', asker: 'rotate' });

    const imported = importDraft(exportDraft(draft));
    expect(imported.ok).toBe(true);
    if (imported.ok) expect(imported.draft.cadence).toEqual(draft.cadence);

    const noAsker = setCadenceAsker(draft, false);
    expect(noAsker.cadence).toEqual({ every: 'week', start: 'auto' });
    const cleared = setCadenceEvery(noAsker, null);
    expect(cleared.cadence).toBeUndefined();
    const withoutCadence = build(cleared);
    expect(withoutCadence.ok).toBe(true);
    if (withoutCadence.ok) expect(withoutCadence.string.cadence).toBeUndefined();
  });
});

describe('builder: where is the group stuck?', () => {
  it('asks the nine rungs as plain questions in ladder order', () => {
    expect(STUCK_LADDER.map((item) => item.rung)).toEqual([...STUCK_RUNGS]);
    for (const item of STUCK_LADDER) {
      expect(item.question.length, item.rung).toBeGreaterThan(0);
      expect(item.question.endsWith('?'), item.rung).toBe(true);
    }
  });

  it('filters the palette to structures serving the rung, the most direct answers first', () => {
    expect(palette().length).toBeGreaterThan(0);
    expect(palette(null).map((entry) => entry.id)).toEqual(palette().map((entry) => entry.id));
    for (const rung of STUCK_RUNGS) {
      const choices = palette(rung);
      expect(choices.length, rung).toBeGreaterThan(0);
      for (const choice of choices) expect(choice.serves, rung).toContain(rung);
    }
    expect(palette('choose').map((entry) => entry.id)).toEqual([
      'consent-round',
      'selection-process',
      '25-10-crowdsourcing',
      'min-specs',
      'impact-effort-map',
      'brainwriting-round',
      'statement-builder',
      'scored-options',
      'agenda',
      '1-2-4-all',
    ]);
    expect(palette('divided').map((entry) => entry.id)).toEqual([
      'folding-spectrogram',
      'spiral-journal',
      'lean-coffee',
      'fishbowl',
    ]);
  });

  it('asks the team conditions as plain questions in ladder order', () => {
    expect(TEAM_LADDER.map((item) => item.condition)).toEqual([...TEAM_CONDITIONS]);
    for (const item of TEAM_LADDER) {
      expect(item.question.length, item.condition).toBeGreaterThan(0);
      expect(item.question.endsWith('?'), item.condition).toBe(true);
    }
  });

  it('filters the palette to structures tending a team condition, the most direct first', () => {
    for (const condition of TEAM_CONDITIONS) {
      const choices = palette(null, condition);
      expect(choices.length, condition).toBeGreaterThan(0);
      for (const choice of choices) expect(choice.tends, condition).toContain(condition);
    }
    expect(palette(null, 'support').map((entry) => entry.id)).toEqual([
      'troika-consulting',
      'wise-crowds',
      'team-pulse',
    ]);
    expect(conditionLabels(['support', 'health'])).toBe('Support · Health');
    expect(conditionLabels(undefined)).toBe('');
  });

  it('lists what goes well next, template pairs first and each with its carry-over reason', () => {
    const folding = nextSuggestions('folding-spectrogram');
    expect(folding.map((entry) => entry.id)).toEqual(['generative-relationships-star']);
    expect(folding[0]?.reason).toMatch(/^Takes “.+”.$/);
    expect(folding[0]?.inTemplate).toBe(false);

    const suggestions = nextSuggestions('fifteen-percent-solutions');
    const next = suggestions.map((entry) => entry.id);
    expect(next[0]).toBe('next-step');
    expect(suggestions[0]?.inTemplate).toBe(true);
    expect(suggestions[0]?.reason).toMatch(/^Takes “.+”.$/);
    for (const entry of suggestions) expect(entry.reason.length).toBeGreaterThan(0);
    expect(next).not.toContain('fifteen-percent-solutions');
    expect(nextSuggestions('no-such-structure')).toEqual([]);
  });

  it('inserts a next structure right after its anchor and pre-wires its carry-over', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL, WHAT_SO_WHAT);
    const next = addAfter(draft, 0, FIFTEEN);
    expect(next.entries.map((entry) => entry.structureId)).toEqual([
      ONE_TWO_FOUR_ALL,
      FIFTEEN,
      WHAT_SO_WHAT,
    ]);
    expect(next.entries[1]?.carryOver).toEqual([
      { fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    expect(build(next).ok).toBe(true);
  });

  it('leaves the new entry empty when the pair has no default carry-over', () => {
    const next = addAfter(draftOf(ONE_TWO_FOUR_ALL), 0, 'creative-destruction');
    expect(next.entries[1]?.carryOver).toEqual([]);
  });

  it('ignores an unknown structure, a missing anchor or a full string', () => {
    const draft = draftOf(ONE_TWO_FOUR_ALL);
    expect(addAfter(draft, 0, 'no-such-structure')).toBe(draft);
    expect(addAfter(draft, 5, FIFTEEN)).toBe(draft);
    let full = newBuilder();
    for (let count = 0; count < MAX_ENTRIES; count += 1) full = add(full, IMPROMPTU);
    expect(addAfter(full, 0, FIFTEEN)).toBe(full);
  });
});

describe('builder: starter templates', () => {
  it('offers the two roadmap templates and the situation recipes', () => {
    const templates = templateDrafts();
    const titles = templates.map((template) => template.title);
    expect(titles).toContain('Kickoff: Impromptu Networking → 1-2-4-All → 15% Solutions');
    expect(titles).toContain('Retrospective: What So What Now What → Lean Coffee → 15% Solutions');
    for (const title of [
      'Get unstuck',
      'Risk check before launch',
      'Choose among ideas',
      "New team: how we'll work together",
      'Divided group: hear the spread first',
      'Peer help on real challenges',
      'Strategy check',
      'Showcase and feedback',
      'Team health check and retro',
      'Bring alignment',
      'Blameless failure review',
      'Tell our story',
      'Found a working group',
    ]) {
      expect(titles, title).toContain(title);
    }
    for (const template of templates) {
      expect(template.summary.length, template.id).toBeGreaterThan(0);
      expect(build(template.draft).ok, template.id).toBe(true);
    }
  });

  it('opens the kickoff template as a draft that builds', () => {
    const draft = draftFromTemplate('kickoff');
    expect(draft).toBeDefined();
    if (!draft) return;
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([
      IMPROMPTU,
      ONE_TWO_FOUR_ALL,
      FIFTEEN,
    ]);
    expect(build(draft).ok).toBe(true);
  });

  it('opens the retrospective template as a draft that builds', () => {
    const draft = draftFromTemplate('retrospective');
    expect(draft).toBeDefined();
    if (!draft) return;
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([
      WHAT_SO_WHAT,
      'lean-coffee',
      FIFTEEN,
    ]);
    expect(build(draft).ok).toBe(true);
  });

  it('has no draft for a template id the library does not have', () => {
    expect(draftFromTemplate('no-such-template')).toBeUndefined();
  });

  it('opens found-a-working-group with its prefilled charter proposal cards', () => {
    const draft = draftFromTemplate('found-a-working-group');
    if (!draft) throw new Error('found-a-working-group template missing');
    expect(build(draft).ok).toBe(true);
    expect(draft.entries).toHaveLength(6);
    expect(draft.entries[2]?.starterCards).toHaveLength(7);
    expect(draft.entries[2]?.starterCards?.[0]?.charter).toEqual({
      field: 'joinRule',
      value: 'invite',
    });
    expect(draft.entries[3]?.starterCards?.length).toBeGreaterThan(0);
    const languages = draft.entries[2]?.starterCards?.[5]?.charter;
    expect(languages?.field).toBe('languages');
  });

  it('keeps a recipe’s side boards through build, export and import', () => {
    const draft = draftFromTemplate('kickoff');
    if (!draft) throw new Error('the kickoff template should exist');
    const boardIds = ['parking-lot', 'agreements', 'decisions'];
    expect(draft.boards?.map((board) => board.id)).toEqual(boardIds);
    const built = build(draft);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.string.boards?.map((board) => board.id)).toEqual(boardIds);
    const imported = importDraft(exportDraft(draft));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.draft.boards?.map((board) => board.id)).toEqual(boardIds);
  });

  it('keeps a title and invitation the planner typed when applying a template', () => {
    const typed = setStringField(
      setStringField(newBuilder(), 'title', 'Friday retro'),
      'invitation',
      'What should we change?',
    );
    const template = draftFromTemplate('kickoff');
    if (!template) throw new Error('the kickoff template should exist');
    const applied = applyTemplate(typed, template);
    expect(applied.title).toBe('Friday retro');
    expect(applied.invitation).toBe('What should we change?');
    expect(applied.entries.map((entry) => entry.structureId)).toEqual(
      template.entries.map((entry) => entry.structureId),
    );
  });

  it('uses the template’s own title and invitation when the planner has not typed them', () => {
    const template = draftFromTemplate('kickoff');
    if (!template) throw new Error('the kickoff template should exist');
    const applied = applyTemplate(newBuilder(), template);
    expect(applied.title).toBe(template.title);
    expect(applied.invitation).toBe(template.invitation);
    // Applying a second template replaces the first template's stock title, not keep it.
    const retro = draftFromTemplate('retrospective');
    if (!retro) throw new Error('the retrospective template should exist');
    expect(applyTemplate(applied, retro).title).toBe(retro.title);
  });

  it('keeps a typed title and invitation when starting a new string', () => {
    const typed = setStringField(
      setStringField(draftOf(ONE_TWO_FOUR_ALL), 'title', 'Friday retro'),
      'invitation',
      'What should we change?',
    );
    const fresh = startFresh(typed);
    expect(fresh.title).toBe('Friday retro');
    expect(fresh.invitation).toBe('What should we change?');
    expect(fresh.entries).toEqual([]);
    expect(fresh.boards).toEqual(SHIPPED_BOARDS);
  });
});

describe('builder: draft from an accepted plan', () => {
  it('recovers the string, carry-overs and duration scale from a resolved plan', () => {
    const draft = draftFromPlan({
      id: 'agent-proposal',
      title: 'Friday retro',
      summary: 'A proposed string.',
      invitation: 'What should we change?',
      steps: [
        { structureId: ONE_TWO_FOUR_ALL, carryOver: [] },
        {
          structureId: FIFTEEN,
          invitation: 'What can we try?',
          carryOver: [{ fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' }],
        },
      ],
      structures: [
        {
          id: ONE_TWO_FOUR_ALL,
          steps: [
            { durationMs: 480_000 },
            { durationMs: 600_000 },
            { durationMs: 600_000 },
            { durationMs: 600_000 },
          ],
        },
        {
          id: FIFTEEN,
          steps: [{ durationMs: 180_000 }, { durationMs: 240_000 }, { durationMs: 120_000 }],
        },
      ],
    });
    expect(draft.id).toBe('agent-proposal');
    expect(draft.title).toBe('Friday retro');
    expect(draft.invitation).toBe('What should we change?');
    expect(draft.entries.map((entry) => entry.structureId)).toEqual([ONE_TWO_FOUR_ALL, FIFTEEN]);
    expect(draft.entries[0]?.durationMs).toBe(2000);
    expect(draft.entries[1]?.durationMs).toBe(1000);
    expect(draft.entries[1]?.invitation).toBe('What can we try?');
    expect(draft.entries[1]?.carryOver).toEqual([
      { fromArtifact: 'ideas', toArtifact: 'solo-notes', scope: 'own' },
    ]);
    expect(build(draft).ok).toBe(true);
  });

  it('falls back to the written pace when the plan carries no structure details', () => {
    const draft = draftFromPlan({
      id: 'x',
      title: 'X',
      summary: 's',
      invitation: 'i',
      steps: [{ structureId: ONE_TWO_FOUR_ALL, carryOver: [] }],
    });
    expect(draft.entries[0]?.durationMs).toBe(1000);
  });
});

describe('builder: tempo and gate consequences in plain words', () => {
  it('says when a sync step moves on and names the gate conditions an async one waits for', () => {
    expect(tempoConsequence({ kind: 'sync' })).toBe(
      'Next step opens when the step timer runs out.',
    );
    expect(
      tempoConsequence({
        kind: 'async',
        gate: { quorum: 'all', whenAllDone: true, silence: 'abstain' },
      }),
    ).toBe('Next step opens when everyone has contributed or everyone has marked done.');
    expect(
      tempoConsequence({
        kind: 'cohort',
        gate: { quorum: 3, hand: true, silence: 'abstain' },
      }),
    ).toBe('Each group moves on when 3 people have contributed or a facilitator moves on.');
  });

  it('derives each gate select consequence from its current value', () => {
    expect(deadlineModeConsequence('none')).toBe('No deadline closes this gate.');
    expect(deadlineModeConsequence('after', { afterMs: 86_400_000, silence: 'abstain' })).toBe(
      'This gate closes 1 day after the step starts.',
    );
    expect(deadlineModeConsequence('datetime')).toBe(
      'This gate closes at the date and time you set.',
    );
    expect(quorumConsequence(undefined)).toBe('The gate does not wait for contributors.');
    expect(quorumConsequence('all')).toBe('The gate closes once everyone has contributed.');
    expect(quorumConsequence({ allBut: 2 })).toBe(
      'The gate closes once everyone but 2 people have contributed.',
    );
    expect(silenceConsequence('abstain')).toBe(
      'People who add nothing by the deadline are recorded as abstaining.',
    );
    expect(silenceConsequence('not-yet')).toBe(
      'The gate keeps waiting for its quorum after the deadline.',
    );
  });
});
