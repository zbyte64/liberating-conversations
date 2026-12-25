import { describe, expect, it } from 'vitest';

import { planForString } from '@libcon/agent-peer';
import { parseLsString } from '@libcon/structures';

import { build, exportDraft } from '#lib/builder/build';
import { durationLabel, stringTimeMs } from '#lib/builder/describe';
import { draftFromPlan, importDraft } from '#lib/builder/import';
import { structureOf } from '#lib/builder/model';
import { diffStrings } from '#lib/proposal-diff';

function customDefinition() {
  return {
    id: 'x-web-demo',
    title: 'Web custom',
    summary: 'A custom structure imported from a string document.',
    attribution: { authors: 'Ada' },
    invitation: 'Where does the card go?',
    boards: [
      {
        id: 'small',
        title: 'Small board',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="left" x="0" y="0" width="50" height="100"/><rect data-zone="right" x="50" y="0" width="50" height="100"/></svg>',
      },
    ],
    steps: [
      {
        id: 'place',
        title: 'Place a card',
        prompt: 'Write a card and place it.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'left', label: 'Left' },
                { id: 'right', label: 'Right' },
              ],
            },
            label: 'Cards',
          },
        ],
        visibility: 'all',
        surface: { component: 'template-board', board: 'small' },
      },
    ],
  };
}

function customStringDocument() {
  return {
    id: 'web-custom-string',
    title: 'Web custom string',
    summary: 'One custom structure.',
    invitation: 'Where does it go?',
    steps: [{ structureId: 'x-web-demo' }],
    structures: [customDefinition()],
  };
}

describe('builder: importing custom definitions (ADR 0040 §1, §10)', () => {
  it('accepts a bare string JSON with inline custom definitions and keeps them for export', () => {
    const read = importDraft(JSON.stringify(customStringDocument()));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.draft.structures?.[0]?.id).toBe('x-web-demo');
    expect(structureOf('x-web-demo', read.draft)?.title).toBe('Web custom');
    expect(durationLabel('x-web-demo', 1000, read.draft)).toBe('1 min (as written)');
    expect(stringTimeMs(read.draft)).toBe(60_000);
    expect(build(read.draft).ok).toBe(true);
    const text = exportDraft(read.draft);
    const document = JSON.parse(text) as {
      format: string;
      string: { structures?: Array<{ id: string }> };
      structures: Array<{ id: string }>;
    };
    expect(document.format).toBe('libcon.ls-string');
    expect(document.string.structures?.map((structure) => structure.id)).toEqual(['x-web-demo']);
    expect(document.structures.map((structure) => structure.id)).toEqual(['x-web-demo']);
    const again = importDraft(text);
    expect(again.ok, again.ok ? '' : again.error).toBe(true);
    if (again.ok) expect(exportDraft(again.draft)).toBe(text);
  });

  it('accepts an expanded string document with custom definitions', () => {
    const expanded = {
      string: {
        id: 'expanded-custom',
        title: 'Expanded custom',
        summary: 'One custom structure.',
        invitation: 'Where does it go?',
        steps: [{ structureId: 'x-web-demo' }],
      },
      structures: [customDefinition()],
    };
    const read = importDraft(JSON.stringify(expanded));
    expect(read.ok, read.ok ? '' : read.error).toBe(true);
    if (!read.ok) return;
    expect(read.draft.structures?.[0]?.id).toBe('x-web-demo');
    expect(build(read.draft).ok).toBe(true);
  });

  it('rebuilds a custom definition from an accepted proposal plan', () => {
    const plan = planForString(parseLsString(customStringDocument()));
    const draft = draftFromPlan(plan);
    expect(draft.structures?.[0]?.id).toBe('x-web-demo');
    expect(structureOf('x-web-demo', draft)?.title).toBe('Web custom');
    expect(build(draft).ok).toBe(true);
    const text = exportDraft(draft);
    expect(JSON.parse(text)).toMatchObject({
      string: { structures: [{ id: 'x-web-demo' }] },
      structures: [{ id: 'x-web-demo' }],
    });
  });

  it('refuses an invalid inline definition on import', () => {
    const document = customStringDocument();
    (document.structures[0] as { steps: unknown[] }).steps = [];
    const read = importDraft(JSON.stringify(document));
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error).toMatch(/cannot read/);
  });
});

describe('proposal diff: custom structures list what they do (ADR 0040 §3)', () => {
  const plan = {
    id: 'custom-diff-string',
    title: 'Custom diff',
    summary: 'One custom structure.',
    invitation: 'Where?',
    steps: [{ structureId: 'x-diff', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-diff',
        title: 'Diff custom',
        summary: 'Lists every step.',
        invitation: 'Where?',
        attribution: { authors: 'Ada', note: 'A variation' },
        boards: [
          {
            id: 'board',
            title: 'The board',
            svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="one" x="0" y="0" width="100" height="100"/></svg>',
          },
        ],
        steps: [
          {
            id: 'solo',
            title: 'Solo step',
            prompt: 'Write.',
            grouping: { kind: 'pairs' },
            durationMs: 60_000,
            rounds: 2,
            timer: { pausable: true, extendable: true, skippable: true },
            tempo: { kind: 'async', gate: { hand: true, silence: 'abstain' } },
            roles: { round: 1, pick: 'rotate' },
            routing: { of: 'notes', round: 1, action: 'rate', deal: 'rotate' },
            visibility: 'agents-excluded',
            artifacts: [
              {
                id: 'notes',
                kind: 'notes',
                scope: 'participant',
                carry: 'own',
                label: 'Notes',
                held: true,
                reveal: 'gate',
              },
            ],
            surface: { component: 'template-board', board: 'board' },
          },
        ],
      },
    ],
  };

  it('lists every step field and carries the board for a preview', () => {
    const diff = diffStrings(null, plan);
    const text = diff.lines.map((line) => line.text).join('\n');
    expect(text).toContain('+ Diff custom (Custom) (2 min)');
    expect(text).toContain('Step 1: Solo step');
    expect(text).toContain('Grouping: pairs');
    expect(text).toContain('Rounds: 2');
    expect(text).toContain('Tempo: async (hand; silence abstain)');
    expect(text).toContain('Roles: round 1, rotate');
    expect(text).toContain('Routing: rate notes, round 1, rotate');
    expect(text).toContain('Visibility: agents-excluded');
    expect(text).toContain(
      'Artifact: Notes — notes, scope participant, carry own, held yes, reveal gate',
    );
    expect(text).toContain('Board: The board');
    expect(diff.custom).toHaveLength(1);
    expect(diff.custom[0]?.steps[0]?.board?.svg).toContain('data-zone="one"');
    expect(diff.custom[0]?.attribution?.note).toBe('A variation');
  });
});
