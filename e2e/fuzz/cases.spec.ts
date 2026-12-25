import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { test } from '@playwright/test';

import type { FuzzCase } from './types';
import { runFuzz } from './walk';

/**
 * Fuzz cases pinned as regression tests: every `cases/*.json` is a `case.json` a fuzz run wrote
 * (see `random.spec.ts`), replayed gesture for gesture with every invariant checked. Give each
 * file a name that says what broke and a `note` that says why it is kept.
 */

const CASES = path.join(import.meta.dirname, 'cases');

for (const file of readdirSync(CASES)
  .filter((name) => name.endsWith('.json'))
  .sort()) {
  const label = path.basename(file, '.json');
  test(`fuzz case ${label}`, async ({ browser }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const fuzzCase = JSON.parse(readFileSync(path.join(CASES, file), 'utf8')) as FuzzCase;
    await runFuzz(browser, testInfo, { kind: 'replay', label, fuzzCase });
  });
}
