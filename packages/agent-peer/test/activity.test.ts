/**
 * The activity log (Phase 6): the room's decisions, read off the numbered events every peer
 * already applies. These are the exact sentences the room page and the bridge's MCP resource
 * show, so a wording change is a deliberate decision rather than a surprise.
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  createSession,
  type Event,
  type SequencedEvent,
  type SessionState,
} from '@libcon/engine';

import { activityOf, announcementOf } from '../src/activity.js';

/** A sequenced event for `event`, numbered and stamped by hand. */
function sequenced(seq: number, by: string, event: Event): SequencedEvent {
  return { seq, at: seq * 1_000, by, event };
}

/** A session with a host, a person and an agent, built from the events under test. */
function stateOf(events: readonly SequencedEvent[]): SessionState {
  let state = createSession({ sessionId: 'activity', stateHost: 'host' });
  state = applyEvent(
    state,
    {
      type: 'memberJoined',
      member: {
        peer: 'host',
        name: 'Hosty',
        capabilities: ['host:settings'],
        agent: false,
        joinedAt: 0,
      },
    },
    0,
  );
  state = applyEvent(
    state,
    {
      type: 'memberJoined',
      member: {
        peer: 'ada',
        name: 'Ada',
        capabilities: ['contribute'],
        agent: false,
        joinedAt: 1,
      },
    },
    0,
  );
  state = applyEvent(
    state,
    {
      type: 'memberJoined',
      member: {
        peer: 'claude',
        name: 'Claude',
        capabilities: ['contribute'],
        agent: true,
        joinedAt: 2,
      },
    },
    0,
  );
  for (const event of events) state = applyEvent(state, event.event, event.at);
  return state;
}

describe('activityOf', () => {
  it('turns the decisions into sentences, newest first', () => {
    const log: SequencedEvent[] = [
      sequenced(0, 'ada', {
        type: 'lobbyJoined',
        knock: { peer: 'ada', name: 'Ada', agent: false, requested: [], at: 0 },
      }),
      sequenced(1, 'host', {
        type: 'capabilitiesGranted',
        peer: 'claude',
        capabilities: ['organize'],
      }),
      sequenced(2, 'host', { type: 'kicked', peer: 'ada', rotation: null }),
      sequenced(3, 'claude', {
        type: 'artifactTagged',
        stepId: 'all',
        artifactId: 'notes',
        owner: 'ada',
        tags: ['x'],
      }),
    ];
    const state = stateOf(log);
    const entries = activityOf(state, log);
    expect(entries.map((entry) => entry.text)).toEqual([
      'Claude organized notes',
      // A kicked member is gone from the roster: the log still names them.
      'Hosty removed Ada',
      'Hosty granted organize to Claude',
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(['agent-action', 'kick', 'grant']);
    expect(entries[0]?.agent).toBe(true);
    expect(entries[1]?.agent).toBe(false);
  });

  it('names an admission by who did it, and a self-admission as a join', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'ada', {
        type: 'memberJoined',
        member: { peer: 'ada', name: 'Ada', capabilities: [], agent: false, joinedAt: 1 },
      }),
      sequenced(2, 'host', {
        type: 'memberJoined',
        member: { peer: 'bo', name: 'Bo', capabilities: [], agent: false, joinedAt: 2 },
      }),
    ];
    const entries = activityOf(stateOf(log), log);
    expect(entries.map((entry) => entry.text)).toEqual(['Hosty admitted Bo', 'Ada joined']);
  });

  it('says "someone", never a peer id, when the name is gone from the roster', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'ghost', { type: 'settingsChanged', settings: {} }),
    ];
    const entries = activityOf(stateOf(log), log);
    expect(entries[0]?.actorName).toBe('someone');
    expect(entries[0]?.text).toBe('someone changed session settings');
  });

  it('names proposals, and ignores content events', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'claude', {
        type: 'stringProposed',
        proposal: {
          id: 'prop-9',
          by: 'claude',
          at: 1,
          string: {
            id: 'proposed',
            title: 'A proposed string',
            summary: '',
            invitation: '',
            steps: [],
            structures: [],
          },
        },
      }),
      sequenced(2, 'ada', {
        type: 'artifactPosted',
        artifact: {
          stepId: 'all',
          artifactId: 'notes',
          owner: 'ada',
          scope: 'participant',
          text: 'hello',
          updatedAt: 2,
        },
      }),
      sequenced(3, 'ada', { type: 'timerChanged', timer: null }),
    ];
    const entries = activityOf(stateOf(log), log);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe('Claude proposed a string: A proposed string');
    expect(entries[0]?.kind).toBe('proposal');
    expect(entries[0]?.agent).toBe(true);
  });

  it('credits a relayed process-change answer to its person and names the relayer (ADR 0062)', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'host', {
        type: 'processProposed',
        change: {
          id: 'proc-1',
          by: 'host',
          at: 1_000,
          kind: 'other',
          where: 'step',
          stringIndex: 0,
          structureId: 'fixture',
          text: 'Stretch first.',
          status: 'open',
          answers: [],
        },
      }),
      sequenced(2, 'claude', {
        type: 'processAnswered',
        changeId: 'proc-1',
        peer: 'ada',
        option: 'agree',
        at: 2_000,
        relayedBy: 'claude',
      }),
    ];
    const [entry] = activityOf(stateOf(log), log);
    expect(entry?.text).toMatch(/^Ada agreed on: .* \(relayed by Claude\)$/);
    expect(entry?.actor).toBe('claude');
    expect(entry?.agent).toBe(true);
  });

  it('names reach pressure without content, for nudges and digests', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'host', {
        type: 'reachRecorded',
        peer: 'ada',
        kind: 'nudge',
        stepId: 'wait',
        at: 1_000,
      }),
      sequenced(2, 'host', {
        type: 'reachRecorded',
        peer: 'ada',
        kind: 'digest',
        stepId: 'wait',
        at: 2_000,
      }),
    ];
    const entries = activityOf(stateOf(log), log);
    expect(entries.map((entry) => entry.text)).toEqual([
      'Hosty sent Ada a digest',
      'Hosty reminded Ada (step wait)',
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(['reach', 'reach']);
    expect(entries.every((entry) => !entry.text.includes('waiting text'))).toBe(true);
  });

  it('keeps the newest entries up to the limit', () => {
    const log: SequencedEvent[] = Array.from({ length: 10 }, (_, index) =>
      sequenced(index + 1, 'host', { type: 'settingsChanged', settings: {} }),
    );
    const entries = activityOf(stateOf(log), log, 3);
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.seq)).toEqual([10, 9, 8]);
  });
});

describe('announcementOf', () => {
  it('picks the newest admission, grant, revocation or kick', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'host', {
        type: 'capabilitiesGranted',
        peer: 'claude',
        capabilities: ['host:admit'],
      }),
      sequenced(2, 'claude', {
        type: 'artifactsClustered',
        stepId: 'all',
        artifactId: 'notes',
        clusters: [],
      }),
      sequenced(3, 'claude', {
        type: 'memberJoined',
        member: { peer: 'guest', name: 'Guesty', capabilities: [], agent: false, joinedAt: 3 },
      }),
    ];
    const announcement = announcementOf(activityOf(stateOf(log), log));
    expect(announcement?.text).toBe('Claude admitted Guesty');
    expect(announcement?.kind).toBe('admit');
  });

  it('has nothing to announce in a room where only content happened', () => {
    const log: SequencedEvent[] = [
      sequenced(1, 'ada', {
        type: 'artifactPosted',
        artifact: {
          stepId: 'all',
          artifactId: 'notes',
          owner: 'ada',
          scope: 'participant',
          text: 'hello',
          updatedAt: 1,
        },
      }),
    ];
    expect(announcementOf(activityOf(stateOf(log), log))).toBeNull();
  });
});
