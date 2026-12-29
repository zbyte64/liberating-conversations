import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  expandedLsStringSchema,
  lsStringSchema,
  schemaEntries,
  structureDefinitionSchema,
  toJsonSchemas,
} from '../src/index.js';
import { oneTwoFourAll } from '../src/one-two-four-all.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SPEC_DIR = path.join(ROOT, 'spec', 'schemas');

describe('generated structure and string JSON Schemas', () => {
  const generated = toJsonSchemas();

  it('are committed and current (fails when a definition changed but the spec did not)', () => {
    const stale: string[] = [];
    for (const [name, content] of Object.entries(generated)) {
      const file = path.join(SPEC_DIR, name);
      if (!existsSync(file) || readFileSync(file, 'utf8') !== content) stale.push(name);
    }
    expect(stale, 'run `pnpm generate:schemas` and commit spec/schemas/').toEqual([]);
  });

  it('are draft 2020-12 documents with a relative $id under spec/schemas', () => {
    for (const [name, content] of Object.entries(generated)) {
      expect(content, name).toContain('"$schema": "https://json-schema.org/draft/2020-12/schema"');
      expect(content, name).toContain(`"$id": "spec/schemas/${name}"`);
      expect(content, name).not.toMatch(/"\$id": "https?:/);
    }
  });

  it('declare the seven schemas the spec README promises', () => {
    expect(Object.keys(generated).sort()).toEqual([
      'charter.schema.json',
      'expanded-string.schema.json',
      'ledger.schema.json',
      'room-rule.schema.json',
      'string.schema.json',
      'structure-plan.schema.json',
      'structure.schema.json',
    ]);
    expect(schemaEntries).toHaveLength(7);
  });

  it('describe the grouping rules agents can read', () => {
    const structure = generated['structure.schema.json'] ?? '';
    for (const kind of ['solo', 'pairs', 'groupsOf', 'merge', 'rotatePairs', 'stations', 'all']) {
      expect(structure, kind).toContain(`"const": "${kind}"`);
    }
    for (const field of ['durationMs', 'prompt', 'artifacts', 'visibility', 'attribution']) {
      expect(structure, field).toContain(`"${field}"`);
    }
  });

  it('validate the shipped 1-2-4-All definition and plain strings', () => {
    expect(structureDefinitionSchema.safeParse(oneTwoFourAll).success).toBe(true);
    expect(
      lsStringSchema.safeParse({
        id: 'one-two-four',
        title: 'One structure',
        summary: 'Just 1-2-4-All.',
        invitation: 'What now?',
        steps: [{ structureId: '1-2-4-all', carryOver: [] }],
      }).success,
    ).toBe(true);
    expect(
      expandedLsStringSchema.safeParse({
        string: {
          id: 'one-two-four',
          title: 'One structure',
          summary: 'Just 1-2-4-All.',
          invitation: 'What now?',
          steps: [{ structureId: '1-2-4-all', carryOver: [] }],
        },
        structures: [structureDefinitionSchema.parse(oneTwoFourAll)],
      }).success,
    ).toBe(true);
  });
});
