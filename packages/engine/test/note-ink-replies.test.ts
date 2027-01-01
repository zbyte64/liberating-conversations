/**
 * Note ink and replies (ADR 0041): every note card takes an optional author-chosen ink (0–5)
 * and an optional one-level reply target on its own notes artifact. Ink and reply stacks
 * travel with the card through edit, move and carry; an unparented reply is a root.
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvent,
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  linesOf,
  SessionHost,
  type Artifact,
  type LsStringPlan,
  type SessionMember,
  type StructurePlan,
} from '../src/index.js';
import { agreeFrame, HELD_FIXTURE, ONE_TWO_FOUR_ALL, oneStep, startOf } from './fixtures.js';

function newHost(): SessionHost {
  const host = new SessionHost({
    sessionId: 'ink-replies',
    stateHost: 'host',
    clock: fixedClock(10_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  const member = (peer: string, name: string): SessionMember => ({
    peer,
    name,
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.addMember(member('host', 'Hosty'));
  for (const [peer, name] of [
    ['ada', 'Ada'],
    ['bo', 'Bo'],
    ['cy', 'Cy'],
  ] as const) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  return host;
}

/** A start command for a one-entry string carrying an inline structure plan. */
function startPlan(plan: StructurePlan): {
  readonly type: 'start';
  readonly structureId: string;
  readonly string: LsStringPlan;
} {
  return {
    type: 'start',
    structureId: plan.id,
    string: {
      id: plan.id,
      title: plan.title,
      summary: plan.summary,
      invitation: plan.invitation,
      steps: [{ structureId: plan.id, run: 'full', carryOver: [] }],
      structures: [plan],
    },
  };
}

function cardsOf(host: SessionHost, owner: string, stepId?: string): Artifact[] {
  return host.state.artifacts.filter(
    (value) =>
      value.owner === owner &&
      value.noteId !== undefined &&
      (stepId === undefined || value.stepId === stepId),
  );
}

describe('note ink', () => {
  it('stores an author-chosen ink and refuses values outside the palette', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    const posted = host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'mint', ink: 0 });
    expect(posted.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]?.ink).toBe(0);
    for (const ink of [-1, 6, 1.5, Number.NaN]) {
      const refused = host.run('ada', {
        type: 'postNote',
        artifactId: 'notes',
        text: 'bad ink',
        ink,
      });
      expect(refused.accepted).toBe(false);
      if (!refused.accepted) expect(refused.reason).toBe('invalid');
    }
    expect(cardsOf(host, 'ada')).toHaveLength(1);
  });

  it('refuses ink and replyTo on an artifact that is not notes', () => {
    const host = newHost();
    host.run('host', startOf(HELD_FIXTURE));
    agreeFrame(host);
    const ink = host.run('ada', {
      type: 'postNote',
      artifactId: 'ideas',
      list: ['one'],
      ink: 2,
    });
    expect(ink.accepted).toBe(false);
    if (!ink.accepted) expect(ink.reason).toBe('invalid');
    const replyTo = host.run('ada', {
      type: 'postNote',
      artifactId: 'ideas',
      list: ['one'],
      replyTo: 'n1',
    });
    expect(replyTo.accepted).toBe(false);
    if (!replyTo.accepted) expect(replyTo.reason).toBe('invalid');
  });

  it('colorNote lets a facilitator recolour any card; a plain participant is refused', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'mine', ink: 1 });
    const card = cardsOf(host, 'ada')[0] as Artifact;
    const noteId = card.noteId as string;

    const notMine = host.run('bo', { type: 'colorNote', artifactId: 'notes', noteId, ink: 2 });
    expect(notMine.accepted).toBe(false);
    if (!notMine.accepted) expect(notMine.reason).toBe('unknown-note');

    // A facilitator may recolour somebody else's card, and undo is the previous ink.
    const byFacilitator = host.run('host', {
      type: 'colorNote',
      artifactId: 'notes',
      noteId,
      ink: 3,
    });
    expect(byFacilitator.accepted).toBe(true);
    if (byFacilitator.accepted) {
      const event = byFacilitator.events[0]?.event;
      expect(event?.type).toBe('noteColored');
      if (event?.type === 'noteColored') {
        expect(event.artifact.owner).toBe('ada');
        expect(event.artifact.ink).toBe(3);
      }
    }
    expect(cardsOf(host, 'ada')[0]?.ink).toBe(3);
    const undoneByFacilitator = host.run('host', {
      type: 'colorNote',
      artifactId: 'notes',
      noteId,
      ink: 1,
    });
    expect(undoneByFacilitator.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]?.ink).toBe(1);

    const bad = host.run('ada', { type: 'colorNote', artifactId: 'notes', noteId, ink: 6 });
    expect(bad.accepted).toBe(false);
    if (!bad.accepted) expect(bad.reason).toBe('invalid');

    const recoloured = host.run('ada', {
      type: 'colorNote',
      artifactId: 'notes',
      noteId,
      ink: 4,
    });
    expect(recoloured.accepted).toBe(true);
    if (recoloured.accepted) {
      const event = recoloured.events[0]?.event;
      expect(event?.type).toBe('noteColored');
      if (event?.type === 'noteColored') expect(event.artifact.ink).toBe(4);
    }
    expect(cardsOf(host, 'ada')[0]?.ink).toBe(4);

    // Undo is the same command with the previous ink.
    const undone = host.run('ada', {
      type: 'colorNote',
      artifactId: 'notes',
      noteId,
      ink: 1,
    });
    expect(undone.accepted).toBe(true);
    expect(cardsOf(host, 'ada')[0]?.ink).toBe(1);

    const cleared = host.run('host', {
      type: 'colorNote',
      artifactId: 'notes',
      noteId,
      ink: null,
    });
    expect(cleared.accepted).toBe(true);
    const after = cardsOf(host, 'ada')[0] as Artifact;
    expect(after.ink).toBeUndefined();
    expect('ink' in after).toBe(false);
  });

  it('editNote and moveNote keep the chosen ink and reply target', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'root', ink: 3 });
    const root = cardsOf(host, 'ada')[0] as Artifact;
    host.run('bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'reply',
      ink: 5,
      replyTo: root.noteId,
    });
    const reply = cardsOf(host, 'bo')[0] as Artifact;
    host.run('bo', {
      type: 'editNote',
      artifactId: 'notes',
      noteId: reply.noteId as string,
      text: 'reply, edited',
    });
    host.run('bo', {
      type: 'moveNote',
      artifactId: 'notes',
      noteId: reply.noteId as string,
      x: 0.4,
      y: 0.6,
    });
    const edited = cardsOf(host, 'bo')[0] as Artifact;
    expect(edited).toMatchObject({
      text: 'reply, edited',
      ink: 5,
      replyTo: root.noteId,
      pos: { x: 0.4, y: 0.6 },
    });
  });
});

describe('note replies', () => {
  it('stores replyTo, flattens a reply to a reply onto the root, and validates the target', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'root' });
    const root = cardsOf(host, 'ada')[0] as Artifact;
    const rootId = root.noteId as string;

    const missing = host.run('ada', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'orphan',
      replyTo: 'n-none',
    });
    expect(missing.accepted).toBe(false);
    if (!missing.accepted) expect(missing.reason).toBe('unknown-note');

    host.run('bo', { type: 'postNote', artifactId: 'notes', text: 'first reply', replyTo: rootId });
    const first = cardsOf(host, 'bo')[0] as Artifact;
    expect(first.replyTo).toBe(rootId);

    host.run('cy', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'second reply',
      replyTo: first.noteId,
    });
    const second = cardsOf(host, 'cy')[0] as Artifact;
    expect(second.replyTo).toBe(rootId);
    // It stacks under the root, and keeps whom it answers; an answer to the root needs no more.
    expect(second.answers).toBe(first.noteId);
    expect(first.answers).toBeUndefined();
  });

  it('refuses a reply to a card of another artifact, a deleted card, or somebody else’s held card', () => {
    const host = newHost();
    const twoNotes = oneStep({
      id: 'two-notes',
      steps: [
        {
          id: 'solo',
          title: 'Solo',
          prompt: 'Write on either board.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            { id: 'a', kind: { kind: 'notes' }, label: 'A', scope: 'participant', carry: 'own' },
            { id: 'b', kind: { kind: 'notes' }, label: 'B', scope: 'participant', carry: 'own' },
          ],
          visibility: 'all',
        },
      ],
    });
    host.run('host', startPlan(twoNotes));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'a', text: 'on a' });
    const onA = cardsOf(host, 'ada')[0] as Artifact;
    const other = host.run('bo', {
      type: 'postNote',
      artifactId: 'b',
      text: 'on b',
      replyTo: onA.noteId,
    });
    expect(other.accepted).toBe(false);
    if (!other.accepted) expect(other.reason).toBe('unknown-note');

    host.run('ada', { type: 'postNote', artifactId: 'a', text: 'deleted later' });
    const doomed = cardsOf(host, 'ada')[1] as Artifact;
    host.run('ada', {
      type: 'deleteNote',
      artifactId: 'a',
      noteId: doomed.noteId as string,
    });
    const deleted = host.run('bo', {
      type: 'postNote',
      artifactId: 'a',
      text: 'answer',
      replyTo: doomed.noteId,
    });
    expect(deleted.accepted).toBe(false);
    if (!deleted.accepted) expect(deleted.reason).toBe('unknown-note');

    const heldHost = newHost();
    heldHost.run('host', startOf(HELD_FIXTURE));
    agreeFrame(heldHost);
    heldHost.run('ada', { type: 'postNote', artifactId: 'line', text: 'held idea' });
    const heldCard = cardsOf(heldHost, 'ada')[0] as Artifact;
    const hidden = heldHost.run('bo', {
      type: 'postNote',
      artifactId: 'line',
      text: 'reply to hidden',
      replyTo: heldCard.noteId,
    });
    expect(hidden.accepted).toBe(false);
    if (!hidden.accepted) expect(hidden.reason).toBe('unknown-note');
    // The author can answer their own held card; another person cannot until the release.
    const own = heldHost.run('ada', {
      type: 'postNote',
      artifactId: 'line',
      text: 'my own reply',
      replyTo: heldCard.noteId,
    });
    expect(own.accepted).toBe(true);
    heldHost.run('host', { type: 'release', artifactId: 'line' });
    const shared = heldHost.run('bo', {
      type: 'postNote',
      artifactId: 'line',
      text: 'shared reply',
      replyTo: heldCard.noteId,
    });
    expect(shared.accepted).toBe(true);
  });

  it('deleting a parent leaves replies intact, and undoing the delete restores the stack', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'parent' });
    const parent = cardsOf(host, 'ada')[0] as Artifact;
    host.run('bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'child',
      replyTo: parent.noteId,
    });
    const child = cardsOf(host, 'bo')[0] as Artifact;
    host.run('ada', {
      type: 'deleteNote',
      artifactId: 'notes',
      noteId: parent.noteId as string,
    });
    expect(cardsOf(host, 'ada')).toHaveLength(0);
    const orphan = cardsOf(host, 'bo')[0] as Artifact;
    expect(orphan.noteId).toBe(child.noteId);
    expect(orphan.replyTo).toBe(parent.noteId);
    const restored = applyEvent(host.state, { type: 'artifactPosted', artifact: parent }, 11_000);
    expect(restored.artifacts.some((value) => value.noteId === parent.noteId)).toBe(true);
    expect(restored.artifacts.find((value) => value.noteId === child.noteId)?.replyTo).toBe(
      parent.noteId,
    );
  });
});

describe('ink and replies carry over', () => {
  it('keeps ink and a reply target through a carry when the parent travels too', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'root', ink: 4 });
    const root = cardsOf(host, 'ada')[0] as Artifact;
    host.run('bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'reply',
      ink: 2,
      replyTo: root.noteId,
    });
    host.run('host', { type: 'advanceStep' });
    const carriedRoot = cardsOf(host, 'ada', 'pairs')[0] as Artifact;
    const carriedReply = cardsOf(host, 'bo', 'pairs')[0] as Artifact;
    expect(carriedRoot.ink).toBe(4);
    expect(carriedReply.ink).toBe(2);
    expect(carriedReply.replyTo).toBe(root.noteId);
  });

  it('keeps ink but drops replyTo when the parent does not reach the same target artifact', () => {
    const host = newHost();
    const plan = oneStep({
      id: 'carry-filter',
      steps: [
        {
          id: 'circle',
          title: 'Circle',
          prompt: 'Write and circle.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'journal',
              kind: { kind: 'notes', statuses: ['keep'], marker: 'author' },
              label: 'My journal',
              scope: 'participant',
              carry: 'own',
            },
          ],
          visibility: 'all',
        },
        {
          id: 'share',
          title: 'Share',
          prompt: 'Share the kept cards.',
          grouping: { kind: 'solo' },
          durationMs: 60_000,
          artifacts: [
            {
              id: 'journal',
              kind: { kind: 'notes' },
              label: 'My kept cards',
              scope: 'participant',
              carry: 'own',
              carryStatus: ['keep'],
            },
          ],
          visibility: 'all',
        },
      ],
    });
    host.run('host', startPlan(plan));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'journal', text: 'parent', ink: 1 });
    const parent = cardsOf(host, 'ada')[0] as Artifact;
    host.run('bo', {
      type: 'postNote',
      artifactId: 'journal',
      text: 'child',
      ink: 5,
      replyTo: parent.noteId,
    });
    const child = cardsOf(host, 'bo')[0] as Artifact;
    host.run('bo', {
      type: 'markNote',
      artifactId: 'journal',
      noteId: child.noteId as string,
      status: 'keep',
    });
    host.run('host', { type: 'advanceStep' });
    expect(cardsOf(host, 'ada', 'share')).toHaveLength(0);
    const carried = cardsOf(host, 'bo', 'share')[0] as Artifact;
    expect(carried.text).toBe('child');
    expect(carried.ink).toBe(5);
    expect(carried.replyTo).toBeUndefined();
  });
});

describe('readable note lines', () => {
  it('indents a reply under its parent, and lists an orphan reply as a root', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'parent' });
    const parent = cardsOf(host, 'ada')[0] as Artifact;
    host.run('bo', {
      type: 'postNote',
      artifactId: 'notes',
      text: 'child',
      replyTo: parent.noteId,
    });
    const structure = host.state.string.structures[0] as StructurePlan;
    const step = structure.steps[0] as StructurePlan['steps'][number];
    const declared = step.artifacts.find((artifact) => artifact.id === 'notes');
    if (declared === undefined) throw new Error('the notes artifact is declared');
    const values = host.state.artifacts.filter((value) => value.artifactId === 'notes');
    expect(linesOf(host.state, declared, values, values, step.artifacts)).toEqual([
      'parent',
      '  child',
    ]);

    const childOnly = values.filter((value) => value.text === 'child');
    expect(linesOf(host.state, declared, childOnly, values, step.artifacts)).toEqual(['child']);
  });
});
