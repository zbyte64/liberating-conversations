import { test } from '@playwright/test';

import { STRUCTURES } from '../../packages/structures/src/index.js';
import { runFuzz } from './walk';

/**
 * The per-structure sweep: one deterministic room per shipped structure (a desktop facilitator
 * and a phone guest, both light, neither late), walked with zero random gestures, no reloads,
 * joins or change-next. Every structure gets the fuzzer's marker notes and all its invariants,
 * including that a person's post-it stays visible through every later step and round and in the
 * summary, and keeps its size from step to step. Part of the normal e2e suite.
 */
for (const structure of STRUCTURES) {
  test(`structure sweep ${structure.id}`, async ({ browser }, testInfo) => {
    const steps = structure.steps.length;
    const rounds = structure.steps.reduce((sum, step) => sum + (step.rounds ?? 1), 0);
    // Long rounds (Troika Consulting, Wise Crowds) need longer than the old flat five minutes.
    test.setTimeout(Math.max(5 * 60_000, 60_000 + (steps + rounds) * 15_000));
    await runFuzz(browser, testInfo, { kind: 'structure', structureId: structure.id });
  });
}
