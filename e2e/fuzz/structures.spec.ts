import { test } from '@playwright/test';

import { STRUCTURES } from '../../packages/structures/src/index.js';
import { runFuzz } from './walk';

/**
 * The per-structure sweep: one deterministic room per shipped structure (a desktop facilitator
 * in light, a phone guest in dark and a tablet guest in light, none late), walked with zero
 * random gestures, no reloads, joins or change-next. Every structure gets the fuzzer's marker
 * notes and all of its invariants — including that a person's post-it stays visible through
 * every later step and round and in the summary, keeps its size from step to step, and that
 * every settled page passes the visual checks in `probes.ts` (occlusion, containment, contrast,
 * targets & affordance, Face Rule, content sanity, stale drafts, privacy). Part of the normal
 * e2e suite.
 */
for (const structure of STRUCTURES) {
  test(`structure sweep ${structure.id}`, async ({ browser }, testInfo) => {
    const steps = structure.steps.length;
    const rounds = structure.steps.reduce((sum, step) => sum + (step.rounds ?? 1), 0);
    // Three personas, longer rounds (Troika Consulting, Wise Crowds) and the visual probes need
    // more than the old flat five minutes.
    test.setTimeout(Math.max(6 * 60_000, 90_000 + (steps + rounds) * 20_000));
    await runFuzz(browser, testInfo, { kind: 'structure', structureId: structure.id });
  });
}
