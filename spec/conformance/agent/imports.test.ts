/**
 * The guard that makes the conformance agent meaningful: it may import nothing but Node
 * built-ins. If it imported a workspace package, the test would prove the repository works
 * against itself — not that the spec is implementable from the documents alone.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./spec-agent.mjs', import.meta.url), 'utf8');

describe('the spec-only agent', () => {
  it('imports only Node built-ins', () => {
    const specifiers = [...source.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gms)].map(
      (match) => match[1],
    );
    expect(specifiers).toEqual(['node:crypto']);
  });

  it('never reaches into the workspace packages or the app', () => {
    expect(source).not.toMatch(/from\s+['"][^'"]*@libcon\//);
    expect(source).not.toMatch(/from\s+['"][^'"]*packages\//);
    expect(source).not.toMatch(/from\s+['"][^'"]*apps\//);
    expect(source).not.toMatch(/\bimport\s*\(/);
  });
});
