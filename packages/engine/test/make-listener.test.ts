/**
 * Shift & Share stations (usability finding G5). The rules under test:
 *
 * 1. a facilitator can take another person's station card down in the setup step (`makeListener`);
 * 2. a participant without `facilitate` cannot;
 * 3. once the walk has started, the stations are fixed and the command is refused;
 * 4. the walk runs one round per station: two stations visit rounds 1 and 2 and no more.
 */
import { describe, expect, it } from 'vitest';

import { shiftAndShare, structureDefinitionSchema } from '@libcon/structures';

import { fixedClock, SessionHost, type Artifact } from '../src/index.js';
import { agreeFrame, planOf } from './fixtures.js';

const HOST_CAPS = [
  'observe',
  'contribute',
  'organize',
  'facilitate',
  'design',
  'host:admit',
  'host:grant',
  'host:kick',
  'host:settings',
];

/** The Shift & Share definition, parsed as the engine reads it. */
const definition = structureDefinitionSchema.parse(shiftAndShare);
const plan = planOf(definition);

/** A started Shift & Share session: `person-0` hosts; `person-1`–`person-3` are admitted. */
function session(): SessionHost {
  const host = new SessionHost({
    sessionId: 'make-listener',
    stateHost: 'person-0',
    clock: fixedClock(1_000),
  });
  host.addMember({
    peer: 'person-0',
    name: 'Person 0',
    capabilities: [...HOST_CAPS],
    agent: false,
    joinedAt: 0,
  });
  for (const index of [1, 2, 3]) {
    host.knock({ peer: `person-${index}`, name: `Person ${index}` });
    host.run('person-0', { type: 'admit', peer: `person-${index}` });
  }
  const started = host.run('person-0', {
    type: 'start',
    string: {
      id: definition.id,
      title: definition.title,
      summary: definition.summary,
      invitation: definition.invitation,
      steps: [{ structureId: definition.id, run: 'full', carryOver: [] }],
      structures: [plan],
    },
  });
  agreeFrame(host);
  if (!started.accepted) throw new Error(started.reason);
  return host;
}

/** The station cards still on the board (a torn-off card is no longer live). */
function liveStations(host: SessionHost): Artifact[] {
  return host.state.artifacts.filter(
    (value) => value.artifactId === 'stations' && value.deleted !== true,
  );
}

describe('makeListener: a facilitator takes a presenter down to the audience', () => {
  it("takes another presenter's station card down during setup", () => {
    const host = session();
    host.run('person-1', { type: 'postNote', artifactId: 'stations', text: 'Bo: water' });
    const bo = liveStations(host).find((card) => card.owner === 'person-1');
    expect(bo).toBeDefined();

    const result = host.run('person-0', {
      type: 'makeListener',
      artifactId: 'stations',
      noteId: bo?.noteId as string,
    });

    expect(result.accepted).toBe(true);
    expect(liveStations(host).map((card) => card.owner)).not.toContain('person-1');
  });

  it('refuses a participant who lacks facilitate', () => {
    const host = session();
    host.run('person-1', { type: 'postNote', artifactId: 'stations', text: 'Bo: water' });
    const bo = liveStations(host).find((card) => card.owner === 'person-1');

    const result = host.run('person-2', {
      type: 'makeListener',
      artifactId: 'stations',
      noteId: bo?.noteId as string,
    });

    expect(result.accepted).toBe(false);
    expect(result.accepted ? undefined : result.reason).toBe('missing-capability');
    expect(liveStations(host).map((card) => card.owner)).toContain('person-1');
  });

  it('refuses once the walk has started, so the stations are fixed', () => {
    const host = session();
    host.run('person-1', { type: 'postNote', artifactId: 'stations', text: 'Bo: water' });
    const bo = liveStations(host).find((card) => card.owner === 'person-1');
    const advanced = host.run('person-0', { type: 'advanceStep' });
    expect(advanced.accepted).toBe(true);

    const result = host.run('person-0', {
      type: 'makeListener',
      artifactId: 'stations',
      noteId: bo?.noteId as string,
    });

    expect(result.accepted).toBe(false);
    expect(result.accepted ? undefined : result.reason).toBe('invalid');
    expect(liveStations(host).map((card) => card.owner)).toContain('person-1');
  });
});

describe('the walk: one round per station', () => {
  it('two stations visit rounds 1 and 2, and the rounds past them are skipped', () => {
    const host = session();
    host.run('person-1', { type: 'postNote', artifactId: 'stations', text: 'Bo: water' });
    host.run('person-2', { type: 'postNote', artifactId: 'stations', text: 'Cy: soil' });

    const rounds = new Set<number>();
    for (let guard = 0; guard < 60; guard += 1) {
      const at = host.state.current?.stepIndex;
      const grouping = at === undefined ? undefined : plan.steps[at]?.grouping;
      if (grouping?.kind === 'stations' && grouping.round !== undefined) rounds.add(grouping.round);
      if (!host.run('person-0', { type: 'advanceStep' }).accepted) break;
    }

    expect([...rounds].sort()).toEqual([1, 2]);
  });
});
