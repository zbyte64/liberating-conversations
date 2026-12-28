/**
 * Private writing stays private (ADR 0035 D6, review K2): an author-only takeaway and a card
 * a carry filter left behind never appear in another viewer's summary, Markdown export, JSON
 * snapshot/events or history results/search.
 */
import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import { FlowSession } from '@libcon/agent-peer';
import { snapshotOf, type LsStringPlan, type SessionState } from '@libcon/engine';
import { structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { matchesQuery, sessionResults, type HistoryEntry } from '#lib/history';
import {
  SESSION_FILE_FORMAT,
  SESSION_FILE_VERSION,
  exportSessionJson,
  exportSessionMarkdown,
  type SessionFile,
} from '#lib/session-export';
import { agreeFrame } from './frame.js';

function privacyString(): LsStringPlan {
  const plan = summarizeStructure(
    structureDefinitionSchema.parse({
      id: 'x-privacy-fixture',
      title: 'Privacy fixture',
      summary: 'A private takeaway and an uncircled journal card.',
      attribution: { authors: 'Tests', url: 'https://example.test/privacy' },
      invitation: 'What stays private?',
      steps: [
        {
          id: 'circle',
          title: 'Circle',
          prompt: 'Write and circle.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          visibility: 'all',
          artifacts: [
            {
              id: 'journal',
              kind: { kind: 'notes', statuses: ['circled'], marker: 'author' },
              scope: 'participant',
              carry: 'own',
              label: 'My journal',
            },
            {
              id: 'takeaway',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              held: true,
              reveal: 'never',
              label: 'My takeaway',
            },
          ],
        },
        {
          id: 'share',
          title: 'Share',
          prompt: 'Share only circled cards.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          visibility: 'all',
          artifacts: [
            {
              id: 'journal',
              kind: { kind: 'notes' },
              scope: 'participant',
              carry: 'own',
              carryStatus: ['circled'],
              label: 'My circled ideas',
            },
          ],
        },
      ],
    }),
  );
  return {
    id: 'privacy-string',
    title: 'Privacy session',
    summary: 'A private takeaway and an uncircled journal card.',
    invitation: 'What stays private?',
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function room(): { host: FlowSession; participant: FlowSession } {
  let host: FlowSession | null = null;
  let participant: FlowSession | null = null;
  host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_privacy_0001',
    transport: {
      send: (_to, body) => participant?.receive('host', body),
      broadcast: (body) => participant?.receive('host', body),
    },
    now: () => 1_000,
  });
  participant = new FlowSession({
    role: 'participant',
    ownPeerId: 'ada',
    sessionId: 'room_privacy_0001',
    transport: {
      send: (_to, body) => host?.receive('ada', body),
      broadcast: (body) => host?.receive('ada', body),
    },
    now: () => 1_000,
  });
  host.admitPeer('ada', 'Ada', ['facilitate', 'contribute']);
  participant.resync();
  return { host, participant };
}

function ran(): { host: FlowSession; participant: FlowSession; state: SessionState } {
  const sessions = room();
  sessions.host.command(build.startString(privacyString()));
  agreeFrame(sessions.host);
  sessions.participant.saveNote('journal', 'BO UNCIRCLED');
  sessions.participant.saveNote('takeaway', 'BO SECRET TAKEAWAY');
  sessions.host.command(build.advance());
  return { ...sessions, state: sessions.host.state };
}

describe('privacy in the summary, exports and history', () => {
  it('keeps another author’s takeaway and uncircled card out of the summary', () => {
    const { host, participant } = ran();
    host.command(build.finishStructure());
    const hostItems = host.view().summary?.artifacts.flatMap((artifact) => artifact.items) ?? [];
    expect(hostItems.join('\n')).not.toContain('BO SECRET TAKEAWAY');
    expect(hostItems.join('\n')).not.toContain('BO UNCIRCLED');
    expect(participant.view().summary).not.toBeNull();
  });

  it('keeps them out of another viewer’s Markdown and JSON exports, including events', () => {
    const { state, host } = ran();
    const hostMarkdown = exportSessionMarkdown({
      roomId: 'room_privacy_0001',
      state,
      exportedAt: 2_000,
      viewer: 'host',
    });
    expect(hostMarkdown).not.toContain('BO SECRET TAKEAWAY');
    expect(hostMarkdown).not.toContain('BO UNCIRCLED');
    const ownMarkdown = exportSessionMarkdown({
      roomId: 'room_privacy_0001',
      state,
      exportedAt: 2_000,
      viewer: 'ada',
    });
    expect(ownMarkdown).toContain('BO SECRET TAKEAWAY');

    const hostJson = exportSessionJson({
      roomId: 'room_privacy_0001',
      state,
      events: host.log,
      exportedAt: 2_000,
      viewer: 'host',
    });
    expect(hostJson).not.toContain('BO SECRET TAKEAWAY');
    expect(hostJson).not.toContain('BO UNCIRCLED');
    const parsed = JSON.parse(hostJson) as SessionFile;
    expect(parsed.snapshot.state.outputs.map((output) => output.text)).not.toContain(
      'BO SECRET TAKEAWAY',
    );
    expect(JSON.stringify(parsed.events)).not.toContain('BO SECRET TAKEAWAY');
    expect(JSON.stringify(parsed.events)).not.toContain('BO UNCIRCLED');
  });

  it('filters history search and results for the viewer', () => {
    const { state } = ran();
    const file: SessionFile = {
      format: SESSION_FILE_FORMAT,
      version: SESSION_FILE_VERSION,
      roomId: 'room_privacy_0001',
      run: 1,
      exportedAt: 2_000,
      snapshot: snapshotOf(state, 2_000),
      events: [],
    };
    const entry: HistoryEntry = {
      roomId: 'room_privacy_0001',
      run: 1,
      title: 'Privacy session',
      savedAt: 2_000,
      participantCount: 2,
      file,
    };
    expect(matchesQuery(entry, 'SECRET', 'host')).toBe(false);
    expect(matchesQuery(entry, 'SECRET', 'ada')).toBe(true);
    const hostLines = JSON.stringify(sessionResults(state, 'host'));
    expect(hostLines).not.toContain('BO SECRET TAKEAWAY');
    expect(hostLines).not.toContain('BO UNCIRCLED');
    const ownLines = JSON.stringify(sessionResults(state, 'ada'));
    expect(ownLines).toContain('BO SECRET TAKEAWAY');
  });
});
