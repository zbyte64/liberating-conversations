import { describe, expect, it } from 'vitest';
import { build, ledgerOf } from '@libcon/engine';

import type { FlowTransport, Gate, LsStringPlan } from '@libcon/engine';
import { parseLsString, structureDefinitionSchema, summarizeStructure } from '@libcon/structures';

import { stepContractOf } from '../src/contract.js';
import { FlowSession, planForString, planForStructure } from '../src/flow-session.js';
import { statementReading } from '../src/statement.js';
import { stepPlaceText } from '../src/step-place.js';
import { agreeFrame } from './frame.js';

/**
 * The room page's flow state, driven by a **fake transport**.
 *
 * This is what `e2e/one-two-four-all.spec.ts` exercises in several browsers, asserted here
 * view by view: the facilitator console (step, timer controls, roster, groups), the
 * participant view (my group, prompt, my notes, time left) and the shared All view. A failing
 * e2e then points at the browser plumbing instead of the view logic.
 */

/** One room: a state-host session and a participant session on a loopback transport. */
function room(): {
  host: FlowSession;
  participant: FlowSession;
  /** The participant's owner peer id, as the room assigns it. */
  participantId: string;
} {
  // The state host's session owns `host`; the participant is `p1`. Each side's transport
  // forwards to the other's `receive`, exactly as the sealed `app` channel does.
  const toParticipant: FlowTransport = {
    send: (_to, body) => participantSession?.receive('host', body),
    broadcast: (body) => participantSession?.receive('host', body),
  };
  const toHost: FlowTransport = {
    send: (_to, body) => hostSession?.receive('p1', body),
    broadcast: (body) => hostSession?.receive('p1', body),
  };
  let hostSession: FlowSession | null = null;
  let participantSession: FlowSession | null = null;
  const host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_flow_00000001',
    transport: toParticipant,
    now: () => 1_000,
  });
  const participant = new FlowSession({
    role: 'participant',
    ownPeerId: 'p1',
    sessionId: 'room_flow_00000001',
    transport: toHost,
    now: () => 1_000,
  });
  hostSession = host;
  participantSession = participant;
  // The participant is admitted by the room; the flow side learns it from the events.
  host.admitPeer('p1', 'Ada', ['facilitate', 'contribute']);
  // The participant catches up the way a joiner does: from the broadcast of its admission,
  // then from the host's own commands as they are broadcast.
  return { host, participant, participantId: 'p1' };
}

describe('flow session: facilitator console', () => {
  it('shows the roster with roles and no step before the start', () => {
    const { host } = room();
    const view = host.view();
    expect(view.started).toBe(false);
    expect(view.stepTitle).toBe('');
    expect(view.roster.map((member) => member.name).sort()).toEqual(['Ada', 'host']);
    expect(view.roster.find((member) => member.name === 'host')?.roles).toContain('host');
    expect(view.roster.find((member) => member.name === 'Ada')?.roles).toContain('facilitator');
    expect(view.canFacilitate).toBe(true);
    expect(view.canHost).toBe(true);
  });

  it('starts 1-2-4-All, advances the steps and shows the groups', () => {
    const { host } = room();
    const seen: string[] = [];
    host.start('1-2-4-all');
    agreeFrame(host);
    seen.push(host.view().stepTitle);
    expect(host.view().stepIndex).toBe(0);
    expect(host.view().stepCount).toBe(4);
    expect(host.view().groups).toHaveLength(2); // solo: one group per person
    // Two people: pairs and foursomes would each seat the whole room, so both are skipped.
    host.command(build.advance());
    seen.push(host.view().stepTitle);
    expect(host.view().stepIndex).toBe(3);
    expect(host.view().groups).toHaveLength(1);
    expect(seen[0]).toContain('Think alone');
    expect(seen[1]).toContain('Harvest');
  });

  it('drives the timer: start, pause, resume, extend and skip', () => {
    const { host } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    host.command(build.startTimer());
    let view = host.view();
    expect(view.timeLeft).toBe('4:00');
    expect(view.timerRunning).toBe(true);
    host.command(build.pauseTimer());
    view = host.view();
    expect(view.timerPaused).toBe(true);
    expect(view.timeLeft).toBe('4:00');
    host.command(build.extendTimer(60_000));
    expect(host.view().timeLeft).toBe('5:00');
    host.command(build.resumeTimer());
    expect(host.view().timerRunning).toBe(true);
    host.command(build.skipTimer());
    view = host.view();
    expect(view.timeLeft).toBe('0:00');
    expect(view.timerRunning).toBe(false);
    expect(view.timerPaused).toBe(false);
  });

  it('refuses a facilitator command from somebody without the capability, quietly', () => {
    // A second participant, admitted with no capabilities. The room broadcasts the events, so
    // its replica knows the roster — but it holds neither `facilitate` nor the host's powers.
    let plain: FlowSession | null = null;
    const toPlain: FlowTransport = {
      send: (_to, body) => plain?.receive('host', body),
      broadcast: (body) => plain?.receive('host', body),
    };
    const host = new FlowSession({
      role: 'state-host',
      ownPeerId: 'host',
      sessionId: 'room_flow_00000001',
      transport: toPlain,
      now: () => 1_000,
    });
    plain = new FlowSession({
      role: 'participant',
      ownPeerId: 'p2',
      sessionId: 'room_flow_00000001',
      // Commands from the plain participant go back to the host and are refused there.
      transport: { send: () => undefined, broadcast: () => undefined },
      now: () => 1_010,
    });
    host.admitPeer('p2', 'Bo', []);
    expect(plain.view().canFacilitate).toBe(false);
    plain.command({ type: 'advanceStep' });
    expect(plain.view().refusal).toBe('missing-capability');
    expect(host.view().started).toBe(false);
  });

  it('names the refused command card and clears the refusal when the step changes', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    participant.command({
      type: 'placeCard',
      artifactId: 'map',
      noteId: 'n9',
      values: null,
    });
    expect(participant.view().refusal).toBe('unknown-artifact');
    expect(participant.view().refusedCommand).toEqual({
      type: 'placeCard',
      artifactId: 'map',
      noteId: 'n9',
    });
    host.command(build.advance());
    expect(participant.view().stepIndex).toBe(3);
    expect(participant.view().refusal).toBe('');
    expect(participant.view().refusedCommand).toBeNull();
  });

  it('marks settled statement pieces read-only after the vote', () => {
    const { host, participant } = room();
    host.start('statement-builder');
    agreeFrame(host);
    participant.saveNote('pieces', 'every team', undefined, undefined, { slot: 'who' });
    expect(
      participant.view().artifacts.find((artifact) => artifact.artifactId === 'pieces')?.readOnly,
    ).toBeUndefined();
    host.command(build.advance());
    expect(participant.view().stepId).toBe('choose');
    expect(
      participant.view().artifacts.find((artifact) => artifact.artifactId === 'pieces')?.readOnly,
    ).toBeUndefined();
    host.command(build.advance());
    expect(participant.view().stepId).toBe('assemble');
    const pieces = participant
      .view()
      .artifacts.find((artifact) => artifact.artifactId === 'pieces');
    expect(pieces?.readOnly).toBe(true);
    if (pieces?.noteId === undefined) throw new Error('the carried piece is on the board');
    participant.command(build.editNote('pieces', pieces.noteId, 'only senior engineers'));
    expect(participant.view().refusal).toBe('invalid');
  });

  it('names the step that follows a fit check, and reads each fit check afresh', () => {
    const { host, participant } = room();
    host.start('statement-builder');
    agreeFrame(host);
    for (const slot of ['who', 'what', 'why']) {
      participant.saveNote('pieces', `the ${slot}`, undefined, undefined, { slot });
    }
    host.command(build.advance());
    for (const card of participant.view().artifacts) {
      if (card.artifactId !== 'pieces' || card.noteId === undefined) continue;
      participant.command(
        build.vote({
          artifactId: 'slot-dots',
          forOwner: 'p1',
          forId: 'pieces',
          noteFor: card.noteId,
        }),
      );
    }
    expect(participant.view().refusal).toBe('');
    // Rework is next in the plan, but runs only when a fit answer asks for it.
    expect(participant.view().nextDetour).toBe('assemble');
    host.command(build.advance());
    expect(participant.view().stepId).toBe('assemble');
    // The rework round nobody has asked for is not counted, so the numbers never run backwards.
    expect(stepPlaceText(participant.view())).toBe('step 3 of 3');
    expect(participant.view().statementChanges).toBeUndefined();

    // The settled pieces are not asked for again; the fit answers and the reasons are.
    const contract = stepContractOf(participant.state, participant.view());
    const asked = contract.inputs.map((input) => input.artifactId);
    expect(asked).not.toContain('pieces');
    expect(asked).toEqual(expect.arrayContaining(['fit', 'fixes']));

    participant.command(build.score({ artifactId: 'fit', question: 'what', value: 'red' }));
    participant.saveNote('fixes', 'What: say how often');
    const red = () => statementReading(participant.state)?.fit?.map((answer) => answer.red);
    // Fit answers stay sealed until the step ends, and nothing hints at them before that.
    expect(red()).toBeUndefined();
    expect(participant.view().nextDetour).toBeUndefined();
    host.command(build.advance());

    // The rework shows why the slot did not fit, and what was answered.
    expect(participant.view().stepId).toBe('rework');
    expect(red()).toEqual([0, 1, 0]);
    const reasons = participant.view().artifacts.filter((card) => card.artifactId === 'fixes');
    expect(reasons.map((card) => [card.text, card.readOnly])).toEqual([
      ['What: say how often', true],
    ]);
    expect(statementReading(participant.state)?.reasons).toEqual([
      { ownerName: 'Ada', text: 'What: say how often' },
    ]);
    // The vote is over the cards in the slots, never over the reasons beside them.
    const ballot = stepContractOf(participant.state, participant.view()).inputs.find(
      (input) => input.kind === 'vote',
    );
    expect(ballot?.kind === 'vote' ? ballot.over.map((card) => card.text) : []).toEqual([
      'the who',
      'the what',
      'the why',
    ]);
    expect(participant.view().nextDetour).toBeUndefined();
    expect(participant.view().statementChanges).toBeUndefined();
    const place = () => stepPlaceText(participant.view());
    expect(place()).toBe('extra step before step 3 of 3');
    // One slot keeps its card in better words, and another gets a card the room votes for.
    const what = participant.view().artifacts.find((card) => card.text === 'the what');
    participant.command(build.editNote('pieces', what?.noteId ?? '', 'the what, weekly'));
    participant.saveNote('pieces', 'a better why', undefined, undefined, { slot: 'why' });
    for (const card of participant.view().artifacts) {
      if (!['the who', 'the what, weekly', 'a better why'].includes(card.text)) continue;
      participant.command(
        build.vote({
          artifactId: 'rework-dots',
          forOwner: 'p1',
          forId: 'pieces',
          noteFor: card.noteId ?? '',
        }),
      );
    }
    expect(participant.view().refusal).toBe('');
    host.command(build.advance());

    // The second reading starts with no answers: the first were about the old cards.
    expect(participant.view().stepId).toBe('assemble');
    expect(red()).toBeUndefined();
    // It is the same step again, and says which parts read differently now.
    expect(place()).toBe('step 3 of 3, again');
    expect(participant.view().statementChanges).toEqual([
      { slot: 'what', label: 'What', was: 'the what' },
      { slot: 'why', label: 'Why', was: 'the why' },
    ]);
    expect(statementReading(participant.state)?.slots.map((slot) => slot.was)).toEqual([
      undefined,
      'the what',
      'the why',
    ]);
  });

  it('says on a summary card who joined a commitment in a later step, apart from its words', () => {
    const ended = (leave: boolean) => {
      const { host, participant } = room();
      const join = (joining: boolean) =>
        host.command(
          build.joinCommitment({ owner: 'p1', artifactId: 'my-next-step', join: joining }),
        );
      host.start('next-step');
      agreeFrame(host);
      participant.saveNote('my-next-step', 'I write the guide');
      // Joined at once, the record is carried into the next step; left there, nobody helps.
      if (leave) join(true);
      host.command(build.advance());
      join(!leave);
      expect(host.view().refusal).toBe('');
      host.command(build.finishStructure());
      const card = host.view().summary?.artifacts.find((entry) => entry.owner === 'p1');
      expect(card?.items).toEqual(['I write the guide']);
      return { badge: card?.badge, helpers: ledgerOf(host.state).commitments[0]?.helpers };
    };
    const joined = ended(false);
    expect(joined.helpers).toHaveLength(1);
    expect(joined.badge).toBe(`joined by ${joined.helpers?.[0]}`);
    expect(ended(true)).toEqual({ badge: undefined, helpers: [] });
  });

  it('sums up a statement with its tie, and keeps talk about it behind its parts', () => {
    const { host, participant } = room();
    host.start('statement-builder');
    agreeFrame(host);
    host.saveNote('pieces', 'our crew', undefined, undefined, { slot: 'who' });
    for (const [slot, text] of [
      ['who', 'the whole street'],
      ['what', 'meet weekly'],
      ['why', 'we stay close'],
    ] as const) {
      participant.saveNote('pieces', text, undefined, undefined, { slot });
    }
    host.command(build.advance());
    for (const card of participant.view().artifacts) {
      if (card.artifactId !== 'pieces' || card.noteId === undefined) continue;
      participant.command(
        build.vote({
          artifactId: 'slot-dots',
          forOwner: card.owner,
          forId: 'pieces',
          noteFor: card.noteId,
        }),
      );
    }
    host.command(build.advance());
    participant.saveNote('fixes', 'Who: say which street');
    host.command(build.finishStructure());
    const summary = host.view().summary;
    expect(summary?.artifacts.map((card) => card.items[0])).toEqual([
      'our crew will meet weekly so that we stay close',
    ]);
    expect(summary?.notes.map((card) => [card.items[0], card.badge])).toEqual([
      ['our crew', '1 dot · in the statement (tied, written first)'],
      ['the whole street', '1 dot'],
      ['meet weekly', '1 dot · in the statement'],
      ['we stay close', '1 dot · in the statement'],
      ['Who: say which street', undefined],
    ]);
  });
});

describe('flow session: participant view', () => {
  it('shows my group, the prompt and my notes', () => {
    const { host, participant } = room();
    // The state host's commands are broadcast, so the participant's replica follows them.
    host.start('1-2-4-all');
    agreeFrame(host);
    const view = participant.view();
    expect(view.started).toBe(true);
    expect(view.prompt).toContain('Write down your own first answers');
    // Solo reflection: this person is in a group on their own.
    expect(view.myGroup).not.toBeNull();
    expect(view.myGroup?.names).toEqual(['Ada']);
  });

  it('saves a note that travels to every other peer', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    participant.saveNote('notes', 'my first idea');
    expect(participant.view().myNotesBoard.map((card) => card.text)).toEqual(['my first idea']);
    expect(host.view().harvest.map((entry) => [entry.name, entry.text])).toEqual([
      ['Ada', 'my first idea'],
    ]);
  });

  it('shows a card’s stored zone in my notes and the artifact view', () => {
    const { host, participant } = room();
    const definition = structureDefinitionSchema.parse({
      id: 'x-zoned-flow',
      title: 'Zoned flow',
      summary: 'One step with declared zones.',
      attribution: { authors: 'Us', url: 'https://example.test/zoned-flow' },
      invitation: 'Where does it go?',
      steps: [
        {
          id: 'place',
          title: 'Place',
          prompt: 'Write and place a card.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'notes',
              kind: {
                kind: 'notes',
                zones: [
                  { id: 'now', label: 'Now', capacity: 2 },
                  { id: 'next', label: 'Next' },
                ],
              },
              label: 'Notes',
            },
          ],
          visibility: 'all',
        },
      ],
    });
    const plan: LsStringPlan = {
      id: 'zoned-flow-string',
      title: 'Zoned flow string',
      summary: 'A test string.',
      invitation: 'Where does it go?',
      steps: [{ structureId: definition.id, run: 'full', carryOver: [] }],
      structures: [summarizeStructure(definition)],
    };
    host.command(build.startString(plan));
    agreeFrame(host);
    participant.saveNote('notes', 'in a zone');
    const noteId = participant.view().myNotesBoard[0]?.noteId;
    if (noteId === undefined) throw new Error('the note is on the board');
    participant.command({ type: 'moveNote', artifactId: 'notes', noteId, zone: 'now' });
    expect(participant.view().myNotesBoard[0]).toMatchObject({ zone: 'now' });
    expect(
      participant.view().artifacts.find((artifact) => artifact.artifactId === 'notes')?.zone,
    ).toBe('now');
    expect(
      participant.view().artifacts.find((artifact) => artifact.artifactId === 'notes')?.zones,
    ).toEqual([
      { id: 'now', label: 'Now', capacity: 2 },
      { id: 'next', label: 'Next' },
    ]);
  });

  it('shows a circled card with its status, who set it and why', () => {
    const { host, participant } = room();
    host.start('spiral-journal');
    agreeFrame(host);
    host.command(build.advance()); // protect
    participant.saveNote('journal', 'keep me');
    for (let step = 0; step < 4; step += 1) host.command(build.advance()); // circle
    const card = participant.view().myNotesBoard[0];
    if (!card) throw new Error('no card on the journal');
    participant.command(build.markNote('journal', card.noteId, 'circled', 'the core'));
    expect(participant.view().myNotesBoard[0]).toMatchObject({
      text: 'keep me',
      status: 'circled',
      statusBy: 'p1',
      reason: 'the core',
    });
  });

  it("shows time left from the host's schedule, whatever this browser's clock says", () => {
    const { host, participantId } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    host.command(build.startTimer());
    // A participant whose clock is 30 s ahead of the host renders the same countdown once its
    // offset estimate matches (the offset is "host clock − my clock").
    const skewed = new FlowSession({
      role: 'participant',
      ownPeerId: participantId,
      sessionId: 'room_flow_00000001',
      transport: { send: () => undefined, broadcast: () => undefined },
      now: () => 1_030,
      hostOffset: () => -30_000,
    });
    // Through the hookup: the skewed peer applies the same events, so it knows the timer.
    host.admitPeer(participantId, 'Ada', ['facilitate']);
    expect(skewed.view().timeLeft).toBe('0:00');
    expect(host.view().timeLeft).toBe('4:00');
  });
});

describe('flow session: the Troika client rotation', () => {
  it("hides the consultants' pad from the client, and shows it to the consultants", () => {
    const { host, participant } = room();
    host.admitPeer('p2', 'Bo', []);
    host.start('troika-consulting');
    agreeFrame(host);
    // reflect, r1-present, r1-questions: three advances reach r1-consult.
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.advance());
    expect(host.view().stepId).toBe('r1-consult');
    const { role, artifacts } = participant.view();
    expect(role).toBeDefined();
    const seesIdeas = artifacts.some((artifact) => artifact.artifactId === 'ideas');
    expect(seesIdeas).toBe(role !== 'client');
  });
});

describe('flow session: the All view', () => {
  it('shows every note from the harvest, with its author', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    participant.saveNote('notes', 'from Ada');
    host.saveNote('notes', 'from the host');
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.advance());
    const view = host.view();
    expect(view.stepTitle).toContain('Harvest');
    expect(view.harvest.map((entry) => entry.text).sort()).toEqual(['from Ada', 'from the host']);
    expect(view.groups).toHaveLength(1);
    expect(host.view().myNotesBoard.map((card) => card.text)).toEqual(['from the host']);
  });
});

/** Several people on one loopback transport: the state host plus named guests. */
function hub(guests: readonly { peer: string; name: string }[]): {
  host: FlowSession;
  session: (peer: string) => FlowSession;
} {
  const sessions = new Map<string, FlowSession>();
  const transport = (self: string): FlowTransport => ({
    send: (to, body) => sessions.get(to)?.receive(self, body),
    broadcast: (body) => {
      for (const [peer, session] of sessions) if (peer !== self) session.receive(self, body);
    },
  });
  for (const peer of ['host', ...guests.map((guest) => guest.peer)]) {
    sessions.set(
      peer,
      new FlowSession({
        role: peer === 'host' ? 'state-host' : 'participant',
        ownPeerId: peer,
        sessionId: 'room_flow_00000002',
        transport: transport(peer),
        now: () => 1_000,
      }),
    );
  }
  const host = sessions.get('host') as FlowSession;
  for (const guest of guests) host.admitPeer(guest.peer, guest.name, ['contribute']);
  return { host, session: (peer) => sessions.get(peer) as FlowSession };
}

describe('flow session: group-visible steps keep their material to the group', () => {
  it('a solo step shows each person only their own value', () => {
    const { host, session } = hub([
      { peer: 'p1', name: 'Ada' },
      { peer: 'p2', name: 'Bo' },
    ]);
    host.start('troika-consulting');
    agreeFrame(host);
    session('p1').saveNote('challenge', 'Ada is stuck on the launch');
    session('p2').saveNote('challenge', 'Bo is stuck on hiring');
    const own = session('p2')
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'challenge')
      .map((artifact) => artifact.text);
    expect(own).toEqual(['Bo is stuck on hiring']);
    // The facilitator oversees every solo page.
    expect(
      host
        .view()
        .artifacts.filter((artifact) => artifact.artifactId === 'challenge')
        .map((artifact) => artifact.text)
        .sort(),
    ).toEqual(['Ada is stuck on the launch', 'Bo is stuck on hiring']);
  });

  it("a groupsOf step shows a guest their group's values, not another group's", () => {
    const names = ['Ada', 'Bo', 'Cy', 'Dee', 'Eve', 'Fay'];
    const { host, session } = hub(names.map((name) => ({ peer: name.toLowerCase(), name })));
    host.start('troika-consulting');
    agreeFrame(host);
    host.command(build.advance());
    host.command(build.advance());
    host.command(build.advance());
    expect(host.view().stepId).toBe('r1-consult');
    const members = session('ada').view().myGroup?.members ?? [];
    const consultants = members.filter((peer) => session(peer).view().role === 'consultant');
    const [writer, witness] = consultants;
    expect(witness).toBeDefined();
    session(writer as string).saveNote('ideas', 'an idea for our group only');
    const outsider = names
      .map((name) => name.toLowerCase())
      .find((peer) => !members.includes(peer));
    expect(outsider).toBeDefined();
    const texts = (peer: string): string[] =>
      session(peer)
        .view()
        .artifacts.filter((artifact) => artifact.artifactId === 'ideas')
        .map((artifact) => artifact.text);
    expect(texts(witness as string)).toContain('an idea for our group only');
    expect(texts(outsider as string)).not.toContain('an idea for our group only');
  });

  it('a presenter keeps the feedback on their station card after the audience has moved on', () => {
    const names = ['Ada', 'Bo', 'Cy', 'Dee', 'Eve', 'Fay'];
    const { host, session } = hub(names.map((name) => ({ peer: name.toLowerCase(), name })));
    host.start('shift-and-share');
    agreeFrame(host);
    session('ada').saveNote('stations', 'Ada: soil');
    session('bo').saveNote('stations', 'Bo: water');
    host.command(build.advance());
    expect(host.view().stepId).toBe('r1-present');
    const adaCard = session('ada')
      .view()
      .artifacts.find(
        (artifact) => artifact.artifactId === 'stations' && artifact.ownerName === 'Ada',
      )?.noteId;
    expect(adaCard).toBeDefined();
    const visitor = (session('ada').view().myGroup?.members ?? []).find((peer) => peer !== 'ada');
    expect(visitor).toBeDefined();
    host.command(build.advance());
    expect(host.view().stepId).toBe('r1-feedback');
    session(visitor as string).saveNote('feedback', 'Try a grid', adaCard);
    host.command(build.advance());
    expect(host.view().stepId).toBe('r2-present');
    expect(session(visitor as string).view().myGroup?.members ?? []).not.toContain('ada');
    expect(
      session('ada')
        .view()
        .artifacts.filter((artifact) => artifact.artifactId === 'feedback')
        .map((artifact) => artifact.text),
    ).toEqual(['Try a grid']);
  });

  it('a stations step holds until each station has a listener, and says why', () => {
    const names = ['Ada', 'Bo', 'Cy'];
    const { host, session } = hub(names.map((name) => ({ peer: name.toLowerCase(), name })));
    host.start('shift-and-share');
    agreeFrame(host);
    expect(host.view().nextHold).toMatch(/set up a station/);
    host.command(build.advance());
    expect(host.view().stepId).toBe('stations');
    for (const name of names) session(name.toLowerCase()).saveNote('stations', `${name} topic`);
    expect(host.view().nextHold).toMatch(/^There are 3 stations for 1 listening/);
    host.command(build.advance());
    expect(host.view().stepId).toBe('stations');
    for (const [peer, name] of [
      ['ada', 'Ada'],
      ['bo', 'Bo'],
    ] as const) {
      const noteId = session(peer)
        .view()
        .artifacts.find(
          (artifact) => artifact.artifactId === 'stations' && artifact.ownerName === name,
        )?.noteId;
      expect(noteId).toBeDefined();
      session(peer).command(build.deleteNote('stations', noteId as string));
    }
    expect(host.view().nextHold).toBeUndefined();
    host.command(build.advance());
    expect(host.view().stepId).toBe('r1-present');
  });

  it('a facilitator-written value reaches everyone in a solo step', () => {
    const { host, session } = hub([
      { peer: 'p1', name: 'Ada' },
      { peer: 'p2', name: 'Bo' },
    ]);
    host.start('min-specs');
    agreeFrame(host);
    host.saveNote('purpose', 'Ship the release safely');
    host.command(build.advance());
    expect(host.view().stepId).toBe('max-specs');
    const purposes = session('p1')
      .view()
      .artifacts.filter((artifact) => artifact.artifactId === 'purpose')
      .map((artifact) => artifact.text);
    expect(purposes).toEqual(['Ship the release safely']);
  });
});

describe('flow session: 15% help is shared with the group and facilitators, not outside', () => {
  it('attaches help to a brought card and shows it to that group and the facilitator only', () => {
    const names = ['Ada', 'Bo', 'Cy', 'Dee', 'Eve'];
    const { host, session } = hub(names.map((name) => ({ peer: name.toLowerCase(), name })));
    host.start('fifteen-percent-solutions');
    agreeFrame(host);
    const ada = session('ada');
    ada.saveNote('solo-notes', 'ADA MOVES');
    ada.saveNote('solo-notes', 'ADA KEPT');
    const brought = ada
      .view()
      .artifacts.find(
        (artifact) => artifact.artifactId === 'solo-notes' && artifact.text === 'ADA MOVES',
      );
    if (brought?.noteId === undefined) throw new Error('Ada wrote a card');
    ada.command(build.markNote('solo-notes', brought.noteId, 'shared'));

    host.command(build.advance());
    expect(ada.view().stepId).toBe('consultation');
    const members = ada.view().myGroup?.members ?? [];
    const helper = members.find((peer) => peer !== 'ada');
    const outsider = names
      .map((name) => name.toLowerCase())
      .find((peer) => !members.includes(peer));
    expect(helper).toBeDefined();
    expect(outsider).toBeDefined();
    if (helper === undefined || outsider === undefined) return;

    session(helper).saveNote('help', 'Try one small ask', brought.noteId);
    const helpTexts = (peer: string): string[] =>
      session(peer)
        .view()
        .artifacts.filter((artifact) => artifact.artifactId === 'help' && artifact.text !== '')
        .map((artifact) => artifact.text);
    expect(helpTexts('ada')).toEqual(['Try one small ask']);
    expect(helpTexts(helper)).toEqual(['Try one small ask']);
    expect(helpTexts('host')).toEqual(['Try one small ask']);
    expect(helpTexts(outsider)).toEqual([]);

    // The card Ada kept back never reaches the group view; it stays on her own board.
    expect(ada.view().myNotesBoard.map((card) => card.text)).toContain('ADA KEPT');
    expect(
      session(helper)
        .view()
        .artifacts.filter(
          (artifact) => artifact.artifactId === 'solo-notes' && artifact.text === 'ADA KEPT',
        ),
    ).toEqual([]);
  });
});

/** A two-step string whose opening step runs async with the given gate. */
function asyncGatePlan(gate: Gate, personalTimerMs = 120_000): LsStringPlan {
  return {
    id: 'gate-string',
    title: 'Gate string',
    summary: 'An async step, then a sync step.',
    invitation: 'What waits for the gate?',
    steps: [{ structureId: 'x-gate-structure', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-gate-structure',
        title: 'Gate structure',
        summary: 'An async step, then a sync step.',
        invitation: 'What waits for the gate?',
        attribution: { authors: 'Tests', url: 'https://example.test/gate' },
        steps: [
          {
            id: 'write',
            title: 'Write in your own time',
            prompt: 'Write an idea.',
            grouping: { kind: 'solo' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            tempo: {
              kind: 'async',
              gate: { ...gate, silence: gate.silence ?? 'abstain' },
              personalTimerMs,
            },
            artifacts: [
              {
                id: 'ideas',
                kind: 'notes',
                scope: 'participant',
                carry: 'own',
                label: 'Ideas',
                held: true,
                reveal: 'gate',
              },
            ],
          },
          {
            id: 'talk',
            title: 'Talk it through',
            prompt: 'Share what you wrote.',
            grouping: { kind: 'all' },
            visibility: 'all',
            durationMs: 60_000,
            rounds: 1,
            artifacts: [],
          },
        ],
      },
    ],
  };
}

/** A host and a participant on a loopback transport whose clocks differ by five seconds. */
function gateRoom(): {
  readonly host: FlowSession;
  readonly participant: FlowSession;
  readonly clocks: { host: number; participant: number };
} {
  const clocks = { host: 10_000, participant: 15_000 };
  let hostSession: FlowSession | null = null;
  let participantSession: FlowSession | null = null;
  const toParticipant: FlowTransport = {
    send: (_to, body) => participantSession?.receive('host', body),
    broadcast: (body) => participantSession?.receive('host', body),
  };
  const toHost: FlowTransport = {
    send: (_to, body) => hostSession?.receive('p1', body),
    broadcast: (body) => hostSession?.receive('p1', body),
  };
  const host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'gate_room_00000001',
    transport: toParticipant,
    now: () => clocks.host,
  });
  const participant = new FlowSession({
    role: 'participant',
    ownPeerId: 'p1',
    sessionId: 'gate_room_00000001',
    transport: toHost,
    now: () => clocks.participant,
    // The participant's clock is five seconds ahead of the host's.
    hostOffset: () => -5_000,
  });
  hostSession = host;
  participantSession = participant;
  host.admitPeer('p1', 'Ada', ['facilitate', 'contribute']);
  return { host, participant, clocks };
}

describe('flow session: per-step tempo and the reveal gate', () => {
  it('applies entry tempo overrides as step plans and rejects unknown step ids', () => {
    const string = parseLsString({
      id: 'tempo-string',
      title: 'Tempo string',
      summary: 'One structure with a step tempo override.',
      invitation: 'What closes it?',
      steps: [
        {
          structureId: '1-2-4-all',
          tempo: { solo: { kind: 'async', gate: { hand: true } } },
        },
      ],
    });
    const plan = planForString(string);
    const solo = plan.structures[0]?.steps.find((step) => step.id === 'solo');
    expect(solo?.tempo).toEqual({
      kind: 'async',
      gate: { hand: true, silence: 'abstain' },
    });
    expect(plan.steps[0]?.tempo?.['solo']).toEqual({
      kind: 'async',
      gate: { hand: true, silence: 'abstain' },
    });
    expect(plan.structures[0]?.steps.find((step) => step.id === 'pairs')?.tempo).toBeUndefined();
    expect(planForStructure('1-2-4-all').structures[0]?.steps[0]?.tempo).toBeUndefined();

    const unknown = parseLsString({
      id: 'tempo-unknown',
      title: 'Unknown step',
      summary: 'An override naming no step.',
      invitation: 'What closes it?',
      steps: [
        {
          structureId: '1-2-4-all',
          tempo: { 'no-such-step': { kind: 'sync' } },
        },
      ],
    });
    expect(() => planForString(unknown)).toThrow(/unknown step no-such-step/);
  });

  it('shows the gate, quorum, done count and deadline offset, then releases on close', () => {
    const { host, participant, clocks } = gateRoom();
    host.command(
      build.startString(
        asyncGatePlan({ afterMs: 60_000, quorum: 2, hand: true, silence: 'abstain' }),
      ),
    );
    agreeFrame(host);
    const hostView = host.view();
    expect(hostView.tempo).toBe('async');
    expect(hostView.personalTimerMs).toBe(120_000);
    expect(hostView.gate).toEqual({
      open: true,
      closedReason: null,
      deadlineAt: 70_000,
      remainingMs: 60_000,
      quorum: { needed: 2, have: 0 },
      done: { count: 0, total: 2, mine: false },
      whenAllDone: false,
      hand: true,
      silence: 'abstain',
      abstained: [],
    });
    // The participant's clock is five seconds ahead; the offset keeps its countdown aligned.
    expect(participant.view().gate?.deadlineAt).toBe(70_000);
    expect(participant.view().gate?.remainingMs).toBe(60_000);
    // A gate-reveal artifact is not a facilitator release button.
    expect(hostView.artifacts.find((artifact) => artifact.artifactId === 'ideas')?.reveal).toBe(
      'gate',
    );
    expect(hostView.heldArtifacts).toEqual([]);

    participant.saveNote('ideas', 'Ada’s held idea');
    expect(participant.view().gate?.quorum).toEqual({ needed: 2, have: 1 });
    expect(host.view().gate?.quorum).toEqual({ needed: 2, have: 1 });
    // The held value stays its author's until the gate closes.
    expect(host.view().artifacts.some((artifact) => artifact.text === 'Ada’s held idea')).toBe(
      false,
    );
    expect(host.view().heldCounts['ideas']).toBe(1);

    participant.command(build.markDone(true));
    expect(participant.view().gate?.done).toEqual({ count: 1, total: 2, mine: true });
    expect(host.view().gate?.done).toEqual({ count: 1, total: 2, mine: false });

    clocks.participant += 5_000;
    expect(participant.view().gate?.remainingMs).toBe(55_000);

    host.command(build.closeGate());
    expect(host.view().gate).toMatchObject({
      open: false,
      closedReason: 'hand',
      abstained: ['host'],
    });
    expect(host.view().artifacts.some((artifact) => artifact.text === 'Ada’s held idea')).toBe(
      true,
    );
    expect(host.view().stepId).toBe('write');

    host.command(build.advance());
    expect(host.view().stepId).toBe('talk');
    expect(host.view().tempo).toBe('sync');
    expect(host.view().gate).toBeNull();
    expect(host.view().personalTimerMs).toBeNull();
    expect(participant.view().stepId).toBe('talk');
    expect(participant.view().gate).toBeNull();
  });
});

describe('flow session: note ink, replies and preferred ink', () => {
  it('applies the preferred ink to notes only, lets an explicit ink win, and validates the value', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    expect(participant.preferredInk).toBeNull();
    expect(() => participant.setPreferredInk(6)).toThrow(RangeError);
    expect(() => participant.setPreferredInk(-1)).toThrow(RangeError);
    expect(() => participant.setPreferredInk(1.5)).toThrow(RangeError);
    participant.setPreferredInk(3);
    expect(participant.preferredInk).toBe(3);
    participant.saveNote('notes', 'preferred');
    participant.saveNote('notes', 'explicit', undefined, undefined, { ink: 0 });
    participant.setPreferredInk(null);
    participant.saveNote('notes', 'own');
    const cards = participant.view().myNotesBoard;
    expect(cards.find((card) => card.text === 'preferred')?.ink).toBe(3);
    expect(cards.find((card) => card.text === 'explicit')?.ink).toBe(0);
    expect(cards.find((card) => card.text === 'own')?.ink).toBeUndefined();
  });

  it('never stamps preferred ink on a list or commitment', () => {
    const listRoom = room();
    listRoom.participant.setPreferredInk(2);
    listRoom.host.start('impromptu-networking');
    agreeFrame(listRoom.host);
    for (let guard = 0; guard < 10 && listRoom.host.view().stepId !== 'harvest'; guard += 1) {
      listRoom.host.command(build.advance());
    }
    expect(listRoom.host.view().stepId).toBe('harvest');
    listRoom.participant.saveNote('harvest', 'heard');
    expect(
      listRoom.host.state.artifacts.find((artifact) => artifact.artifactId === 'harvest')?.ink,
    ).toBeUndefined();

    const commitmentRoom = room();
    commitmentRoom.participant.setPreferredInk(4);
    commitmentRoom.host.start('next-step');
    agreeFrame(commitmentRoom.host);
    commitmentRoom.participant.saveNote('my-next-step', 'I will ask for help');
    expect(
      commitmentRoom.host.state.artifacts.find((artifact) => artifact.artifactId === 'my-next-step')
        ?.ink,
    ).toBeUndefined();
  });

  it('saves a reply with ink and recolours it through colorNote, clearing with null', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    participant.saveNote('notes', 'Root', undefined, undefined, { ink: 1 });
    const root = participant.view().myNotesBoard.find((card) => card.text === 'Root');
    if (root === undefined) throw new Error('the root card is on the board');
    participant.saveNote('notes', 'Reply', undefined, undefined, {
      ink: 4,
      replyTo: root.noteId,
    });
    const reply = participant.view().myNotesBoard.find((card) => card.text === 'Reply');
    expect(reply).toMatchObject({ ink: 4, replyTo: root.noteId, owner: 'p1' });
    if (reply === undefined) throw new Error('the reply card is on the board');
    participant.command(build.colorNote('notes', reply.noteId, 2));
    expect(
      participant.view().myNotesBoard.find((card) => card.noteId === reply.noteId),
    ).toMatchObject({ ink: 2, replyTo: root.noteId });
    participant.command(build.colorNote('notes', reply.noteId, null));
    expect(
      participant.view().myNotesBoard.find((card) => card.noteId === reply.noteId)?.ink,
    ).toBeUndefined();
  });

  it('shows one summary card per note with owner, ink and its stack parent', () => {
    const { host, participant } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    participant.saveNote('notes', 'Root', undefined, undefined, { ink: 1 });
    const root = participant.view().myNotesBoard.find((card) => card.text === 'Root');
    if (root === undefined) throw new Error('the root card is on the board');
    participant.saveNote('notes', 'Reply', undefined, undefined, {
      ink: 5,
      replyTo: root.noteId,
    });
    const reply = participant.view().myNotesBoard.find((card) => card.text === 'Reply');
    if (reply === undefined) throw new Error('the reply card is on the board');
    host.command(build.finishStructure());
    const summary = host.view().summary;
    if (summary === null) throw new Error('the summary is showing');
    const views = [...summary.artifacts, ...summary.notes].filter(
      (card) => card.items.includes('Root') || card.items.includes('Reply'),
    );
    expect(views).toHaveLength(2);
    const rootView = views.find((card) => card.items.includes('Root'));
    const replyView = views.find((card) => card.items.includes('Reply'));
    expect(rootView).toMatchObject({ owner: 'p1', ink: 1, noteId: root.noteId });
    expect(rootView?.replyTo).toBeUndefined();
    expect(replyView).toMatchObject({
      owner: 'p1',
      ink: 5,
      noteId: reply.noteId,
      replyTo: root.noteId,
    });
  });
});
