import { describe, expect, it } from 'vitest';

import { build } from '#lib/builder/build';
import {
  BUILDER_PAGES,
  BUILDER_SCENARIOS,
  BUILDER_WALK,
  builderPage,
  builderPageOf,
  builderScenario,
  memoryBuilderStorage,
} from './builder-scenarios.js';

describe('gallery builder scenarios', () => {
  it('offers the empty, one-structure, four-structure and invalid drafts', () => {
    expect(BUILDER_SCENARIOS.map((scenario) => scenario.id)).toEqual([
      'empty',
      'one-structure',
      'four-structures',
      'problems',
    ]);
    expect(builderScenario('no-such-scenario')).toBeUndefined();
  });

  it('builds the valid scenarios and refuses the problems scenario with both issue levels', () => {
    const empty = builderScenario('empty');
    const one = builderScenario('one-structure');
    const four = builderScenario('four-structures');
    const problems = builderScenario('problems');
    if (!empty || !one || !four || !problems) throw new Error('missing scenario');
    expect(build(empty.draft).ok).toBe(false);
    expect(build(one.draft).ok).toBe(true);
    expect(one.draft.entries).toHaveLength(1);
    const builtFour = build(four.draft);
    expect(builtFour.ok).toBe(true);
    if (builtFour.ok) expect(builtFour.string.steps).toHaveLength(4);
    const builtProblems = build(problems.draft);
    expect(builtProblems.ok).toBe(false);
    if (!builtProblems.ok) {
      expect(builtProblems.issues.some((issue) => issue.index === -1)).toBe(true);
      expect(builtProblems.issues.some((issue) => issue.index === 1)).toBe(true);
    }
    expect(problems.draft.entries).toHaveLength(2);
  });

  it('puts the walk first and each draft on a page of its own, with no scenario id twice', () => {
    expect(BUILDER_PAGES.map((page) => page.id)).toEqual([
      'building',
      'empty',
      'one-structure',
      'four-structures',
      'problems',
    ]);
    const ids = BUILDER_PAGES.flatMap((page) => page.scenarios.map((scenario) => scenario.id));
    // A screen ID names the scenario alone, so two pages may never share one.
    expect(new Set(ids).size).toBe(ids.length);
    for (const scenario of BUILDER_WALK) {
      expect(builderPageOf(scenario.id)?.id).toBe('building');
      expect(builderScenario(scenario.id)).toBe(scenario);
    }
    expect(builderPage('building')?.scenarios).toBe(BUILDER_WALK);
    expect(builderPageOf('no-such-scenario')).toBeUndefined();
  });

  it('walks one string from a name to three wired, tuned structures', () => {
    const step = (id: string) => {
      const scenario = builderScenario(id);
      if (!scenario) throw new Error(`missing walk step ${id}`);
      return scenario.draft;
    };
    expect(step('build-name').entries).toHaveLength(0);
    expect(step('build-name').title).toBe('Team kickoff');
    // The second structure came from "Goes well next", so it arrives with a carry-over.
    expect(step('build-next').entries[1]?.carryOver.length).toBeGreaterThan(0);
    const tuned = step('build-tempo').entries[0];
    expect(tuned?.durationMs).toBe(1250);
    expect(Object.values(tuned?.tempo ?? {}).map((tempo) => tempo.kind)).toEqual(['async']);
    const ready = build(step('build-opener'));
    expect(ready.ok).toBe(true);
    if (ready.ok) {
      expect(ready.string.steps.map((entry) => entry.structureId)).toEqual([
        'impromptu-networking',
        '1-2-4-all',
        'fifteen-percent-solutions',
      ]);
    }
  });

  it('keeps the in-memory storage local to each scenario frame', () => {
    const storage = memoryBuilderStorage();
    expect(storage.getItem('key')).toBeNull();
    storage.setItem('key', 'value');
    expect(storage.getItem('key')).toBe('value');
    storage.removeItem('key');
    expect(storage.getItem('key')).toBeNull();
    expect(memoryBuilderStorage().getItem('key')).toBeNull();
  });
});
