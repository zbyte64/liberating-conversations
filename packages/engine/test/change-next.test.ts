/**
 * Changing the next structure on the summary screen (`changeNext`): a facilitator swaps the
 * entry the summary leads into, and the session runs the new one with its carry-overs, while
 * the entries already run stay exactly as they were.
 */
import { describe, expect, it } from 'vitest';

import {
  fixedClock,
  HOST_CAPABILITIES,
  DEFAULT_MEMBER_CAPABILITIES,
  SessionHost,
  type Command,
  type LsStringPlan,
  type StructurePlan,
} from '../src/index.js';
import {
  agreeFrame,
  FIFTEEN_PERCENT_SOLUTIONS,
  IMPROMPTU_NETWORKING,
  lookup,
  ONE_TWO_FOUR_ALL,
  WHAT_SO_WHAT_NOW_WHAT,
} from './fixtures.js';

function plan(id: string): StructurePlan {
  const structure = lookup(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

/** 1-2-4-All → Impromptu Networking → 15% Solutions, the last fed by Impromptu's notes and harvest. */
const STRING: LsStringPlan = {
  id: 'change-next',
  title: 'Change next',
  summary: 'A string whose middle entry changes on the way.',
  invitation: 'What should change?',
  steps: [
    { structureId: ONE_TWO_FOUR_ALL, run: 'full', carryOver: [] },
    { structureId: IMPROMPTU_NETWORKING, run: 'full', carryOver: [] },
    {
      structureId: FIFTEEN_PERCENT_SOLUTIONS,
      run: 'full',
      carryOver: [
        { fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' },
        { fromArtifact: 'harvest', toArtifact: 'solo-notes', scope: 'own' },
      ],
    },
  ],
  structures: [plan(ONE_TWO_FOUR_ALL), plan(IMPROMPTU_NETWORKING), plan(FIFTEEN_PERCENT_SOLUTIONS)],
};

/** A room of a host and one participant, on the summary after 1-2-4-All, Ada's note written. */
function onSummary(): SessionHost {
  const host = new SessionHost({
    sessionId: 'change-next',
    stateHost: 'host',
    clock: fixedClock(1_000),
    rateLimit: { burst: 1000, perSecond: 1000 },
  });
  host.addMember({
    peer: 'host',
    name: 'Host',
    capabilities: [...HOST_CAPABILITIES, ...DEFAULT_MEMBER_CAPABILITIES],
    agent: false,
    joinedAt: 0,
  });
  host.knock({ peer: 'ada', name: 'Ada' });
  must(host, 'host', { type: 'admit', peer: 'ada' });
  must(host, 'host', { type: 'start', string: STRING });
  agreeFrame(host);
  must(host, 'ada', { type: 'postNote', artifactId: 'notes', text: 'ada solo idea' });
  must(host, 'host', { type: 'finishStructure' });
  return host;
}

function must(host: SessionHost, from: string, command: Command): void {
  const result = host.run(from, command);
  if (!result.accepted) throw new Error(`${command.type}: ${result.reason} ${result.detail}`);
}

function refusal(host: SessionHost, from: string, command: Command): string {
  const result = host.run(from, command);
  return result.accepted ? 'accepted' : result.reason;
}

describe('changeNext: a facilitator changes the next structure on the summary screen', () => {
  it('runs the new structure next, with the carry-over from the one that finished', () => {
    const host = onSummary();
    must(host, 'host', {
      type: 'changeNext',
      entry: {
        structureId: FIFTEEN_PERCENT_SOLUTIONS,
        run: 'full',
        carryOver: [{ fromArtifact: 'notes', toArtifact: 'solo-notes', scope: 'own' }],
      },
    });
    expect(host.state.summary?.prompt).toContain('15% Solutions');
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.current?.structureId).toBe(FIFTEEN_PERCENT_SOLUTIONS);
    expect(host.state.stringIndex).toBe(1);
    const carried = host.state.artifacts.filter(
      (artifact) => artifact.artifactId === 'solo-notes' && artifact.owner === 'ada',
    );
    expect(carried.map((artifact) => artifact.text)).toContain('ada solo idea');
  });

  it('keeps the entries already run and drops the plan nothing names any more', () => {
    const host = onSummary();
    must(host, 'host', {
      type: 'changeNext',
      entry: { structureId: WHAT_SO_WHAT_NOW_WHAT, run: 'full', carryOver: [] },
      structure: plan(WHAT_SO_WHAT_NOW_WHAT),
    });
    const string = host.state.string;
    expect(string.steps.map((entry) => entry.structureId)).toEqual([
      ONE_TWO_FOUR_ALL,
      WHAT_SO_WHAT_NOW_WHAT,
      FIFTEEN_PERCENT_SOLUTIONS,
    ]);
    expect(string.structures.map((structure) => structure.id).sort()).toEqual(
      [ONE_TWO_FOUR_ALL, WHAT_SO_WHAT_NOW_WHAT, FIFTEEN_PERCENT_SOLUTIONS].sort(),
    );
    must(host, 'host', { type: 'nextStructure' });
    expect(host.state.current?.structureId).toBe(WHAT_SO_WHAT_NOW_WHAT);
  });

  it('drops the following carry-overs the new structure cannot feed, and keeps the rest', () => {
    const swapped = onSummary();
    must(swapped, 'host', {
      type: 'changeNext',
      entry: { structureId: WHAT_SO_WHAT_NOW_WHAT, run: 'full', carryOver: [] },
      structure: plan(WHAT_SO_WHAT_NOW_WHAT),
    });
    expect(swapped.state.string.steps[2]?.carryOver).toEqual([]);

    // 1-2-4-All declares both `notes` and `harvest`, so both mappings still hold.
    const repeated = onSummary();
    must(repeated, 'host', {
      type: 'changeNext',
      entry: { structureId: ONE_TWO_FOUR_ALL, run: 'full', carryOver: [] },
    });
    expect(repeated.state.string.steps[2]?.carryOver).toEqual(STRING.steps[2]?.carryOver);
  });

  it('takes the following carry-overs the facilitator sends instead', () => {
    const host = onSummary();
    const following = [
      { fromArtifact: 'next-step', toArtifact: 'solo-notes', scope: 'own' },
    ] as const;
    must(host, 'host', {
      type: 'changeNext',
      entry: { structureId: WHAT_SO_WHAT_NOW_WHAT, run: 'full', carryOver: [] },
      structure: plan(WHAT_SO_WHAT_NOW_WHAT),
      following,
    });
    expect(host.state.string.steps[2]?.carryOver).toEqual(following);
  });

  it('refuses outside a summary, on the closing summary, and from a participant', () => {
    const entry = { structureId: ONE_TWO_FOUR_ALL, run: 'full', carryOver: [] } as const;
    const host = onSummary();
    expect(refusal(host, 'ada', { type: 'changeNext', entry })).toBe('missing-capability');
    must(host, 'host', { type: 'nextStructure' });
    expect(refusal(host, 'host', { type: 'changeNext', entry })).toBe('invalid');
    // Run on to the closing summary: nothing comes after it to change.
    must(host, 'host', { type: 'finishStructure' });
    must(host, 'host', { type: 'nextStructure' });
    must(host, 'host', { type: 'finishStructure' });
    expect(host.state.summary?.last).toBe(true);
    expect(refusal(host, 'host', { type: 'changeNext', entry })).toBe('invalid');
  });

  it('refuses a structure it has no plan for, and carry-overs naming undeclared artifacts', () => {
    const host = onSummary();
    const before = host.state.string;
    expect(
      refusal(host, 'host', {
        type: 'changeNext',
        entry: { structureId: WHAT_SO_WHAT_NOW_WHAT, run: 'full', carryOver: [] },
      }),
    ).toBe('unknown-structure');
    expect(
      refusal(host, 'host', {
        type: 'changeNext',
        entry: {
          structureId: FIFTEEN_PERCENT_SOLUTIONS,
          run: 'full',
          carryOver: [{ fromArtifact: 'nothing', toArtifact: 'solo-notes', scope: 'own' }],
        },
      }),
    ).toBe('invalid');
    expect(
      refusal(host, 'host', {
        type: 'changeNext',
        entry: { structureId: WHAT_SO_WHAT_NOW_WHAT, run: 'full', carryOver: [] },
        structure: plan(FIFTEEN_PERCENT_SOLUTIONS),
      }),
    ).toBe('invalid');
    expect(host.state.string).toEqual(before);
  });
});
