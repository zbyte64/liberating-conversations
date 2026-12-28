/**
 * Note statuses (Spiral Journal, catalog §2.2): a card carries a status its step declares, set
 * and cleared by whoever the step's marker rule allows. A carry-over may filter on a status, so
 * only the cards a person circled travel on to the share step.
 */
import { describe, expect, it } from 'vitest';

import { MIN_SPECS_ID, SPIRAL_JOURNAL_ID } from '@libcon/structures';

import {
  DEFAULT_MEMBER_CAPABILITIES,
  fixedClock,
  HOST_CAPABILITIES,
  SessionHost,
  type Artifact,
  type Command,
  type SessionMember,
} from '../src/index.js';
import { groupOf } from '../src/state/index.js';
import {
  agreeFrame,
  GROUP_STATUS_FIXTURE,
  ONE_TWO_FOUR_ALL,
  STATUS_FIXTURE,
  startOf,
} from './fixtures.js';

const PEOPLE: readonly (readonly [string, string])[] = [
  ['ada', 'Ada'],
  ['bo', 'Bo'],
  ['cy', 'Cy'],
  ['dan', 'Dan'],
];

function newHost(people: readonly (readonly [string, string])[] = PEOPLE): SessionHost {
  const host = new SessionHost({
    sessionId: 'statuses',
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
  for (const [peer, name] of people) {
    host.knock({ peer, name });
    const admitted = host.run('host', { type: 'admit', peer });
    if (!admitted.accepted) throw new Error(admitted.reason);
  }
  return host;
}

/** The live copy of a card with this text on this step. */
function cardIn(host: SessionHost, stepId: string, text: string): Artifact {
  const card = host.state.artifacts.find(
    (value) => value.stepId === stepId && value.text === text && value.noteId !== undefined,
  );
  if (!card) throw new Error(`no card reads "${text}" in ${stepId}`);
  return card;
}

/** The texts of one peer's live cards on one artifact in one step, sorted. */
function cardsOn(host: SessionHost, owner: string, artifactId: string, stepId: string) {
  const cards = host.state.artifacts.filter(
    (value) =>
      value.owner === owner &&
      value.artifactId === artifactId &&
      value.stepId === stepId &&
      value.deleted !== true,
  );
  return cards.map((value) => value.text).sort();
}

/** A markNote from `peer`; the reason is left out entirely when not given. */
function mark(
  host: SessionHost,
  peer: string,
  artifactId: string,
  noteId: string,
  status: string | null,
  reason?: string,
) {
  const command: Command = {
    type: 'markNote',
    artifactId,
    noteId,
    status,
    ...(reason !== undefined ? { reason } : {}),
  };
  return host.run(peer, command);
}

describe('a card carries a status its step declares', () => {
  it('circling sets the status, its setter and reason; re-marking replaces; clearing removes all three', () => {
    const host = newHost();
    host.run('host', startOf(STATUS_FIXTURE));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'circles', text: 'a thought' });
    const id = cardIn(host, 'solo', 'a thought').noteId as string;

    expect(mark(host, 'ada', 'circles', id, 'circled', 'the core')).toMatchObject({
      accepted: true,
    });
    expect(cardIn(host, 'solo', 'a thought')).toMatchObject({
      status: 'circled',
      statusBy: 'ada',
      reason: 'the core',
    });

    expect(mark(host, 'ada', 'circles', id, 'set-aside')).toMatchObject({ accepted: true });
    expect(cardIn(host, 'solo', 'a thought').reason).toBeUndefined();
    expect(cardIn(host, 'solo', 'a thought').status).toBe('set-aside');

    expect(mark(host, 'ada', 'circles', id, null)).toMatchObject({ accepted: true });
    const cleared = cardIn(host, 'solo', 'a thought');
    expect(cleared.status).toBeUndefined();
    expect(cleared.statusBy).toBeUndefined();
    expect(cleared.reason).toBeUndefined();
  });

  it('refuses a status the step does not declare', () => {
    const host = newHost();
    host.run('host', startOf(STATUS_FIXTURE));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'circles', text: 'a thought' });
    const id = cardIn(host, 'solo', 'a thought').noteId as string;
    expect(mark(host, 'ada', 'circles', id, 'struck')).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
  });

  it('needs a status for a reason, and a reason is 1 to 140 characters once trimmed', () => {
    const host = newHost();
    host.run('host', startOf(STATUS_FIXTURE));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'circles', text: 'a thought' });
    const id = cardIn(host, 'solo', 'a thought').noteId as string;

    expect(mark(host, 'ada', 'circles', id, null, 'why')).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(mark(host, 'ada', 'circles', id, 'circled', '   ')).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(mark(host, 'ada', 'circles', id, 'circled', 'x'.repeat(141))).toMatchObject({
      accepted: false,
      reason: 'invalid',
    });
    expect(mark(host, 'ada', 'circles', id, 'circled', 'x'.repeat(140))).toMatchObject({
      accepted: true,
    });
  });

  it('an author-marked card is marked by its author alone', () => {
    const host = newHost();
    host.run('host', startOf(STATUS_FIXTURE));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'circles', text: 'a thought' });
    const id = cardIn(host, 'solo', 'a thought').noteId as string;

    expect(mark(host, 'bo', 'circles', id, 'circled')).toMatchObject({
      accepted: false,
      reason: 'missing-capability',
    });
    expect(cardIn(host, 'solo', 'a thought').status).toBeUndefined();
  });

  it('a step that declares no statuses marks nothing', () => {
    const host = newHost();
    host.run('host', startOf(ONE_TWO_FOUR_ALL));
    agreeFrame(host);
    host.run('ada', { type: 'postNote', artifactId: 'notes', text: 'plain' });
    const id = cardIn(host, 'solo', 'plain').noteId as string;
    expect(mark(host, 'ada', 'notes', id, 'circled')).toMatchObject({
      accepted: false,
      reason: 'unknown-artifact',
    });
  });

  it('refuses a card that is not on the step', () => {
    const host = newHost();
    host.run('host', startOf(STATUS_FIXTURE));
    agreeFrame(host);
    expect(mark(host, 'ada', 'circles', 'ghost', 'circled')).toMatchObject({
      accepted: false,
      reason: 'unknown-note',
    });
  });
});

describe('a group-marked card can be marked by its pair, not by an outsider', () => {
  it('a member of the card’s group marks it; a peer outside the group is refused', () => {
    // Pairs need an even head count: the host plus three guests make two pairs of two.
    const host = newHost(PEOPLE.slice(0, 3));
    host.run('host', startOf(GROUP_STATUS_FIXTURE));
    agreeFrame(host);
    host.run('host', { type: 'advanceStep' });
    host.run('ada', { type: 'postNote', artifactId: 'agreed', text: 'shared idea' });
    const id = cardIn(host, 'pairs', 'shared idea').noteId as string;

    const group = groupOf(host.state, 'ada');
    if (!group) throw new Error('Ada has no group');
    const pal = group.members.find((peer) => peer !== 'ada');
    const outsider = PEOPLE.slice(0, 3)
      .map(([peer]) => peer)
      .find((peer) => peer !== 'ada' && !group.members.includes(peer));
    if (pal === undefined || outsider === undefined) throw new Error('no pal or outsider');

    expect(mark(host, outsider, 'agreed', id, 'agreed')).toMatchObject({
      accepted: false,
      reason: 'missing-capability',
    });
    expect(mark(host, pal, 'agreed', id, 'agreed')).toMatchObject({ accepted: true });
    expect(cardIn(host, 'pairs', 'shared idea')).toMatchObject({
      status: 'agreed',
      statusBy: pal,
    });
  });
});

describe('a drop filter carries every card its status does not list', () => {
  it('the second pass and consolidate receive the unmarked and kept specs, never the struck one', () => {
    // Eight people: the sieve's groups of four to six are kept (four would seat the room whole).
    const host = newHost([
      ...PEOPLE,
      ['dee', 'Dee'],
      ['eve', 'Eve'],
      ['fay', 'Fay'],
      ['gus', 'Gus'],
    ]);
    host.run('host', startOf(MIN_SPECS_ID));
    agreeFrame(host);
    host.run('host', { type: 'advanceStep' }); // max-specs
    host.run('ada', { type: 'postNote', artifactId: 'specs', text: 'kept one' });
    host.run('ada', { type: 'postNote', artifactId: 'specs', text: 'struck one' });
    host.run('ada', { type: 'postNote', artifactId: 'specs', text: 'unmarked one' });
    for (let step = 0; step < 2; step += 1) host.run('host', { type: 'advanceStep' }); // sieve

    mark(host, 'ada', 'specs', cardIn(host, 'sieve', 'kept one').noteId as string, 'kept');
    mark(
      host,
      'ada',
      'specs',
      cardIn(host, 'sieve', 'struck one').noteId as string,
      'struck',
      'off topic',
    );

    host.run('host', { type: 'advanceStep' }); // second-pass
    expect(cardsOn(host, 'ada', 'specs', 'second-pass')).toEqual(['kept one', 'unmarked one']);
    expect(cardIn(host, 'second-pass', 'kept one')).toMatchObject({ status: 'kept' });

    host.run('host', { type: 'advanceStep' }); // consolidate
    expect(cardsOn(host, 'ada', 'specs', 'consolidate')).toEqual(['kept one', 'unmarked one']);
  });
});

describe('a carry-over filtered by status moves only the marked cards', () => {
  it('the share step receives only the circled cards, keeping their status', () => {
    const host = newHost();
    host.run('host', startOf(SPIRAL_JOURNAL_ID));
    agreeFrame(host);
    host.run('host', { type: 'advanceStep' }); // protect
    host.run('ada', { type: 'postNote', artifactId: 'journal', text: 'keep me' });
    host.run('ada', { type: 'postNote', artifactId: 'journal', text: 'drop me' });
    for (let step = 0; step < 4; step += 1) host.run('host', { type: 'advanceStep' }); // circle

    expect(cardsOn(host, 'ada', 'journal', 'circle')).toEqual(['drop me', 'keep me']);
    const id = cardIn(host, 'circle', 'keep me').noteId as string;
    expect(
      host.run('ada', {
        type: 'markNote',
        artifactId: 'journal',
        noteId: id,
        status: 'circled',
      }),
    ).toMatchObject({ accepted: true });

    host.run('host', { type: 'advanceStep' }); // share
    expect(cardsOn(host, 'ada', 'journal', 'share')).toEqual(['keep me']);
    expect(cardIn(host, 'share', 'keep me')).toMatchObject({ status: 'circled' });
  });
});
