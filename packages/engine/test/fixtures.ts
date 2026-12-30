/**
 * Test fixtures shared by the engine's unit tests.
 *
 * The engine has no structure library of its own (that is the point of Phase 3: a fifth
 * structure needs no engine change), so the tests build the plans it runs from the real
 * definitions in `@libcon/structures`, through the same summariser the app uses
 * (`summarizeStructure`). A plan therefore carries exactly what production carries.
 *
 * `testStructure` adds a small structure with unusual steps (a non-skippable timer, a
 * group-scoped artifact, several rounds) for rules the shipped structures do not exercise.
 */
import {
  STRUCTURES as SHIPPED_STRUCTURES,
  structureDefinitionSchema,
  summarizeStructure,
  type StructureDefinition,
  type StructureInput,
} from '@libcon/structures';
import type {
  Command,
  LsStringPlan,
  SequencedEvent,
  SessionState,
  StepPlan,
  StructurePlan,
} from '../src/index.js';

/** Anything that holds a session state and can run a command (SessionHost, FlowHost, a runner). */
export interface FrameTestHost {
  readonly state: SessionState;
  run(
    from: string,
    command: Command,
  ): {
    readonly accepted: boolean;
    readonly reason?: string;
    readonly detail?: string;
    readonly events?: readonly SequencedEvent[];
  };
}

/**
 * Have every eligible human in the room agree to the open frame, so entry 0 starts. Tests
 * that are not about the frame step call this right after `start`; tests about the frame
 * answer it themselves.
 */
export function agreeFrame(host: FrameTestHost, log?: SequencedEvent[]): void {
  for (let guard = 0; guard < 200; guard += 1) {
    const state = host.state;
    if (state.frame?.status !== 'open') return;
    const eligible = state.roster.filter(
      (member) =>
        (state.assembly === 'agents' ? member.agent : !member.agent) &&
        !(member.kind === 'guest' && member.guest !== undefined) &&
        !state.banned.includes(member.peer) &&
        member.capabilities.includes('contribute'),
    );
    const next = eligible.find((member) => {
      const answer = state.frame?.answers.find((candidate) => candidate.peer === member.peer);
      return answer?.option !== 'agree';
    });
    if (next === undefined) return;
    const result = host.run(next.peer, { type: 'answerFrame', option: 'agree' });
    if (!result.accepted) {
      throw new Error(`answerFrame ${next.peer}: ${result.reason} ${result.detail}`);
    }
    if (result.events !== undefined) log?.push(...result.events);
  }
}

/** A definition, as the engine reads it. */
export function planOf(structure: StructureDefinition): StructurePlan {
  const summary = summarizeStructure(structure);
  // The summariser keeps what the engine needs and drops the rest; the engine's plan type
  // also allows the optional summary screen, which a session never needs to run a step.
  return summary;
}

/** Every shipped definition, as plans. */
export const STRUCTURES: readonly StructurePlan[] = Object.freeze(
  SHIPPED_STRUCTURES.map((structure) => planOf(structure)),
);

/** Look a plan up by id. */
export function lookup(id: string): StructurePlan | undefined {
  return STRUCTURES.find((structure) => structure.id === id);
}

/** A plan plus the shipped set, so a string can name the fixture too. */
export function lookupWith(
  extra: readonly StructurePlan[],
): (id: string) => StructurePlan | undefined {
  return (id) => [...extra, ...STRUCTURES].find((structure) => structure.id === id);
}

/** The ids of the four v1 structures and the follow-up. */
export const ONE_TWO_FOUR_ALL = '1-2-4-all';
export const IMPROMPTU_NETWORKING = 'impromptu-networking';
export const WHAT_SO_WHAT_NOW_WHAT = 'what-so-what-now-what';
export const FIFTEEN_PERCENT_SOLUTIONS = 'fifteen-percent-solutions';
export const NEXT_STEP = 'next-step';

/** The id of the small fixture structure below. */
export const FIXTURE = 'engine-fixture';

/** A one-step structure, for tests that need a step with a particular declaration. */
export function oneStep(options: {
  readonly id?: string;
  readonly expands?: StructureInput['expands'];
  readonly steps: readonly StepInputLike[];
}): StructurePlan {
  const definition = structureDefinitionSchema.parse({
    id: options.id ?? 'one-step',
    title: 'One step',
    summary: 'A structure with the steps a test gives it.',
    attribution: { authors: 'Tests', url: 'https://example.test/one-step' },
    invitation: 'What should the engine check?',
    ...(options.expands !== undefined ? { expands: options.expands } : {}),
    steps: [...options.steps],
  } satisfies StructureInput);
  return planOf(definition);
}

/** The input shape of one step, re-exported so a test can build a definition inline. */
export type StepInputLike = StructureInput['steps'][number];

/** The fixture structure: a non-skippable solo step, a pair step that writes for the group,
 * a three-round rotation, and an all-hands harvest. */
export const engineFixture: StructurePlan = planOf(
  structureDefinitionSchema.parse({
    id: FIXTURE,
    title: 'Engine fixture',
    summary: 'A structure shaped only to exercise engine rules.',
    attribution: { authors: 'Tests', url: 'https://example.test/engine-fixture' },
    invitation: 'What should the engine check?',
    summaryScreen: {
      title: 'Between fixture steps',
      prompt: 'Fixture summary for {structure} → {next}',
    },
    steps: [
      {
        id: 'solo',
        title: 'Solo',
        prompt: 'Write one line.',
        grouping: { kind: 'solo' },
        durationMs: 60_000,
        timer: { pausable: true, extendable: true, skippable: false },
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'My notes',
            scope: 'participant',
            carry: 'own',
          },
          {
            id: 'dots',
            kind: { kind: 'votes', allocation: 3 },
            label: 'Dots',
            scope: 'participant',
            carry: 'none',
          },
        ],
        visibility: 'agents-excluded',
      },
      {
        id: 'paired',
        title: 'Pairs',
        prompt: 'Share your line.',
        grouping: { kind: 'pairs' },
        durationMs: 120_000,
        artifacts: [
          {
            id: 'group-line',
            kind: { kind: 'notes' },
            label: 'Our line',
            scope: 'group',
            carry: 'group',
          },
        ],
        visibility: 'group',
      },
      {
        id: 'rotation',
        title: 'Rotating pairs',
        prompt: 'Meet somebody new each round.',
        grouping: { kind: 'rotatePairs' },
        durationMs: 30_000,
        rounds: 3,
        artifacts: [],
        visibility: 'group',
      },
      {
        id: 'harvest',
        title: 'All',
        prompt: 'Say one line each.',
        grouping: { kind: 'all' },
        durationMs: 30_000,
        artifacts: [
          {
            id: 'notes',
            kind: { kind: 'notes' },
            label: 'My notes',
            scope: 'participant',
            carry: 'own',
          },
        ],
        visibility: 'all',
      },
    ],
  } satisfies StructureInput),
);

/** The id of the held-submission fixture below. */
export const HELD_FIXTURE = 'held-fixture';

export const POSITION_FIXTURE = 'position-fixture';

export const FACILITATOR_FIXTURE = 'facilitator-fixture';

export const ROUTED_FIXTURE = 'routed-fixture';

/**
 * Ideas, then one routed rating step: each participant's idea is scored by a peer, never its
 * author. The ideas are written first because a routed step deals them and takes no new ones.
 */
export const routedFixture: StructurePlan = oneStep({
  id: ROUTED_FIXTURE,
  steps: [
    {
      id: 'write',
      title: 'Write',
      prompt: 'Write one idea.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Idea',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'rate',
      title: 'Rate',
      prompt: 'Rate the card routed to you.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Idea',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'scores',
          kind: { kind: 'rating', of: 'ideas', scale: 5 },
          label: 'Score',
          scope: 'participant',
          carry: 'none',
          held: true,
        },
      ],
      visibility: 'all',
      routing: { of: 'ideas', round: 1 },
    },
  ],
});

/** One step with a notes artifact only the facilitator may write (a `writer` declaration). */
export const facilitatorFixture: StructurePlan = oneStep({
  id: FACILITATOR_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'The facilitator writes the statement.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Statement',
          scope: 'participant',
          carry: 'none',
          writer: 'facilitator',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step structure with a position artifact: a person's place on one axis. */
export const positionFixture: StructurePlan = oneStep({
  id: POSITION_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Place yourself on the line.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'stance',
          kind: { kind: 'position', axes: ['stance'] },
          label: 'Where I stand',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** A one-step structure with a people-row grid whose own row each person fills. */
export const GRID_FIXTURE = 'grid-fixture';

export const gridFixture: StructurePlan = oneStep({
  id: GRID_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Fill your own row.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'sheet',
          kind: {
            kind: 'grid',
            rows: { kind: 'people' },
            columns: [{ id: 'note', label: 'Note', cell: 'text' }],
            write: 'own-row',
          },
          label: 'Sheet',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/**
 * A one-step structure for the Phase 7 mechanics: a held note (private to its author until a
 * facilitator releases it) and a plain list (whose entries its author may flag).
 */
export const heldFixture: StructurePlan = oneStep({
  id: HELD_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Write one line and one list entry.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'line',
          kind: { kind: 'notes' },
          label: 'Held line',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
        {
          id: 'ideas',
          kind: { kind: 'list' },
          label: 'Our ideas',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** The id of the two-step fixture below: a held note that carries into the next step. */
export const HELD_CARRY_FIXTURE = 'held-carry';

/** Two steps that both declare the held `line`, so a carry has something to preserve. */
export const heldCarryFixture: StructurePlan = oneStep({
  id: HELD_CARRY_FIXTURE,
  steps: [
    {
      id: 'first',
      title: 'First',
      prompt: 'Write one line.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'line',
          kind: { kind: 'notes' },
          label: 'Held line',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
    {
      id: 'second',
      title: 'Second',
      prompt: 'Say one more thing.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'line',
          kind: { kind: 'notes' },
          label: 'Held line',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

/** The id of the two-step fixture below: a held note that the next step does not hold. */
export const HELD_OPEN_CARRY_FIXTURE = 'held-open-carry';

/** A held `line` that carries into a step declaring the same artifact unheld: it is shared there. */
export const heldOpenCarryFixture: StructurePlan = oneStep({
  id: HELD_OPEN_CARRY_FIXTURE,
  steps: [
    {
      id: 'first',
      title: 'First',
      prompt: 'Write one line.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'line',
          kind: { kind: 'notes' },
          label: 'Held line',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
    {
      id: 'second',
      title: 'Second',
      prompt: 'Say one more thing.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'line',
          kind: { kind: 'notes' },
          label: 'Held line',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

export const POSITION_CARRY_FIXTURE = 'position-carry';

/** A solo place on `stance`, then a fold step that reads the same artifact's places. */
export const positionCarryFixture: StructurePlan = oneStep({
  id: POSITION_CARRY_FIXTURE,
  steps: [
    {
      id: 'place',
      title: 'Place',
      prompt: 'Place yourself on the line.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'stance',
          kind: { kind: 'position', axes: ['stance'] },
          label: 'Where I stand',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'fold',
      title: 'Fold',
      prompt: 'Pair the two ends.',
      grouping: { kind: 'fold', from: 'stance', size: 2 },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'stance',
          kind: { kind: 'position', axes: ['stance'] },
          label: 'Where I stand',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

export const POSITION_HELD_FIXTURE = 'position-held';

/** Two steps that both declare a held `stance` position, so a carry has to keep it held. */
export const positionHeldFixture: StructurePlan = oneStep({
  id: POSITION_HELD_FIXTURE,
  steps: [
    {
      id: 'first',
      title: 'First',
      prompt: 'Place yourself on the line.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'stance',
          kind: { kind: 'position', axes: ['stance'] },
          label: 'Held stance',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
    {
      id: 'second',
      title: 'Second',
      prompt: 'Place yourself again.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'stance',
          kind: { kind: 'position', axes: ['stance'] },
          label: 'Held stance',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

export const ATTACH_FIXTURE = 'attach-fixture';

/**
 * A one-step structure for the attachment rules: `ideas` is a plain notes artifact, and
 * `replies` is a notes artifact whose cards hang on a card of `ideas`.
 */
export const attachFixture: StructurePlan = oneStep({
  id: ATTACH_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Write ideas, then replies to them.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'replies',
          kind: { kind: 'notes', attachTo: 'ideas' },
          label: 'Replies',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'next',
      title: 'Next',
      prompt: 'Carry the cards on.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'replies',
          kind: { kind: 'notes', attachTo: 'ideas' },
          label: 'Replies',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/**
 * A two-step structure for the canvas family: step one declares people, links between them and
 * a drawing; step two declares people only, so a link there names an artifact not in the step.
 */
export const CANVAS_FIXTURE = 'canvas-fixture';

export const canvasFixture: StructurePlan = oneStep({
  id: CANVAS_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Write people, link them, draw.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'people',
          kind: { kind: 'notes' },
          label: 'People',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'links',
          kind: { kind: 'links', between: 'people', relations: ['knows', 'advises'] },
          label: 'Links',
          scope: 'participant',
          carry: 'own',
        },
        {
          id: 'sketch',
          kind: { kind: 'drawing' },
          label: 'Sketch',
          scope: 'participant',
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
    {
      id: 'next',
      title: 'Next',
      prompt: 'Write people only.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'people',
          kind: { kind: 'notes' },
          label: 'People',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/**
 * A one-step structure whose notes carry statuses, so `markNote` has a board to mark: each
 * card's author sets its status (`marker: 'author'`).
 */
export const STATUS_FIXTURE = 'status-fixture';

export const statusFixture: StructurePlan = oneStep({
  id: STATUS_FIXTURE,
  steps: [
    {
      id: 'solo',
      title: 'Solo',
      prompt: 'Write, then circle what matters.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'circles',
          kind: { kind: 'notes', statuses: ['circled', 'set-aside'], marker: 'author' },
          label: 'Circles',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

export const GROUP_STATUS_FIXTURE = 'group-status-fixture';

/** Pairs whose cards any member of the card's own pair may mark (`marker: 'group'`). */
export const groupStatusFixture: StructurePlan = oneStep({
  id: GROUP_STATUS_FIXTURE,
  steps: [
    {
      id: 'alone',
      title: 'Alone',
      prompt: 'Think alone first.',
      grouping: { kind: 'solo' },
      durationMs: 60_000,
      artifacts: [],
      visibility: 'all',
    },
    {
      id: 'pairs',
      title: 'Pairs',
      prompt: 'Write, then agree on what matters with your pair.',
      grouping: { kind: 'groupsOf', min: 2, max: 2 },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'agreed',
          kind: { kind: 'notes', statuses: ['agreed'], marker: 'group' },
          label: 'Agreed',
          scope: 'participant',
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** One step declaring a note board with a consent choice and a participant placement of it. */
export const BALLOT_FIXTURE = 'ballot-fixture';

export const ballotFixture: StructurePlan = oneStep({
  id: BALLOT_FIXTURE,
  steps: [
    {
      id: 'vote',
      title: 'Vote',
      prompt: 'Write, choose and place.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          label: 'Ideas',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'pick',
          kind: {
            kind: 'choice',
            of: 'notes',
            options: [
              { id: 'agree', label: 'Agree' },
              { id: 'not-yet', label: 'Not yet' },
              { id: 'object', label: 'Object' },
            ],
            consent: true,
          },
          label: 'Consent',
          scope: 'participant',
          carry: 'none',
        },
        {
          id: 'places',
          kind: { kind: 'placement', of: 'notes', axes: ['x'] },
          label: 'Place',
          scope: 'participant',
          carry: 'none',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** The id of the chosen-spotlight fixture below. */
export const CHOSEN_FIXTURE = 'chosen-fixture';

/**
 * A two-step structure for Wise Crowds' spotlight: a step that chooses every round's client
 * (`round` 0), then a round step (`round` 1) whose satellites are grouped without the spotlight.
 */
export const chosenFixture: StructurePlan = oneStep({
  id: CHOSEN_FIXTURE,
  steps: [
    {
      id: 'select',
      title: 'Select',
      prompt: 'Choose the spotlight.',
      grouping: { kind: 'groupsOf', min: 2, max: 3 },
      durationMs: 60_000,
      roles: { round: 0, pick: 'chosen' },
      visibility: 'all',
    },
    {
      id: 'round-one',
      title: 'Round one',
      prompt: 'Work with the spotlight.',
      grouping: { kind: 'groupsOf', min: 2, max: 3, without: 'spotlight' },
      durationMs: 60_000,
      roles: { round: 1, pick: 'chosen' },
      visibility: 'all',
    },
  ],
});

/** The id of the zoned notes fixture below. */
export const ZONED_FIXTURE = 'zoned-fixture';

/** One notes step whose artifact declares zones, for `moveNote`'s stored zone (ADR 0040 §7). */
export const zonedFixture: StructurePlan = oneStep({
  id: ZONED_FIXTURE,
  steps: [
    {
      id: 'place',
      title: 'Place',
      prompt: 'Write a card and put it in a zone.',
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
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'all',
    },
  ],
});

/** The id of the grouped-zoned fixture below. */
export const GROUPED_ZONES_FIXTURE = 'grouped-zones-fixture';

/** A grouped, group-visible step with a capacity-1 zone (ADR 0044). */
export const groupedZonesFixture: StructurePlan = oneStep({
  id: GROUPED_ZONES_FIXTURE,
  steps: [
    {
      id: 'groups',
      title: 'Groups',
      prompt: 'Write a card and put it in the zone.',
      grouping: { kind: 'groupsOf', min: 3, max: 3 },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: {
            kind: 'notes',
            zones: [{ id: 'now', label: 'Now', capacity: 1 }],
          },
          label: 'Notes',
          scope: 'participant',
          carry: 'own',
        },
      ],
      visibility: 'group',
    },
  ],
});

/** The id of the held-zoned fixture below. */
export const HELD_ZONES_FIXTURE = 'held-zones-fixture';

/** A held notes board with a capacity-1 zone, for held cards on the mover's board (ADR 0044). */
export const heldZonesFixture: StructurePlan = oneStep({
  id: HELD_ZONES_FIXTURE,
  steps: [
    {
      id: 'held',
      title: 'Held',
      prompt: 'Write a held card and put it in the zone.',
      grouping: { kind: 'all' },
      durationMs: 60_000,
      artifacts: [
        {
          id: 'notes',
          kind: {
            kind: 'notes',
            zones: [{ id: 'now', label: 'Now', capacity: 1 }],
          },
          label: 'Held notes',
          scope: 'participant',
          carry: 'own',
          held: true,
        },
      ],
      visibility: 'all',
    },
  ],
});

/** Every step the engine can run in a test: the shipped plans plus the fixture. */
export const ALL_STRUCTURES: readonly StructurePlan[] = Object.freeze([
  engineFixture,
  chosenFixture,
  zonedFixture,
  groupedZonesFixture,
  heldZonesFixture,
  heldFixture,
  positionFixture,
  gridFixture,
  facilitatorFixture,
  positionCarryFixture,
  positionHeldFixture,
  heldCarryFixture,
  heldOpenCarryFixture,
  attachFixture,
  canvasFixture,
  statusFixture,
  groupStatusFixture,
  routedFixture,
  ballotFixture,
  ...STRUCTURES,
]);

/** Look any test structure up by id (the fixture included). */
export function lookupAll(id: string): StructurePlan | undefined {
  return ALL_STRUCTURES.find((structure) => structure.id === id);
}

/** A `start` command that runs exactly one test structure, as a one-entry LS string. The engine
 * holds no structure library — a session learns its structures from the `start` command's
 * `string` — so this is how a test starts a structure, exactly as the app does.
 */
export function startOf(id: string): {
  readonly type: 'start';
  readonly structureId: string;
  readonly string: LsStringPlan;
} {
  return { ...stringOf([id]), structureId: id };
}

/** A `start` command running the same structure twice, so a summary sits between two entries. */
export function startTwoOf(id: string): {
  readonly type: 'start';
  readonly string: LsStringPlan;
} {
  return stringOf([id, id]);
}

/** A `start` command carrying a one-entry-per-id string (the app's path to the engine). */
function stringOf(ids: readonly string[]): {
  readonly type: 'start';
  readonly string: LsStringPlan;
} {
  const structures = ids.map((id) => {
    const structure = lookupAll(id);
    if (!structure) throw new Error(`no test structure ${id}`);
    return structure;
  });
  const first = structures[0] as StructurePlan;
  return {
    type: 'start',
    string: {
      id: ids.join('+'),
      title: structures.map((structure) => structure.title).join(' → '),
      summary: 'A test string.',
      invitation: first.invitation,
      steps: ids.map((id) => ({ structureId: id, run: 'full' as const, carryOver: [] })),
      structures,
    },
  };
}

/**
 * A `start` command carrying the plans of the given structures as a one-entry-per-structure
 * string — the engine's only way to learn a structure, since it holds no library.
 */
export function startWith(ids: readonly string[]): {
  readonly type: 'start';
  readonly string: LsStringPlan;
} {
  const structures = ids.map((id) => {
    const structure = lookupAll(id);
    if (!structure) throw new Error(`no test structure ${id}`);
    return structure;
  });
  const first = structures[0] as StructurePlan;
  return {
    type: 'start',
    string: {
      id: `test:${ids.join('+')}`,
      title: structures.map((structure) => structure.title).join(' → '),
      summary: 'A test string.',
      invitation: first.invitation,
      steps: ids.map((id) => ({ structureId: id, run: 'full' as const, carryOver: [] })),
      structures,
    },
  };
}

/** One step of a plan, by id (throws when a test names a step its structure lacks). */
export function stepOf(structure: StructurePlan, id: string): StepPlan {
  const step = structure.steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`${structure.id} has no step ${id}`);
  return step;
}
