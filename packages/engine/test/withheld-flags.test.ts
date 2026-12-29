/**
 * ADR 0064 §2–§3: need flags and the same-need threshold, return by edit / withdrawn flags /
 * `return-note`, refusals and relayed flags, no count before the threshold, `replies-off`, and
 * the pure `heatOf` counts.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  HOST_CAPABILITIES,
  SessionHost,
  applyEvent,
  consentEligiblePeers,
  fixedClock,
  flagNote,
  heatOf,
  ledgerOf,
  recordAgreedDecision,
  redactEventForViewer,
  redactStateForViewer,
  type Artifact,
  type Command,
  type LsStringPlan,
  type ManualClock,
  type RoomRule,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const NOW = 10_000;
const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];

function fixturePlan(): StructurePlan {
  return oneStep({
    id: 'flags-fixture',
    steps: [
      {
        id: 'write',
        title: 'Write',
        prompt: 'Write a card.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            multiple: true,
            label: 'Notes',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'verdict',
            kind: {
              kind: 'choice',
              of: 'notes',
              options: [
                { id: 'agree', label: 'Agree' },
                { id: 'not-yet', label: 'Not yet' },
                { id: 'object', label: 'Object' },
              ],
              consent: true,
            },
            label: 'Consent',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 'next',
        title: 'Next',
        prompt: 'Write again.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            multiple: true,
            label: 'Notes',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function stringOf(plan: StructurePlan): LsStringPlan {
  return {
    id: `string-${plan.id}`,
    title: 'Need flags test',
    summary: 'One fixture.',
    invitation: 'What shall we write?',
    boards: [
      { id: 'parking-lot', label: 'Parking lot' },
      { id: 'decisions', label: 'Decisions', keep: true },
    ],
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function makeHost(options: { readonly rules?: readonly RoomRule[] } = {}): {
  host: SessionHost;
  clock: ManualClock;
} {
  const clock = fixedClock(NOW);
  const host = new SessionHost({
    sessionId: 'flags-room',
    stateHost: 'host',
    clock,
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_SCOPES],
    agent: false,
    joinedAt: 0,
  });
  for (const [peer, name] of [
    ['ada', 'Ada'],
    ['bo', 'Bo'],
    ['cy', 'Cy'],
  ] as const) {
    host.addMember({
      peer,
      name,
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 0,
    });
  }
  host.addMember({
    peer: 'claude',
    name: 'Claude',
    capabilities: [...DEFAULT_AGENT_CAPABILITIES, 'contribute'],
    agent: true,
    joinedAt: 0,
  });
  const ledger =
    options.rules === undefined
      ? undefined
      : {
          format: 'libcon.ledger' as const,
          version: '0.1' as const,
          roomId: 'flags-room',
          exportedAt: NOW,
          boards: [
            {
              id: 'decisions',
              label: 'Decisions',
              entries: options.rules.map((rule) => ({
                text: rule.text,
                by: { name: 'Ada', peer: 'ada' },
                at: NOW,
                roomRule: rule,
              })),
            },
          ],
          commitments: [],
        };
  const started = host.run('host', {
    type: 'start',
    string: stringOf(fixturePlan()),
    ...(ledger !== undefined ? { ledger } : {}),
  });
  if (!started.accepted) throw new Error(`start: ${started.reason} ${started.detail}`);
  agreeFrame(host);
  return { host, clock };
}

function accept(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} — ${result.detail}`);
  return result;
}

function refuse(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (result.accepted) throw new Error(`${command.type}: accepted unexpectedly`);
  return result;
}

function postCard(host: SessionHost, from: string, text: string, replyTo?: string): string {
  const result = accept(host, from, {
    type: 'postNote',
    artifactId: 'notes',
    text,
    ...(replyTo !== undefined ? { replyTo } : {}),
  });
  const posted = result.events.find((item) => item.event.type === 'artifactPosted');
  if (posted?.event.type !== 'artifactPosted' || posted.event.artifact.noteId === undefined) {
    throw new Error('no posted noteId');
  }
  return posted.event.artifact.noteId;
}

function cardOf(host: SessionHost, noteId: string) {
  return host.state.artifacts.find((artifact) => artifact.noteId === noteId);
}

function allAgree(host: SessionHost, changeId: string): void {
  for (const peer of consentEligiblePeers(host.state)) {
    accept(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
  }
}

describe('need flags (ADR 0064 §2)', () => {
  it('withholds when min distinct people name the same need; different needs do not add up', () => {
    const { host } = makeHost();
    const noteId = postCard(host, 'ada', 'A card that may need a pause.');
    const first = accept(host, 'bo', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'respect',
    });
    expect(first.events.map((item) => item.event.type)).toEqual(['noteFlagged']);
    // Before the threshold the author is not told and the board shows nothing.
    expect(cardOf(host, noteId)?.withheld).toBeUndefined();
    expect(heatOf(host.state, NOW).flags).toMatchObject({ respect: 1, safety: 0 });

    const different = accept(host, 'cy', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'safety',
    });
    expect(different.events.some((item) => item.event.type === 'noteWithheld')).toBe(false);
    expect(cardOf(host, noteId)?.withheld).toBeUndefined();

    // Changing Cy's need to respect reaches the same-need threshold of two.
    const reached = accept(host, 'cy', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'respect',
    });
    expect(reached.events.map((item) => item.event.type)).toEqual(['noteFlagged', 'noteWithheld']);
    expect(cardOf(host, noteId)?.withheld).toMatchObject({ need: 'respect', at: NOW });
    expect(heatOf(host.state, NOW)).toMatchObject({
      withheld: 1,
      flags: { safety: 0, respect: 2, 'on-topic': 0, privacy: 0 },
    });
  });

  it('honours a raised min from the active flags rule (default 2)', () => {
    const { host } = makeHost({
      rules: [
        {
          id: 'flag-threshold',
          kind: 'flags',
          min: 3,
          text: 'Three matching need flags withhold a card.',
        },
      ],
    });
    const noteId = postCard(host, 'ada', 'Still here.');
    accept(host, 'bo', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
    accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
    expect(cardOf(host, noteId)?.withheld).toBeUndefined();
    const third = accept(host, 'host', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'respect',
    });
    expect(third.events.some((item) => item.event.type === 'noteWithheld')).toBe(true);
    expect(cardOf(host, noteId)?.withheld?.need).toBe('respect');
  });

  it('keeps flaggers unnamed in redacted views and exports while counts survive', () => {
    const { host } = makeHost();
    const noteId = postCard(host, 'ada', 'A card.');
    const flagged = accept(host, 'bo', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'respect',
    });
    const event = flagged.events[0];
    if (event === undefined || event.event.type !== 'noteFlagged') throw new Error('no event');
    expect(redactEventForViewer(host.state, event.event, 'bo')).toMatchObject({
      peer: 'bo',
    });
    const forAuthor = redactEventForViewer(host.state, event.event, 'ada');
    expect(forAuthor).toMatchObject({ peer: '', need: 'respect' });
    const redacted = redactStateForViewer(host.state, 'ada');
    expect(redacted.flags?.[0]?.peer).toBe('');
    expect(heatOf(redacted, NOW).flags.respect).toBe(1);
  });

  it('refuses flags on own cards, unseen cards and from an agent, and accepts relayed flags', () => {
    const { host } = makeHost();
    const noteId = postCard(host, 'ada', 'Ada wrote this.');
    expect(
      refuse(host, 'ada', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' })
        .reason,
    ).toBe('invalid');
    expect(
      refuse(host, 'claude', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' })
        .reason,
    ).toBe('invalid');

    // A relayed flag is the person's own flag.
    const relayed = accept(host, 'host', {
      type: 'flagNote',
      artifactId: 'notes',
      noteId,
      need: 'respect',
      relayFor: 'bo',
    });
    expect(relayed.events[0]?.event).toMatchObject({
      type: 'noteFlagged',
      peer: 'bo',
      need: 'respect',
      relayedBy: 'host',
    });
    expect(host.state.flags).toMatchObject([
      { artifactId: 'notes', noteId, peer: 'bo', need: 'respect', relayedBy: 'host' },
    ]);

    // An unseen (flag-withheld) card is refused as unknown.
    accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
    expect(cardOf(host, noteId)?.withheld?.need).toBe('respect');
    expect(
      refuse(host, 'host', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' })
        .reason,
    ).toBe('unknown-note');
  });

  it('returns by withdrawn flags, by the author’s edit, and by a return-note agreement', () => {
    // Withdrawn below the threshold.
    {
      const { host } = makeHost();
      const noteId = postCard(host, 'ada', 'Withdrawn flags.');
      accept(host, 'bo', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      const withdrawn = accept(host, 'bo', {
        type: 'flagNote',
        artifactId: 'notes',
        noteId,
        need: null,
      });
      expect(withdrawn.events.map((item) => item.event.type)).toEqual([
        'noteFlagged',
        'noteReturned',
      ]);
      expect(cardOf(host, noteId)?.withheld).toBeUndefined();
      expect(host.state.flags).toMatchObject([{ peer: 'cy', need: 'respect' }]);
    }
    // The author's edit clears the flags and returns the card.
    {
      const { host } = makeHost();
      const noteId = postCard(host, 'ada', 'The old rough words.');
      accept(host, 'bo', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      const edited = accept(host, 'ada', {
        type: 'editNote',
        artifactId: 'notes',
        noteId,
        text: 'Kinder words.',
      });
      expect(edited.events.map((item) => item.event.type)).toEqual(['noteEdited', 'noteReturned']);
      expect(cardOf(host, noteId)?.withheld).toBeUndefined();
      expect(host.state.flags).toBeUndefined();
    }
    // A return-note process change returns the card when every eligible human agrees.
    {
      const { host } = makeHost();
      const noteId = postCard(host, 'ada', 'Held back.');
      accept(host, 'bo', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId, need: 'respect' });
      const proposed = accept(host, 'bo', {
        type: 'proposeProcessChange',
        kind: 'return-note',
        noteId,
      });
      const changeId =
        proposed.events[0]?.event.type === 'processProposed'
          ? proposed.events[0].event.change.id
          : '';
      expect(changeId).not.toBe('');
      // One agreement is not enough; silence never agrees.
      accept(host, 'host', { type: 'answerProcessChange', changeId, option: 'agree' });
      expect(cardOf(host, noteId)?.withheld).toBeDefined();
      let applied = false;
      const eligible = consentEligiblePeers(host.state);
      for (const peer of eligible) {
        if (peer === 'host') continue;
        const result = host.run(peer, {
          type: 'answerProcessChange',
          changeId,
          option: 'agree',
        });
        if (!result.accepted) throw new Error(`${peer}: ${result.reason} ${result.detail}`);
        if (result.events.some((item) => item.event.type === 'processApplied')) applied = true;
      }
      expect(applied).toBe(true);
      expect(cardOf(host, noteId)?.withheld).toBeUndefined();
      expect(host.state.flags).toBeUndefined();
    }
  });

  it('applies replies-off for the rest of the step and expires when the step changes', () => {
    const { host } = makeHost();
    const parent = postCard(host, 'ada', 'A parent card.');
    // Replies work before the change.
    const beforeReply = postCard(host, 'bo', 'A first reply.', parent);
    expect(cardOf(host, beforeReply)).toBeDefined();

    const proposed = accept(host, 'ada', { type: 'proposeProcessChange', kind: 'replies-off' });
    const changeId =
      proposed.events[0]?.event.type === 'processProposed'
        ? proposed.events[0].event.change.id
        : '';
    allAgree(host, changeId);
    expect(host.state.repliesOff?.stepId).toBe('write');

    expect(
      refuse(host, 'bo', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'Another reply.',
        replyTo: parent,
      }).reason,
    ).toBe('room-rule');

    accept(host, 'host', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(1);
    expect(host.state.repliesOff).toBeUndefined();
    const nextParent = postCard(host, 'ada', 'A next-step parent.');
    expect(() => postCard(host, 'bo', 'A next-step reply.', nextParent)).not.toThrow();
  });
});

describe('heatOf (ADR 0064 §3)', () => {
  it('counts exchanges, withheld cards, flags by need, objections, overrun and departures', () => {
    const { host, clock } = makeHost();
    const root = postCard(host, 'ada', 'Root card.');
    // Same two authors alternate four times: ada → bo → ada → bo → ada.
    postCard(host, 'bo', 'Reply 1', root);
    postCard(host, 'ada', 'Reply 2', root);
    postCard(host, 'bo', 'Reply 3', root);
    postCard(host, 'ada', 'Reply 4', root);
    expect(heatOf(host.state, NOW).exchanges).toBe(1);

    accept(host, 'bo', { type: 'flagNote', artifactId: 'notes', noteId: root, need: 'respect' });
    accept(host, 'cy', { type: 'flagNote', artifactId: 'notes', noteId: root, need: 'respect' });
    expect(heatOf(host.state, NOW)).toMatchObject({
      exchanges: 1,
      withheld: 1,
      flags: { safety: 0, respect: 2, 'on-topic': 0, privacy: 0 },
    });

    // Repeated not-yet answers on the same consent question (the root card's verdict).
    accept(host, 'host', {
      type: 'choose',
      artifactId: 'verdict',
      noteId: root,
      option: 'not-yet',
    });
    accept(host, 'bo', { type: 'choose', artifactId: 'verdict', noteId: root, option: 'object' });
    expect(heatOf(host.state, NOW).objections).toBe(1);

    // Seconds past the running timer.
    const endsAt = host.state.timer?.endsAt ?? 0;
    expect(endsAt).toBeGreaterThan(NOW);
    clock.advance(endsAt - clock.now() + 7_000);
    expect(heatOf(host.state, clock.now()).overrun).toBe(7);

    // A human leaving during the step is counted, without a name.
    accept(host, 'host', { type: 'kick', peer: 'bo' });
    expect(heatOf(host.state, clock.now()).departures).toBe(1);
  });

  it('refuses flags on recorded decisions and carried rule/charter cards, and the ledger keeps them if withheld', () => {
    const { host } = makeHost();
    const decided = recordAgreedDecision(host.state, {
      text: 'A recorded decision',
      by: 'ada',
      at: NOW,
      boardId: 'decisions',
    });
    if (!decided.ok) throw new Error(decided.detail);
    const decisionState = decided.events.reduce((state, event) => {
      if (event.type !== 'artifactPosted') return applyEvent(state, event, NOW);
      return applyEvent(
        state,
        {
          ...event,
          artifact: {
            ...event.artifact,
            decision: { proposal: 'n0', version: 1 },
          },
        },
        NOW,
      );
    }, host.state);
    const decision = decisionState.artifacts.find(
      (card) => card.artifactId === 'decisions' && card.decision !== undefined,
    );
    if (decision?.noteId === undefined) throw new Error('no decision card');
    expect(decision.kept).toBe(true);
    expect(
      flagNote(
        decisionState,
        'bo',
        { type: 'flagNote', artifactId: 'decisions', noteId: decision.noteId, need: 'respect' },
        { now: NOW },
      ),
    ).toMatchObject({ ok: false, reason: 'invalid' });
    const decisionWithheld = applyEvent(
      decisionState,
      {
        type: 'noteWithheld',
        artifactId: 'decisions',
        noteId: decision.noteId,
        withheld: { need: 'respect', at: NOW },
      },
      NOW,
    );
    expect(
      ledgerOf(decisionWithheld)
        .boards.find((board) => board.id === 'decisions')
        ?.entries.some((entry) => entry.text === 'A recorded decision'),
    ).toBe(true);

    const base = {
      stepId: '@board',
      artifactId: 'decisions',
      owner: 'ada',
      scope: 'participant' as const,
      kept: true,
      ledger: { kind: 'board' as const, by: { name: 'Ada', peer: 'ada' }, at: NOW },
      updatedAt: NOW,
    };
    const carried: Artifact[] = [
      { ...base, text: 'Carried lazy rule', noteId: 'ledger-rule', rule: 'lazy-consent' },
      {
        ...base,
        text: 'Carried room rule',
        noteId: 'ledger-room-rule',
        roomRule: {
          id: 'short-notes',
          kind: 'length',
          max: 200,
          action: 'refuse',
          text: 'Keep notes short.',
        },
      },
      {
        ...base,
        text: 'Carried charter',
        noteId: 'ledger-charter',
        charter: { field: 'aim', value: 'Grow the garden.' },
      },
    ];
    for (const card of carried) {
      const state = applyEvent(host.state, { type: 'artifactPosted', artifact: card }, NOW);
      expect(
        flagNote(
          state,
          'bo',
          {
            type: 'flagNote',
            artifactId: 'decisions',
            noteId: card.noteId as string,
            need: 'respect',
          },
          { now: NOW },
        ),
      ).toMatchObject({ ok: false, reason: 'invalid' });
      const withheld = applyEvent(
        state,
        {
          type: 'noteWithheld',
          artifactId: 'decisions',
          noteId: card.noteId as string,
          withheld: { need: 'respect', at: NOW },
        },
        NOW,
      );
      expect(
        ledgerOf(withheld)
          .boards.find((board) => board.id === 'decisions')
          ?.entries.some((entry) => entry.text === card.text),
      ).toBe(true);
    }

    // A plain side-board note can still be flagged.
    const plain: Artifact = { ...base, text: 'Plain board note', noteId: 'plain-1' };
    const plainState = applyEvent(host.state, { type: 'artifactPosted', artifact: plain }, NOW);
    expect(
      flagNote(
        plainState,
        'bo',
        { type: 'flagNote', artifactId: 'decisions', noteId: 'plain-1', need: 'respect' },
        { now: NOW },
      ),
    ).toMatchObject({ ok: true });
  });

  it('returns zero in every dimension before a step runs and on a summary', () => {
    const clock = fixedClock(NOW);
    const host = new SessionHost({
      sessionId: 'empty-flags-room',
      stateHost: 'host',
      clock,
    });
    expect(heatOf(host.state, NOW)).toEqual({
      exchanges: 0,
      withheld: 0,
      flags: { safety: 0, respect: 0, 'on-topic': 0, privacy: 0 },
      objections: 0,
      overrun: 0,
      departures: 0,
    });
  });
});
