import { readFileSync } from 'node:fs';
import path from 'node:path';

import { test } from '@playwright/test';

import type { FuzzCase } from './types';
import { runFuzz } from './walk';

/**
 * The LS-string fuzzer: `pnpm fuzz`. Each run builds a random string in the builder, seats a
 * random room (0 to FUZZ_MAX_GUESTS guests on desktops, tablets and phones, light and dark,
 * some knocking late) and walks the string to its closing summary while everybody does random
 * things to each step's board. What every string must do is asserted at each state — including
 * that a person's marker post-it persists and keeps its size through the structure, and that
 * every page passes the visual checks in `probes/` (occlusion, containment, contrast,
 * targets, Face Rule, content sanity, stale drafts, privacy) — see `walk.ts`. Not part of
 * `pnpm test:e2e`: it is random by design.
 *
 *   pnpm fuzz                              one run on a fresh seed
 *   FUZZ_RUNS=8 pnpm fuzz --workers=4      eight runs, seeds counting up from a fresh one
 *   FUZZ_SEED=123 pnpm fuzz                run seed 123 again (same string and room)
 *   FUZZ_CASE=.cache/fuzz/123/case.json pnpm fuzz
 *                                          replay a run's recorded gestures exactly
 *   FUZZ_SHOTS=1 pnpm fuzz                 screenshot every page at every state; open
 *                                          .cache/fuzz/<seed>/index.html to review them
 *
 * Tuning: FUZZ_MAX_STRUCTURES (3), FUZZ_MAX_GUESTS (3), FUZZ_GESTURES per person per state (3),
 * FUZZ_RELOAD_CHANCE (0.05), FUZZ_JOIN_CHANCE (0.3), FUZZ_CHANGE_NEXT_CHANCE (0.25), FUZZ_OUT
 * (.cache/fuzz).
 *
 * Every run writes `case.json` and `report.json` to `.cache/fuzz/<seed>/`. A failing case
 * becomes a regression test by copying its `case.json` to `e2e/fuzz/cases/` (`cases.spec.ts`
 * replays them in the normal e2e suite), or by writing a focused spec from its recorded steps.
 */

const RUN_MS = 15 * 60_000;
const caseFile = process.env['FUZZ_CASE'];

if (caseFile) {
  const file = path.resolve(caseFile);
  test(`fuzz replay ${path.basename(path.dirname(file))}`, async ({ browser }, testInfo) => {
    test.setTimeout(RUN_MS);
    const fuzzCase = JSON.parse(readFileSync(file, 'utf8')) as FuzzCase;
    await runFuzz(browser, testInfo, {
      kind: 'replay',
      label: String(fuzzCase.seed),
      fuzzCase,
    });
  });
} else {
  // `playwright.fuzz.config.ts` fixes FUZZ_SEED before any worker starts, so every worker
  // lists the same tests.
  const base = Number(process.env['FUZZ_SEED']);
  if (!Number.isInteger(base)) throw new Error('FUZZ_SEED must be set: run `pnpm fuzz`');
  const runs = Math.max(1, Number(process.env['FUZZ_RUNS'] ?? 1));
  for (let index = 0; index < runs; index += 1) {
    const seed = (base + index) >>> 0;
    test(`fuzz seed ${seed}`, async ({ browser }, testInfo) => {
      test.setTimeout(RUN_MS);
      await runFuzz(browser, testInfo, { kind: 'random', seed });
    });
  }
}
