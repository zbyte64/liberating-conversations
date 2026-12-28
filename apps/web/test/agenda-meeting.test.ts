import { describe, expect, it } from 'vitest';

import { planForString } from '@libcon/agent-peer';
import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  type Command,
  type SequencedEvent,
} from '@libcon/engine';
import { lsStringSchema } from '@libcon/structures';

import {
  exportSessionJson,
  exportSessionMarkdown,
  importSessionJson,
} from '../src/lib/session-export/index.js';
import {
  TOPIC_OUTCOME_OPTIONS,
  effectiveTopicMeta,
  topicMetaLine,
  topicOutcomeLabel,
} from '../src/lib/surfaces/topics.js';
import { agreeFrame } from './frame.js';

function must(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
}

describe('agenda topic metadata (ADR 0053)', () => {
  it('labels outcome tags and builds the one-line meta shown on a topic card', () => {
    expect(TOPIC_OUTCOME_OPTIONS.map((option) => option.id)).toEqual([
      'report',
      'explore',
      'decide',
    ]);
    expect(topicOutcomeLabel('report')).toBe('Report');
    expect(topicOutcomeLabel('unknown')).toBeUndefined();
    expect(topicMetaLine({ outcome: 'explore', timeBoxMinutes: 12 })).toBe('Explore · 12 min');
    expect(topicMetaLine({ timeBoxMinutes: 8 })).toBe('8 min');
    expect(topicMetaLine({})).toBeUndefined();
    const defaults = {
      defaultOutcome: 'explore' as const,
      defaultMinutes: 5,
      minMinutes: { report: 5, explore: 10, decide: 15 },
    };
    expect(effectiveTopicMeta({}, defaults)).toBe('Explore · 10 min (default)');
    expect(effectiveTopicMeta({ outcome: 'decide' }, defaults)).toBe('Decide · 15 min (default)');
    expect(effectiveTopicMeta({ outcome: 'report', timeBoxMinutes: 8 }, defaults)).toBe(
      'Report · 8 min',
    );
  });
});

describe('agenda expansion in session exports (ADR 0053)', () => {
  it('round-trips the expanded plan and records topic metadata', () => {
    const events: SequencedEvent[] = [];
    const host = new SessionHost({
      sessionId: 'agenda-export',
      stateHost: 'host',
      clock: fixedClock(1_700_000_000_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
      onNumbered: (event) => events.push(event),
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
    host.knock({ peer: 'ada', name: 'Ada' });
    must(host, 'host', { type: 'admit', peer: 'ada' });
    const string = planForString(
      lsStringSchema.parse({
        id: 'agenda-export',
        title: 'Agenda export',
        summary: 'An agenda that expands and exports.',
        invitation: 'What should we work on?',
        steps: [
          { structureId: 'agenda', run: 'full', carryOver: [] },
          { structureId: 'check-in', run: 'full', carryOver: [] },
        ],
      }),
    );
    must(host, 'host', { type: 'start', string });
    agreeFrame(host);
    must(host, 'ada', { type: 'postNote', artifactId: 'topics', text: 'Hiring plan' });
    must(host, 'ada', { type: 'postNote', artifactId: 'topics', text: 'Weekly planning' });
    const cards = host.state.artifacts.filter(
      (value) => value.artifactId === 'topics' && value.noteId !== undefined,
    );
    const hiring = cards.find((card) => card.text === 'Hiring plan')?.noteId ?? '';
    const weekly = cards.find((card) => card.text === 'Weekly planning')?.noteId ?? '';
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: hiring,
      outcome: 'report',
    });
    must(host, 'ada', {
      type: 'setTopicTimeBox',
      artifactId: 'topics',
      noteId: hiring,
      minutes: 8,
    });
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: weekly,
      outcome: 'explore',
    });
    must(host, 'ada', {
      type: 'setTopicTimeBox',
      artifactId: 'topics',
      noteId: weekly,
      minutes: 12,
    });
    must(host, 'host', { type: 'advanceStep' });
    must(host, 'host', { type: 'advanceStep' });
    for (const noteId of [hiring, weekly]) {
      for (const peer of ['host', 'ada']) {
        must(host, peer, { type: 'choose', artifactId: 'verdict', noteId, option: 'agree' });
      }
    }
    must(host, 'host', { type: 'finishStructure' });
    const proposal = host.state.proposals[0];
    expect(proposal?.kind).toBe('agenda-expansion');
    for (const peer of ['host', 'ada']) {
      must(host, peer, {
        type: 'answerExpansion',
        proposalId: proposal?.id ?? '',
        option: 'agree',
      });
    }
    must(host, 'host', { type: 'acceptProposal', proposalId: proposal?.id ?? '' });
    must(host, 'host', { type: 'nextStructure' });

    const markdown = exportSessionMarkdown({
      roomId: 'agenda-export',
      state: host.state,
      exportedAt: 1_700_000_900_000,
    });
    expect(markdown).toContain('2. Read-back');
    expect(markdown).toContain('Invitation: Hiring plan');
    expect(markdown).toContain('3. 1-2-4-All');
    expect(markdown).toContain('Invitation: Weekly planning');
    expect(markdown).toContain('(1 steps, 8 min)');
    expect(markdown).toContain('(4 steps, 12 min)');
    expect(markdown).toContain('(Report, 8 min)');

    const json = exportSessionJson({
      roomId: 'agenda-export',
      state: host.state,
      events,
      exportedAt: 1_700_000_900_000,
    });
    const imported = importSessionJson(json);
    expect(imported.ok, imported.ok ? '' : imported.error).toBe(true);
    if (!imported.ok) return;
    expect(imported.state.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
      '1-2-4-all',
      'check-in',
    ]);
    expect(imported.state.plannedString?.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'check-in',
    ]);
    expect(imported.state.string.steps[1]?.timeBoxMinutes).toBe(8);
    expect(imported.state.string.steps[2]?.invitation).toBe('Weekly planning');
    const storedCard = imported.state.outputs.find(
      (value) => value.noteId === hiring && value.outcome !== undefined,
    );
    expect(storedCard?.outcome).toBe('report');
    expect(storedCard?.timeBoxMinutes).toBe(8);
    expect(
      imported.state.string.structures.find((plan) => plan.id === 'agenda')?.expands?.routes,
    ).toEqual({
      report: 'read-back',
      explore: '1-2-4-all',
      decide: 'consent-round',
    });
    expect(
      imported.state.string.structures.find((plan) => plan.id === 'agenda')?.expands?.minMinutes,
    ).toEqual({ report: 5, explore: 10, decide: 15 });
  });
});
