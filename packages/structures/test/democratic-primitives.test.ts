/**
 * Schema and plan-mapping contracts for ADR 0035: chains (§4), side boards (§5), generalised
 * routing (§9), commitment v2 (§11), open seats (§13) and `depends-on` links (§14).
 */
import { describe, expect, it } from 'vitest';

import {
  LINK_RELATIONS,
  findStructure,
  parseLsString,
  readStringFile,
  structureDefinitionSchema,
  summarizeStructure,
  toExpandedString,
  toStringFile,
  type StructureDefinition,
  type StructureInput,
} from '../src/index.js';

function tiny(step: Record<string, unknown>): StructureInput {
  return {
    id: 'tiny',
    title: 'Tiny',
    summary: 'One step.',
    attribution: { authors: 'Us', url: 'https://example.test/' },
    invitation: 'Say hello.',
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Think.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [{ id: 'notes', kind: { kind: 'notes' }, label: 'Notes' }],
        ...step,
      },
    ],
  } as StructureInput;
}

const valid = (step: Record<string, unknown>): boolean =>
  structureDefinitionSchema.safeParse(tiny(step)).success;

describe('§14 links relations', () => {
  it('includes depends-on and accepts it on a links artifact', () => {
    expect(LINK_RELATIONS).toContain('depends-on');
    expect(
      valid({
        artifacts: [
          { id: 'parts', kind: { kind: 'notes' }, label: 'Parts' },
          {
            id: 'links',
            kind: { kind: 'links', between: 'parts', relations: ['depends-on'] },
            label: 'Links',
          },
        ],
      }),
    ).toBe(true);
  });
});

describe('§4 same-artifact chains', () => {
  const cards = (kind: Record<string, unknown>) => ({
    artifacts: [{ id: 'cards', kind, label: 'Cards' }],
  });

  it('accepts self-attach with a depth of 2 to 12', () => {
    expect(valid(cards({ kind: 'notes', attachTo: 'cards', depth: 2 }))).toBe(true);
    expect(valid(cards({ kind: 'notes', attachTo: 'cards', depth: 12 }))).toBe(true);
    expect(valid(cards({ kind: 'notes', attachTo: 'cards' }))).toBe(true);
  });

  it('refuses depth outside 2–12 or without a self-attach', () => {
    expect(valid(cards({ kind: 'notes', attachTo: 'cards', depth: 1 }))).toBe(false);
    expect(valid(cards({ kind: 'notes', attachTo: 'cards', depth: 13 }))).toBe(false);
    expect(valid(cards({ kind: 'notes', depth: 3 }))).toBe(false);
    expect(
      valid({
        artifacts: [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          { id: 'cards', kind: { kind: 'notes', attachTo: 'ideas', depth: 3 }, label: 'Cards' },
        ],
      }),
    ).toBe(false);
  });
});

describe('§11 commitment v2', () => {
  it('accepts due and joinable, and Next Step declares both', () => {
    expect(
      valid({
        artifacts: [
          {
            id: 'promise',
            kind: { kind: 'commitment', due: true, joinable: true },
            label: 'Promise',
          },
        ],
      }),
    ).toBe(true);
    const next = findStructure('next-step') as StructureDefinition;
    const kind = next.steps[0]?.artifacts[0]?.kind;
    expect(kind).toMatchObject({ kind: 'commitment', due: true, joinable: true });
  });
});

describe('§9 generalised routing', () => {
  const buildArtifacts = [
    { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
    { id: 'builds', kind: { kind: 'notes', attachTo: 'ideas' }, label: 'Builds' },
  ];

  it('defaults rating routing to rate/rotate and accepts build/shuffle', () => {
    const rate = structureDefinitionSchema.parse(
      tiny({
        artifacts: [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          {
            id: 'scores',
            kind: { kind: 'rating', of: 'ideas', scale: 5 },
            label: 'Scores',
            held: true,
          },
        ],
        routing: { of: 'ideas', round: 1 },
      }),
    );
    expect(rate.steps[0]?.routing).toEqual({
      of: 'ideas',
      round: 1,
      action: 'rate',
      deal: 'rotate',
    });
    const build = structureDefinitionSchema.parse(
      tiny({
        artifacts: buildArtifacts,
        routing: { of: 'ideas', round: 2, action: 'build', deal: 'shuffle' },
      }),
    );
    expect(build.steps[0]?.routing).toEqual({
      of: 'ideas',
      round: 2,
      action: 'build',
      deal: 'shuffle',
    });
  });

  it('refuses a build step without an attaching notes artifact or with a rating', () => {
    expect(
      valid({
        artifacts: [{ id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' }],
        routing: { of: 'ideas', round: 1, action: 'build' },
      }),
    ).toBe(false);
    expect(
      valid({
        artifacts: [
          ...buildArtifacts,
          {
            id: 'scores',
            kind: { kind: 'rating', of: 'ideas', scale: 5 },
            label: 'Scores',
            held: true,
          },
        ],
        routing: { of: 'ideas', round: 1, action: 'build' },
      }),
    ).toBe(false);
    expect(
      valid({
        artifacts: buildArtifacts,
        routing: { of: 'ideas', round: 1, action: 'rate' },
      }),
    ).toBe(false);
  });
});

describe('§13 open seats', () => {
  it('accepts roles open with seats 1–8 in an all-hands step and preserves defaults', () => {
    const parsed = structureDefinitionSchema.parse(
      tiny({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats: 4 } }),
    );
    expect(
      valid({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats: 1 } }),
      'one open seat is allowed',
    ).toBe(true);
    expect(parsed.steps[0]?.roles).toEqual({ round: 1, pick: 'open', seats: 4 });
    expect(valid({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'rotate' } })).toBe(true);
    expect(valid({ grouping: { kind: 'all' }, roles: { round: 0, pick: 'chosen' } })).toBe(true);
  });

  it('refuses misses on seats, round, grouping and other picks', () => {
    expect(valid({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open' } })).toBe(false);
    for (const seats of [0, 9]) {
      expect(valid({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'open', seats } })).toBe(
        false,
      );
    }
    expect(valid({ grouping: { kind: 'all' }, roles: { round: 2, pick: 'open', seats: 3 } })).toBe(
      false,
    );
    expect(
      valid({
        grouping: { kind: 'groupsOf', min: 2, max: 3 },
        roles: { round: 1, pick: 'open', seats: 3 },
      }),
    ).toBe(false);
    expect(
      valid({ grouping: { kind: 'all' }, roles: { round: 1, pick: 'rotate', seats: 3 } }),
    ).toBe(false);
    expect(
      valid({ grouping: { kind: 'all' }, roles: { round: 0, pick: 'chosen', seats: 3 } }),
    ).toBe(false);
  });
});

describe('§5 side boards and plan mapping', () => {
  const boards = [
    { id: 'parking-lot', label: 'Parking lot', prompt: 'What is out of scope?' },
    { id: 'agreements', label: 'Agreements' },
  ];

  function stringWithBoards(extra: Record<string, unknown> = {}) {
    return {
      id: 'board-string',
      title: 'Board string',
      summary: 'One structure with boards.',
      invitation: 'What shall we work on?',
      steps: [{ structureId: '1-2-4-all' }],
      boards,
      ...extra,
    };
  }

  it('validates 0–3 unique kebab boards with labels and prompts', () => {
    expect(parseLsString(stringWithBoards()).boards).toEqual(boards);
    expect(parseLsString({ ...stringWithBoards(), boards: [] }).boards).toEqual([]);
    expect(
      parseLsString({
        ...stringWithBoards(),
        boards: [
          { id: 'one', label: 'One' },
          { id: 'two', label: 'Two' },
          { id: 'three', label: 'Three' },
        ],
      }).boards,
    ).toHaveLength(3);
  });

  it('refuses too many, duplicate or malformed boards', () => {
    const parse = (bad: unknown) => parseLsString({ ...stringWithBoards(), boards: bad });
    expect(() =>
      parse([
        { id: 'one', label: 'One' },
        { id: 'two', label: 'Two' },
        { id: 'three', label: 'Three' },
        { id: 'four', label: 'Four' },
      ]),
    ).toThrow();
    expect(() =>
      parse([
        { id: 'same', label: 'One' },
        { id: 'same', label: 'Two' },
      ]),
    ).toThrow();
    expect(() => parse([{ id: 'Bad Id', label: 'One' }])).toThrow();
    expect(() => parse([{ id: 'one', label: '' }])).toThrow();
    expect(() => parse([{ id: 'one', label: 'x'.repeat(49) }])).toThrow();
    expect(() => parse([{ id: 'one', label: 'One', prompt: 'x'.repeat(201) }])).toThrow();
  });

  const definition = structureDefinitionSchema.parse({
    id: 'primitive-structure',
    title: 'Primitive structure',
    summary: 'Exercises every ADR 0035 plan field.',
    attribution: { authors: 'Tests', url: 'https://example.test/primitive' },
    invitation: 'What do we carry?',
    steps: [
      {
        id: 'one',
        title: 'One',
        prompt: 'Write and promise.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'cards',
            kind: { kind: 'notes', attachTo: 'cards', depth: 4 },
            label: 'Cards',
          },
          {
            id: 'promise',
            kind: { kind: 'commitment', due: true, joinable: true },
            label: 'Promise',
          },
          {
            id: 'links',
            kind: { kind: 'links', between: 'cards', relations: ['depends-on'] },
            label: 'Links',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'two',
        title: 'Two',
        prompt: 'Take a seat.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        roles: { round: 1, pick: 'open', seats: 3 },
        artifacts: [],
        visibility: 'all',
      },
      {
        id: 'three',
        title: 'Three',
        prompt: 'Build on a routed card.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          { id: 'ideas', kind: { kind: 'notes' }, label: 'Ideas' },
          { id: 'builds', kind: { kind: 'notes', attachTo: 'ideas' }, label: 'Builds' },
        ],
        visibility: 'all',
        routing: { of: 'ideas', round: 1, action: 'build', deal: 'shuffle' },
      },
    ],
  });

  it('writes every new field into the plan and round-trips it through a string file', () => {
    const plan = summarizeStructure(definition);
    expect(plan.steps[0]?.artifacts[0]).toMatchObject({ attachTo: 'cards', depth: 4 });
    expect(plan.steps[0]?.artifacts[1]).toMatchObject({ due: true, joinable: true });
    expect(plan.steps[0]?.artifacts[2]).toMatchObject({ relations: ['depends-on'] });
    expect(plan.steps[1]?.roles).toEqual({ round: 1, pick: 'open', seats: 3 });
    expect(plan.steps[2]?.routing).toEqual({
      of: 'ideas',
      round: 1,
      action: 'build',
      deal: 'shuffle',
    });
    const string = parseLsString({
      ...stringWithBoards(),
      steps: [{ structureId: definition.id }],
    });
    const resolve = (id: string) => (id === definition.id ? definition : findStructure(id));
    const file = toStringFile(string, resolve);
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file).toEqual(file);
    expect(read.file.string.boards).toEqual(boards);
    expect(read.file.structures[0]?.steps[1]?.roles).toEqual({
      round: 1,
      pick: 'open',
      seats: 3,
    });
    expect(read.file.structures[0]?.steps[2]?.routing).toEqual({
      of: 'ideas',
      round: 1,
      action: 'build',
      deal: 'shuffle',
    });
    const expanded = toExpandedString(string, resolve);
    expect(expanded.string.boards).toEqual(boards);
  });
});
