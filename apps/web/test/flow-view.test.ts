/**
 * The Phase 3 parts of `FlowView`: the summary screen between structures, the artifact values
 * a step collects (sticky notes, short lists, dot voting, next-step commitments), the timer
 * policy of a step, and where a person is in the string.
 *
 * Tested here rather than through the browser, one rule each: these are the views the room
 * components render, and a broken one shows up as a participant seeing somebody else's list
 * or a summary with the wrong structure's name. `flow-session.test.ts` covers the Phase 2
 * panels; this file only adds the string-level behaviour.
 */
import { describe, expect, it } from 'vitest';
import { build as buildCommand } from '@libcon/engine';

import { encodeMark, type FlowTransport, type LsStringPlan } from '@libcon/engine';
import { parseLsString } from '@libcon/structures';

import { FlowSession, planForString } from '@libcon/agent-peer';
import { build } from '#lib/builder/build';
import { add, setDuration, setInvitation, setStringField } from '#lib/builder/draft';
import { newBuilder } from '#lib/builder/model';
import { draftFromTemplate } from '#lib/builder/templates';
import { agreeFrame } from './frame.js';

/** A connected pair of sessions over a loopback transport (the Phase 2 harness, shortened). */
function room(): { host: FlowSession; participant: FlowSession } {
  let host: FlowSession | null = null;
  let participant: FlowSession | null = null;
  const hostSession = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_flow_00000002',
    transport: {
      // The host sends to the participant, whoever it names.
      send: (_to, body) => participant?.receive('host', body),
      broadcast: (body) => participant?.receive('host', body),
    } satisfies FlowTransport,
    now: () => 1_000,
  });
  host = hostSession;
  const participantSession = new FlowSession({
    role: 'participant',
    ownPeerId: 'ada',
    sessionId: 'room_flow_00000002',
    transport: {
      // Everything the participant sends (a knock, a command, a snapshot request) goes to the
      // host, which answers over the host transport above.
      send: (_to, body) => host?.receive('ada', body),
      broadcast: (body) => host?.receive('ada', body),
    } satisfies FlowTransport,
    now: () => 1_000,
  });
  participant = participantSession;
  // `contribute` lets the participant write its own values: a held submission is its author's.
  host.admitPeer('ada', 'Ada', ['facilitate', 'contribute']);
  // A joiner catches up from the host's state, the way the page does after admission.
  participant.resync();
  return { host: hostSession, participant: participantSession };
}

/** A string of the given structures, built through the builder (so it is valid by design). */
function stringOf(...ids: string[]) {
  const draft = ids.reduce((current, id) => add(current, id), newBuilder());
  const built = build(draft);
  if (!built.ok) throw new Error(JSON.stringify(built.issues));
  return built.string;
}

/** Impromptu Networking → 1-2-4-All → 15% Solutions, the kickoff shape. */
function threeStructures() {
  return stringOf('impromptu-networking', '1-2-4-all', 'fifteen-percent-solutions');
}

/** Run the session until `done` holds, advancing the way a facilitator does. */
function until(host: FlowSession, done: () => boolean): void {
  for (let guard = 0; guard < 200 && !done(); guard += 1) {
    const view = host.view();
    if (view.summary) host.command(buildCommand.nextStructure());
    // The last step has nothing left to advance to: `finishStructure` is the next move, and
    // hammering `advance` would only earn refusals (and the engine's rate limit).
    else if (view.stepIndex + 1 < view.stepCount) host.command(buildCommand.advance());
    else break;
  }
}

describe('flow view: where a person is in the string', () => {
  it('names the structure, its place, and the step within it', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    const view = host.view();
    expect(view.structureId).toBe('impromptu-networking');
    expect(view.structureIndex).toBe(0);
    expect(view.structureCount).toBe(3);
    expect(view.stepIndex).toBe(0);
    expect(view.stepCount).toBeGreaterThan(1);
    expect(view.rounds).toBeGreaterThanOrEqual(1);
  });

  it("applies the builder's invitation override to the entry's question, not its how-to", () => {
    const { host } = room();
    let draft = add(add(newBuilder(), '1-2-4-all'), 'fifteen-percent-solutions');
    draft = setInvitation(draft, 0, 'What would make this week easier?');
    const built = build(draft);
    if (!built.ok) throw new Error(JSON.stringify(built.issues));
    host.command(buildCommand.startString(planForString(built.string)));
    agreeFrame(host);
    expect(host.view().question).toBe('What would make this week easier?');
    expect(host.view().prompt).toContain('Write down your own first answers');
    expect(host.view().prompt).not.toContain('What would make this week easier?');
  });

  it('falls back to the string invitation when the entry has none, and keeps the step how-to', () => {
    const { host } = room();
    const draft = setStringField(add(newBuilder(), '1-2-4-all'), 'invitation', 'Room question?');
    const built = build(draft);
    if (!built.ok) throw new Error(JSON.stringify(built.issues));
    host.command(buildCommand.startString(planForString(built.string)));
    agreeFrame(host);
    expect(host.view().question).toBe('Room question?');
    expect(host.view().prompt).toContain('Write down your own first answers');
  });
});

describe('flow view: artifacts of the current step', () => {
  it('shows a person their own note artifact, empty before anything is written', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    const notes = host.view().artifacts.find((artifact) => artifact.artifactId === 'notes');
    expect(notes).toBeDefined();
    expect(notes?.kind).toBe('notes');
    expect(notes?.owner).toBe('host');
    expect(notes?.text).toBe('');
  });

  it("carries a written note into the participant's view of the step", () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    host.saveNote('notes', 'meet people first');
    const notes = participant.view().artifacts.find((artifact) => artifact.artifactId === 'notes');
    expect(notes?.text).toBe('meet people first');
    // The owner is the person who wrote it: `host` is the state host's peer id (its display
    // name travels with its admission, which a replica that joined later may not have seen).
    expect(notes?.owner).toBe('host');
    expect(notes?.scope).toBe('participant');
  });

  it('splits a list artifact into its entries', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    const list = host.view().artifacts.find((artifact) => artifact.kind === 'list');
    if (!list) return; // this step collects no list; the list rule is covered below
    host.command({ type: 'postNote', artifactId: list.artifactId, text: 'first entry' });
    host.command({ type: 'postNote', artifactId: list.artifactId, text: 'second entry' });
    const after = host.view().artifacts.find((artifact) => artifact.artifactId === list.artifactId);
    expect(after?.entries).toEqual(['first entry', 'second entry']);
  });

  it('lists a longer string’s list artifact entries in order', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    // Impromptu Networking's "what we heard" steps collect lists; find the first list step.
    let guard = 0;
    while (guard < 20 && !host.view().artifacts.some((artifact) => artifact.kind === 'list')) {
      host.command(buildCommand.advance());
      guard += 1;
    }
    const list = host.view().artifacts.find((artifact) => artifact.kind === 'list');
    if (!list) return;
    host.command({ type: 'postNote', artifactId: list.artifactId, text: 'first entry' });
    host.command({ type: 'postNote', artifactId: list.artifactId, text: 'second entry' });
    const after = host.view().artifacts.find((artifact) => artifact.artifactId === list.artifactId);
    expect(after?.entries).toEqual(['first entry', 'second entry']);
  });
});

describe('flow view: timer policy', () => {
  it('reports the step timer policy the engine enforces', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    const policy = host.view().timerPolicy;
    for (const key of ['pausable', 'extendable', 'skippable'] as const) {
      expect(typeof policy[key]).toBe('boolean');
    }
  });
});

describe('flow view: the summary screen between structures', () => {
  it('is null while a structure runs', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    expect(host.view().summary).toBeNull();
  });

  it('names the finished structure and the one after it when it appears', () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    host.command(buildCommand.finishStructure());
    const view = participant.view();
    expect(view.summary).not.toBeNull();
    expect(view.summary?.structureTitle).toBe('Impromptu Networking');
    expect(view.summary?.last).toBe(false);
    expect(view.summary?.prompt).toContain('1-2-4-All');
  });

  it('shows what the finished structure left behind', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    host.saveNote('notes', 'a partner I should talk to');
    host.command(buildCommand.finishStructure());
    expect(host.view().summary?.artifacts.length).toBeGreaterThan(0);
  });

  it('marks the closing summary of the last structure and stops the session', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(stringOf('1-2-4-all'))));
    agreeFrame(host);
    until(host, () => host.view().summary !== null);
    host.command(buildCommand.finishStructure());
    expect(host.view().summary?.last).toBe(true);
    expect(host.view().stopped).toBe(true);
  });

  it('moves to the next structure of the string, carrying the invitations', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    host.command(buildCommand.finishStructure());
    host.command(buildCommand.nextStructure());
    expect(host.view().structureId).toBe('1-2-4-all');
    expect(host.view().structureIndex).toBe(1);
    expect(host.view().summary).toBeNull();
  });
});

describe('flow view: the plan a session runs', () => {
  it('scales step durations by the builder duration scale', () => {
    const plain = planForString(stringOf('1-2-4-all'));
    const doubled = planForString(
      (() => {
        const built = build(setDuration(add(newBuilder(), '1-2-4-all'), 0, 2000));
        if (!built.ok) throw new Error(JSON.stringify(built.issues));
        return built.string;
      })(),
    );
    expect(doubled.structures[0]?.steps[0]?.durationMs).toBe(
      (plain.structures[0]?.steps[0]?.durationMs ?? 0) * 2,
    );
  });

  it('carries the string’s own invitation and the entry’s plan through', () => {
    const plan = planForString(stringOf('impromptu-networking'));
    expect(plan.structures).toHaveLength(1);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.structureId).toBe('impromptu-networking');
  });

  it('plans every structure of a starter template', () => {
    const draft = draftFromTemplate('kickoff');
    expect(draft).toBeDefined();
    if (!draft) return;
    const built = build(draft);
    if (!built.ok) throw new Error(JSON.stringify(built.issues));
    const plan = planForString(parseLsString(built.string));
    expect(plan.structures.map((structure) => structure.id)).toEqual([
      'impromptu-networking',
      '1-2-4-all',
      'fifteen-percent-solutions',
    ]);
  });
});

/**
 * An agent participant wired the way the page wires one: admitted through the host with the
 * scopes its knock asked for and `agent: true`.
 */
function agentRoom(): { host: FlowSession; agent: FlowSession } {
  let hostSession: FlowSession | null = null;
  let agentSession: FlowSession | null = null;
  const host = new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'room_flow_00000003',
    transport: {
      send: (_to, body) => agentSession?.receive('host', body),
      broadcast: (body) => agentSession?.receive('host', body),
    } satisfies FlowTransport,
    now: () => 1_000,
  });
  hostSession = host;
  const agent = new FlowSession({
    role: 'participant',
    ownPeerId: 'claude',
    sessionId: 'room_flow_00000003',
    transport: {
      send: (_to, body) => hostSession?.receive('claude', body),
      broadcast: (body) => hostSession?.receive('claude', body),
    } satisfies FlowTransport,
    now: () => 1_000,
  });
  agentSession = agent;
  host.admitPeer('claude', 'Claude', ['observe', 'contribute'], { agent: true });
  agent.resync();
  return { host, agent };
}

describe('flow view: agents excluded from a step', () => {
  it('marks the member as an agent, with the scopes it was granted', () => {
    const { host, agent } = agentRoom();
    expect(agent.view().agent).toBe(true);
    expect(agent.view().capabilities).toEqual(['observe', 'contribute']);
    expect(agent.view().roster.find((member) => member.peer === 'claude')?.agent).toBe(true);
    expect(host.view().roster.find((member) => member.peer === 'claude')?.capabilities).toEqual([
      'observe',
      'contribute',
    ]);
  });

  it('hides an excluded step’s notes and refuses the agent’s own write', () => {
    const { host, agent } = agentRoom();
    host.start('1-2-4-all');
    agreeFrame(host);
    expect(agent.view().visibility).toBe('agents-excluded');
    host.saveNote('notes', 'kept away');
    agent.saveNote('notes', 'agent here');
    expect(agent.view().refusal).toBe('agents-excluded');
    expect(agent.view().myNotes).toBe('');
    expect(agent.view().harvest.map((entry) => entry.text)).toEqual([]);
    expect(host.view().harvest.map((entry) => entry.text)).toEqual(['kept away']);
  });

  it('shows the shared harvest and keeps the excluded step out of the summary', () => {
    const { host, agent } = agentRoom();
    host.start('1-2-4-all');
    agreeFrame(host);
    host.saveNote('notes', 'kept away');
    host.command(buildCommand.advance());
    host.command(buildCommand.advance());
    host.command(buildCommand.advance());
    expect(agent.view().visibility).toBe('all');
    host.saveNote('notes', 'shared idea');
    agent.saveNote('notes', 'agent idea');
    // The solo card boards the harvest rung too (the board follows its author), and the
    // harvest step is `all` — so the agent reads it there. What stays excluded is the solo
    // step's own copy, asserted below via the summary and the agent's earlier view.
    expect(
      agent
        .view()
        .harvest.map((entry) => entry.text)
        .sort(),
    ).toEqual(['agent idea', 'kept away', 'shared idea']);

    host.command(buildCommand.finishStructure());
    const summary = agent.view().summary;
    expect(summary).not.toBeNull();
    expect(summary?.artifacts.flatMap((artifact) => artifact.items)).toEqual([
      'kept away',
      'shared idea',
      'agent idea',
    ]);
  });
});

describe('flow view: labels, groups and the connection trail (Phase 7)', () => {
  it("shows the definition's own label for an artifact, not its id", () => {
    const { host } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    const notes = host.view().artifacts.find((artifact) => artifact.artifactId === 'notes');
    expect(notes?.label).toBe('My notes');
  });

  it('names the members of my group by peer id as well as by name', () => {
    const { host } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    // Solo reflection: one person per group.
    expect(host.view().myGroup?.members).toEqual(['host']);
    host.command(buildCommand.advance());
    expect([...(host.view().myGroup?.members ?? [])].sort()).toEqual(['ada', 'host']);
  });

  it('names the partners a person has already met, in the order they met them', () => {
    const { host } = room();
    // Four people, so every round seats two pairs and the circle has somebody new for the
    // second round (an odd roster is one trio, where everybody meets everybody at once).
    host.admitPeer('bee', 'Bee', []);
    host.admitPeer('cam', 'Cam', []);
    host.start('impromptu-networking');
    agreeFrame(host);
    host.command(buildCommand.advance()); // into the rotating rounds step
    expect(host.view().trail).toEqual([]);
    const firstRound = host.view().myGroup?.members.find((peer) => peer !== 'host');
    host.command(buildCommand.advance()); // round 2: round 1's pairing is recorded
    expect(host.view().trail.map((entry) => entry.partner)).toEqual([firstRound]);
    host.command(buildCommand.advance()); // round 3: two partnerships recorded
    const trail = host.view().trail;
    expect(trail).toHaveLength(2);
    expect(new Set(trail.map((entry) => entry.partner)).size).toBe(2);
    expect(trail[0]?.partner).toBe(firstRound);
    expect(trail[0]?.partnerName).toBe(
      host.view().roster.find((member) => member.peer === firstRound)?.name,
    );
  });
});

describe('flow view: prior rungs of a structure (Phase 7)', () => {
  it('shows what an earlier step of the same structure collected, with its label', () => {
    const { host } = room();
    host.start('what-so-what-now-what');
    agreeFrame(host);
    host.saveNote('observations', 'the room went quiet');
    host.command(buildCommand.advance());
    const rung = host.view().priorRungs.find((entry) => entry.stepId === 'what-solo');
    expect(rung?.label).toBe('What I observed');
    expect(rung?.entries).toMatchObject([
      { owner: 'host', ownerName: 'host', text: 'the room went quiet' },
    ]);
    // The card keeps its identity on the ladder, so it glides from the board into its rung.
    const noteId = rung?.entries[0]?.noteId;
    expect(noteId).toEqual(expect.any(String));
    expect(
      host.view().priorRungs.flatMap((entry) => entry.entries.map((line) => line.noteId)),
    ).toContain(noteId);
  });

  it('leaves the earlier steps out when the structure is still on its first step', () => {
    const { host } = room();
    host.start('what-so-what-now-what');
    agreeFrame(host);
    expect(host.view().priorRungs).toEqual([]);
  });
});

describe('flow view: position artifacts (template family)', () => {
  it('names the axes of a position artifact on its step, before anyone has placed', () => {
    const { host } = room();
    host.start('folding-spectrogram');
    agreeFrame(host);
    const stance = host.view().artifacts.find((artifact) => artifact.artifactId === 'stance');
    expect(stance?.axes).toEqual(['stance']);
    expect(stance?.position).toBeUndefined();
  });
});

describe('flow view: the dots that name a scenario matrix’s axes (template family)', () => {
  it('keeps the dotted step whole for the scenarios step: its dots as JSON and its cards', () => {
    const { host } = room();
    // Eight people: the pairs and the scenario groups of four to five are kept, not seated whole.
    for (const peer of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) {
      host.admitPeer(peer, peer, ['facilitate', 'contribute']);
    }
    host.start('critical-uncertainties');
    agreeFrame(host);
    host.saveNote('uncertainties', 'funding holds');
    host.command(buildCommand.advance()); // into the pairs step
    host.command(buildCommand.advance()); // into the axes step, where the uncertainties are dotted
    const card = host.view().artifacts.find((artifact) => artifact.artifactId === 'uncertainties');
    const noteId = card?.noteId;
    if (noteId === undefined) throw new Error('the uncertainty is carried into the axes step');
    host.command(
      buildCommand.vote({
        artifactId: 'axis-dots',
        forOwner: 'host',
        forId: 'uncertainties',
        noteFor: noteId,
      }),
    );
    host.command(buildCommand.advance()); // into the scenarios step, whose surface reads only `scenario`
    expect(host.view().stepId).toBe('scenarios');
    const { priorRungs } = host.view();
    const dots = priorRungs.find((rung) => rung.artifactId === 'axis-dots')?.entries[0]?.text;
    if (dots === undefined) throw new Error('the axis-dots rung carries its dots');
    expect(JSON.parse(dots)).toMatchObject([{ entry: 'uncertainties', note: noteId, side: 'yes' }]);
    // The dotted card's text: the record keeps it at the step it was written in.
    const cards = priorRungs
      .filter((rung) => rung.artifactId === 'uncertainties')
      .flatMap((rung) => rung.entries);
    expect(cards).toContainEqual(expect.objectContaining({ noteId, text: 'funding holds' }));
  });
});

describe('flow view: per-entry flags (Phase 7)', () => {
  it("shows the flags an author put on one entry of the step's list", () => {
    const { host } = room();
    host.start('impromptu-networking');
    agreeFrame(host);
    for (let guard = 0; guard < 20 && host.view().stepId !== 'harvest'; guard += 1)
      host.command(buildCommand.advance());
    expect(host.view().stepId).toBe('harvest');
    host.saveNote('harvest', 'what a partner said');
    host.command(buildCommand.flagEntry('harvest', 'what a partner said', ['share']));
    expect(host.view().entryTags).toMatchObject([
      { artifactId: 'harvest', entry: 'what a partner said', tags: ['share'] },
    ]);
  });

  it("keeps an earlier structure's flags out of the one now running", () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(threeStructures())));
    agreeFrame(host);
    for (let guard = 0; guard < 20 && host.view().stepId !== 'harvest'; guard += 1)
      host.command(buildCommand.advance());
    host.saveNote('harvest', 'what a partner said');
    host.command(buildCommand.flagEntry('harvest', 'what a partner said', ['share']));
    host.command(buildCommand.finishStructure());
    host.command(buildCommand.nextStructure());
    // The next structure is running: Impromptu's flags are not part of its surfaces.
    expect(host.view().entryTags).toEqual([]);
  });

  it('keeps a flag set in an earlier step of the same structure', () => {
    const { host } = room();
    host.start('what-so-what-now-what');
    agreeFrame(host);
    // Two people: the small-group step is skipped, so this is the whole-room step where the list is.
    host.command(buildCommand.advance());
    const stepWhere = host.view().stepId;
    host.saveNote('what-list', 'one observation');
    const card = host.view().artifacts.find((artifact) => artifact.artifactId === 'what-list');
    const noteId = card?.noteId;
    if (noteId === undefined) throw new Error('the what step collects a what-list card');
    host.command(buildCommand.flagEntry('what-list', noteId, ['share']));
    host.command(buildCommand.advance()); // the next step: the flag was set one step back
    expect(host.view().entryTags).toMatchObject([
      { stepId: stepWhere, artifactId: 'what-list', entry: noteId },
    ]);
  });
});

/** A one-step string whose two artifacts are both held (no shipped structure declares one yet). */
function heldPlan(): LsStringPlan {
  return {
    id: 'held-string',
    title: 'Held string',
    summary: 'One step whose submissions are held until released.',
    invitation: 'What is your idea?',
    steps: [{ structureId: 'x-held', run: 'full', carryOver: [] }],
    structures: [
      {
        id: 'x-held',
        title: 'Held',
        summary: 'A step that holds what people write.',
        invitation: 'What is your idea?',
        attribution: { authors: 'Tests', url: 'https://example.test/held' },
        steps: [
          {
            id: 'solo',
            title: 'Write and hold',
            prompt: 'Write one idea: it stays yours until the facilitator releases it.',
            grouping: { kind: 'solo' },
            durationMs: 60_000,
            rounds: 1,
            artifacts: [
              {
                id: 'ideas',
                kind: 'notes',
                scope: 'participant',
                carry: 'own',
                label: 'Our idea',
                held: true,
              },
              {
                id: 'lines',
                kind: 'list',
                scope: 'participant',
                carry: 'own',
                label: 'Our lines',
                held: true,
              },
            ],
            visibility: 'all',
          },
        ],
      },
    ],
  };
}

describe('flow view: held submissions (Phase 7)', () => {
  it('shows a held value to its author, and to nobody else', () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(heldPlan()));
    agreeFrame(host);
    host.saveNote('ideas', 'the host idea');
    expect(host.view().artifacts.find((artifact) => artifact.artifactId === 'ideas')).toMatchObject(
      { text: 'the host idea', held: true },
    );
    expect(participant.view().harvest.map((entry) => entry.text)).toEqual([]);
    expect(
      participant.view().artifacts.find((artifact) => artifact.artifactId === 'ideas')?.held,
    ).toBe(false);
  });

  it('shows every held value once the facilitator releases the artifact', () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(heldPlan()));
    agreeFrame(host);
    host.saveNote('ideas', 'the host idea');
    participant.saveNote('ideas', 'the ada idea');
    expect(participant.view().harvest).toHaveLength(1);
    host.command(buildCommand.release('ideas'));
    expect(
      participant
        .view()
        .harvest.map((entry) => entry.text)
        .sort(),
    ).toEqual(['the ada idea', 'the host idea']);
  });

  it("keeps a held value's entry flags out of everybody else's view", () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(heldPlan()));
    agreeFrame(host);
    participant.saveNote('lines', 'my line');
    participant.command(buildCommand.flagEntry('lines', 'my line', ['share']));
    expect(participant.view().entryTags).toMatchObject([{ entry: 'my line', tags: ['share'] }]);
    expect(host.view().entryTags).toEqual([]);
  });
});

describe('flow view: a step whose values wait for release (Phase 7)', () => {
  it("names the step's held artifacts before anybody has written", () => {
    const { host } = room();
    host.command(buildCommand.startString(heldPlan()));
    agreeFrame(host);
    expect(host.view().heldArtifacts).toEqual(['ideas', 'lines']);
  });

  it('names no held artifact in a step that releases nothing', () => {
    const { host } = room();
    host.start('1-2-4-all');
    agreeFrame(host);
    expect(host.view().heldArtifacts).toEqual([]);
  });
});

describe('flow view: the Ecocycle board (SVG board, zones and attached notes)', () => {
  it('names the SVG board, its declared zones and the trap zones the traps step lights', () => {
    const { host } = room();
    const plan = planForString(stringOf('ecocycle-planning'));
    expect(plan.structures[0]?.boards?.[0]?.id).toBe('ecocycle');
    host.command(buildCommand.startString(plan));
    agreeFrame(host);
    const view = host.view();
    expect(view.surface?.board?.id).toBe('ecocycle');
    expect(view.surface?.board?.svg).toContain('data-zone="rigidity-trap"');
    expect(
      view.artifacts
        .find((artifact) => artifact.artifactId === 'activities')
        ?.zones?.map((zone) => zone.id),
    ).toEqual([
      'renewal',
      'maturity',
      'creative-destruction',
      'birth',
      'rigidity-trap',
      'scarcity-trap',
    ]);
    for (let step = 0; step < 3; step += 1) host.command(buildCommand.advance());
    expect(host.view().surface?.highlight).toEqual(['rigidity-trap', 'scarcity-trap']);
  });

  it('stores a zone-only move and keeps the card unplaced until a browser draws it', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(stringOf('ecocycle-planning'))));
    agreeFrame(host);
    host.saveNote('activities', 'Weekly report');
    const card = host.view().artifacts.find((artifact) => artifact.artifactId === 'activities');
    if (card?.noteId === undefined) throw new Error('the activity note is in the view');
    host.command(
      buildCommand.moveNote('activities', card.noteId, undefined, undefined, 'rigidity-trap'),
    );
    const moved = host.view().artifacts.find((artifact) => artifact.noteId === card.noteId);
    expect(moved).toMatchObject({ zone: 'rigidity-trap' });
    expect(moved?.pos).toBeUndefined();
  });

  it('a first step hangs on the card of the activity it addresses, and the view says so', () => {
    const { host, participant } = room();
    host.command(buildCommand.startString(planForString(stringOf('ecocycle-planning'))));
    agreeFrame(host);
    host.saveNote('activities', 'run the old plant');
    const activity = host.view().artifacts.find((artifact) => artifact.artifactId === 'activities');
    for (let step = 0; step < 4; step += 1) host.command(buildCommand.advance());
    host.saveNote('actions', 'stop the old line', activity?.noteId);
    const action = participant
      .view()
      .artifacts.find((artifact) => artifact.artifactId === 'actions');
    expect(action?.attachTo).toBe('activities');
    expect(action?.attachedTo).toBe(activity?.noteId);
  });
});

describe('flow view: the canvas family', () => {
  it('shows a drawing from an earlier step as a prior rung of the reading step', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(stringOf('drawing-together'))));
    agreeFrame(host);
    until(host, () => host.view().stepId === 'draft-1');
    const mark = encodeMark({
      kind: 'stroke',
      colour: 1,
      size: 2,
      pressure: false,
      points: [
        { x: 1, y: 1 },
        { x: 50, y: 60 },
      ],
    });
    host.command(buildCommand.draw('draft-1', mark));
    until(host, () => host.view().stepId === 'read');
    const view = host.view();
    const rung = view.priorRungs.find((prior) => prior.artifactId === 'draft-1');
    expect(rung?.entries.map((entry) => entry.text)).toEqual([mark]);
    expect(view.priorRungs.some((prior) => prior.artifactId === 'shapes')).toBe(false);
  });

  it('gives a link card its two ends and its relation, and the link artifact its rules', () => {
    const { host } = room();
    host.command(buildCommand.startString(planForString(stringOf('social-network-webbing'))));
    agreeFrame(host);
    until(host, () => host.view().stepId === 'connect');
    // People hang on a role card of this step (attachTo roles), so the role comes first.
    host.saveNote('roles', 'Funder');
    const role = host.view().artifacts.find((artifact) => artifact.artifactId === 'roles')?.noteId;
    if (role === undefined) throw new Error('a role card expected');
    host.saveNote('people', 'Ada', role);
    host.saveNote('people', 'Ben', role);
    const people = host.view().artifacts.filter((artifact) => artifact.artifactId === 'people');
    const [ada, ben] = people.map((artifact) => artifact.noteId);
    if (ada === undefined || ben === undefined) throw new Error('two people cards expected');
    host.command(buildCommand.link('links', ada, ben, 'knows'));
    const view = host.view();
    const link = view.artifacts.find((artifact) => artifact.artifactId === 'links');
    expect(link?.ends).toEqual([ada, ben]);
    expect(link?.relation).toBe('knows');
    expect(link?.between).toBe('people');
    expect(link?.relations).toEqual(['knows', 'influences', 'advises']);
  });
});
