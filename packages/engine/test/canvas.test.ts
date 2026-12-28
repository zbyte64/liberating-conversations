/**
 * The canvas family's commands (VISUAL_LIBRARIES §5 step 4): a link between two live notes of
 * the current step, a drawing mark, and the undo that takes the last mark back. The refusals
 * here are the ones a session must hold to whatever the page shows.
 */
import { ROOM_CAPACITY } from '@libcon/protocol';
import { describe, expect, it } from 'vitest';

import {
  type Command,
  encodeMark,
  fixedClock,
  INK_BUDGET,
  MAX_INK,
  type Mark,
  snapshotOf,
  PAGE,
  SessionHost,
  type SessionMember,
} from '../src/index.js';
import { agreeFrame, CANVAS_FIXTURE, startOf } from './fixtures.js';

const ALICE: SessionMember = {
  peer: 'alice',
  name: 'Alice',
  capabilities: [
    'observe',
    'contribute',
    'organize',
    'facilitate',
    'design',
    'host:admit',
    'host:grant',
    'host:settings',
    'host:start',
  ],
  agent: false,
  joinedAt: 0,
};

/** A session running the canvas fixture, with alice hosting and `mate` contributing. */
function canvasSession(): SessionHost {
  const host = new SessionHost({
    sessionId: 'canvas',
    stateHost: 'alice',
    clock: fixedClock(5_000),
    rateLimit: { burst: 10_000, perSecond: 10_000 },
  });
  host.addMember(ALICE);
  host.knock({ peer: 'mate', name: 'Mate' });
  host.run('alice', { type: 'admit', peer: 'mate', capabilities: ['contribute'] });
  const start: Extract<Command, { type: 'start' }> = startOf(CANVAS_FIXTURE);
  host.run('alice', start);
  agreeFrame(host);
  return host;
}

/** The card id of the first live note with this text in `artifactId` (current step only). */
function noteId(host: SessionHost, artifactId: string, text: string): string {
  const found = host.state.artifacts.find(
    (artifact) => artifact.artifactId === artifactId && artifact.text === text,
  );
  if (found?.noteId === undefined) throw new Error(`no card ${text}`);
  return found.noteId;
}

function postPerson(host: SessionHost, text: string): string {
  host.run('alice', { type: 'postNote', artifactId: 'people', text });
  return noteId(host, 'people', text);
}

/** A zigzag stroke that fills the page, so its encoding is long. */
function longStroke(): Mark {
  const points = Array.from({ length: 64 }, (_, index) => ({
    x: index % 2 === 0 ? 0 : PAGE.width - 1,
    y: Math.floor((index * PAGE.height) / 64),
  }));
  return { kind: 'stroke', colour: 0, size: 4, pressure: false, points };
}

/** A tiny dot, so many of them stay well under the ink allowance. */
function dot(): string {
  return encodeMark({
    kind: 'stroke',
    colour: 0,
    size: 1,
    pressure: false,
    points: [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ],
  });
}

describe('a link between two cards', () => {
  it('refuses a duplicate of the same pair and relation, in either direction', () => {
    const host = canvasSession();
    const a = postPerson(host, 'Ada');
    const b = postPerson(host, 'Ben');
    const first = host.run('alice', {
      type: 'link',
      artifactId: 'links',
      from: a,
      to: b,
      relation: 'knows',
    });
    expect(first.accepted).toBe(true);
    expect(
      host.run('alice', { type: 'link', artifactId: 'links', from: b, to: a, relation: 'knows' }),
    ).toMatchObject({ accepted: false, reason: 'invalid' });
  });

  it('refuses a link to a card that was torn off', () => {
    const host = canvasSession();
    const a = postPerson(host, 'Ada');
    const b = postPerson(host, 'Ben');
    host.run('alice', { type: 'deleteNote', artifactId: 'people', noteId: b });
    expect(
      host.run('alice', { type: 'link', artifactId: 'links', from: a, to: b, relation: 'knows' }),
    ).toMatchObject({ accepted: false, reason: 'unknown-note' });
  });

  it('refuses a link in a step whose structure does not declare links', () => {
    const host = canvasSession();
    const a = postPerson(host, 'Ada');
    const b = postPerson(host, 'Ben');
    host.run('alice', { type: 'advanceStep' });
    expect(
      host.run('alice', { type: 'link', artifactId: 'links', from: a, to: b, relation: 'knows' }),
    ).toMatchObject({ accepted: false, reason: 'unknown-artifact' });
  });

  it('is unlinked when its own card is torn off, so the pair can be linked again', () => {
    const host = canvasSession();
    const a = postPerson(host, 'Ada');
    const b = postPerson(host, 'Ben');
    const link: Command = {
      type: 'link',
      artifactId: 'links',
      from: a,
      to: b,
      relation: 'advises',
    };
    expect(host.run('alice', link).accepted).toBe(true);
    const linkCard = host.state.artifacts.find((artifact) => artifact.artifactId === 'links');
    expect(linkCard?.noteId).toBeDefined();
    expect(
      host.run('alice', { type: 'deleteNote', artifactId: 'links', noteId: linkCard?.noteId ?? '' })
        .accepted,
    ).toBe(true);
    expect(host.run('alice', link).accepted).toBe(true);
  });

  it('carries every link of one author into the next step, not only the newest', () => {
    const host = new SessionHost({
      sessionId: 'webbing',
      stateHost: 'alice',
      clock: fixedClock(5_000),
      rateLimit: { burst: 10_000, perSecond: 10_000 },
    });
    host.addMember(ALICE);
    // Nine people: groups of four to eight split the room (a room the groups would seat whole is
    // skipped, see firstRunnableStep), so the connect step runs.
    for (const peer of ['Ben', 'Cy', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal', 'Ivy']) {
      host.knock({ peer, name: peer });
      host.run('alice', { type: 'admit', peer });
    }
    host.run('alice', startOf('social-network-webbing'));
    agreeFrame(host);
    host.run('alice', { type: 'postNote', artifactId: 'roles', text: 'Funder' });
    const role = noteId(host, 'roles', 'Funder');
    // roles → core → immediate → periphery → connect
    for (let step = 0; step < 4; step += 1) host.run('alice', { type: 'advanceStep' });
    expect(host.state.current?.stepIndex).toBe(4);
    const people = ['Ada', 'Ben', 'Cy'].map((text) => {
      host.run('alice', { type: 'postNote', artifactId: 'people', text, attachedTo: role });
      return noteId(host, 'people', text);
    });
    const [a, b, c] = people as [string, string, string];
    for (const [from, to] of [
      [a, b],
      [b, c],
    ] as const) {
      expect(
        host.run('alice', { type: 'link', artifactId: 'links', from, to, relation: 'knows' })
          .accepted,
      ).toBe(true);
    }
    host.run('alice', { type: 'advanceStep' });
    const carried = host.state.artifacts.filter(
      (artifact) => artifact.stepId === 'weave' && artifact.artifactId === 'links',
    );
    expect(carried.map((artifact) => JSON.parse(artifact.text) as unknown)).toEqual([
      { from: a, to: b, relation: 'knows' },
      { from: b, to: c, relation: 'knows' },
    ]);
  });
});

describe('the drawings of a full room', () => {
  it('keep the sealed snapshot under the relay frame cap with every page inked out', () => {
    const host = new SessionHost({
      sessionId: 'full-room',
      stateHost: 'alice',
      clock: fixedClock(5_000),
      rateLimit: { burst: 1_000_000, perSecond: 1_000_000 },
    });
    host.addMember(ALICE);
    const people = [
      'alice',
      ...Array.from({ length: ROOM_CAPACITY - 1 }, (_, index) => `p${index}`),
    ];
    for (const peer of people.slice(1)) {
      host.knock({ peer, name: peer });
      host.run('alice', { type: 'admit', peer, capabilities: ['contribute'] });
    }
    host.run('alice', startOf('drawing-together'));
    agreeFrame(host);
    const mark = encodeMark(longStroke());
    for (const artifactId of ['draft-1', 'draft-2']) {
      host.run('alice', { type: 'advanceStep' });
      for (const peer of people) {
        while (host.run(peer, { type: 'draw', artifactId, mark }).accepted) {
          // ink until refused
        }
        // The rest of the allowance in dots, so every page is as full as the ink allows.
        while (host.run(peer, { type: 'draw', artifactId, mark: dot() }).accepted) {
          // ink until refused
        }
      }
    }
    const inked = host.state.outputs.filter((artifact) => artifact.artifactId.startsWith('draft'));
    expect(inked).toHaveLength(2 * ROOM_CAPACITY);
    // Sealing base64-encodes the ciphertext: 4/3 of the JSON, plus the envelope's own fields.
    const sealed = (JSON.stringify(snapshotOf(host.state, 0)).length * 4) / 3 + 1_024;
    expect(sealed).toBeLessThan(256 * 1024);
  });
});

describe('a drawing', () => {
  it('refuses the mark that would take the page past its stroke limit', () => {
    const host = canvasSession();
    for (let index = 0; index < 60; index += 1) {
      expect(host.run('alice', { type: 'draw', artifactId: 'sketch', mark: dot() }).accepted).toBe(
        true,
      );
    }
    expect(host.run('alice', { type: 'draw', artifactId: 'sketch', mark: dot() })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
  });

  it('refuses marks once the sender is out of ink', () => {
    const host = canvasSession();
    const mark = encodeMark(longStroke());
    let accepted = 0;
    let refusal = host.run('alice', { type: 'draw', artifactId: 'sketch', mark });
    while (refusal.accepted) {
      accepted += 1;
      refusal = host.run('alice', { type: 'draw', artifactId: 'sketch', mark });
    }
    expect(accepted).toBeGreaterThan(0);
    expect(refusal).toMatchObject({ reason: 'invalid' });
    expect(String(refusal.detail)).toMatch(/out of ink/);
    const drawn = host.state.artifacts.find(
      (artifact) => artifact.artifactId === 'sketch' && artifact.owner === 'alice',
    );
    expect((drawn?.text ?? '').length).toBeLessThanOrEqual(Math.min(MAX_INK, INK_BUDGET));
  });

  it('takes back the last mark, and refuses an undo when there is none', () => {
    const host = canvasSession();
    expect(host.run('alice', { type: 'undoMark', artifactId: 'sketch' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    host.run('alice', { type: 'draw', artifactId: 'sketch', mark: dot() });
    expect(host.run('alice', { type: 'undoMark', artifactId: 'sketch' }).accepted).toBe(true);
    expect(host.run('alice', { type: 'undoMark', artifactId: 'sketch' })).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
  });
});
