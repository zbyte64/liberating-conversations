/**
 * Guest respondents (ADR 0047): one-artifact invites, consent, guest-scope refusals,
 * external contributions, exclusion from groups and quorums, and the guest projection over
 * the room's flow channel.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  FlowHost,
  gateEligible,
  groupsForStep,
  guestViewOf,
  HOST_CAPABILITIES,
  invitedPeerId,
  ownerLabel,
  seatHash,
  SessionHost,
  summarizeScores,
  type LsStringPlan,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, oneStep } from './fixtures.js';

const HOST_SCOPES = [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES];
const SEAT_SECRET = 'ab'.repeat(32);
const SEAT = seatHash(SEAT_SECRET);
const GUEST_PEER = invitedPeerId(SEAT);
const SEAT2_SECRET = 'cd'.repeat(32);
const SEAT2 = seatHash(SEAT2_SECRET);
const GUEST2_PEER = invitedPeerId(SEAT2);

function guestPlan(): StructurePlan {
  return oneStep({
    id: 'guest-plan',
    steps: [
      {
        id: 's1',
        title: 'First ask',
        prompt: 'Tell us one thing.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'Reactions',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'other',
            kind: { kind: 'notes' },
            label: 'Other notes',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'pick',
            kind: {
              kind: 'choice',
              of: 'notes',
              options: [
                { id: 'yes', label: 'Yes' },
                { id: 'no', label: 'No' },
              ],
            },
            label: 'Pick',
            scope: 'participant',
            carry: 'none',
          },
          {
            id: 'survey',
            kind: {
              kind: 'score',
              questions: [{ id: 'q1', label: 'How are things?' }],
              scale: '1-5',
              anonymous: true,
            },
            label: 'Survey',
            scope: 'participant',
            carry: 'none',
            held: true,
            reveal: 'release',
          },
          {
            id: 'group-notes',
            kind: { kind: 'notes' },
            label: 'Group notes',
            scope: 'group',
            carry: 'none',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 2 },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
      {
        id: 's2',
        title: 'Second ask',
        prompt: 'Later.',
        grouping: { kind: 'all' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'later',
            kind: { kind: 'notes' },
            label: 'Later notes',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'all',
      },
    ],
  });
}

function stringFor(plan: StructurePlan): LsStringPlan {
  return {
    id: plan.id,
    title: plan.title,
    summary: plan.summary,
    invitation: plan.invitation,
    steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
    structures: [plan],
  };
}

function session(options: { readonly started?: boolean; readonly plan?: StructurePlan } = {}) {
  const plan = options.plan ?? guestPlan();
  const host = new SessionHost({
    sessionId: 'guest-room',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: HOST_SCOPES,
    agent: false,
    joinedAt: 0,
  });
  host.addMember({
    peer: 'ada',
    name: 'Ada',
    capabilities: DEFAULT_MEMBER_CAPABILITIES,
    agent: false,
    joinedAt: 1,
  });
  host.addMember({
    peer: 'agent',
    name: 'Agent',
    capabilities: ['observe', 'contribute', 'relay'],
    agent: true,
    joinedAt: 2,
  });
  if (options.started !== false) {
    const result = host.run('host', {
      type: 'start',
      structureId: plan.id,
      string: stringFor(plan),
    });
    agreeFrame(host);
    if (!result.accepted) throw new Error(`start refused: ${result.reason}`);
  }
  return { host, plan };
}

function run(host: SessionHost, from: string, command: Parameters<SessionHost['run']>[1]) {
  return host.run(from, command);
}

function invite(host: SessionHost, overrides: Record<string, unknown> = {}) {
  return run(host, 'host', {
    type: 'inviteGuest',
    name: 'Guest',
    seat: SEAT,
    stepId: 's1',
    artifactId: 'notes',
    ...overrides,
  } as Parameters<SessionHost['run']>[1]);
}

describe('inviteGuest validation', () => {
  it('invites a guest onto the roster with kind guest, no capabilities and a scope', () => {
    const { host } = session();
    const result = invite(host, {
      artifactId: 'survey',
      readBack: { stepId: 's1', artifactId: 'notes' },
    });
    expect(result.accepted).toBe(true);
    const member = host.state.roster.find((entry) => entry.peer === GUEST_PEER);
    expect(member).toMatchObject({
      name: 'Guest',
      kind: 'guest',
      capabilities: [],
      agent: false,
      seat: SEAT,
      guest: {
        stepId: 's1',
        artifactId: 'survey',
        readBack: { stepId: 's1', artifactId: 'notes' },
      },
    });
  });

  it('refuses a bad name, seat, artifact kind, scope, read-back and duplicate seat', () => {
    const { host } = session();
    expect(invite(host, { name: '  ' })).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(invite(host, { seat: 'not-a-seat' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(invite(host, { artifactId: 'missing' })).toMatchObject({
      accepted: false,
      reason: 'unknown-artifact',
    });
    expect(invite(host, { artifactId: 'group-notes' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(invite(host, { artifactId: 'dots' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(invite(host, { readBack: { stepId: 's1', artifactId: 'nope' } })).toMatchObject({
      accepted: false,
      reason: 'unknown-artifact',
    });
    expect(
      invite(host, {
        seat: SEAT2,
        artifactId: 'survey',
        readBack: { stepId: 's1', artifactId: 'survey' },
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    expect(invite(host)).toMatchObject({ accepted: true });
    expect(invite(host)).toMatchObject({ accepted: false, reason: 'invalid' });
  });
});

describe('guest consent and scope', () => {
  it('refuses writes before consent and allows only the invited artifact after it', () => {
    const { host } = session();
    expect(invite(host).accepted).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'postNote', artifactId: 'notes', text: 'too early' }),
    ).toMatchObject({ accepted: false, reason: 'guest-consent' });

    const consent = run(host, GUEST_PEER, { type: 'giveConsent' });
    expect(consent.accepted).toBe(true);
    const member = host.state.roster.find((entry) => entry.peer === GUEST_PEER);
    expect(member?.guest?.consentedAt).toBe(10_000);

    const write = run(host, GUEST_PEER, {
      type: 'postNote',
      artifactId: 'notes',
      text: 'from outside',
    });
    expect(write.accepted).toBe(true);
    const value = host.state.artifacts.find((artifact) => artifact.owner === GUEST_PEER);
    expect(value?.external).toBe(true);
    expect(ownerLabel(host.state, GUEST_PEER)).toBe('Guest (guest)');

    expect(
      run(host, GUEST_PEER, { type: 'postNote', artifactId: 'other', text: 'nope' }),
    ).toMatchObject({ accepted: false, reason: 'guest-scope' });
    expect(run(host, GUEST_PEER, { type: 'markDone', done: true })).toMatchObject({
      accepted: false,
      reason: 'guest-scope',
    });
    expect(run(host, GUEST_PEER, { type: 'startTimer' })).toMatchObject({
      accepted: false,
      reason: 'guest-scope',
    });

    // The guest may edit and remove their own note, then answer a choice instead.
    const noteId = value?.noteId as string;
    expect(
      run(host, GUEST_PEER, {
        type: 'editNote',
        artifactId: 'notes',
        noteId,
        text: 'changed',
      }).accepted,
    ).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'deleteNote', artifactId: 'notes', noteId }).accepted,
    ).toBe(true);

    expect(invite(host, { seat: SEAT2, name: 'Second', artifactId: 'pick' }).accepted).toBe(true);
    expect(run(host, GUEST2_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    const card = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'notes' && artifact.noteId !== undefined,
    );
    // The guest's own deleted note is not a live card; Ada posts one for the choice.
    expect(card).toBeUndefined();
    expect(
      run(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Ada card' }).accepted,
    ).toBe(true);
    const adaCard = host.state.artifacts.find(
      (artifact) => artifact.owner === 'ada' && artifact.noteId !== undefined,
    );
    const choose = run(host, GUEST2_PEER, {
      type: 'choose',
      artifactId: 'pick',
      noteId: adaCard?.noteId as string,
      option: 'yes',
    });
    expect(choose.accepted).toBe(true);
    expect(host.state.artifacts.find((artifact) => artifact.owner === GUEST2_PEER)?.external).toBe(
      true,
    );
  });

  it('marks a dealt artifact on the guest ask and refuses a new card on it', () => {
    const cards = {
      id: 'cards',
      kind: { kind: 'notes' },
      label: 'Cards',
      scope: 'participant',
      carry: 'own',
    } as const;
    const plan = oneStep({
      id: 'guest-dealt-plan',
      steps: [
        {
          id: 's1',
          title: 'Rate the dealt card',
          prompt: 'Rate the card routed to you.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            cards,
            {
              id: 'scores',
              kind: { kind: 'rating', of: 'cards', scale: 5 },
              label: 'Score',
              scope: 'participant',
              carry: 'none',
              held: true,
            },
          ],
          visibility: 'all',
          routing: { of: 'cards', round: 1 },
        },
      ],
    });
    const { host } = session({ plan });
    expect(invite(host, { artifactId: 'cards' }).accepted).toBe(true);
    expect(run(host, GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(guestViewOf(host.state, GUEST_PEER)?.ask.dealt).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'postNote', artifactId: 'cards', text: 'A new card' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('shows zones in the guest ask and stores a zone on postNote for zoned notes', () => {
    const plan = oneStep({
      id: 'guest-zone-plan',
      steps: [
        {
          id: 's1',
          title: 'Zoned cards',
          prompt: 'Write a card in a column.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'cards',
              kind: {
                kind: 'notes',
                zones: [
                  { id: 'did-well', label: 'Did well' },
                  { id: 'could-improve', label: 'Could improve' },
                ],
              },
              label: 'Cards',
              scope: 'participant',
              carry: 'none',
              multiple: true,
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const { host } = session({ plan });
    expect(invite(host, { artifactId: 'cards' }).accepted).toBe(true);
    expect(run(host, GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(guestViewOf(host.state, GUEST_PEER)?.ask.zones).toEqual([
      { id: 'did-well', label: 'Did well' },
      { id: 'could-improve', label: 'Could improve' },
    ]);
    expect(
      run(host, GUEST_PEER, {
        type: 'postNote',
        artifactId: 'cards',
        text: 'Listened well.',
        zone: 'did-well',
      }).accepted,
    ).toBe(true);
    expect(
      host.state.artifacts.find(
        (artifact) => artifact.artifactId === 'cards' && artifact.owner === GUEST_PEER,
      )?.zone,
    ).toBe('did-well');
    expect(
      run(host, GUEST_PEER, {
        type: 'postNote',
        artifactId: 'cards',
        text: 'Wrong column.',
        zone: 'no-such-zone',
      }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
    // A card may still omit the zone; the column is a placement, not a required field.
    expect(
      run(host, GUEST_PEER, { type: 'postNote', artifactId: 'cards', text: 'No column.' }).accepted,
    ).toBe(true);
  });

  it('relays consent with relayedBy and refuses writes when the step is not open', () => {
    const { host } = session();
    expect(invite(host, { seat: SEAT2, artifactId: 'later', stepId: 's2' }).accepted).toBe(true);
    expect(run(host, 'agent', { type: 'giveConsent', relayFor: GUEST2_PEER }).accepted).toBe(true);
    const consented = host.state.roster.find((entry) => entry.peer === GUEST2_PEER);
    expect(consented?.guest?.consentedAt).toBe(10_000);

    // A guest writing ahead of their step is refused before it opens.
    expect(
      run(host, GUEST2_PEER, { type: 'postNote', artifactId: 'later', text: 'early' }),
    ).toMatchObject({ accepted: false, reason: 'not-yet-open' });

    // Once the room advances past their step, writes are refused as closed.
    expect(invite(host, { name: 'First', artifactId: 'notes' }).accepted).toBe(true);
    expect(run(host, GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(run(host, 'host', { type: 'advanceStep' }).accepted).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'postNote', artifactId: 'notes', text: 'late' }),
    ).toMatchObject({ accepted: false, reason: 'gate-closed' });
  });

  it('records relayedBy on the consent event when an agent holds relay', () => {
    const { host } = session();
    expect(invite(host).accepted).toBe(true);
    const before = host.state.seq;
    const result = run(host, 'agent', { type: 'giveConsent', relayFor: GUEST_PEER });
    expect(result.accepted).toBe(true);
    if (result.accepted) {
      expect(result.events[0]?.event).toMatchObject({
        type: 'guestConsented',
        peer: GUEST_PEER,
        relayedBy: 'agent',
      });
      expect(result.events[0]?.seq).toBe(before + 1);
    }
  });
});

describe('guests outside the room', () => {
  it('excludes guests from eligible peers, groups and reach targets', () => {
    const { host, plan } = session();
    expect(invite(host).accepted).toBe(true);
    expect(gateEligible(host.state).some((member) => member.peer === GUEST_PEER)).toBe(false);
    const step = plan.steps[0];
    if (!step) throw new Error('no step');
    const groups = groupsForStep(step, host.state.roster, [], 0);
    expect(groups.flatMap((group) => group.members)).not.toContain(GUEST_PEER);
    expect(
      run(host, 'host', { type: 'recordReach', peer: GUEST_PEER, kind: 'digest' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('an anonymous survey takes a guest answer into the aggregate and closes on release', () => {
    const { host } = session();
    expect(invite(host, { artifactId: 'survey' }).accepted).toBe(true);
    expect(run(host, GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'score', artifactId: 'survey', question: 'q1', value: 4 })
        .accepted,
    ).toBe(true);
    expect(
      run(host, 'ada', { type: 'score', artifactId: 'survey', question: 'q1', value: 2 }).accepted,
    ).toBe(true);
    const guestValue = host.state.artifacts.find(
      (artifact) => artifact.owner === GUEST_PEER && artifact.artifactId === 'survey',
    );
    expect(guestValue?.external).toBe(true);
    const summary = summarizeScores(
      {
        questions: [{ id: 'q1', label: 'How are things?' }],
        scale: '1-5',
        anonymous: true,
      },
      host.state.artifacts.filter((artifact) => artifact.artifactId === 'survey'),
    );
    expect(summary.answers['q1']?.count).toBe(2);
    expect(run(host, 'host', { type: 'release', artifactId: 'survey' }).accepted).toBe(true);
    expect(
      run(host, GUEST_PEER, { type: 'score', artifactId: 'survey', question: 'q1', value: 3 }),
    ).toMatchObject({ accepted: false, reason: 'anonymous-closed' });
  });

  it('keeps own answers and read-back when the string moves to a later entry', () => {
    const first = oneStep({
      id: 'first-entry',
      steps: [
        {
          id: 's1',
          title: 'First ask',
          prompt: 'Write.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'notes',
              kind: { kind: 'notes' },
              label: 'Notes',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const second = oneStep({
      id: 'second-entry',
      steps: [
        {
          id: 's2',
          title: 'Second ask',
          prompt: 'Write again.',
          grouping: { kind: 'all' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'later',
              kind: { kind: 'notes' },
              label: 'Later',
              scope: 'participant',
              carry: 'none',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const host = new SessionHost({
      sessionId: 'guest-entries',
      stateHost: 'host',
      clock: fixedClock(10_000),
      rateLimit: { burst: 1000, perSecond: 1000 },
    });
    host.addMember({
      peer: 'host',
      name: 'Host',
      capabilities: HOST_SCOPES,
      agent: false,
      joinedAt: 0,
    });
    host.addMember({
      peer: 'ada',
      name: 'Ada',
      capabilities: DEFAULT_MEMBER_CAPABILITIES,
      agent: false,
      joinedAt: 1,
    });
    expect(
      host.run('host', {
        type: 'start',
        structureId: first.id,
        string: {
          id: 'two-entries',
          title: 'Two entries',
          summary: '',
          invitation: 'Join.',
          steps: [
            { structureId: first.id, run: 'full', carryOver: [] },
            { structureId: second.id, run: 'full', carryOver: [] },
          ],
          structures: [first, second],
        },
      }).accepted,
    ).toBe(true);
    agreeFrame(host);
    expect(
      host.run('host', {
        type: 'inviteGuest',
        name: 'Outside',
        seat: SEAT,
        stepId: 's1',
        artifactId: 'notes',
        readBack: { stepId: 's1', artifactId: 'notes' },
      }).accepted,
    ).toBe(true);
    expect(host.run(GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(
      host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'Ada card' }).accepted,
    ).toBe(true);
    expect(
      host.run(GUEST_PEER, { type: 'postNote', artifactId: 'notes', text: 'Guest answer' })
        .accepted,
    ).toBe(true);
    const before = guestViewOf(host.state, GUEST_PEER);
    expect(before?.values.map((value) => value.text)).toEqual(['Guest answer']);
    expect(before?.readBack?.lines).toEqual(expect.arrayContaining(['Ada card']));
    expect(before?.open).toBe(true);

    expect(host.run('host', { type: 'finishStructure' }).accepted).toBe(true);
    expect(host.run('host', { type: 'nextStructure' }).accepted).toBe(true);
    expect(host.state.stringIndex).toBe(1);
    const after = guestViewOf(host.state, GUEST_PEER);
    expect(after?.values.map((value) => value.text)).toEqual(['Guest answer']);
    expect(after?.readBack?.lines).toEqual(expect.arrayContaining(['Ada card']));
    expect(after?.open).toBe(false);
  });

  it('keeps a guest’s answer to the choice to their own value, marked external', () => {
    const { host } = session();
    expect(run(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'Card' }).accepted).toBe(
      true,
    );
    const card = host.state.artifacts.find(
      (artifact) => artifact.owner === 'ada' && artifact.noteId !== undefined,
    );
    expect(invite(host, { artifactId: 'pick' }).accepted).toBe(true);
    expect(run(host, GUEST_PEER, { type: 'giveConsent' }).accepted).toBe(true);
    expect(
      run(host, GUEST_PEER, {
        type: 'choose',
        artifactId: 'pick',
        noteId: card?.noteId as string,
        option: 'no',
      }).accepted,
    ).toBe(true);
    const value = host.state.artifacts.find(
      (artifact) => artifact.owner === GUEST_PEER && artifact.artifactId === 'pick',
    );
    expect(value?.external).toBe(true);
    expect(value?.text).toContain('"no"');
  });
});

describe('the room sends a guest only its projection', () => {
  it('a guest receives flow-guest and never flow-event or full state; members still get events', () => {
    const plan = guestPlan();
    const sent: Array<{ readonly to: string; readonly body: Record<string, unknown> }> = [];
    const broadcasts: Record<string, unknown>[] = [];
    const host = new FlowHost({
      sessionId: 'guest-flow',
      stateHost: 'host',
      selfPeerId: 'host',
      transport: {
        send: (to, body) => {
          sent.push({ to, body });
        },
        broadcast: (body) => {
          broadcasts.push(body);
        },
      },
      clock: fixedClock(1_000),
    });
    host.admitPeer('p1', 'Ada', { capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
    const start = host.run('host', {
      type: 'start',
      structureId: plan.id,
      string: stringFor(plan),
    });
    agreeFrame(host);
    expect(start.accepted).toBe(true);
    // A member note for the read-back.
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'notes', text: 'Room card' }).accepted,
    ).toBe(true);
    expect(
      host.run('host', {
        type: 'inviteGuest',
        name: 'Outside',
        seat: SEAT,
        stepId: 's1',
        artifactId: 'notes',
        readBack: { stepId: 's1', artifactId: 'notes' },
      }).accepted,
    ).toBe(true);
    sent.length = 0;
    broadcasts.length = 0;

    // The guest knocks with its seat: the host moves it onto that socket and sends only the view.
    host.receive({
      from: 'g1',
      body: { type: 'flow-knock', requested: [], name: 'Outside', seat: SEAT },
    });
    expect(host.state.roster.find((member) => member.peer === 'g1')?.kind).toBe('guest');
    const guestDeliveries = sent.filter((delivery) => delivery.to === 'g1');
    expect(guestDeliveries.some((delivery) => delivery.body['type'] === 'flow-guest')).toBe(true);
    expect(guestDeliveries.some((delivery) => delivery.body['type'] === 'flow-event')).toBe(false);
    expect(guestDeliveries.some((delivery) => delivery.body['type'] === 'flow-snapshot')).toBe(
      false,
    );
    expect(broadcasts.some((body) => body['type'] === 'flow-event')).toBe(false);
    expect(
      sent.some((delivery) => delivery.to === 'p1' && delivery.body['type'] === 'flow-event'),
    ).toBe(true);

    const view = guestDeliveries.find((delivery) => delivery.body['type'] === 'flow-guest')?.body[
      'view'
    ] as Record<string, unknown>;
    expect(view['name']).toBe('Outside');
    expect(view['consented']).toBe(false);
    expect(view['open']).toBe(true);
    expect((view['ask'] as Record<string, unknown>)['stepTitle']).toBe('First ask');
    expect(view).not.toHaveProperty('roster');
    // Read-back is public text only, without the author's name.
    const readBack = view['readBack'] as { lines: string[] };
    expect(readBack.lines).toEqual(['Room card']);
    expect(JSON.stringify(view)).not.toContain('Ada');

    sent.length = 0;
    host.receive({
      from: 'g1',
      body: { type: 'flow-command', command: 'giveConsent', payload: { type: 'giveConsent' } },
    });
    const afterConsent = sent.filter((delivery) => delivery.to === 'g1');
    expect(afterConsent.some((delivery) => delivery.body['type'] === 'flow-event')).toBe(false);
    const nextView = afterConsent.find((delivery) => delivery.body['type'] === 'flow-guest')?.body[
      'view'
    ] as Record<string, unknown>;
    expect(nextView['consented']).toBe(true);
    expect(
      sent.some((delivery) => delivery.to === 'p1' && delivery.body['type'] === 'flow-event'),
    ).toBe(true);

    sent.length = 0;
    host.receive({
      from: 'g1',
      body: { type: 'flow-snapshot-request', afterSeq: 0 },
    });
    expect(
      sent.filter((delivery) => delivery.to === 'g1').map((delivery) => delivery.body['type']),
    ).toEqual(expect.arrayContaining(['flow-guest']));
    expect(
      sent.some((delivery) => delivery.to === 'g1' && delivery.body['type'] === 'flow-snapshot'),
    ).toBe(false);

    sent.length = 0;
    // After the first claim the seat hash is public roster data: a hash-only knock must not
    // move the guest onto another socket, nor replace an existing member.
    host.receive({
      from: 'g2',
      body: { type: 'flow-knock', requested: [], name: 'Outside', seat: SEAT },
    });
    expect(host.state.roster.find((member) => member.peer === 'g1')?.kind).toBe('guest');
    expect(host.state.roster.find((member) => member.peer === 'g2')).toBeUndefined();
    expect(
      sent.some((delivery) => delivery.to === 'g2' && delivery.body['type'] === 'flow-guest'),
    ).toBe(false);
    host.receive({
      from: 'p1',
      body: { type: 'flow-knock', requested: [], name: 'Outside', seat: SEAT },
    });
    expect(host.state.roster.find((member) => member.peer === 'g1')?.kind).toBe('guest');
    expect(host.state.roster.find((member) => member.peer === 'p1')?.kind).not.toBe('guest');

    // Reclaiming needs the secret: a flow-identity claim moves the guest to the new socket.
    sent.length = 0;
    host.receive({
      from: 'g2',
      body: { type: 'flow-identity', peer: 'g2', secret: SEAT_SECRET, name: 'Outside' },
    });
    expect(host.state.roster.find((member) => member.peer === 'g1')).toBeUndefined();
    expect(host.state.roster.find((member) => member.peer === 'g2')?.kind).toBe('guest');
    expect(
      sent.some((delivery) => delivery.to === 'g2' && delivery.body['type'] === 'flow-guest'),
    ).toBe(true);
    expect(
      sent.some((delivery) => delivery.to === 'g2' && delivery.body['type'] === 'flow-event'),
    ).toBe(false);
  });

  it('delivers a kicked member its own kicked event while keeping guests out of the batch', () => {
    const plan = guestPlan();
    const sent: Array<{ readonly to: string; readonly body: Record<string, unknown> }> = [];
    const host = new FlowHost({
      sessionId: 'guest-kick',
      stateHost: 'host',
      selfPeerId: 'host',
      transport: {
        send: (to, body) => {
          sent.push({ to, body });
        },
        broadcast: () => undefined,
      },
      clock: fixedClock(1_000),
    });
    host.admitPeer('p1', 'Ada', { capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
    host.admitPeer('p2', 'Cy', { capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
    expect(
      host.run('host', { type: 'start', structureId: plan.id, string: stringFor(plan) }).accepted,
    ).toBe(true);
    agreeFrame(host);
    expect(
      host.run('host', {
        type: 'inviteGuest',
        name: 'Outside',
        seat: SEAT,
        stepId: 's1',
        artifactId: 'notes',
      }).accepted,
    ).toBe(true);
    host.receive({
      from: 'g1',
      body: { type: 'flow-knock', requested: [], name: 'Outside', seat: SEAT },
    });
    sent.length = 0;
    expect(host.run('host', { type: 'kick', peer: 'p1' }).accepted).toBe(true);
    const kickedDelivery = sent.find(
      (delivery) =>
        delivery.to === 'p1' &&
        delivery.body['type'] === 'flow-event' &&
        Array.isArray(delivery.body['events']) &&
        (delivery.body['events'] as Array<{ event?: { type?: string; peer?: string } }>).some(
          (entry) => entry.event?.type === 'kicked' && entry.event.peer === 'p1',
        ),
    );
    expect(kickedDelivery).toBeDefined();
    expect(
      sent.some((delivery) => delivery.to === 'g1' && delivery.body['type'] === 'flow-event'),
    ).toBe(false);
    expect(
      sent.some((delivery) => delivery.to === 'p2' && delivery.body['type'] === 'flow-event'),
    ).toBe(true);
  });

  it('never addresses a seat nobody has claimed yet (the relay would refuse the frame)', () => {
    const plan = guestPlan();
    const sent: string[] = [];
    const host = new FlowHost({
      sessionId: 'guest-unclaimed',
      stateHost: 'host',
      selfPeerId: 'host',
      transport: { send: (to) => void sent.push(to), broadcast: () => undefined },
      clock: fixedClock(1_000),
    });
    host.admitPeer('p1', 'Ada', { capabilities: [...DEFAULT_MEMBER_CAPABILITIES] });
    expect(
      host.run('host', { type: 'start', structureId: plan.id, string: stringFor(plan) }).accepted,
    ).toBe(true);
    agreeFrame(host);
    expect(host.run('host', { type: 'inviteMember', name: 'Bea', seat: SEAT2 }).accepted).toBe(
      true,
    );
    expect(
      host.run('host', {
        type: 'inviteGuest',
        name: 'Outside',
        seat: SEAT,
        stepId: 's1',
        artifactId: 'notes',
      }).accepted,
    ).toBe(true);
    expect(
      host.run('p1', { type: 'postNote', artifactId: 'notes', text: 'Room card' }).accepted,
    ).toBe(true);
    expect(sent).toContain('p1');
    expect(sent).not.toContain(GUEST_PEER);
    expect(sent).not.toContain(GUEST2_PEER);
  });
});
