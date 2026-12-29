/**
 * Removing a member by consent and bans that stick to the seat (ADR 0065): eligibility
 * without the person concerned, the hearing window, room scope, memberRemoved and its
 * decision card, seat bars, suspensions, review-date expiry, renew/lift and ledger carry.
 */
import { describe, expect, it } from 'vitest';
import { ledgerSchema } from '@libcon/structures';

import {
  activeRemovalsAt,
  addDaysToDate,
  applyEvent,
  DEFAULT_AGENT_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  dueForReviewOf,
  fixedClock,
  FlowHost,
  HOST_CAPABILITIES,
  ledgerOf,
  processChangeTallyOf,
  seatBarredAt,
  seatHash,
  SessionHost,
  utcDateAt,
  type Command,
  type FlowInbound,
  type Ledger,
  type LsStringPlan,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, engineFixture, FIXTURE, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const SECRET_BO = 'secret-for-bo-seat';
const SEAT_BO = seatHash(SECRET_BO);

function removalString(): LsStringPlan {
  return {
    id: 'removal-string',
    title: 'Removal test',
    summary: 'One structure to test removals.',
    invitation: 'What shall we decide?',
    boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
    steps: [
      { structureId: FIXTURE, run: 'full', carryOver: [] },
      { structureId: FIXTURE, run: 'full', carryOver: [] },
    ],
    structures: [engineFixture],
  };
}

function must(host: SessionHost, from: string, command: Command) {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
  return result;
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  return result.accepted ? 'accepted' : result.reason;
}

/** Two eligible humans, a target with a seat, and a visible agent. */
function room(options: { readonly byConsent?: boolean; readonly hearingHours?: number } = {}): {
  host: SessionHost;
  clock: ReturnType<typeof fixedClock>;
} {
  const clock = fixedClock(NOW);
  const host = new SessionHost({
    sessionId: 'removal-room',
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
  host.knock({ peer: 'ada', name: 'Ada', seat: 'a'.repeat(64) });
  host.knock({ peer: 'bo', name: 'Bo', seat: SEAT_BO });
  host.addMember({
    peer: 'claude',
    name: 'Claude',
    capabilities: [...DEFAULT_AGENT_CAPABILITIES, 'contribute'],
    agent: true,
    joinedAt: 1,
  });
  must(host, 'host', { type: 'admit', peer: 'ada' });
  must(host, 'host', { type: 'admit', peer: 'bo' });
  const ledger: Ledger | undefined =
    options.byConsent === true || options.hearingHours !== undefined
      ? {
          format: 'libcon.ledger',
          version: '0.1',
          roomId: 'removal-room',
          exportedAt: NOW,
          boards: [
            {
              id: 'decisions',
              label: 'Decisions',
              entries: [
                {
                  text: 'Removal by consent, with a hearing.',
                  by: { name: 'Ada', peer: 'ada' },
                  at: NOW,
                  roomRule: {
                    id: 'removal-by-consent',
                    kind: 'removal',
                    mode: 'by-consent',
                    ...(options.hearingHours !== undefined
                      ? { hearingHours: options.hearingHours }
                      : {}),
                    text: 'Removal by consent, with a hearing.',
                  },
                },
              ],
            },
          ],
          commitments: [],
        }
      : undefined;
  must(host, 'host', {
    type: 'start',
    string: removalString(),
    ...(ledger !== undefined ? { ledger } : {}),
  });
  agreeFrame(host);
  return { host, clock };
}

function reviewIn(days: number): string {
  return addDaysToDate(utcDateAt(NOW), days);
}

function proposeRemoval(host: SessionHost, member = 'bo'): string {
  must(host, 'ada', {
    type: 'proposeProcessChange',
    kind: 'remove-member',
    member,
    text: 'Bo has interrupted every round.',
    repair: 'held',
    review: reviewIn(90),
  });
  return host.state.processChanges?.at(-1)?.id ?? '';
}

function allAgree(host: SessionHost, changeId: string, peers: readonly string[]): void {
  for (const peer of peers) {
    must(host, peer, { type: 'answerProcessChange', changeId, option: 'agree' });
  }
}

function removalOf(host: SessionHost): string | undefined {
  return host.state.removals.find((record) => record.name === 'Bo')?.member;
}

describe('removal by consent (ADR 0065)', () => {
  it('excludes the person concerned from the tally, refuses them an answer, and refuses agents proposing', () => {
    const { host } = room();
    const changeId = proposeRemoval(host);
    const change = host.state.processChanges?.at(-1);
    expect(change).toMatchObject({
      id: changeId,
      kind: 'remove-member',
      where: 'room',
      by: 'ada',
      member: 'bo',
      repair: 'held',
      status: 'open',
    });
    const tally = processChangeTallyOf(host.state, change!);
    expect(tally.eligible).toEqual(['host', 'ada']);
    expect(tally.eligible).not.toContain('bo');

    expect(refusal(host, 'bo', { type: 'answerProcessChange', changeId, option: 'object' })).toBe(
      'invalid',
    );
    expect(
      refusal(host, 'claude', {
        type: 'proposeProcessChange',
        kind: 'remove-member',
        member: 'bo',
        text: 'agent removal',
        repair: 'declined',
        review: reviewIn(30),
      }),
    ).toBe('invalid');
  });

  it('waits for the person concerned to be heard, or for the hearing window to pass, then removes and records the decision', () => {
    const responded = room();
    const changeId = proposeRemoval(responded.host);
    allAgree(responded.host, changeId, ['host', 'ada']);
    expect(responded.host.state.removals).toEqual([]);
    expect(responded.host.state.current).not.toBeNull();

    must(responded.host, 'bo', {
      type: 'respondToRemoval',
      changeId,
      text: 'I was away caring for my father.',
    });
    expect(
      responded.host.state.processChanges?.find((change) => change.id === changeId)?.response,
    ).toMatchObject({ text: 'I was away caring for my father.' });
    const removed = responded.host.state.removals.find((record) => record.member === 'bo');
    expect(removed).toMatchObject({
      name: 'Bo',
      seat: SEAT_BO,
      review: reviewIn(90),
      agreedBy: ['host', 'ada'],
    });
    expect(removed?.member).toBe('bo');
    expect(removed?.at).toBe(NOW);
    expect(responded.host.state.roster.some((member) => member.peer === 'bo')).toBe(false);
    expect(responded.host.state.banned).toContain('bo');
    const decision = responded.host.state.artifacts.find(
      (card) =>
        card.stepId === '@board' &&
        card.artifactId === 'decisions' &&
        card.text === `Bo is removed until ${reviewIn(90)}.`,
    );
    expect(decision).toMatchObject({ kept: true, review: reviewIn(90) });
    expect(
      responded.host.state.processChanges?.find((change) => change.id === changeId)?.status,
    ).toBe('applied');

    // Elapsed window: all agreed before it closed, then the host tick applies it.
    const elapsed = room({ hearingHours: 2 });
    const elapsedId = proposeRemoval(elapsed.host);
    allAgree(elapsed.host, elapsedId, ['host', 'ada']);
    expect(elapsed.host.state.removals).toEqual([]);
    elapsed.clock.advance(2 * 60 * 60 * 1000);
    const ticked = elapsed.host.tick().map((entry) => entry.event.type);
    expect(ticked).toContain('processApplied');
    expect(ticked).toContain('memberRemoved');
    expect(ticked).toContain('kicked');
    expect(elapsed.host.state.removals.some((record) => record.member === 'bo')).toBe(true);
  });

  it('keeps a removal change room-scoped across step and summary changes', () => {
    const { host } = room();
    const changeId = proposeRemoval(host);
    must(host, 'host', { type: 'advanceStep' });
    expect(host.state.processChanges?.find((change) => change.id === changeId)?.status).toBe(
      'open',
    );
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.processChanges?.find((change) => change.id === changeId)?.status).toBe(
      'open',
    );
    allAgree(host, changeId, ['host', 'ada']);
    must(host, 'bo', { type: 'respondToRemoval', changeId, text: 'heard' });
    expect(host.state.removals.some((record) => record.member === 'bo')).toBe(true);
  });

  it('bars a removed seat and refuses its personal link, and does not lift a removal on memberJoined', () => {
    const { host } = room();
    const changeId = proposeRemoval(host);
    allAgree(host, changeId, ['host', 'ada']);
    must(host, 'bo', { type: 'respondToRemoval', changeId, text: 'heard' });
    expect(seatBarredAt(host.state, SEAT_BO, NOW)).toBe(true);

    // Two people could not be invited to the same seat while the removal stands.
    expect(refusal(host, 'host', { type: 'inviteMember', name: 'Bo again', seat: SEAT_BO })).toBe(
      'removed',
    );

    // A memberJoined event carrying the removed seat does not lift the removal.
    const rejoin: SessionMember = {
      peer: 'bo2',
      name: 'Bo',
      capabilities: [...DEFAULT_MEMBER_CAPABILITIES],
      agent: false,
      joinedAt: 100,
      seat: SEAT_BO,
    };
    const next = applyEvent(host.state, { type: 'memberJoined', member: rejoin }, NOW + 1);
    expect(next.removals).toEqual(host.state.removals);
    expect(next.roster.some((member) => member.peer === 'bo2')).toBe(false);
    expect(seatBarredAt(next, SEAT_BO, NOW + 1)).toBe(true);
  });

  it('refuses a knock and an identity claim carrying the removed seat', () => {
    const { host } = room();
    const changeId = proposeRemoval(host);
    allAgree(host, changeId, ['host', 'ada']);
    must(host, 'bo', { type: 'respondToRemoval', changeId, text: 'heard' });

    const sent: { readonly to: string; readonly body: Record<string, unknown> }[] = [];
    const flow = new FlowHost({
      sessionId: 'removal-room',
      stateHost: 'host',
      clock: fixedClock(NOW),
      transport: {
        send: (to, body) => {
          sent.push({ to, body });
        },
        broadcast: () => undefined,
      },
    });
    flow.adopt(host.state);

    flow.receive({
      from: 'newbo',
      body: {
        type: 'flow-knock',
        requested: [],
        name: 'Bo',
        agent: false,
        seat: SEAT_BO,
      },
    } satisfies FlowInbound);
    expect(flow.state.lobby.some((knock) => knock.peer === 'newbo')).toBe(false);

    flow.receive({
      from: 'newbo',
      body: {
        type: 'flow-identity',
        peer: 'newbo',
        previous: 'bo',
        secret: SECRET_BO,
      },
    } satisfies FlowInbound);
    expect(
      sent.some(
        (entry) => entry.body['type'] === 'flow-refusal' && entry.body['reason'] === 'removed',
      ),
    ).toBe(true);
    expect(flow.state.roster.some((member) => member.peer === 'newbo')).toBe(false);
  });

  it('keeps kick unchanged without the removal rule', () => {
    const { host } = room();
    const result = must(host, 'host', { type: 'kick', peer: 'bo' });
    expect(result.events.map((entry) => entry.event.type)).toEqual(['kicked']);
    expect(host.state.removals).toEqual([]);
    expect(host.state.suspensions ?? []).toEqual([]);
    expect(host.state.processChanges).toBeUndefined();
    expect(host.state.roster.some((member) => member.peer === 'bo')).toBe(false);
  });

  it('turns a kick into a suspension, lifting on objection or withdrawal and becoming a removal when agreed', () => {
    const lifted = room({ byConsent: true, hearingHours: 2 });
    const kicked = must(lifted.host, 'host', { type: 'kick', peer: 'bo' });
    expect(kicked.events.map((entry) => entry.event.type)).toEqual([
      'kicked',
      'memberSuspended',
      'processProposed',
    ]);
    const change = lifted.host.state.processChanges?.at(-1);
    expect(change).toMatchObject({
      kind: 'remove-member',
      where: 'room',
      by: 'host',
      member: 'bo',
      repair: 'not-offered',
      status: 'open',
    });
    expect(lifted.host.state.removals).toEqual([]);
    expect(lifted.host.state.suspensions).toEqual([
      expect.objectContaining({ member: 'bo', seat: SEAT_BO, changeId: change?.id }),
    ]);
    expect(seatBarredAt(lifted.host.state, SEAT_BO, NOW)).toBe(true);

    // Not yet keeps the suspension while the group talks.
    must(lifted.host, 'ada', {
      type: 'answerProcessChange',
      changeId: change?.id ?? '',
      option: 'not-yet',
    });
    expect(lifted.host.state.suspensions).toHaveLength(1);
    expect(seatBarredAt(lifted.host.state, SEAT_BO, NOW)).toBe(true);

    // An objection lifts the suspension at once; the seat works again.
    const objected = must(lifted.host, 'ada', {
      type: 'answerProcessChange',
      changeId: change?.id ?? '',
      option: 'object',
    });
    expect(objected.events.map((entry) => entry.event.type)).toEqual([
      'processAnswered',
      'suspensionLifted',
    ]);
    expect(lifted.host.state.suspensions ?? []).toEqual([]);
    expect(lifted.host.state.banned).not.toContain('bo');
    expect(seatBarredAt(lifted.host.state, SEAT_BO, NOW)).toBe(false);

    // If the group then agrees, the change still becomes a removal.
    must(lifted.host, 'host', {
      type: 'answerProcessChange',
      changeId: change?.id ?? '',
      option: 'agree',
    });
    must(lifted.host, 'ada', {
      type: 'answerProcessChange',
      changeId: change?.id ?? '',
      option: 'agree',
    });
    lifted.clock.advance(2 * 60 * 60 * 1000);
    lifted.host.tick();
    expect(lifted.host.state.removals.some((record) => record.member === 'bo')).toBe(true);

    // Withdrawal lifts a suspension too.
    const withdrawn = room({ byConsent: true });
    must(withdrawn.host, 'host', { type: 'kick', peer: 'bo' });
    const suspensionChange = withdrawn.host.state.processChanges?.at(-1);
    expect(withdrawn.host.state.suspensions).toHaveLength(1);
    const withdrawnEvents = must(withdrawn.host, 'host', {
      type: 'withdrawProcessChange',
      changeId: suspensionChange?.id ?? '',
    });
    expect(withdrawnEvents.events.map((entry) => entry.event.type)).toEqual([
      'processWithdrawn',
      'suspensionLifted',
    ]);
    expect(withdrawn.host.state.suspensions ?? []).toEqual([]);
    expect(seatBarredAt(withdrawn.host.state, SEAT_BO, NOW)).toBe(false);
    expect(withdrawn.host.state.banned).not.toContain('bo');
  });

  it('ends a removal on its review date without re-seating the person, and allows renew and lift', () => {
    const { host, clock } = room();
    const changeId = proposeRemoval(host);
    allAgree(host, changeId, ['host', 'ada']);
    must(host, 'bo', { type: 'respondToRemoval', changeId, text: 'heard' });
    expect(removalOf(host)).toBe('bo');

    // Renewal waits for the hearing window as well.
    const newReview = reviewIn(180);
    must(host, 'ada', {
      type: 'proposeProcessChange',
      kind: 'renew-removal',
      member: 'bo',
      review: newReview,
    });
    const renewId = host.state.processChanges?.at(-1)?.id ?? '';
    allAgree(host, renewId, ['host', 'ada']);
    expect(host.state.removals[0]?.review).toBe(reviewIn(90));
    clock.advance(24 * 60 * 60 * 1000);
    host.tick();
    expect(host.state.removals[0]?.review).toBe(newReview);

    // Lift ends it early, without a hearing.
    must(host, 'ada', {
      type: 'proposeProcessChange',
      kind: 'lift-removal',
      member: 'bo',
    });
    const liftId = host.state.processChanges?.at(-1)?.id ?? '';
    const first = must(host, 'host', {
      type: 'answerProcessChange',
      changeId: liftId,
      option: 'agree',
    });
    expect(first.events.map((entry) => entry.event.type)).toEqual(['processAnswered']);
    const last = must(host, 'ada', {
      type: 'answerProcessChange',
      changeId: liftId,
      option: 'agree',
    });
    expect(last.events.map((entry) => entry.event.type)).toEqual([
      'processAnswered',
      'processApplied',
      'removalLifted',
    ]);
    expect(host.state.removals).toEqual([]);
    expect(seatBarredAt(host.state, SEAT_BO, clock.now())).toBe(false);

    // Expiry: a second removal ends on its review date, but nobody is re-seated.
    const again = room();
    const againId = proposeRemoval(again.host);
    allAgree(again.host, againId, ['host', 'ada']);
    must(again.host, 'bo', { type: 'respondToRemoval', changeId: againId, text: 'heard' });
    expect(again.host.state.removals).toHaveLength(1);
    const reviewDay = Date.UTC(2027, 2, 27, 0, 0, 0);
    expect(dueForReviewOf(again.host.state, reviewDay - 7 * 86_400_000)).toContainEqual({
      boardId: '',
      noteId: '',
      review: reviewIn(90),
      removal: { member: 'bo', name: 'Bo' },
    });
    const afterReview = Date.UTC(2027, 5, 1, 0, 0, 0);
    expect(activeRemovalsAt(again.host.state, afterReview)).toEqual([]);
    expect(seatBarredAt(again.host.state, SEAT_BO, afterReview)).toBe(false);
    expect(again.host.state.roster.some((member) => member.peer === 'bo')).toBe(false);
    // Someone with the freed seat can knock again; the engine does not re-seat them by itself.
    again.host.knock({ peer: 'newbo', name: 'Bo', seat: SEAT_BO });
    expect(again.host.state.lobby.some((knock) => knock.peer === 'newbo')).toBe(true);
  });

  it('carries active removals into the next cadence run and a same-room ledger only', () => {
    const plan = oneStep({
      id: 'removal-cadence',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [],
          visibility: 'all',
        },
      ],
    });
    const cadenceString: LsStringPlan = {
      id: 'removal-cadence-string',
      title: 'Removal cadence',
      summary: plan.summary,
      invitation: plan.invitation,
      cadence: { every: 'week', start: 'hand' },
      boards: [{ id: 'decisions', label: 'Decisions', prompt: 'What we decided', keep: true }],
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    };
    const clock = fixedClock(NOW);
    const host = new SessionHost({
      sessionId: 'removal-cadence-room',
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
    host.knock({ peer: 'ada', name: 'Ada' });
    host.knock({ peer: 'bo', name: 'Bo', seat: SEAT_BO });
    must(host, 'host', { type: 'admit', peer: 'ada' });
    must(host, 'host', { type: 'admit', peer: 'bo' });
    must(host, 'host', { type: 'start', string: cadenceString });
    agreeFrame(host);
    const changeId = proposeRemoval(host);
    allAgree(host, changeId, ['host', 'ada']);
    must(host, 'bo', { type: 'respondToRemoval', changeId, text: 'heard' });
    expect(host.state.removals).toHaveLength(1);

    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.stopped).toBe(true);
    const ledger = ledgerOf(host.state);
    expect(ledger.removals).toEqual([{ name: 'Bo', seat: SEAT_BO, review: reviewIn(90) }]);
    expect(ledgerSchema.parse(ledger).removals).toEqual(ledger.removals);

    const nextRun = must(host, 'host', { type: 'startNextRun' });
    expect(nextRun.events[0]?.event.type).toBe('sessionStarted');
    expect(host.state.removals).toHaveLength(1);
    expect(host.state.removals[0]?.seat).toBe(SEAT_BO);

    // A fresh host in the same room applies the ledger's active removal.
    const seeded = new SessionHost({
      sessionId: 'removal-cadence-room',
      stateHost: 'host',
      clock: fixedClock(NOW),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    seeded.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    must(seeded, 'host', { type: 'start', string: cadenceString, ledger });
    expect(seeded.state.removals.map((record) => record.seat)).toEqual([SEAT_BO]);
    expect(seatBarredAt(seeded.state, SEAT_BO, NOW)).toBe(true);

    // Another room id does not take the removal.
    const other = new SessionHost({
      sessionId: 'another-room',
      stateHost: 'host',
      clock: fixedClock(NOW),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    other.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: [...HOST_SCOPES],
      agent: false,
      joinedAt: 0,
    });
    must(other, 'host', { type: 'start', string: cadenceString, ledger });
    expect(other.state.removals).toEqual([]);
    expect(seatBarredAt(other.state, SEAT_BO, NOW)).toBe(false);
  });
});
