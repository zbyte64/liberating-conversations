/**
 * The engine is structure-agnostic (ROADMAP Phase 3 exit criterion: "Adding a fifth structure
 * needs only a definition file plus optional view components").
 *
 * That is a structural property, so it is guarded structurally rather than by reading code:
 *
 * 1. **No import of the library.** `src/` may not import `@libcon/structures` (or any relative
 *    path into it). The package is a *dev* dependency, used only by these tests to build the
 *    plans the engine is asked to run — so even if `src/` wanted the library, it could not
 *    resolve it in a production build. Its runtime dependency is `@libcon/protocol` (the wire
 *    vocabulary: envelopes, message bodies and the command schema), which names no structure
 *    either.
 * 2. **No structure ids.** No engine source file may mention a shipped structure's id. The
 *    engine sees ids only as opaque strings from the string a caller sends.
 * 3. **No structure-specific rule names.** The engine's vocabulary is generic (`merge`,
 *    `callout`, `rotatePairs`, `commitment`, …); it must not grow a case for a named
 *    structure, so no source file may contain one of the shipped titles.
 *
 * `test/fixture-structure.test.ts` proves the other half — that a structure the library has
 * never seen runs end to end through the engine with no engine change.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { STRUCTURES } from '@libcon/structures';

import { engineFixture } from './fixtures.js';

/** The engine package's own directory. */
const ENGINE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every `.ts` file under `src/`, as { path, text }. */
function sources(): { path: string; text: string }[] {
  const root = join(ENGINE_ROOT, 'src');
  const files: { path: string; text: string }[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts'))
        files.push({ path: full, text: readFileSync(full, 'utf8') });
    }
  };
  walk(root);
  return files;
}

/** The engine's package.json, parsed. */
function manifest(): {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
} {
  return JSON.parse(readFileSync(join(ENGINE_ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
}

describe('the engine is structure-agnostic', () => {
  it('has sources to guard (the guard is not vacuous)', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(5);
    expect(files.some((file) => file.path.endsWith('commands/index.ts'))).toBe(true);
  });

  it('imports no structure library', () => {
    for (const file of sources()) {
      const imports = [...file.text.matchAll(/from\s+'([^']+)'/g)].map(
        (match) => match[1] as string,
      );
      for (const specifier of imports) {
        expect(specifier, `${file.path} imports ${specifier}`).not.toContain('@libcon/structures');
        expect(specifier, `${file.path} imports ${specifier}`).not.toContain('structures/src');
      }
    }
  });

  it('names no structure id in its sources', () => {
    // Ids of the shipped library plus the engine's own test fixture: a structure id is data
    // that arrives with a string, never a constant the engine knows. The engine's own
    // vocabulary `next-step` is a *run mode* of a string entry, not a structure id, so it is
    // excluded by looking for the id as a whole word rather than a substring.
    const ids = [...STRUCTURES.map((structure) => structure.id), engineFixture.id];
    for (const file of sources()) {
      for (const id of ids) {
        const mention = new RegExp(`(^|[^a-z0-9-])${id}([^a-z0-9-]|$)`, 'm');
        // `next-step` is the engine's run mode; the shipped structure of the same name is a
        // different thing, and the engine must not know it. Only its own mode may appear.
        if (id === 'next-step') continue;
        expect(mention.test(file.text), `${file.path} mentions the structure ${id}`).toBe(false);
      }
    }
  });

  it('names no structure title in its sources', () => {
    const titles = STRUCTURES.map((structure) => structure.title);
    for (const file of sources()) {
      for (const title of titles) {
        expect(file.text.includes(title), `${file.path} mentions the title ${title}`).toBe(false);
      }
    }
  });

  it('keeps the structure library out of its runtime dependencies', () => {
    const packageJson = manifest();
    expect(packageJson.dependencies?.['@libcon/structures']).toBeUndefined();
    // It is still a dev dependency, so the tests can build the plans they run.
    expect(packageJson.devDependencies?.['@libcon/structures']).toBeDefined();
  });
});
