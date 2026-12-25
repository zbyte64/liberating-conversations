/**
 * LS strings as JSON files (Phase 3 exit criterion 3.2, the unit half): a string written by
 * the builder round-trips through export and import to a deeply equal, schema-valid result,
 * and a file that cannot be trusted is refused with a reason rather than half-imported.
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_BOARD_SVG_BYTES,
  PROTOCOL_VERSION,
  generateRoomKey,
  parseEnvelopeJson,
  sealMessage,
} from '@libcon/protocol';

import {
  CRITICAL_UNCERTAINTIES_ID,
  ECOCYCLE_PLANNING_ID,
  FIFTEEN_PERCENT_SOLUTIONS_ID,
  MAX_STRING_BOARD_BYTES,
  SPIRAL_JOURNAL_ID,
  STRING_FILE_FORMAT,
  STRING_FILE_VERSION,
  boardsBytes,
  checkCarryOvers,
  expandedLsStringSchema,
  findStructure,
  instantiateString,
  kickoffString,
  lsStringSchema,
  parseLsString,
  plansFor,
  readStringFile,
  retrospectiveString,
  structureDefinitionSchema,
  summarizeStructure,
  toExpandedString,
  toStringFile,
  type LsString,
  type StructureInput,
} from '../src/index.js';

const resolve = findStructure;

/** A string a planner would make in the builder: two entries, one carry, one prompt. */
function built(): ReturnType<typeof parseLsString> {
  return parseLsString({
    id: 'my-kickoff',
    title: 'My kickoff',
    summary: 'Two structures, one carry-over.',
    invitation: 'What should this team start doing?',
    steps: [
      { structureId: '1-2-4-all', prompt: 'Keep it to meetings.' },
      {
        structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
        carryOver: [{ fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' }],
        durationMs: 600_000,
      },
    ],
  });
}

describe('export → import', () => {
  it('round-trips a builder-made string to a deeply equal file', () => {
    const string = built();
    const file = toStringFile(string, resolve);
    const text = JSON.stringify(file, null, 2);
    const read = readStringFile(text);
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file).toEqual(file);
    expect(read.file.string).toEqual(string);
    expect(read.file.format).toBe(STRING_FILE_FORMAT);
    expect(read.file.version).toBe(STRING_FILE_VERSION);
  });

  it('round-trips both starter templates', () => {
    for (const string of [kickoffString(), retrospectiveString()]) {
      const file = toStringFile(string, resolve);
      const read = readStringFile(JSON.stringify(file));
      expect(read.ok, string.id).toBe(true);
      if (read.ok) expect(read.file.string).toEqual(string);
    }
  });

  it('carries a structure’s SVG boards into its plan and through a file round-trip', () => {
    const string = parseLsString({
      id: 'board-string',
      title: 'Board string',
      summary: 'One structure with an SVG board.',
      invitation: 'What sits on the board?',
      steps: [{ structureId: ECOCYCLE_PLANNING_ID }],
    });
    const file = toStringFile(string, resolve);
    expect(file.structures[0]?.boards?.[0]?.id).toBe('ecocycle');
    expect(file.structures[0]?.boards?.[0]?.svg).toContain('data-zone="rigidity-trap"');
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file.structures[0]?.boards).toEqual(file.structures[0]?.boards);
  });

  it('records the team conditions a structure tends and reads them back', () => {
    const string = parseLsString({
      id: 'team-conditions-string',
      title: 'Team conditions string',
      summary: 'One structure tending a team condition.',
      invitation: 'Where can we get help?',
      steps: [{ structureId: 'troika-consulting' }],
    });
    const file = toStringFile(string, resolve);
    expect(file.structures[0]?.tends).toEqual(['support']);
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file.structures[0]?.tends).toEqual(['support']);
    // A structure with no team-condition tags omits the field from its plan.
    const plain = parseLsString({
      id: 'plain-string',
      title: 'Plain string',
      summary: 'One structure with no team-condition tags.',
      invitation: 'What shall we do?',
      steps: [{ structureId: 'impromptu-networking' }],
    });
    expect(toStringFile(plain, resolve).structures[0]?.tends).toBeUndefined();
  });

  it('writes a file whose string validates against the published schema', () => {
    const file = toStringFile(built(), resolve);
    expect(lsStringSchema.safeParse(file.string).success).toBe(true);
    // The plans are what the engine reads: ids, steps, artifacts, grouping kinds.
    for (const plan of file.structures) {
      expect(plan.steps.length, plan.id).toBeGreaterThan(0);
      for (const step of plan.steps) {
        expect(typeof step.grouping.kind, plan.id).toBe('string');
        for (const artifact of step.artifacts) expect(typeof artifact.kind, plan.id).toBe('string');
      }
    }
  });

  it('freezes what it hands back, so the builder cannot mutate a session definition', () => {
    const file = toStringFile(built(), resolve);
    expect(Object.isFrozen(file)).toBe(true);
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(Object.isFrozen(read.file.string.steps)).toBe(true);
  });

  it('keeps options a newer minor file adds, and ignores unknown ones', () => {
    const file = toStringFile(built(), resolve);
    const text = JSON.stringify({ ...file, future: { note: 'ignored' } });
    const read = readStringFile(text);
    expect(read.ok).toBe(true);
  });
});

describe('import refuses what it cannot trust', () => {
  const valid = (): Record<string, unknown> =>
    JSON.parse(JSON.stringify(toStringFile(built(), resolve))) as Record<string, unknown>;

  it('rejects text that is not JSON', () => {
    expect(readStringFile('not json at all')).toEqual({
      ok: false,
      error: 'That file is not JSON.',
    });
  });

  it('rejects a document that is not a string file', () => {
    const read = readStringFile(JSON.stringify({ hello: 'world' }));
    expect(read.ok).toBe(false);
  });

  it('rejects an unsupported file version', () => {
    const read = readStringFile(JSON.stringify({ ...valid(), version: '1.0' }));
    expect(read.ok ? '' : read.error).toMatch(/Unsupported string file version/);
  });

  it('rejects a string that does not validate', () => {
    const document = valid();
    const read = readStringFile(
      JSON.stringify({ ...document, string: { ...(document['string'] as object), steps: [] } }),
    );
    expect(read.ok ? '' : read.error).toMatch(/does not validate/);
  });

  it('rejects a file missing the structure its string uses', () => {
    const document = valid();
    const read = readStringFile(JSON.stringify({ ...document, structures: [] }));
    expect(read.ok ? '' : read.error).toBe('That file is missing the structure 1-2-4-all.');
  });

  it('rejects a file that lists the same structure twice', () => {
    const document = valid();
    const structures = document['structures'] as unknown[];
    const read = readStringFile(
      JSON.stringify({ ...document, structures: [structures[0], structures[0]] }),
    );
    expect(read.ok ? '' : read.error).toMatch(/twice/);
  });
});

describe('the engine-facing plans', () => {
  it('plans every distinct structure once, in first-use order', () => {
    const plans = plansFor(kickoffString(), resolve);
    expect(plans.map((plan) => plan.id)).toEqual([
      'impromptu-networking',
      '1-2-4-all',
      FIFTEEN_PERCENT_SOLUTIONS_ID,
    ]);
    expect(plans).toHaveLength(3);
  });

  it('pairs every entry with its plan', () => {
    const string = built();
    const entries = instantiateString(string, plansFor(string, resolve));
    expect(entries.map((entry) => [entry.index, entry.plan.id])).toEqual([
      [0, '1-2-4-all'],
      [1, FIFTEEN_PERCENT_SOLUTIONS_ID],
    ]);
    expect(entries[1]?.step.durationMs).toBe(600_000);
  });

  it("expands a string into the spec's expanded form", () => {
    const expanded = toExpandedString(built(), resolve);
    expect(expandedLsStringSchema.safeParse(expanded).success).toBe(true);
    for (const structure of expanded.structures) {
      expect(structureDefinitionSchema.safeParse(structure).success, structure.id).toBe(true);
    }
  });

  it('reports a carry-over that names an artifact nobody collects', () => {
    const string = parseLsString({
      id: 'bad-carry',
      title: 'Bad carry',
      summary: 'Names an artifact nobody collects.',
      invitation: 'Question?',
      steps: [
        { structureId: '1-2-4-all' },
        {
          structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
          carryOver: [{ fromArtifact: 'ghost', toArtifact: 'solo-notes' }],
        },
      ],
    });
    const issues = checkCarryOvers(string, plansFor(string, resolve));
    expect(issues).toEqual([{ index: 1, message: '1-2-4-all collects no ghost' }]);
  });

  it('reports an own carry-over from a group artifact, which would move nothing', () => {
    const carryHarvest = (scope: 'own' | 'group') =>
      parseLsString({
        id: 'harvest-carry',
        title: 'Harvest carry',
        summary: 'Carries the 1-2-4-All harvest into 15% Solutions.',
        invitation: 'Question?',
        steps: [
          { structureId: '1-2-4-all' },
          {
            structureId: FIFTEEN_PERCENT_SOLUTIONS_ID,
            carryOver: [{ fromArtifact: 'harvest', toArtifact: 'solo-notes', scope }],
          },
        ],
      });
    const own = carryHarvest('own');
    expect(checkCarryOvers(own, plansFor(own, resolve))).toEqual([
      { index: 1, message: '1-2-4-all’s harvest belongs to groups; carry it with scope group' },
    ]);
    const group = carryHarvest('group');
    expect(checkCarryOvers(group, plansFor(group, resolve))).toEqual([]);
  });

  it('refuses a carry-over into a facilitator-only framing artifact', () => {
    const string = parseLsString({
      id: 'framing-carry',
      title: 'Framing carry',
      summary: 'Tries to pass cards into a facilitator framing artifact.',
      invitation: 'Question?',
      steps: [
        { structureId: 'nine-whys' },
        {
          structureId: 'fishbowl',
          carryOver: [{ fromArtifact: 'whys', toArtifact: 'question' }],
        },
      ],
    });
    const issues = checkCarryOvers(string, plansFor(string, resolve));
    expect(issues).toEqual([
      {
        index: 1,
        message: 'fishbowl’s question is the facilitator’s framing; it cannot receive cards',
      },
    ]);
  });
});

describe('what a declared surface needs from the plan (Phase 7)', () => {
  const decorated = structureDefinitionSchema.parse({
    id: 'decorated',
    title: 'Decorated',
    summary: 'A structure that declares a surface and holds its submissions.',
    attribution: { authors: 'Us', url: 'https://example.test/decorated' },
    invitation: 'What is your idea?',
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Write one idea.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [{ id: 'ideas', kind: { kind: 'notes' }, label: 'Our idea', held: true }],
      },
    ],
  });
  const decoratedString = parseLsString({
    id: 'decorated-string',
    title: 'Decorated string',
    summary: 'One decorated structure.',
    invitation: 'What is your idea?',
    steps: [{ structureId: 'decorated' }],
  });
  it('records the declared surface and a held submission in the plan', () => {
    const plan = summarizeStructure({
      ...decorated,
      steps: [
        {
          ...(decorated.steps[0] as (typeof decorated)['steps'][number]),
          surface: { component: 'chatterfall', artifacts: ['ideas'] },
        },
      ],
    });
    expect(plan.steps[0]?.surface).toEqual({ component: 'chatterfall', artifacts: ['ideas'] });
    expect(plan.steps[0]?.artifacts[0]).toMatchObject({ label: 'Our idea', held: true });
  });

  it('leaves the surface off a step that declares none', () => {
    expect(summarizeStructure(decorated).steps[0]?.surface).toBeUndefined();
  });

  it('carries surface, label and held through a file round-trip', () => {
    const file = toStringFile(decoratedString, (id) =>
      id === 'decorated' ? decorated : undefined,
    );
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file).toEqual(file);
    expect(read.file.structures[0]?.steps[0]?.artifacts[0]).toMatchObject({
      label: 'Our idea',
      held: true,
    });
  });
});

describe('older string files take the current library plans (ADR 0040 §10)', () => {
  interface StoredStep {
    surface?: Record<string, unknown>;
  }
  interface StoredStructure {
    id: string;
    boards?: unknown[];
    steps: StoredStep[];
  }
  interface StoredFile {
    version: string;
    structures: StoredStructure[];
  }

  const stringOf = (structureId: string, id: string) =>
    parseLsString({
      id,
      title: 'Old saved string',
      summary: 'Saved before boards existed.',
      invitation: 'What should we revisit?',
      steps: [{ structureId }],
    });

  const oldFile = (structureId: string, id: string, template: string): StoredFile => {
    const stored = JSON.parse(
      JSON.stringify(toStringFile(stringOf(structureId, id), resolve)),
    ) as StoredFile;
    stored.version = '0.1';
    for (const structure of stored.structures) {
      delete structure.boards;
      for (const step of structure.steps) {
        if (step.surface === undefined) continue;
        step.surface = {
          component: 'template-board',
          template,
          artifacts: step.surface['artifacts'],
          ...(step.surface['highlight'] !== undefined
            ? { highlight: step.surface['highlight'] }
            : {}),
        };
      }
    }
    return stored;
  };

  it('reads a 0.1 file whose plans use a layout as the current library plan', () => {
    const read = readStringFile(
      JSON.stringify(oldFile(ECOCYCLE_PLANNING_ID, 'old-ecocycle', 'ecocycle')),
    );
    if (!read.ok) throw new Error(read.error);
    const structure = read.file.structures[0];
    expect(structure?.boards?.[0]?.id).toBe('ecocycle');
    const steps = structure?.steps ?? [];
    expect(steps[0]?.surface).toMatchObject({
      component: 'template-board',
      board: 'ecocycle',
    });
    expect(steps.find((step) => step.id === 'traps')?.surface).toMatchObject({
      highlight: ['rigidity-trap', 'scarcity-trap'],
    });
    expect(JSON.stringify(steps)).not.toContain('"layout"');
    expect(JSON.stringify(steps)).not.toContain('"template"');
  });

  it('gives an old scenario-matrix plan the current slots board', () => {
    const stored = oldFile(CRITICAL_UNCERTAINTIES_ID, 'old-critical', 'scenario-matrix');
    for (const structure of stored.structures) {
      for (const step of structure.steps) {
        if (step.surface?.['component'] !== 'template-board') continue;
        step.surface['axesFrom'] = 'axis-dots';
      }
    }
    const read = readStringFile(JSON.stringify(stored));
    if (!read.ok) throw new Error(read.error);
    const structure = read.file.structures[0];
    const board = structure?.boards?.find((candidate) => candidate.id === 'scenario-matrix');
    expect(board?.slots).toEqual([
      { id: 'x-title', from: { artifact: 'axis-dots', rank: 1 } },
      { id: 'y-title', from: { artifact: 'axis-dots', rank: 2 } },
    ]);
    const scenario = structure?.steps.find((step) => step.id === 'scenarios');
    expect(scenario?.surface).toMatchObject({
      component: 'template-board',
      board: 'scenario-matrix',
    });
    expect(JSON.stringify(structure?.steps)).not.toContain('axesFrom');
  });

  it('refreshes a 0.2 file whose library plan still names a layout', () => {
    const stored = oldFile(ECOCYCLE_PLANNING_ID, 'old-ecocycle', 'ecocycle');
    stored.version = STRING_FILE_VERSION;
    const read = readStringFile(JSON.stringify(stored));
    if (!read.ok) throw new Error(read.error);
    expect(read.file.structures[0]?.boards?.[0]?.id).toBe('ecocycle');
  });
});

describe('the Spiral Journal status and zone fields survive a file round-trip', () => {
  const journal = parseLsString({
    id: 'journal-string',
    title: 'Journal string',
    summary: 'One Spiral Journal.',
    invitation: 'What is on your mind?',
    steps: [{ structureId: SPIRAL_JOURNAL_ID }],
  });

  it('carries statuses, marker, carry filter and active zone through a file round-trip', () => {
    const file = toStringFile(journal, resolve);
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file).toEqual(file);
    const structure = read.file.structures.find((entry) => entry.id === SPIRAL_JOURNAL_ID);
    const steps = structure?.steps ?? [];
    expect(steps.find((step) => step.id === 'protect')?.surface).toMatchObject({
      activeZone: 'top-left',
      pages: true,
    });
    expect(steps.find((step) => step.id === 'circle')?.artifacts[0]).toMatchObject({
      statuses: ['circled'],
      marker: 'author',
    });
    expect(steps.find((step) => step.id === 'share')?.artifacts[0]).toMatchObject({
      carryStatus: ['circled'],
    });
  });
});

const encoder = new TextEncoder();

/** An SVG of at least `bytes` UTF-8 bytes: whitespace padding inside root <svg>. */
function svgOfBytes(bytes: number, filler = ' '): string {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">';
  const close = '</svg>';
  const pad = bytes - encoder.encode(open).length - encoder.encode(close).length;
  if (pad < 0) throw new Error(`cannot pad an SVG to ${bytes} bytes`);
  return `${open}${filler.repeat(pad)}${close}`;
}

/** A structure whose boards fill the whole-string budget, or exceed it by one small board. */
function hugeStructure(boardCount: number): StructureInput {
  return {
    id: 'x-huge',
    title: 'Huge board string',
    summary: 'A structure whose boards fill the string budget.',
    attribution: { authors: 'Tests', url: 'https://example.test/huge' },
    invitation: 'What is on the board?',
    boards: Array.from({ length: boardCount }, (_, index) => ({
      id: `board-${index}`,
      title: `Board ${index}`,
      svg:
        index < 4
          ? svgOfBytes(MAX_BOARD_SVG_BYTES)
          : '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    })),
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Write.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            scope: 'participant',
            carry: 'own',
            label: 'My notes',
          },
        ],
      },
    ],
  };
}

const hugeDefinition = structureDefinitionSchema.parse(hugeStructure(4));

const hugeString = parseLsString({
  id: 'huge-string',
  title: 'Huge board string',
  summary: 'The largest boards a string may carry.',
  invitation: 'What is on the board?',
  steps: [{ structureId: 'x-huge' }],
  structures: [hugeStructure(4)],
});

const resolveHuge = (id: string) => (id === 'x-huge' ? hugeDefinition : undefined);

describe('the whole-string board budget (ADR 0040 §8)', () => {
  it('accepts boards totalling exactly 192 KiB', () => {
    const plans = plansFor(hugeString, resolveHuge);
    expect(boardsBytes(plans[0]?.boards ?? [])).toBe(MAX_STRING_BOARD_BYTES);
  });

  it('refuses plans, expanded strings and files whose boards exceed 192 KiB', () => {
    const over = structureDefinitionSchema.parse(hugeStructure(5));
    const resolveOver = (id: string) => (id === 'x-huge' ? over : undefined);
    expect(() => plansFor(hugeString, resolveOver)).toThrow(/over the 196608-byte limit/);
    expect(() => toExpandedString(hugeString, resolveOver)).toThrow(/over the 196608-byte limit/);

    const file = JSON.parse(JSON.stringify(toStringFile(hugeString, resolveHuge))) as {
      string: { structures?: Array<{ boards?: Array<Record<string, unknown>> }> };
    };
    file.string.structures?.[0]?.boards?.push({
      id: 'board-extra',
      title: 'Board extra',
      svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    });
    const read = readStringFile(JSON.stringify(file));
    expect(read.ok ? '' : read.error).toMatch(/over the 196608-byte limit/);
  });

  it('seals a snapshot of the largest allowed string inside the 512 KiB envelope', async () => {
    const plan = summarizeStructure(hugeDefinition);
    const state = {
      sessionId: 'room_huge_boards_0001',
      seq: 0,
      string: {
        id: hugeString.id,
        title: hugeString.title,
        summary: hugeString.summary,
        invitation: hugeString.invitation,
        steps: [{ structureId: 'x-huge', run: 'full', carryOver: [] }],
        structures: [plan],
      },
    };
    const roomKey = generateRoomKey();
    const roomId = 'room_huge_boards_0001';
    const envelope = await sealMessage(
      roomKey,
      { v: PROTOCOL_VERSION, roomId, from: 'p1', seq: 1, type: 'relay' },
      {
        type: 'flow-snapshot',
        seq: 1,
        clock: { offset: 0, age: 0 },
        snapshot: { seq: 0, at: 0, state },
      },
    );
    const text = JSON.stringify(envelope);
    expect(text.length).toBeLessThanOrEqual(512 * 1024);
    expect(parseEnvelopeJson(text)).not.toBeNull();
  });
});

describe('cadence survives a string file and the expanded string', () => {
  const string = parseLsString({
    id: 'cadence-string',
    title: 'Cadence string',
    summary: 'A weekly retro.',
    invitation: 'How did the week go?',
    cadence: { every: 'week', start: 'auto', asker: 'rotate' },
    steps: [{ structureId: 'impromptu-networking' }],
  });

  it('round-trips the cadence through a string file', () => {
    const file = toStringFile(string, resolve);
    expect(file.string.cadence).toEqual({
      every: 'week',
      start: 'auto',
      asker: 'rotate',
    });
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file).toEqual(file);
    expect(read.file.string.cadence).toEqual(file.string.cadence);
  });

  it('keeps the cadence in the expanded string and defaults start to hand', () => {
    const expanded = toExpandedString(string, resolve);
    expect(expanded.string.cadence).toEqual({
      every: 'week',
      start: 'auto',
      asker: 'rotate',
    });
    const parsed = parseLsString({
      id: 'cadence-default',
      title: 'Cadence default',
      summary: 'Monthly.',
      invitation: 'What changed this month?',
      cadence: { every: 'month' },
      steps: [{ structureId: 'impromptu-networking' }],
    });
    expect(parsed.cadence).toEqual({ every: 'month', start: 'hand' });
  });
});

describe('per-step tempo and reveal gate survive a file round-trip', () => {
  const definition = structureDefinitionSchema.parse({
    id: 'tempo-source',
    title: 'Tempo source',
    summary: 'One async step.',
    attribution: { authors: 'Tests', url: 'https://example.test/tempo-source' },
    invitation: 'What waits for the gate?',
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Write.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        tempo: { kind: 'async', gate: { quorum: 2 } },
        artifacts: [
          {
            id: 'ideas',
            kind: { kind: 'notes' },
            label: 'Ideas',
            held: true,
            reveal: 'gate',
          },
        ],
      },
    ],
  });
  const string = parseLsString({
    id: 'tempo-string',
    title: 'Tempo string',
    summary: 'One entry with a tempo override.',
    invitation: 'What closes it?',
    steps: [
      {
        structureId: 'tempo-source',
        tempo: { solo: { kind: 'async', gate: { hand: true } } },
      },
    ],
  });
  const resolver = (id: string) => (id === definition.id ? definition : undefined);

  it('writes and reads the step tempo, the gate reveal and the entry override', () => {
    const file = toStringFile(string, resolver);
    const read = readStringFile(JSON.stringify(file));
    if (!read.ok) throw new Error(read.error);
    expect(read.file).toEqual(file);
    const planStep = read.file.structures[0]?.steps[0];
    expect(planStep?.tempo).toEqual({
      kind: 'async',
      gate: { quorum: 2, silence: 'abstain' },
    });
    expect(planStep?.artifacts[0]).toMatchObject({ held: true, reveal: 'gate' });
    expect(read.file.string.steps[0]?.tempo).toEqual({
      solo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
    });
  });
});

describe('legacy Consent Round tempo overrides migrate (ADR 0049)', () => {
  const tempo = {
    kind: 'async' as const,
    gate: { hand: true, silence: 'not-yet' as const },
  };
  const modern = () =>
    toStringFile(
      parseLsString({
        id: 'legacy-consent',
        title: 'Legacy consent',
        summary: 'A saved Consent Round string with an old override.',
        invitation: 'What do we propose?',
        steps: [
          {
            structureId: 'consent-round',
            tempo: { resolve: tempo },
          },
        ],
      }),
      resolve,
    );

  it('reads a saved string file whose override names the removed rework step', () => {
    interface RawLegacyFile {
      string: { steps: Array<{ tempo?: Record<string, unknown> }> };
      structures: Array<{
        id: string;
        steps: Array<{ id: string; loop?: { resolve?: string } }>;
      }>;
    }
    const raw = JSON.parse(JSON.stringify(modern())) as RawLegacyFile;
    const plan = raw.structures.find((structure) => structure.id === 'consent-round');
    if (plan === undefined) throw new Error('missing consent-round plan');
    for (const step of plan.steps) {
      if (step.id === 'resolve') step.id = 'rework';
      if (step.loop?.resolve === 'resolve') step.loop.resolve = 'rework';
    }
    const entry = raw.string.steps[0];
    if (entry === undefined) throw new Error('missing string entry');
    entry.tempo = { rework: tempo };

    const read = readStringFile(JSON.stringify(raw));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.file.string.steps[0]?.tempo).toEqual({ resolve: tempo });
    const migratedPlan = read.file.structures.find((structure) => structure.id === 'consent-round');
    expect(migratedPlan?.steps.some((step) => step.id === 'resolve')).toBe(true);
  });

  it('migrates the override when parsing a string or expanding it', () => {
    const legacy = {
      ...modern().string,
      steps: [
        {
          structureId: 'consent-round',
          run: 'full',
          carryOver: [],
          tempo: { rework: tempo },
        },
      ],
    } as unknown as LsString;
    expect(parseLsString(legacy).steps[0]?.tempo).toEqual({ resolve: tempo });
    const expanded = toExpandedString(legacy, resolve);
    expect(expanded.string.steps[0]?.tempo).toEqual({ resolve: tempo });
    expect(
      expanded.structures
        .find((structure) => structure.id === 'consent-round')
        ?.steps.some((step) => step.id === 'resolve'),
    ).toBe(true);
  });
});
