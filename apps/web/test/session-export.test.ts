/**
 * Session export golden files: a scripted, deterministic session rendered to Markdown and
 * JSON, compared byte for byte with the files under `test/fixtures/`. The script drives the
 * real engine with a fixed clock and records every event it numbers, so the JSON golden is
 * the same event log a browser would hold.
 *
 * Regenerate with `UPDATE_GOLDEN=1 pnpm vitest run apps/web/test/session-export.test.ts`,
 * then review the diff before committing the fixtures.
 */
import { readFileSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  Replica,
  SessionHost,
  createSession,
  fixedClock,
  redactStateForViewer,
  replay,
  snapshotOf,
  type Artifact,
  type Command,
  type LsStringPlan,
  type SequencedEvent,
  type SessionMember,
  type SessionState,
} from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { build } from '../src/lib/builder/build.js';
import { suggestionFor } from '../src/lib/builder/carry-over.js';
import { add, setCarryOver } from '../src/lib/builder/draft.js';
import { newBuilder } from '../src/lib/builder/model.js';
import { planForString, planForStructure } from '@libcon/agent-peer';
import {
  exportSessionJson,
  exportSessionMarkdown,
  importSessionJson,
  sessionSummaryText,
  type SessionFile,
} from '../src/lib/session-export/index.js';
import { agreeFrame } from './frame.js';

const MARKDOWN_GOLDEN = new URL('./fixtures/session-export.md', import.meta.url);
const JSON_GOLDEN = new URL('./fixtures/session-export.json', import.meta.url);
const UPDATE = process.env['UPDATE_GOLDEN'] !== undefined;

/** Every eligible human agrees to the open frame through `act`, keeping the event log whole. */
function agreeAll(host: SessionHost, act: (from: string, command: Command) => void): void {
  for (let guard = 0; guard < 100; guard += 1) {
    const state = host.state;
    if (state.frame?.status !== 'open') return;
    const next = state.roster.find(
      (member) =>
        !member.agent &&
        !(member.kind === 'guest' && member.guest !== undefined) &&
        !state.banned.includes(member.peer) &&
        member.capabilities.includes('contribute') &&
        state.frame?.answers.find((answer) => answer.peer === member.peer)?.option !== 'agree',
    );
    if (next === undefined) return;
    act(next.peer, { type: 'answerFrame', option: 'agree' });
  }
}

const EXPORTED_AT = 1_700_000_900_000;
const ROOM = 'room_golden_0001';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

/** The scripted string: 1-2-4-All, then 15% Solutions, with the session's own words. */
function goldenString(): LsStringPlan {
  let draft = newBuilder({ id: 'golden-string' });
  draft = add(draft, '1-2-4-all');
  draft = add(draft, 'fifteen-percent-solutions');
  // The builder suggests the previous structure's last artifact; this session carries each
  // person's solo notes into the 15% solo step instead.
  const suggestion = suggestionFor(draft, 1);
  if (suggestion) draft = setCarryOver(draft, 1, suggestion, false);
  draft = setCarryOver(
    draft,
    1,
    { fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' },
    true,
  );
  const built = build(draft);
  if (!built.ok) {
    throw new Error(`the golden string does not build: ${built.issues[0]?.message ?? 'unknown'}`);
  }
  const plan = planForString(built.string);
  return {
    ...plan,
    id: 'golden-string',
    title: 'Golden session',
    summary: 'A scripted session for export golden files.',
    invitation: 'What should we export?',
  };
}

interface Scripted {
  readonly host: SessionHost;
  readonly log: SequencedEvent[];
}

/** Run the golden session: everyone acts in a fixed order, the clock moves 30 s per action. */
function script(): Scripted {
  const clock = fixedClock(1_700_000_000_000);
  const host = new SessionHost({ sessionId: ROOM, stateHost: 'p0', clock });
  const log: SequencedEvent[] = [];
  const act = (from: string, command: Command): void => {
    clock.advance(30_000);
    const result = host.run(from, command);
    if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
    log.push(...result.events);
  };
  const admit = (peer: string, name: string): void => {
    clock.advance(30_000);
    log.push(host.knock({ peer, name }));
    act('p0', { type: 'admit', peer });
  };

  const first: SessionMember = {
    peer: 'p0',
    name: 'Hosty',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  };
  clock.advance(30_000);
  log.push(host.addMember(first));
  admit('p1', 'Ada');
  admit('p2', 'Bo');
  admit('p3', 'Cy');
  // Eight people: the foursomes step seats four whole, so it runs (not skipped) only with more.
  admit('p4', 'Dee');
  admit('p5', 'Eve');
  admit('p6', 'Fay');
  admit('p7', 'Gus');

  act('p0', { type: 'start', string: goldenString() });
  agreeAll(host, act);
  // Solo: one note each.
  act('p0', { type: 'postNote', artifactId: 'notes', text: 'note-Hosty' });
  act('p1', { type: 'postNote', artifactId: 'notes', text: 'note-Ada' });
  act('p2', { type: 'postNote', artifactId: 'notes', text: 'note-Bo' });
  act('p3', { type: 'postNote', artifactId: 'notes', text: 'note-Cy' });
  act('p4', { type: 'postNote', artifactId: 'notes', text: 'note-Dee' });
  act('p5', { type: 'postNote', artifactId: 'notes', text: 'note-Eve' });
  act('p6', { type: 'postNote', artifactId: 'notes', text: 'note-Fay' });
  act('p7', { type: 'postNote', artifactId: 'notes', text: 'note-Gus' });
  // Pairs: no writes.
  act('p0', { type: 'advanceStep' });
  // Foursomes: the pick is dot voting on the cards — two dots on Ada's solo note.
  act('p0', { type: 'advanceStep' });
  const adaNote = host.state.artifacts.find(
    (value) => value.artifactId === 'notes' && value.owner === 'p1' && value.noteId !== undefined,
  );
  act('p0', {
    type: 'vote',
    artifactId: 'pick-dots',
    forOwner: 'p1',
    forId: 'notes',
    noteFor: adaNote?.noteId,
    side: 'yes',
  });
  // All: a harvest, then the structure's summary.
  act('p0', { type: 'advanceStep' });
  act('p1', { type: 'postNote', artifactId: 'harvest', text: 'harvest idea' });
  act('p0', { type: 'finishStructure' });
  act('p0', { type: 'nextStructure' });
  // 15% solo: Bo overwrites the carried note.
  act('p2', { type: 'postNote', artifactId: 'solo-notes', text: 'my fifteen' });
  // Consultation: one card on the carried solo notes.
  act('p0', { type: 'advanceStep' });
  act('p0', { type: 'postNote', artifactId: 'solo-notes', text: 'consulted-Hosty' });
  // Share: one commitment each, then the closing summary.
  act('p0', { type: 'advanceStep' });
  act('p0', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Hosty' });
  act('p1', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Ada' });
  act('p2', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Bo' });
  act('p3', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Cy' });
  act('p4', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Dee' });
  act('p5', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Eve' });
  act('p6', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Fay' });
  act('p7', { type: 'postNote', artifactId: 'my-next-step', text: 'next-Gus' });
  act('p0', { type: 'finishStructure' });
  return { host, log };
}

/** Compare with a golden file, or rewrite it when UPDATE_GOLDEN is set. */
function golden(path: URL, actual: string): void {
  if (UPDATE) {
    writeFileSync(path, actual);
    return;
  }
  expect(actual).toBe(readFileSync(path, 'utf8'));
}

function staleRoom(): SessionState {
  return createSession({ sessionId: ROOM, stateHost: 'p0' });
}

describe('session export: the scripted golden session', () => {
  it('renders the Markdown golden file', () => {
    const { host } = script();
    const markdown = exportSessionMarkdown({
      roomId: ROOM,
      state: host.state,
      exportedAt: EXPORTED_AT,
    });
    golden(MARKDOWN_GOLDEN, markdown);
    expect(markdown.endsWith('\n')).toBe(true);
    expect(markdown).not.toContain('```');
  });

  it('writes the JSON golden file and imports it back to the same state', () => {
    const { host, log } = script();
    const json = exportSessionJson({
      roomId: ROOM,
      state: host.state,
      events: log,
      exportedAt: EXPORTED_AT,
      // Bo's export keeps his own uncircled 15% card and leaves everybody else's behind.
      viewer: 'p2',
    });
    golden(JSON_GOLDEN, json);
    const imported = importSessionJson(json);
    if (!imported.ok) throw new Error(imported.error);
    expect(imported.file.roomId).toBe(ROOM);
    const startSeq = log.find((entry) => entry.event.type === 'sessionStarted')?.seq ?? 0;
    expect(imported.file.events.map((event) => event.seq)).toEqual(
      log
        .map((event) => event.seq)
        .filter((seq) => seq >= startSeq)
        .sort((first, second) => first - second),
    );
    expect(imported.state).toEqual(redactStateForViewer(host.state, 'p2'));
  });

  it('replays the recorded log onto an empty session into the live state', () => {
    const { host, log } = script();
    expect(replay(staleRoom(), log)).toEqual(host.state);
  });

  it('has all the content the golden pins, independent of the files', () => {
    const { host } = script();
    const markdown = exportSessionMarkdown({
      roomId: ROOM,
      state: host.state,
      exportedAt: EXPORTED_AT,
    });
    for (const text of ['note-Hosty', 'note-Ada', 'note-Bo', 'note-Cy']) {
      expect(markdown).toContain(text);
    }
    const commitments = markdown.split('## Commitments')[1] ?? '';
    for (const text of ['next-Hosty', 'next-Ada', 'next-Bo', 'next-Cy']) {
      expect(commitments).toContain(text);
    }
    // The agenda is in string order, not structure-library order.
    expect(markdown.indexOf('1. 1-2-4-All')).toBeLessThan(markdown.indexOf('2. 15% Solutions'));
    const fifteen = markdown.slice(
      markdown.indexOf('## 2. 15% Solutions'),
      markdown.indexOf('### Ask your group for help'),
    );
    // Bo's uncircled card stays Bo's: an anonymous export leaves it out (privacy, D6).
    expect(fifteen).not.toContain('my fifteen');
    // `solo-notes` is a notes board: each person has one live card, so the new note replaces
    // the carried one on the same card.
    expect(fifteen).not.toContain('note-Bo');
    expect(
      exportSessionMarkdown({
        roomId: ROOM,
        state: host.state,
        exportedAt: EXPORTED_AT,
        viewer: 'p2',
      }),
    ).toContain('my fifteen');
    // The clipboard summary is the short form of the same facts.
    const summary = sessionSummaryText(host.state);
    expect(summary).toContain('Golden session — 8 participants');
    expect(summary).toContain('Commitments:');
    expect(summary).toContain('next-Ada');
  });

  it('carries every output through a snapshot: a late joiner exports the same Markdown', () => {
    const { host } = script();
    const late = new Replica(staleRoom());
    expect(late.adopt(snapshotOf(host.state, host.state.updatedAt))).toBe(true);
    const hostText = exportSessionMarkdown({
      roomId: ROOM,
      state: host.state,
      exportedAt: EXPORTED_AT,
    });
    const lateText = exportSessionMarkdown({
      roomId: ROOM,
      state: late.state,
      exportedAt: EXPORTED_AT,
    });
    expect(lateText).toBe(hostText);
  });
});

/**
 * Impromptu Networking and 1-2-4-All both open on a step with the id `solo`, and both collect
 * `notes` (the shipped Kickoff template's first two structures). Each structure's notes must stay
 * under that structure in the export and the summary.
 */
describe('session export: two structures that share a step id', () => {
  it('lists each solo note only under the structure it was written in', () => {
    const clock = fixedClock(1_700_000_000_000);
    const host = new SessionHost({ sessionId: ROOM, stateHost: 'p0', clock });
    const log: SequencedEvent[] = [];
    const act = (from: string, command: Command): void => {
      clock.advance(30_000);
      const result = host.run(from, command);
      if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
      log.push(...result.events);
    };
    const advance = (): boolean => {
      clock.advance(30_000);
      const result = host.run('p0', { type: 'advanceStep' });
      if (result.accepted) log.push(...result.events);
      return result.accepted;
    };
    const walkToLastStep = (): void => {
      for (let guard = 0; guard < 20; guard += 1) {
        if (!advance()) return;
      }
    };

    clock.advance(30_000);
    log.push(
      host.addMember({
        peer: 'p0',
        name: 'Hosty',
        capabilities: [...HOST_CAPS],
        agent: false,
        joinedAt: 0,
      }),
    );
    clock.advance(30_000);
    log.push(host.knock({ peer: 'p1', name: 'Ada' }));
    act('p0', { type: 'admit', peer: 'p1' });

    let draft = newBuilder({ id: 'collision-string' });
    draft = add(draft, 'impromptu-networking');
    draft = add(draft, '1-2-4-all');
    const built = build(draft);
    if (!built.ok) throw new Error(`the string does not build: ${built.issues[0]?.message}`);
    act('p0', {
      type: 'start',
      string: {
        ...planForString(built.string),
        id: 'collision-string',
        title: 'Collision session',
        summary: 'Two structures that share a step id.',
        invitation: 'What should we export?',
      },
    });
    agreeAll(host, act);
    act('p0', { type: 'postNote', artifactId: 'notes', text: 'impromptu-Hosty' });
    act('p1', { type: 'postNote', artifactId: 'notes', text: 'impromptu-Ada' });
    walkToLastStep();
    act('p0', { type: 'finishStructure' });
    act('p0', { type: 'nextStructure' });
    act('p0', { type: 'postNote', artifactId: 'notes', text: 'four-Hosty' });
    act('p1', { type: 'postNote', artifactId: 'notes', text: 'four-Ada' });
    walkToLastStep();
    act('p0', { type: 'finishStructure' });

    const markdown = exportSessionMarkdown({
      roomId: ROOM,
      state: host.state,
      exportedAt: EXPORTED_AT,
    });
    const sections = markdown.split('\n## ');
    const impromptu = sections.find((section) => section.startsWith('1. Impromptu Networking'));
    const foursome = sections.find((section) => section.startsWith('2. 1-2-4-All'));
    expect(impromptu).toContain('impromptu-Hosty');
    expect(impromptu).toContain('impromptu-Ada');
    expect(impromptu).not.toContain('four-');
    expect(foursome).toContain('four-Hosty');
    expect(foursome).toContain('four-Ada');
    expect(foursome).not.toContain('impromptu-');

    const summary = sessionSummaryText(host.state);
    expect(summary).toContain('1. Impromptu Networking: 2 notes');
    expect(summary).toContain('2. 1-2-4-All: 2 notes');
  });
});

describe('session export: validation and votes', () => {
  it('refuses text that is not a session export, in the documented order', () => {
    const cases: Array<[string, string]> = [
      ['not json', 'That file is not JSON.'],
      ['null', 'That file is not a session export.'],
      [JSON.stringify({ format: 'other' }), 'That file is not a session export.'],
      [
        JSON.stringify({ format: 'libcon.session', version: '2.0' }),
        'Unsupported session file version 2.0.',
      ],
      [
        JSON.stringify({ format: 'libcon.session', version: '0.1', snapshot: null }),
        'That file has no valid snapshot.',
      ],
      [
        JSON.stringify({
          format: 'libcon.session',
          version: '0.1',
          snapshot: { seq: 0, at: 0, state: { sessionId: 'x', seq: 0 } },
          events: [{ seq: 2 }, { seq: 1 }],
        }),
        'That file has an invalid event log.',
      ],
    ];
    for (const [text, error] of cases) {
      const read = importSessionJson(text);
      expect(read.ok, text).toBe(false);
      if (!read.ok) expect(read.error).toBe(error);
    }
  });

  it('renders voting totals as one line per target, most-voted first', () => {
    const definition = structureDefinitionSchema.parse({
      id: 'vote-fixture',
      title: 'Vote fixture',
      summary: 'One step that takes a note and some dots.',
      attribution: { authors: 'Tests', url: 'https://example.test/vote-fixture' },
      invitation: 'Which note would you back?',
      steps: [
        {
          id: 'pick',
          title: 'Pick',
          prompt: 'Write a note, then put your dots on the note you back.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Note',
              scope: 'participant',
              carry: 'none',
            },
            {
              id: 'dots',
              kind: { kind: 'votes', allocation: 3 },
              label: 'Dots',
              scope: 'participant',
              carry: 'none',
              held: false,
            },
          ],
        },
      ],
    });
    const plan = summarizeStructure(definition);
    const string: LsStringPlan = {
      id: 'vote-check',
      title: 'Vote check',
      summary: 'One step, then close.',
      invitation: definition.invitation,
      steps: [{ structureId: 'vote-fixture', run: 'full', carryOver: [] }],
      structures: [plan],
    };
    const clock = fixedClock(1_000);
    const host = new SessionHost({ sessionId: 'room-votes', stateHost: 'p0', clock });
    host.addMember({
      peer: 'p0',
      name: 'Hosty',
      capabilities: [...HOST_CAPS],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'p1', name: 'Ada' });
    const admitted = host.run('p0', { type: 'admit', peer: 'p1' });
    if (!admitted.accepted) throw new Error(admitted.reason);
    const start = host.run('p0', { type: 'start', string });
    agreeFrame(host);
    if (!start.accepted) throw new Error(start.reason);
    const run = (from: string, command: Command): void => {
      const result = host.run(from, command);
      if (!result.accepted) throw new Error(`${command.type}: ${result.reason}`);
    };
    run('p0', { type: 'postNote', artifactId: 'notes', text: 'a note to back' });
    run('p1', { type: 'postNote', artifactId: 'notes', text: 'another note' });
    run('p0', { type: 'vote', artifactId: 'dots', forOwner: 'p0', forId: 'notes', side: 'yes' });
    run('p1', { type: 'vote', artifactId: 'dots', forOwner: 'p0', forId: 'notes', side: 'yes' });
    const markdown = exportSessionMarkdown({
      roomId: 'room-votes',
      state: host.state,
      exportedAt: 1_000,
    });
    expect(markdown).toContain('- Hosty’s Note: 2 dots');
  });
});

describe('session export: where cards sat, what was promised and why chains', () => {
  it('prints zone names, chosen axes, dates, helpers, invitation and chains grouped by root', () => {
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>';
    const ACTIVITY_ZONES = [
      { id: 'maturity', label: 'Maturity' },
      { id: 'birth', label: 'Birth' },
    ];
    const STRATEGY_ZONES = [
      { id: 'top-left', label: 'Quadrant A' },
      { id: 'top-right', label: 'Quadrant B' },
      { id: 'bottom-left', label: 'Quadrant C' },
      { id: 'bottom-right', label: 'Quadrant D' },
      { id: 'robust', label: 'Robust' },
    ];
    const ECOCYCLE_BOARD = { id: 'ecocycle', title: 'Ecocycle', svg: SVG };
    const SPECTRUM_BOARD = {
      id: 'spectrum',
      title: 'Where I stand',
      svg: SVG,
      axes: [
        {
          id: 'stance',
          label: 'Where I stand',
          low: 'Strongly disagree',
          high: 'Strongly agree',
        },
      ],
    };
    const SCENARIO_BOARD = {
      id: 'scenario-matrix',
      title: 'The scenario matrix',
      svg: SVG,
      slots: [
        { id: 'x-title', from: { artifact: 'axis-dots', rank: 1 } },
        { id: 'y-title', from: { artifact: 'axis-dots', rank: 2 } },
      ],
    };
    const plan = summarizeStructure(
      structureDefinitionSchema.parse({
        id: 'record-fixture',
        title: 'Record fixture',
        summary: 'A structure with maps, promises and chains.',
        attribution: { authors: 'Tests', url: 'https://example.test/record' },
        invitation: 'What did the room decide?',
        boards: [ECOCYCLE_BOARD, SPECTRUM_BOARD, SCENARIO_BOARD],
        steps: [
          {
            id: 'map',
            title: 'Map',
            prompt: 'Place the activities.',
            grouping: { kind: 'solo' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'activities',
                kind: { kind: 'notes', zones: ACTIVITY_ZONES },
                scope: 'participant',
                carry: 'own',
                label: 'Activities',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: { component: 'template-board', board: 'ecocycle', artifacts: ['activities'] },
          },
          {
            id: 'shared',
            title: 'Shared map',
            prompt: 'Look at the map together.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'activities',
                kind: { kind: 'notes', zones: ACTIVITY_ZONES },
                scope: 'participant',
                carry: 'own',
                label: 'Activities',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: { component: 'template-board', board: 'ecocycle', artifacts: ['activities'] },
          },
          {
            id: 'stand',
            title: 'Stand',
            prompt: 'Take your place on the line.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'stance',
                kind: { kind: 'position', axes: ['stance'] },
                scope: 'participant',
                carry: 'own',
                label: 'Where I stand',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: { component: 'axis-board', board: 'spectrum', artifacts: ['stance'] },
          },
          {
            id: 'fold',
            title: 'Fold',
            prompt: 'Talk with the person opposite.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'stance',
                kind: { kind: 'position', axes: ['stance'] },
                scope: 'participant',
                carry: 'own',
                label: 'Where I stand',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: { component: 'axis-board', board: 'spectrum', artifacts: ['stance'] },
          },
          {
            id: 'axes',
            title: 'Axes',
            prompt: 'Dot the uncertainties that matter most.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'uncertainties',
                kind: { kind: 'notes' },
                scope: 'participant',
                carry: 'own',
                label: 'Uncertainties',
              },
              {
                id: 'axis-dots',
                kind: { kind: 'votes', allocation: 2 },
                scope: 'participant',
                carry: 'none',
                label: 'Dots',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
          },
          {
            id: 'scenario',
            title: 'Scenario',
            prompt: 'Describe the futures.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'uncertainties',
                kind: { kind: 'notes' },
                scope: 'participant',
                carry: 'own',
                label: 'Uncertainties',
              },
              {
                id: 'strategies',
                kind: { kind: 'notes', zones: STRATEGY_ZONES },
                scope: 'participant',
                carry: 'own',
                label: 'Strategies',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: {
              component: 'template-board',
              board: 'scenario-matrix',
              artifacts: ['uncertainties', 'strategies'],
            },
          },
          {
            id: 'why',
            title: 'Why chain',
            prompt: 'Keep asking why.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'whys',
                kind: { kind: 'notes', attachTo: 'whys', depth: 9 },
                scope: 'participant',
                carry: 'own',
                label: 'Why chain',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
            surface: { component: 'chain-ladder', direction: 'down', artifacts: ['whys'] },
          },
          {
            id: 'commit',
            title: 'Commit',
            prompt: 'Name your next step.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'promises',
                kind: { kind: 'commitment', due: true, joinable: true },
                scope: 'participant',
                carry: 'own',
                label: 'Promise',
              },
            ],
            visibility: 'all',
            views: ['all', 'participant', 'facilitator'],
          },
        ],
      }),
    );
    const base = createSession({ sessionId: 'room-record', stateHost: 'p0' });
    const output = (
      stepId: string,
      artifactId: string,
      owner: string,
      text: string,
      extra: Record<string, unknown> = {},
    ) => ({
      stepId,
      artifactId,
      owner,
      scope: 'participant' as const,
      text,
      updatedAt: 1,
      entry: 0,
      ...extra,
    });
    const state = {
      ...base,
      banned: ['p179794'],
      roster: [
        { peer: 'p0', name: 'Hosty', capabilities: [], agent: false, joinedAt: 0 },
        { peer: 'p1', name: 'Ada', capabilities: [], agent: false, joinedAt: 1 },
        { peer: 'p2', name: 'Bo', capabilities: [], agent: false, joinedAt: 2 },
      ],
      joins: [{ stepId: 'commit', artifactId: 'promises', owner: 'p1', helpers: ['p2'] }],
      string: {
        id: 'record-string',
        title: 'Recorded session',
        summary: 'What the room wrote.',
        invitation: 'What did the room decide?',
        steps: [{ structureId: 'record-fixture', run: 'full', carryOver: [] }],
        structures: [plan],
      },
      outputs: [
        output('map', 'activities', 'p1', 'Weekly newsletter', {
          noteId: 'n1',
          pos: { x: 0.6, y: 0.2 },
          zone: 'maturity',
        }),
        output('map', 'activities', 'p179794', 'Orphaned activity', {
          noteId: 'n2',
          pos: { x: 0.6, y: 0.2 },
          zone: 'maturity',
        }),
        output('stand', 'stance', 'p1', JSON.stringify({ stance: 0.25 })),
        output('axes', 'uncertainties', 'p1', 'Demand rises', { noteId: 'n10' }),
        output('axes', 'uncertainties', 'p2', 'Funds shift', { noteId: 'n11' }),
        output(
          'axes',
          'axis-dots',
          'p1',
          JSON.stringify([
            { for: 'p1', entry: 'uncertainties', note: 'n10', side: 'yes' },
            { for: 'p1', entry: 'uncertainties', note: 'n10', side: 'yes' },
          ]),
        ),
        output(
          'axes',
          'axis-dots',
          'p2',
          JSON.stringify([{ for: 'p2', entry: 'uncertainties', note: 'n11', side: 'yes' }]),
        ),
        output('scenario', 'strategies', 'p1', 'Quadrant strategy', {
          noteId: 'n20',
          pos: { x: 0.2, y: 0.2 },
          zone: 'top-left',
        }),
        output('scenario', 'strategies', 'p2', 'Robust strategy', {
          noteId: 'n21',
          pos: { x: 0.425, y: 0.43 },
          zone: 'robust',
        }),
        output('why', 'whys', 'p1', 'Root purpose', { noteId: 'n30' }),
        output('why', 'whys', 'p2', 'Because it matters', { noteId: 'n31', attachedTo: 'n30' }),
        output('why', 'whys', 'p2', 'Other purpose', { noteId: 'n32' }),
        output('commit', 'promises', 'p1', 'Ship the report', {
          due: '2026-01-15',
          updatedAt: 10,
        }),
      ],
    } as unknown as SessionState;

    const markdown = exportSessionMarkdown({
      roomId: 'room-record',
      state,
      exportedAt: EXPORTED_AT,
    });
    const section = (title: string): string => {
      const start = markdown.indexOf(`### ${title}\n`);
      if (start < 0) return '';
      const next = markdown.indexOf('\n### ', start + 1);
      const nextStruct = markdown.indexOf('\n## ', start + 1);
      const end = Math.min(
        next < 0 ? markdown.length : next,
        nextStruct < 0 ? markdown.length : nextStruct,
      );
      return markdown.slice(start, end);
    };

    expect(markdown).toContain('# Recorded session\n\nInvitation: What did the room decide?');
    expect(section('Map')).toContain('- Ada: Weekly newsletter — Maturity');
    expect(section('Map')).toContain('- Someone (removed): Orphaned activity — Maturity');
    expect(section('Map')).not.toContain('Group 179794');
    expect(section('Shared map')).toContain('- Ada: Weekly newsletter — Maturity');
    expect(section('Fold')).toContain('- Ada: Where I stand: 25%');
    expect(section('Scenario')).toContain('Axes: “Demand rises” × “Funds shift”');
    expect(section('Scenario')).toContain('- Ada: Quadrant strategy — Quadrant A');
    expect(section('Scenario')).toContain('- Bo: Robust strategy — Robust');
    expect(section('Why chain')).toContain(
      '- Ada:\n  - Root purpose\n    - Because it matters (Bo)\n- Bo:\n  - Other purpose',
    );
    expect(section('Commit')).toContain('- Ada: Ship the report — by 2026-01-15 · helpers: Bo');
    expect(markdown.split('## Commitments')[1]).toContain(
      '- Ada: Ship the report — by 2026-01-15 · helpers: Bo',
    );
    expect(sessionSummaryText(state)).toContain(
      '- Ada: Ship the report — by 2026-01-15 · helpers: Bo',
    );
  });
});

describe('session export: the assembled statement', () => {
  it('prints the assembled sentence once under the final statement step, and JSON keeps the pieces', () => {
    const clock = fixedClock(1_700_000_000_000);
    const host = new SessionHost({ sessionId: 'room-statement', stateHost: 'p0', clock });
    const events: SequencedEvent[] = [];
    const act = (from: string, command: Command): void => {
      clock.advance(1_000);
      const result = host.run(from, command);
      if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
      events.push(...result.events);
    };
    host.addMember({
      peer: 'p0',
      name: 'Hosty',
      capabilities: [...HOST_CAPS],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'p1', name: 'Ada' });
    act('p0', { type: 'admit', peer: 'p1' });
    host.knock({ peer: 'p2', name: 'Bo' });
    act('p0', { type: 'admit', peer: 'p2' });
    act('p0', { type: 'start', string: planForStructure('statement-builder') });
    agreeAll(host, act);

    const piece = (from: string, text: string, slot: string): string => {
      act(from, { type: 'postNote', artifactId: 'pieces', text, slot });
      const card = host.state.artifacts.find(
        (artifact) => artifact.artifactId === 'pieces' && artifact.text === text,
      );
      if (card?.noteId === undefined) throw new Error(`no card for ${text}`);
      return card.noteId;
    };
    const adaWho = piece('p1', 'every team', 'who');
    const hostWho = piece('p0', 'the product team', 'who');
    const adaWhat = piece('p1', 'ship a weekly changelog', 'what');
    const adaWhy = piece('p1', 'customers stay informed', 'why');
    const hostWhy = piece('p0', 'docs help', 'why');

    act('p0', { type: 'advanceStep' });
    const vote = (from: string, owner: string, noteFor: string): void => {
      act(from, {
        type: 'vote',
        artifactId: 'slot-dots',
        forOwner: owner,
        forId: 'pieces',
        noteFor,
        side: 'yes',
      });
    };
    vote('p1', 'p1', adaWho);
    vote('p2', 'p1', adaWho);
    vote('p0', 'p0', hostWho);
    vote('p1', 'p1', adaWhat);
    vote('p2', 'p1', adaWhat);
    vote('p1', 'p1', adaWhy);
    vote('p2', 'p1', adaWhy);
    vote('p0', 'p0', hostWhy);
    act('p0', { type: 'advanceStep' });

    const state = host.state;
    const markdown = exportSessionMarkdown({
      roomId: 'room-statement',
      state,
      exportedAt: EXPORTED_AT,
    });
    expect(markdown.split('#### Assembled statement')).toHaveLength(2);
    const readSection = markdown.slice(markdown.indexOf('### Read the statement'));
    expect(readSection).toContain(
      '#### Assembled statement\n\nevery team will ship a weekly changelog so that customers stay informed',
    );
    const draftSection = markdown.slice(
      markdown.indexOf('### Write the pieces'),
      markdown.indexOf('### Vote in each slot'),
    );
    expect(draftSection).toContain('- Ada: every team');
    expect(draftSection).not.toContain('#### Assembled statement');

    // The JSON export carries the same slot pieces and the structure's sentence template.
    const json = exportSessionJson({
      roomId: 'room-statement',
      state,
      events,
      exportedAt: EXPORTED_AT,
    });
    const parsed = JSON.parse(json) as {
      snapshot: { state: SessionState };
    };
    const saved = parsed.snapshot.state;
    expect(
      saved.outputs
        .filter((value) => value.artifactId === 'pieces' && value.deleted !== true)
        .map((value) => ({ text: value.text, slot: value.slot })),
    ).toEqual(
      expect.arrayContaining([
        { text: 'every team', slot: 'who' },
        { text: 'ship a weekly changelog', slot: 'what' },
        { text: 'customers stay informed', slot: 'why' },
      ]),
    );
    expect(
      saved.string.structures[0]?.steps.flatMap((step) =>
        step.artifacts.filter((artifact) => artifact.id === 'pieces').map((a) => a.sentence),
      ),
    ).toContain('{who} will {what} so that {why}');
  });
});

describe('session export: stored plans migrate on read', () => {
  it('takes the current library plan for a saved library plan that still names a template', () => {
    const base = createSession({ sessionId: ROOM, stateHost: 'p0' });
    const oldState = {
      ...base,
      string: {
        id: 'old-session',
        title: 'Old session',
        summary: 'Saved before layouts.',
        invitation: 'What did we save?',
        steps: [{ structureId: 'ecocycle-planning', run: 'full', carryOver: [] }],
        structures: [
          {
            id: 'ecocycle-planning',
            title: 'Ecocycle Planning',
            summary: '',
            invitation: 'What is alive?',
            attribution: {
              authors: 'Liberating Structures community',
              url: 'https://example.test',
            },
            steps: [
              {
                id: 'solo',
                title: '1 — My Ecocycle',
                prompt: 'Place your activities.',
                grouping: { kind: 'solo' },
                durationMs: 60_000,
                rounds: 1,
                surface: { component: 'template-board', template: 'ecocycle' },
                artifacts: [],
              },
            ],
          },
        ],
      },
    } as unknown as SessionState;
    const json = JSON.stringify({
      format: 'libcon.session',
      version: '0.1',
      roomId: ROOM,
      exportedAt: 0,
      snapshot: snapshotOf(oldState, 0),
      events: [],
    });
    const imported = importSessionJson(json);
    if (!imported.ok) throw new Error(imported.error);
    const surface = imported.state.string.structures[0]?.steps[0]?.surface;
    expect(surface).toMatchObject({ component: 'template-board', board: 'ecocycle' });
    expect(surface).not.toHaveProperty('layout');
    expect(surface).not.toHaveProperty('template');
  });

  it('migrates a saved session string whose override names the removed rework step', () => {
    const base = createSession({ sessionId: ROOM, stateHost: 'p0' });
    const tempo = { kind: 'async', gate: { hand: true, silence: 'not-yet' } };
    const oldState = {
      ...base,
      string: {
        id: 'old-consent',
        title: 'Old consent',
        summary: 'Saved before Consent Round v2.',
        invitation: 'What do we propose?',
        steps: [
          {
            structureId: 'consent-round',
            run: 'full',
            carryOver: [],
            tempo: { rework: tempo },
          },
        ],
        structures: [],
      },
    } as unknown as SessionState;
    const json = JSON.stringify({
      format: 'libcon.session',
      version: '0.1',
      roomId: ROOM,
      exportedAt: 0,
      snapshot: snapshotOf(oldState, 0),
      events: [],
    });
    const imported = importSessionJson(json);
    if (!imported.ok) throw new Error(imported.error);
    expect(imported.state.string.steps[0]?.tempo).toEqual({ resolve: tempo });
    expect(imported.file.snapshot.state.string.steps[0]?.tempo).toEqual({ resolve: tempo });
  });
});

describe('session export: SVG board zones come from the stored zone and declaration', () => {
  it('prints the declared zone label and carries a zone-only card into a later step', () => {
    const definition = structureDefinitionSchema.parse({
      id: 'board-record',
      title: 'Board record',
      summary: 'A structure with an SVG board.',
      attribution: { authors: 'Tests', url: 'https://example.test/board-record' },
      invitation: 'Where does it belong?',
      boards: [
        {
          id: 'field',
          title: 'The field',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g data-zone="trap"><text data-text="zone.trap">Trap</text></g></svg>',
        },
      ],
      steps: [
        {
          id: 'map',
          title: 'Map',
          prompt: 'Place the activity.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'activities',
              kind: {
                kind: 'notes',
                zones: [{ id: 'trap', label: 'Rigidity\ntrap' }],
              },
              scope: 'participant',
              carry: 'own',
              label: 'Activities',
            },
          ],
          visibility: 'all',
          surface: { component: 'template-board', board: 'field', artifacts: ['activities'] },
        },
        {
          id: 'revisit',
          title: 'Revisit',
          prompt: 'Look at the map again.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'activities',
              kind: {
                kind: 'notes',
                zones: [{ id: 'trap', label: 'Rigidity\ntrap' }],
              },
              scope: 'participant',
              carry: 'own',
              label: 'Activities',
            },
          ],
          visibility: 'all',
          surface: { component: 'template-board', board: 'field', artifacts: ['activities'] },
        },
      ],
    });
    const plan = summarizeStructure(definition);
    const base = createSession({ sessionId: 'room-board', stateHost: 'p0' });
    const state = {
      ...base,
      roster: [{ peer: 'p1', name: 'Ada', capabilities: [], agent: false, joinedAt: 1 }],
      string: {
        id: 'board-string',
        title: 'Board string',
        summary: '',
        invitation: '',
        steps: [{ structureId: 'board-record', run: 'full', carryOver: [] }],
        structures: [plan],
      },
      outputs: [
        {
          stepId: 'map',
          artifactId: 'activities',
          owner: 'p1',
          scope: 'participant',
          text: 'Weekly report',
          updatedAt: 1,
          entry: 0,
          noteId: 'n1',
          zone: 'trap',
        },
      ],
    } as unknown as SessionState;
    const markdown = exportSessionMarkdown({
      roomId: 'room-board',
      state,
      exportedAt: 1_000,
    });
    expect(markdown).toContain('- Ada: Weekly report — Rigidity trap');
    const revisit = markdown.slice(markdown.indexOf('### Revisit'));
    expect(revisit).toContain('- Ada: Weekly report — Rigidity trap');
  });
});

describe('session export: what was decided comes first', () => {
  const card = (fields: Record<string, unknown>) => ({
    stepId: 'write',
    artifactId: 'cards',
    owner: 'p1',
    scope: 'participant',
    updatedAt: 1,
    entry: 0,
    ...fields,
  });
  const plan = summarizeStructure(
    structureDefinitionSchema.parse({
      id: 'two-looks',
      title: 'Two looks',
      summary: 'Write, then look again.',
      invitation: 'What do we see?',
      attribution: { authors: 'Tests', url: 'https://example.test/two-looks' },
      steps: ['write', 'again'].map((id) => ({
        id,
        title: id === 'write' ? 'Write' : 'Look again',
        prompt: 'Read the cards.',
        durationMs: 60_000,
        grouping: { kind: 'all' },
        artifacts: [
          {
            id: 'cards',
            kind: { kind: 'notes' },
            scope: 'participant',
            carry: 'own',
            label: 'Cards',
          },
        ],
        visibility: 'all',
      })),
    }),
  );
  const state = (outputs: readonly unknown[]): SessionState =>
    ({
      ...createSession({ sessionId: 'room-decided', stateHost: 'p0' }),
      roster: [{ peer: 'p1', name: 'Ada', capabilities: [], agent: false, joinedAt: 1 }],
      string: {
        id: 'decided',
        title: 'Decided',
        summary: '',
        invitation: '',
        steps: [{ structureId: 'two-looks', run: 'full', carryOver: [] }],
        structures: [plan],
        boards: [{ id: 'decisions', label: 'Decisions', keep: true }],
      },
      outputs,
    }) as unknown as SessionState;
  const exported = (outputs: readonly unknown[]): string =>
    exportSessionMarkdown({ roomId: 'room-decided', state: state(outputs), exportedAt: 1_000 });

  it('opens with each decision, why it was made and what its card names by id, and says it once', () => {
    const markdown = exported([
      card({ noteId: 'n7', text: 'Rotate the host every month' }),
      card({
        stepId: '@board',
        artifactId: 'decisions',
        noteId: 'decision-n9-v1',
        text: 'We agreed that we try n7 twice',
        driver: 'One person always runs the meeting.',
        followUp: 'Bo',
        followUpBy: 'p1',
        review: '2027-02-01',
        reviewBy: 'p1',
        presence: { agreed: ['Ada', 'Bo'] },
        raised: { by: [{ name: 'Bo', option: 'object', reason: 'Too often' }], changed: false },
      }),
    ]);
    expect(markdown).toContain(
      [
        '## Decisions',
        '',
        '1. We agreed that we try n7 twice',
        '   - Why: One person always runs the meeting.',
        '   - Agreed: Ada, Bo',
        '   - Raised before it was agreed: Bo objected: “Too often”. It was then agreed in the same words.',
        '   - Follow-up: Bo (set later by Ada)',
        '   - Review: 2027-02-01 (set by Ada)',
        '   - Proposed by: Ada',
        '   - In this decision, n7 is “Rotate the host every month”',
      ].join('\n'),
    );
    expect(markdown.indexOf('## Decisions')).toBeLessThan(markdown.indexOf('## Commitments'));
    expect(markdown.indexOf('## Commitments')).toBeLessThan(markdown.indexOf('## Agenda'));
    expect(markdown.split('We agreed that we try n7 twice')).toHaveLength(2);
  });

  it('says a long list once when a later step only carried it', () => {
    const many = Array.from({ length: 12 }, (_, index) => index + 1);
    const markdown = exported(
      ['write', 'again'].flatMap((stepId) =>
        many.map((index) => card({ stepId, noteId: `n${index}`, text: `Card number ${index}.` })),
      ),
    );
    expect(markdown.split('Card number 3.')).toHaveLength(2);
    expect(markdown).toContain('Unchanged since “Write”.');
  });
});

describe('session export: a later run does not carry an earlier run’s private events', () => {
  it('drops the finished run’s events so its left-behind text stays out of the JSON export', () => {
    const plan = summarizeStructure(
      structureDefinitionSchema.parse({
        id: 'leak-fixture',
        title: 'Leak fixture',
        summary: 'Two steps with a carry filter.',
        attribution: { authors: 'Tests', url: 'https://example.test/leak-fixture' },
        invitation: 'What leaks?',
        steps: [
          {
            id: 'first',
            title: 'First',
            prompt: 'Write one card.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'notes',
                kind: { kind: 'notes', statuses: ['shared'] },
                label: 'Notes',
                scope: 'participant',
                carry: 'own',
              },
            ],
            visibility: 'all',
          },
          {
            id: 'second',
            title: 'Second',
            prompt: 'Share only what you marked.',
            grouping: { kind: 'all' },
            durationMs: 60_000,
            artifacts: [
              {
                id: 'notes',
                kind: { kind: 'notes' },
                label: 'Notes',
                scope: 'participant',
                carry: 'own',
                carryStatus: ['shared'],
              },
            ],
            visibility: 'all',
          },
        ],
      }),
    );
    const string: LsStringPlan = {
      id: 'leak-string',
      title: 'Leak string',
      summary: 'A two-step string with a private card.',
      invitation: 'What should stay private?',
      cadence: { every: 'week', start: 'hand' },
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    };
    const clock = fixedClock(1_000);
    const host = new SessionHost({
      sessionId: 'room_leak_0001',
      stateHost: 'p0',
      clock,
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    const log: SequencedEvent[] = [];
    const act = (from: string, command: Command): void => {
      clock.advance(100);
      const result = host.run(from, command);
      if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
      log.push(...result.events);
    };
    log.push(
      host.addMember({
        peer: 'p0',
        name: 'Host',
        capabilities: [...HOST_CAPS],
        agent: false,
        joinedAt: 0,
      }),
    );
    log.push(
      host.addMember({
        peer: 'p1',
        name: 'Ada',
        capabilities: ['observe', 'contribute'],
        agent: false,
        joinedAt: 1,
      }),
    );
    log.push(
      host.addMember({
        peer: 'p2',
        name: 'Bo',
        capabilities: ['observe', 'contribute'],
        agent: false,
        joinedAt: 2,
      }),
    );
    act('p0', { type: 'start', string });
    agreeAll(host, act);
    act('p1', { type: 'postNote', artifactId: 'notes', text: 'RUN ONE LEFT BEHIND' });
    act('p0', { type: 'finishStructure' });
    act('p0', { type: 'startNextRun' });
    const runTwoSeq =
      log.find((entry) => entry.event.type === 'sessionStarted' && (entry.event.run ?? 1) === 2)
        ?.seq ?? -1;
    expect(runTwoSeq).toBeGreaterThan(0);

    const json = exportSessionJson({
      roomId: 'room_leak_0001',
      state: host.state,
      events: log,
      exportedAt: 2_000,
      viewer: 'p2',
    });
    expect(json).not.toContain('RUN ONE LEFT BEHIND');
    const parsed = JSON.parse(json) as SessionFile;
    expect(parsed.run).toBe(2);
    expect(parsed.events).not.toHaveLength(0);
    expect(parsed.events.every((entry) => entry.seq >= runTwoSeq)).toBe(true);
    expect(parsed.events[0]?.event.type).toBe('sessionStarted');
  });
});

describe('session export: the catalogue private key stays out of the JSON (ADR 0072)', () => {
  it('drops state.catalogue and artifactPosted.catalogueKey from Download JSON', () => {
    const keypair = { publicKey: 'catalogue-public-key', privateKey: 'catalogue-SECRET-key' };
    const artifact = {
      stepId: '@board',
      artifactId: 'decisions',
      owner: 'p0',
      scope: 'participant',
      text: 'We agree the name.',
      noteId: 'decision-name',
      kept: true,
      charter: { field: 'name', value: 'Garden Circle' },
      decision: { proposal: 'proposal-1', version: 1 },
    } as unknown as Artifact;
    const base = createSession({ sessionId: ROOM, stateHost: 'p0' });
    const state: SessionState = {
      ...base,
      outputs: [artifact],
      artifacts: [artifact],
      catalogue: keypair,
    };
    const events: SequencedEvent[] = [
      {
        seq: 1,
        at: 1_000,
        by: 'p0',
        event: { type: 'artifactPosted', artifact, catalogueKey: keypair },
      },
    ];

    const json = exportSessionJson({
      roomId: ROOM,
      state,
      events,
      exportedAt: 2_000,
      viewer: 'p0',
    });
    expect(json).not.toContain(keypair.privateKey);
    expect(json).not.toContain(keypair.publicKey);
    expect(json).not.toContain('catalogueKey');
    const parsed = JSON.parse(json) as SessionFile;
    expect(parsed.snapshot.state).not.toHaveProperty('catalogue');
    expect(parsed.events[0]?.event).not.toHaveProperty('catalogueKey');
  });
});
