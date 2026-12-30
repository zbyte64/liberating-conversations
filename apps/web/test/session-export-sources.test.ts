import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  SessionHost,
  type Command,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';
import { describe, expect, it } from 'vitest';

import { exportSessionJson, exportSessionMarkdown } from '#lib/session-export';
import { agreeFrame } from './frame.js';

function member(peer: string, name: string, caps: readonly string[]): SessionMember {
  return { peer, name, capabilities: [...caps], agent: false, joinedAt: 0 };
}

function hostFor(plan: StructurePlan, sessionId = 'sources-bundles'): SessionHost {
  const host = new SessionHost({
    sessionId,
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember(member('host', 'Host', [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES]));
  host.addMember(member('ada', 'Ada', DEFAULT_MEMBER_CAPABILITIES));
  host.addMember(member('bo', 'Bo', DEFAULT_MEMBER_CAPABILITIES));
  const string: LsStringPlan = {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
  const started = host.run('host', { type: 'start', structureId: plan.id, string });
  if (!started.accepted) throw new Error(`start refused: ${started.reason}`);
  agreeFrame(host);
  return host;
}

function run(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted)
    throw new Error(`${command.type} refused: ${result.reason} ${result.detail}`);
  return result;
}

function cardId(host: SessionHost, text: string): string {
  const card = host.state.artifacts.find(
    (value) => value.text === text && value.noteId !== undefined,
  );
  if (card?.noteId === undefined) throw new Error(`no card ${text}`);
  return card.noteId;
}

const BUNDLE_PLAN = summarizeStructure(
  structureDefinitionSchema.parse({
    id: 'bundle-fixture',
    title: 'Bundle fixture',
    summary: 'Value fragments bundled into offerings.',
    attribution: { authors: 'Tests', url: 'https://example.test/bundle-fixture' },
    invitation: 'What is each offering made of?',
    steps: [
      {
        id: 'bundle',
        title: 'Bundle',
        prompt: 'Bundle value fragments into offerings.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'values',
            kind: {
              kind: 'notes',
              sources: 'optional',
              zones: [
                { id: 'fragments', label: 'Fragments' },
                { id: 'offerings', label: 'Offerings' },
              ],
            },
            label: 'Values',
            scope: 'participant',
            carry: 'own',
          },
          {
            id: 'bundling',
            kind: {
              kind: 'links',
              between: 'values',
              relations: ['part-of'],
              wholes: 'offerings',
            },
            label: 'Bundles',
            scope: 'group',
            carry: 'group',
          },
        ],
        visibility: 'all',
      },
    ],
  }),
);

describe('session export: card sources and bundles', () => {
  it('prints a source sub-line under a card and one heading per bundle with its parts', () => {
    const host = hostFor(BUNDLE_PLAN, 'room_sources_bundles_1');
    run(host, 'ada', {
      type: 'postNote',
      artifactId: 'values',
      text: 'smaller',
      zone: 'fragments',
      source: { url: 'https://example.org/report', cite: 'their 2026 annual report' },
    });
    run(host, 'bo', {
      type: 'postNote',
      artifactId: 'values',
      text: 'lighter',
      zone: 'fragments',
      source: { url: 'https://example.net/data' },
    });
    run(host, 'ada', {
      type: 'postNote',
      artifactId: 'values',
      text: 'travel kit',
      zone: 'offerings',
    });
    run(host, 'bo', {
      type: 'postNote',
      artifactId: 'values',
      text: 'play anywhere',
      zone: 'offerings',
    });
    const smaller = cardId(host, 'smaller');
    const lighter = cardId(host, 'lighter');
    const travel = cardId(host, 'travel kit');
    const anywhere = cardId(host, 'play anywhere');
    run(host, 'bo', {
      type: 'link',
      artifactId: 'bundling',
      from: smaller,
      to: travel,
      relation: 'part-of',
    });
    run(host, 'ada', {
      type: 'link',
      artifactId: 'bundling',
      from: lighter,
      to: travel,
      relation: 'part-of',
    });
    run(host, 'bo', {
      type: 'link',
      artifactId: 'bundling',
      from: smaller,
      to: anywhere,
      relation: 'part-of',
    });

    let markdown = exportSessionMarkdown({ roomId: 'room', state: host.state, exportedAt: 2_000 });
    expect(markdown).toContain('- Ada: smaller (source: their 2026 annual report, example.org)');
    expect(markdown).toContain(
      '\n  - Source: their 2026 annual report — https://example.org/report',
    );
    expect(markdown).toContain('##### travel kit');
    expect(markdown).toContain('##### play anywhere');
    expect(markdown.match(/Source: their 2026 annual report/g)).toHaveLength(3);
    expect(markdown).toContain('- Bo: lighter');
    expect(markdown).toContain('  - Source: https://example.net/data');

    // A torn-off part leaves the bundle: its link is skipped and the fragment is not listed.
    run(host, 'bo', { type: 'deleteNote', artifactId: 'values', noteId: lighter });
    markdown = exportSessionMarkdown({ roomId: 'room', state: host.state, exportedAt: 2_000 });
    expect(markdown).toContain('##### travel kit');
    expect(markdown).toContain('##### play anywhere');
    expect(markdown).not.toContain('lighter');
    expect(markdown).not.toContain('https://example.net/data');
    // Smaller still appears in both bundles with its source line.
    expect(markdown.match(/Source: their 2026 annual report/g)).toHaveLength(3);
  });

  it('keeps the stored source in JSON and drops a held card’s source for another viewer', () => {
    const plan = summarizeStructure(
      structureDefinitionSchema.parse({
        id: 'held-source-fixture',
        title: 'Held source fixture',
        summary: 'One held card with a source.',
        attribution: { authors: 'Tests', url: 'https://example.test/held-source-fixture' },
        invitation: 'Where does this come from?',
        steps: [
          {
            id: 'facts',
            title: 'Facts',
            prompt: 'Write what you know and where it comes from.',
            grouping: { kind: 'solo' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'facts',
                kind: { kind: 'notes', sources: 'optional' },
                label: 'Facts',
                scope: 'participant',
                carry: 'own',
                held: true,
              },
            ],
            visibility: 'all',
          },
        ],
      }),
    );
    const host = hostFor(plan, 'room_held_source_01');
    const posted = run(host, 'host', {
      type: 'postNote',
      artifactId: 'facts',
      text: 'a sourced fact',
      source: { url: 'https://secret.example/report', cite: 'secret annual report' },
    });
    const ownJson = exportSessionJson({
      roomId: 'room',
      state: host.state,
      events: posted.events ?? [],
      exportedAt: 2_000,
      viewer: 'host',
    });
    expect(ownJson).toContain('https://secret.example/report');
    expect(ownJson).toContain('secret annual report');
    const parsed = JSON.parse(ownJson) as {
      snapshot: { state: { outputs: { text: string; source?: unknown }[] } };
    };
    expect(
      parsed.snapshot.state.outputs.find((output) => output.text === 'a sourced fact')?.source,
    ).toEqual({ url: 'https://secret.example/report', cite: 'secret annual report' });

    const otherJson = exportSessionJson({
      roomId: 'room',
      state: host.state,
      events: posted.events ?? [],
      exportedAt: 2_000,
      viewer: 'ada',
    });
    expect(otherJson).not.toContain('secret.example');
    expect(otherJson).not.toContain('secret annual report');
    expect(otherJson).not.toContain('a sourced fact');
  });
});
