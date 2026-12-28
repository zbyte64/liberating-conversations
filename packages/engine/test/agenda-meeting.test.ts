import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  fixedClock,
  type Command,
  type LsStringPlan,
} from '../src/index.js';
import { agreeFrame, lookup } from './fixtures.js';

function plan(id: string) {
  const structure = lookup(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

/** Agenda → Check-in, with the route plans the expansion needs. */
function agendaString(cadence?: LsStringPlan['cadence']): LsStringPlan {
  return {
    id: 'agenda-meeting',
    title: 'Agenda meeting',
    summary: 'An agenda that expands into one structure per agreed topic.',
    invitation: 'What should the meeting take up?',
    ...(cadence !== undefined ? { cadence } : {}),
    steps: [
      { structureId: 'agenda', run: 'full', carryOver: [] },
      { structureId: 'check-in', run: 'full', carryOver: [] },
    ],
    structures: [
      plan('agenda'),
      plan('check-in'),
      plan('read-back'),
      plan('1-2-4-all'),
      plan('consent-round'),
    ],
  };
}

function must(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  return result.accepted ? 'accepted' : result.reason;
}

/** A room of three people on the agenda's topic step. */
function topicsRoom(string: LsStringPlan = agendaString()): SessionHost {
  const host = new SessionHost({
    sessionId: 'agenda-meeting',
    stateHost: 'host',
    clock: fixedClock(1_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'ada', name: 'Ada' });
  host.knock({ peer: 'bo', name: 'Bo' });
  must(host, 'host', { type: 'admit', peer: 'ada' });
  must(host, 'host', { type: 'admit', peer: 'bo' });
  must(host, 'host', { type: 'start', string });
  agreeFrame(host);
  return host;
}

function noteIdOf(host: SessionHost, owner: string, text: string): string {
  const card = host.state.artifacts.find(
    (value) =>
      value.artifactId === 'topics' &&
      value.owner === owner &&
      value.text === text &&
      value.deleted !== true,
  );
  if (!card?.noteId) throw new Error(`no topic card ${text}`);
  return card.noteId;
}

function postTopic(host: SessionHost, owner: string, text: string): string {
  must(host, owner, { type: 'postNote', artifactId: 'topics', text });
  return noteIdOf(host, owner, text);
}

/** Move from the topic step through clarification to the consent step. */
function toConsent(host: SessionHost): void {
  must(host, 'host', { type: 'advanceStep' });
  must(host, 'host', { type: 'advanceStep' });
}

/** Put three topics on the agenda, tag them, consent, and finish the agenda structure. */
function onAgendaSummary(): {
  readonly host: SessionHost;
  readonly hiring: string;
  readonly weekly: string;
  readonly budget: string;
  readonly parked: string;
} {
  const host = topicsRoom();
  const hiring = postTopic(host, 'ada', 'Hiring plan');
  const weekly = postTopic(host, 'bo', 'Weekly planning');
  const budget = postTopic(host, 'ada', 'Budget decision');
  const parked = postTopic(host, 'bo', 'Parked thing');
  must(host, 'ada', {
    type: 'setTopicOutcome',
    artifactId: 'topics',
    noteId: hiring,
    outcome: 'report',
  });
  must(host, 'ada', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: hiring, minutes: 8 });
  must(host, 'bo', {
    type: 'setTopicOutcome',
    artifactId: 'topics',
    noteId: weekly,
    outcome: 'explore',
  });
  must(host, 'bo', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: weekly, minutes: 12 });
  must(host, 'ada', {
    type: 'setTopicOutcome',
    artifactId: 'topics',
    noteId: budget,
    outcome: 'decide',
  });
  must(host, 'ada', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: budget, minutes: 15 });
  toConsent(host);
  // Consent: every eligible human (Host, Ada, Bo) agrees to the first two topics; Bo objects
  // to the budget (Host and Ada agree); the parked topic goes unanswered by everyone.
  for (const noteId of [hiring, weekly]) {
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'choose', artifactId: 'verdict', noteId, option: 'agree' });
    }
  }
  for (const peer of ['host', 'ada']) {
    must(host, peer, { type: 'choose', artifactId: 'verdict', noteId: budget, option: 'agree' });
  }
  must(host, 'bo', { type: 'choose', artifactId: 'verdict', noteId: budget, option: 'object' });
  void parked;
  must(host, 'host', { type: 'finishStructure' });
  return { host, hiring, weekly, budget, parked };
}

describe('agenda topics: outcome tag and time box (ADR 0053)', () => {
  it('lets only the card’s author set the outcome and time box, and refuses bad values', () => {
    const host = topicsRoom();
    const card = postTopic(host, 'ada', 'Hiring plan');
    expect(
      refusal(host, 'bo', {
        type: 'setTopicOutcome',
        artifactId: 'topics',
        noteId: card,
        outcome: 'report',
      }),
    ).toBe('unknown-note');
    expect(
      refusal(host, 'host', {
        type: 'setTopicTimeBox',
        artifactId: 'topics',
        noteId: card,
        minutes: 10,
      }),
    ).toBe('unknown-note');
    expect(
      refusal(host, 'ada', {
        type: 'setTopicOutcome',
        artifactId: 'topics',
        noteId: card,
        outcome: 'urgent' as never,
      }),
    ).toBe('invalid');
    expect(
      refusal(host, 'ada', {
        type: 'setTopicTimeBox',
        artifactId: 'topics',
        noteId: card,
        minutes: 0,
      }),
    ).toBe('invalid');
    expect(
      refusal(host, 'ada', {
        type: 'setTopicTimeBox',
        artifactId: 'topics',
        noteId: card,
        minutes: 121,
      }),
    ).toBe('invalid');
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'decide',
    });
    must(host, 'ada', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: card, minutes: 15 });
    let stored = host.state.artifacts.find((value) => value.noteId === card);
    expect(stored?.outcome).toBe('decide');
    expect(stored?.timeBoxMinutes).toBe(15);
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: null,
    });
    must(host, 'ada', {
      type: 'setTopicTimeBox',
      artifactId: 'topics',
      noteId: card,
      minutes: null,
    });
    stored = host.state.artifacts.find((value) => value.noteId === card);
    expect(stored?.outcome).toBeUndefined();
    expect(stored?.timeBoxMinutes).toBeUndefined();
  });

  it('bumps a topic card’s version on tag and box edits and invalidates earlier votes', () => {
    const host = topicsRoom();
    const card = postTopic(host, 'ada', 'Hiring plan');
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'report',
    });
    must(host, 'ada', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: card, minutes: 8 });
    const tagged = host.state.artifacts.find((value) => value.noteId === card);
    expect(tagged?.version).toBe(3);
    expect(tagged?.confirmedVersion).toBe(3);
    toConsent(host);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'choose', artifactId: 'verdict', noteId: card, option: 'agree' });
    }
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'decide',
    });
    const changed = host.state.artifacts.find(
      (value) => value.noteId === card && value.stepId === 'consent',
    );
    expect(changed?.version).toBe(4);
    expect(changed?.confirmedVersion).toBe(4);
    // The votes on version 3 no longer count: the agenda expands nothing until re-consent.
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.proposals).toHaveLength(0);
  });

  it('carries a topic card’s outcome and time box into the consent step', () => {
    const host = topicsRoom();
    const card = postTopic(host, 'ada', 'Hiring plan');
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'report',
    });
    must(host, 'ada', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: card, minutes: 8 });
    toConsent(host);
    const carried = host.state.artifacts.find(
      (value) => value.noteId === card && value.stepId === 'consent',
    );
    expect(carried?.outcome).toBe('report');
    expect(carried?.timeBoxMinutes).toBe(8);
  });
});

describe('agenda expansion (ADR 0053)', () => {
  it('proposes one structure per agreed topic, in write order, with outcome and time box', () => {
    const { host, hiring, weekly } = onAgendaSummary();
    expect(host.state.proposals).toHaveLength(1);
    const proposal = host.state.proposals[0];
    expect(proposal?.kind).toBe('agenda-expansion');
    expect(proposal?.entryIndex).toBe(0);
    expect(proposal?.detail).toContain('2 agreed topics');
    expect(proposal?.detail).toContain('1 objected');
    expect(proposal?.detail).toContain('1 unanswered');
    expect(proposal?.base?.steps.map((step) => step.structureId)).toEqual(['agenda', 'check-in']);
    const inserted = proposal?.string.steps.slice(1, 3) ?? [];
    expect(inserted.map((step) => step.structureId)).toEqual(['read-back', '1-2-4-all']);
    expect(inserted.map((step) => step.invitation)).toEqual(['Hiring plan', 'Weekly planning']);
    expect(inserted.map((step) => step.timeBoxMinutes)).toEqual([8, 12]);
    // The topic cards are the source: their ids don't leak into invitations.
    expect(proposal?.string.steps[1]?.invitation).not.toContain(hiring);
    expect(proposal?.string.steps[2]?.invitation).not.toContain(weekly);
    expect(proposal?.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
      '1-2-4-all',
      'check-in',
    ]);
  });

  it('applies the agenda defaults and route floors to untagged and short topics', () => {
    const host = topicsRoom();
    const plain = postTopic(host, 'ada', 'Plain topic');
    const quick = postTopic(host, 'bo', 'Quick decision');
    must(host, 'bo', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: quick,
      outcome: 'decide',
    });
    must(host, 'bo', { type: 'setTopicTimeBox', artifactId: 'topics', noteId: quick, minutes: 5 });
    toConsent(host);
    for (const noteId of [plain, quick]) {
      for (const peer of ['host', 'ada', 'bo']) {
        must(host, peer, { type: 'choose', artifactId: 'verdict', noteId, option: 'agree' });
      }
    }
    must(host, 'host', { type: 'finishStructure' });
    const inserted = host.state.proposals[0]?.string.steps.slice(1, 3) ?? [];
    expect(inserted.map((step) => step.structureId)).toEqual(['1-2-4-all', 'consent-round']);
    // Untagged: default explore / 5 raised to the explore floor (10).
    expect(inserted[0]?.timeBoxMinutes).toBe(10);
    // A 5-minute decide box is raised to the decide floor (15).
    expect(inserted[1]?.timeBoxMinutes).toBe(15);
  });

  it('blocks Next and Change next while an expansion proposal is open', () => {
    const { host } = onAgendaSummary();
    expect(refusal(host, 'host', { type: 'nextStructure' })).toBe('invalid');
    expect(
      refusal(host, 'host', {
        type: 'changeNext',
        entry: { structureId: 'check-in', run: 'full', carryOver: [] },
      }),
    ).toBe('invalid');
  });

  it('keeps the agenda’s route plans when Change next replaces the following entry', () => {
    const host = topicsRoom();
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.proposals).toHaveLength(0);
    must(host, 'host', {
      type: 'changeNext',
      entry: { structureId: 'read-back', run: 'full', carryOver: [] },
    });
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
    ]);
    expect(host.state.string.structures.map((plan) => plan.id)).toEqual(
      expect.arrayContaining(['agenda', 'read-back', '1-2-4-all', 'consent-round']),
    );
  });

  it('moves the original next entry’s carry-overs onto the first inserted item', () => {
    const base = agendaString();
    const host = topicsRoom({
      ...base,
      steps: [
        base.steps[0] as (typeof base.steps)[number],
        {
          structureId: 'read-back',
          run: 'full',
          carryOver: [{ fromArtifact: 'topics', toArtifact: 'notes', scope: 'own' }],
        },
      ],
    });
    const card = postTopic(host, 'ada', 'Hiring plan');
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'report',
    });
    toConsent(host);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'choose', artifactId: 'verdict', noteId: card, option: 'agree' });
    }
    must(host, 'host', { type: 'finishStructure' });
    const proposal = host.state.proposals[0];
    expect(proposal?.detail).toContain('carry-overs move to the first inserted item');
    expect(proposal?.string.steps[1]?.carryOver).toEqual([
      { fromArtifact: 'topics', toArtifact: 'notes', scope: 'own' },
    ]);
    expect(proposal?.string.steps[2]?.carryOver).toEqual([]);
  });

  it('starts the next cadence run from the planned string, not the accepted expansion', () => {
    const host = topicsRoom(agendaString({ every: 'week', start: 'hand' }));
    const card = postTopic(host, 'ada', 'Hiring plan');
    must(host, 'ada', {
      type: 'setTopicOutcome',
      artifactId: 'topics',
      noteId: card,
      outcome: 'report',
    });
    toConsent(host);
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'choose', artifactId: 'verdict', noteId: card, option: 'agree' });
    }
    must(host, 'host', { type: 'finishStructure' });
    const proposal = host.state.proposals[0];
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, {
        type: 'answerExpansion',
        proposalId: proposal?.id ?? '',
        option: 'agree',
      });
    }
    must(host, 'host', { type: 'acceptProposal', proposalId: proposal?.id ?? '' });
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
      'check-in',
    ]);
    expect(host.state.plannedString?.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'check-in',
    ]);
    must(host, 'host', { type: 'nextStructure' });
    must(host, 'host', { type: 'finishStructure' });
    must(host, 'host', { type: 'nextStructure' });
    must(host, 'host', { type: 'finishStructure' });
    must(host, 'host', { type: 'startNextRun' });
    agreeFrame(host);
    expect(host.state.run).toBe(2);
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual(['agenda', 'check-in']);
    expect(host.state.plannedString?.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'check-in',
    ]);
  });

  it('lets any member object; a rejected expansion leaves the string as planned and reopens the agenda', () => {
    const { host } = onAgendaSummary();
    const proposalId = host.state.proposals[0]?.id ?? '';
    must(host, 'bo', { type: 'rejectProposal', proposalId });
    expect(host.state.proposals).toHaveLength(0);
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual(['agenda', 'check-in']);
    expect(host.state.summary).toBeNull();
    expect(host.state.current?.structureId).toBe('agenda');
    expect(host.state.current?.stepIndex).toBe(0);
  });

  it('does not accept an expansion until every eligible human agrees to it', () => {
    const { host } = onAgendaSummary();
    const proposalId = host.state.proposals[0]?.id ?? '';
    expect(refusal(host, 'host', { type: 'acceptProposal', proposalId })).toBe('invalid');
    must(host, 'host', { type: 'answerExpansion', proposalId, option: 'agree' });
    must(host, 'ada', { type: 'answerExpansion', proposalId, option: 'not-yet' });
    must(host, 'bo', { type: 'answerExpansion', proposalId, option: 'agree' });
    expect(refusal(host, 'host', { type: 'acceptProposal', proposalId })).toBe('invalid');
    must(host, 'ada', { type: 'answerExpansion', proposalId, option: 'object' });
    expect(refusal(host, 'host', { type: 'acceptProposal', proposalId })).toBe('invalid');
    expect(host.state.expansionAnswers?.find((answer) => answer.peer === 'ada')?.option).toBe(
      'object',
    );
    must(host, 'ada', { type: 'answerExpansion', proposalId, option: null });
    expect(host.state.expansionAnswers?.some((answer) => answer.peer === 'ada')).toBe(false);
    must(host, 'ada', { type: 'answerExpansion', proposalId, option: 'agree' });
    must(host, 'host', { type: 'acceptProposal', proposalId });
    expect(host.state.proposals).toHaveLength(0);
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
      '1-2-4-all',
      'check-in',
    ]);
    expect(host.state.summary?.prompt).toContain('Read-back');
  });

  it('accepts relayed expansion answers as the members’ own (ADR 0062)', () => {
    const { host } = onAgendaSummary();
    host.addMember({
      peer: 'steward',
      name: 'Steward',
      capabilities: ['observe', 'contribute', 'relay'],
      agent: true,
      joinedAt: 9,
    });
    const proposalId = host.state.proposals[0]?.id ?? '';
    expect(refusal(host, 'steward', { type: 'answerExpansion', proposalId, option: 'agree' })).toBe(
      'invalid',
    );
    must(host, 'host', { type: 'answerExpansion', proposalId, option: 'agree' });
    for (const peer of ['ada', 'bo']) {
      must(host, 'steward', {
        type: 'answerExpansion',
        proposalId,
        option: 'agree',
        relayFor: peer,
      });
    }
    expect(host.state.expansionAnswers?.find((answer) => answer.peer === 'bo')).toMatchObject({
      option: 'agree',
      relayedBy: 'steward',
    });
    must(host, 'host', { type: 'acceptProposal', proposalId });
    expect(host.state.proposals).toHaveLength(0);
  });

  it('keeps an expansion answer, its relayer and the tally across a rekey', () => {
    const { host } = onAgendaSummary();
    host.addMember({
      peer: 'steward',
      name: 'Steward',
      capabilities: ['observe', 'contribute', 'relay'],
      agent: true,
      joinedAt: 9,
    });
    const proposalId = host.state.proposals[0]?.id ?? '';
    must(host, 'host', { type: 'answerExpansion', proposalId, option: 'agree' });
    must(host, 'ada', { type: 'answerExpansion', proposalId, option: 'agree' });
    must(host, 'steward', { type: 'answerExpansion', proposalId, option: 'agree', relayFor: 'bo' });
    expect(host.rekey('ada', 'ada2', 'Ada')).not.toBeNull();
    expect(host.rekey('steward', 'steward2', 'Steward')).not.toBeNull();
    expect(host.state.expansionAnswers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ peer: 'ada2', option: 'agree' }),
        expect.objectContaining({ peer: 'bo', relayedBy: 'steward2' }),
      ]),
    );
    expect(host.state.expansionAnswers?.some((answer) => answer.peer === 'ada')).toBe(false);
    // Ada's carried answer still counts: no fresh answer is needed to accept.
    must(host, 'host', { type: 'acceptProposal', proposalId });
    expect(host.state.proposals).toHaveLength(0);
  });

  it('runs the accepted expansion with each topic’s text as invitation and time box as duration', () => {
    const { host } = onAgendaSummary();
    const proposalId = host.state.proposals[0]?.id ?? '';
    for (const peer of ['host', 'ada', 'bo']) {
      must(host, peer, { type: 'answerExpansion', proposalId, option: 'agree' });
    }
    must(host, 'host', { type: 'acceptProposal', proposalId });
    expect(host.state.proposals).toHaveLength(0);
    expect(host.state.string.steps.map((step) => step.structureId)).toEqual([
      'agenda',
      'read-back',
      '1-2-4-all',
      'check-in',
    ]);
    expect(host.state.summary?.prompt).toContain('Read-back');
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.stringIndex).toBe(1);
    expect(host.state.current?.structureId).toBe('read-back');
    expect(host.state.string.steps[1]?.invitation).toBe('Hiring plan');
    expect(host.state.string.steps[1]?.timeBoxMinutes).toBe(8);
    // Read-back is one step at 5 min as written; an 8 min time box runs the step for 8 min.
    expect(host.state.timer?.durationMs).toBe(8 * 60_000);
    must(host, 'host', { type: 'finishStructure' });
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.stringIndex).toBe(2);
    expect(host.state.current?.structureId).toBe('1-2-4-all');
    expect(host.state.string.steps[2]?.invitation).toBe('Weekly planning');
    expect(host.state.string.steps[2]?.timeBoxMinutes).toBe(12);
    const all = plan('1-2-4-all');
    const total = all.steps.reduce((sum, step) => sum + step.durationMs * step.rounds, 0);
    const expected = Math.max(
      30_000,
      Math.round(((all.steps[0]?.durationMs ?? 0) * 12 * 60_000) / total),
    );
    expect(host.state.timer?.durationMs).toBe(expected);
    // The 1-2-4-All ends and the original following check-in still runs after it.
    while (host.state.summary === null) {
      const stepIndex = host.state.current?.stepIndex ?? 0;
      if (stepIndex >= all.steps.length - 1) {
        must(host, 'host', { type: 'finishStructure' });
        break;
      }
      must(host, 'host', { type: 'advanceStep' });
    }
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.current?.structureId).toBe('check-in');
  });

  it('does not propose an expansion for an agenda with no agreed topic', () => {
    const host = topicsRoom();
    const card = postTopic(host, 'ada', 'Parked thing');
    toConsent(host);
    must(host, 'ada', { type: 'choose', artifactId: 'verdict', noteId: card, option: 'object' });
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.proposals).toHaveLength(0);
  });
});
