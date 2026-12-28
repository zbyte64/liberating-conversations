import { describe, expect, it } from 'vitest';
import { build } from '@libcon/engine';

import type { FlowTransport, LsStringPlan } from '@libcon/engine';
import { ONE_TWO_FOUR_ALL_ID, parseLsString, type StructureInput } from '@libcon/structures';

import { FlowSession, planForString, planForStructure } from '../src/flow-session.js';
import { agreeFrame } from './frame.js';

/** A mutable deep copy of a plan, for a test that tampers with it on purpose. */
type Draft<T> = T extends readonly (infer U)[]
  ? Draft<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Draft<T[K]> }
    : T;

function host(): FlowSession {
  return new FlowSession({
    role: 'state-host',
    ownPeerId: 'host',
    sessionId: 'plan_check_00000001',
    transport: { send: () => undefined, broadcast: () => undefined } satisfies FlowTransport,
    now: () => 1_000,
  });
}

function customDefinition(): StructureInput {
  return {
    id: 'x-demo',
    title: 'Custom demo',
    summary: 'A small custom structure.',
    attribution: { authors: 'Ada' },
    invitation: 'Where does the card go?',
    boards: [
      {
        id: 'small',
        title: 'Small board',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-zone="left" x="0" y="0" width="50" height="100"/><rect data-zone="right" x="50" y="0" width="50" height="100"/></svg>',
      },
    ],
    steps: [
      {
        id: 'place',
        title: 'Place a card',
        prompt: 'Write a card and place it.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        artifacts: [
          {
            id: 'notes',
            kind: {
              kind: 'notes',
              zones: [
                { id: 'left', label: 'Left' },
                { id: 'right', label: 'Right' },
              ],
            },
            label: 'Cards',
          },
        ],
        visibility: 'all',
        surface: { component: 'template-board', board: 'small' },
      },
    ],
  };
}

function customPlan(): LsStringPlan {
  return planForString(
    parseLsString({
      id: 'custom-check',
      title: 'Custom check',
      summary: 'One custom structure.',
      invitation: 'Where?',
      steps: [{ structureId: 'x-demo' }],
      structures: [customDefinition()],
    }),
  );
}

describe('host validation of structure plans (ADR 0040 §2)', () => {
  it('refuses a tampered library plan before it reaches the engine', () => {
    const session = host();
    const tampered = structuredClone(planForStructure('1-2-4-all')) as Draft<LsStringPlan>;
    const structure = tampered.structures[0];
    if (!structure) throw new Error('the plan has a structure');
    structure.summary = 'A changed summary';
    session.command(build.startString(tampered));
    agreeFrame(session);
    expect(session.view().started).toBe(false);
    expect(session.view().refusal).toBe('invalid');

    const changedStep = structuredClone(planForStructure('1-2-4-all')) as Draft<LsStringPlan>;
    const step = changedStep.structures[0]?.steps[0];
    if (!step) throw new Error('the plan has a step');
    step.prompt = 'A changed prompt';
    session.command(build.startString(changedStep));
    agreeFrame(session);
    expect(session.view().started).toBe(false);
  });

  it('accepts per-use duration, tempo and invitation overrides of a library structure', () => {
    const session = host();
    const plan = planForString(
      parseLsString({
        id: 'override-string',
        title: 'Override string',
        summary: 'A library structure with per-use overrides.',
        invitation: 'What now?',
        steps: [
          {
            structureId: ONE_TWO_FOUR_ALL_ID,
            durationMs: 2000,
            invitation: 'Why now?',
            tempo: { pairs: { kind: 'async', gate: { hand: true } } },
          },
        ],
      }),
    );
    expect(plan.structures[0]?.invitation).toBe('Why now?');
    expect(plan.structures[0]?.steps[0]?.durationMs).toBe(8 * 60_000);
    session.command(build.startString(plan));
    agreeFrame(session);
    expect(session.view().refusal).toBe('');
    expect(session.view().started).toBe(true);
    expect(session.view().structureTitle).toBe('1-2-4-All');
  });

  it('refuses a library plan whose tempo override does not match its string entry', () => {
    const session = host();
    const tampered = structuredClone(
      planForString(
        parseLsString({
          id: 'no-tempo',
          title: 'No tempo',
          summary: 'No overrides.',
          invitation: 'What now?',
          steps: [{ structureId: ONE_TWO_FOUR_ALL_ID }],
        }),
      ),
    ) as Draft<LsStringPlan>;
    const step = tampered.structures[0]?.steps[0];
    if (!step) throw new Error('the plan has a step');
    step.tempo = { kind: 'async', gate: { hand: true, silence: 'abstain' } };
    session.command(build.startString(tampered));
    agreeFrame(session);
    expect(session.view().started).toBe(false);
    expect(session.view().refusal).toBe('invalid');
  });

  it('refuses an invalid inline definition when building a plan', () => {
    const broken = customDefinition();
    const invalid = { ...broken, steps: [] };
    expect(() =>
      planForString({
        id: 'broken-custom',
        title: 'Broken custom',
        summary: 'Invalid inline definition.',
        invitation: 'Question?',
        steps: [{ structureId: 'x-demo', run: 'full', carryOver: [] }],
        structures: [invalid],
      } as never),
    ).toThrow(/invalid structure x-demo/);
  });

  it('accepts a schema-valid custom x- plan', () => {
    const session = host();
    const plan = customPlan();
    session.command(build.startString(plan));
    agreeFrame(session);
    expect(session.view().refusal).toBe('');
    expect(session.view().started).toBe(true);
    expect(session.view().structureId).toBe('x-demo');
    expect(session.view().structureTitle).toBe('Custom demo');
  });

  it('refuses a malformed custom plan and an unknown non-x structure id', () => {
    const session = host();
    const malformed = structuredClone(customPlan());
    const structure = malformed.structures[0];
    if (!structure) throw new Error('the plan has a structure');
    (structure.steps[0] as { durationMs: number }).durationMs = 0;
    session.command(build.startString(malformed));
    agreeFrame(session);
    expect(session.view().started).toBe(false);
    expect(session.view().refusal).toBe('invalid');

    const base = planForStructure('1-2-4-all');
    const baseStructure = base.structures[0];
    if (!baseStructure) throw new Error('the plan has a structure');
    const unknown: LsStringPlan = {
      ...base,
      steps: [{ structureId: 'not-an-x-id', run: 'full', carryOver: [] }],
      structures: [{ ...baseStructure, id: 'not-an-x-id' }],
    };
    session.command(build.startString(unknown));
    agreeFrame(session);
    expect(session.view().started).toBe(false);
  });

  it('checks plans in proposeString and changeNext too', () => {
    const session = host();
    const tampered = structuredClone(
      planForStructure('impromptu-networking'),
    ) as Draft<LsStringPlan>;
    const structure = tampered.structures[0];
    if (!structure) throw new Error('the plan has a structure');
    structure.title = 'Tampered';
    session.command({ type: 'proposeString', string: tampered });
    expect(session.view().refusal).toBe('invalid');
    expect(session.state.proposals).toHaveLength(0);

    const valid = planForStructure('impromptu-networking');
    session.command({ type: 'proposeString', string: valid });
    expect(session.view().refusal).toBe('');
    expect(session.state.proposals).toHaveLength(1);

    session.command(
      build.startString(
        planForString(
          parseLsString({
            id: 'change-next-check',
            title: 'Change next check',
            summary: 'Two library structures.',
            invitation: 'Question?',
            steps: [{ structureId: '1-2-4-all' }, { structureId: 'fifteen-percent-solutions' }],
          }),
        ),
      ),
    );
    agreeFrame(session);
    session.command(build.finishStructure());
    const before = session.state.string.steps[1]?.structureId;
    const badNext = structuredClone(
      planForStructure('impromptu-networking'),
    ) as Draft<LsStringPlan>;
    const nextStructure = badNext.structures[0];
    if (!nextStructure) throw new Error('the next plan has a structure');
    nextStructure.title = 'Tampered next';
    session.command({
      type: 'changeNext',
      entry: { structureId: 'impromptu-networking', run: 'full', carryOver: [] },
      structure: nextStructure,
    });
    expect(session.view().refusal).toBe('invalid');
    expect(session.state.string.steps[1]?.structureId).toBe(before);
  });
});
