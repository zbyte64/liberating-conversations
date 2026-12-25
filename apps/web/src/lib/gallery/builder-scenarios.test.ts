import { describe, expect, it } from 'vitest';

import { build } from '#lib/builder/build';
import { BUILDER_SCENARIOS, builderScenario, memoryBuilderStorage } from './builder-scenarios.js';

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
