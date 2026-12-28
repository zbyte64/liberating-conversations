/**
 * Authoring helpers for structure examples: the shared cast, card-reference tokens, small
 * command factories and the stage builder that inserts the facilitator's advances.
 */
import { encodeMark, type Command, type Mark } from '@libcon/engine';
import type {
  ExampleCommand,
  ExampleCondition,
  ExamplePersona,
  ExampleStep,
  StructureExample,
} from './types.js';

/** The facilitator of every example. */
export const FACILITATOR = 'maya';

/** The six-person base cast: one facilitator and five participants. */
export const BASE_CAST: readonly ExamplePersona[] = Object.freeze([
  { id: 'maya', name: 'Maya Chen', role: 'facilitator' },
  { id: 'devon', name: 'Devon Brooks', role: 'participant' },
  { id: 'priya', name: 'Priya Nair', role: 'participant' },
  { id: 'tomas', name: 'Tomás Alvarez', role: 'participant' },
  { id: 'ines', name: 'Inês Duarte', role: 'participant' },
  { id: 'kwame', name: 'Kwame Osei', role: 'participant' },
]);

/** Extra people the stress variant adds, to reach twelve in the room. */
export const EXTRA_CAST: readonly ExamplePersona[] = Object.freeze([
  { id: 'sasha', name: 'Sasha Lindqvist', role: 'participant' },
  { id: 'noor', name: 'Noor Haddad', role: 'participant' },
  { id: 'eli', name: 'Eli Whitfield', role: 'participant' },
  { id: 'rin', name: 'Rin Takahashi', role: 'participant' },
  { id: 'amara', name: 'Amara Okonkwo', role: 'participant' },
  { id: 'jonas', name: 'Jonas Berg', role: 'participant' },
]);

const FULL_ROOM_FIRST = [
  'Ada',
  'Bao',
  'Carmen',
  'Dmitri',
  'Esi',
  'Farid',
  'Grace',
  'Hiro',
  'Ilse',
  'Jun',
  'Kofi',
  'Lena',
  'Mateo',
  'Nadia',
  'Omar',
  'Paula',
  'Quinn',
  'Rosa',
  'Sven',
  'Talia',
  'Umar',
  'Vera',
  'Wen',
  'Ximena',
  'Yusuf',
  'Zara',
  'Anders',
  'Bea',
] as const;
const FULL_ROOM_LAST = [
  'Moreau',
  'Nguyen',
  'Abara',
  'Kowalski',
  'Santos',
  'Rahimi',
  'Oduya',
  'Fischer',
  'Montgomery-Hale',
  'Ito',
  'Mensah',
  'Petrov',
  'Ruiz',
  'Karimi',
  'Lund',
  'Achterberg',
] as const;

/**
 * More people for the full-room variant, after the base and stress casts: as many as the room
 * holds (`ROOM_CAPACITY`). Names vary in length, as a real roster's do.
 */
export const FULL_ROOM_CAST: readonly ExamplePersona[] = Object.freeze(
  FULL_ROOM_FIRST.map((first, index) => ({
    id: `full-${first.toLowerCase()}`,
    name: `${first} ${FULL_ROOM_LAST[(index * 5) % FULL_ROOM_LAST.length]}`,
    role: 'participant' as const,
  })),
);

export const FACILITATOR_ID = FACILITATOR;
export const PARTICIPANT_IDS = BASE_CAST.filter((persona) => persona.role === 'participant').map(
  (persona) => persona.id,
);
export const ALL_IDS = ['maya', 'devon', 'priya', 'tomas', 'ines', 'kwame'] as const;

// --- card references -----------------------------------------------------------------------

/** The sender's first (or `index`-th) live card on an artifact. */
export const ownCard = (artifact: string, index = 0): string =>
  index === 0 ? `@own:${artifact}` : `@own:${artifact}#${index}`;

/** The sender's newest live card on an artifact (a growing chain's tip). */
export const lastOwnCard = (artifact: string): string => `@last-own:${artifact}`;

/** A persona's first (or `index`-th) live card on an artifact. */
export const cardOf = (artifact: string, persona: string, index = 0): string =>
  index === 0 ? `@card:${artifact}:${persona}` : `@card:${artifact}:${persona}#${index}`;

/** The first (or `index`-th) live card filling a slot of a slotted artifact. */
export const slotCard = (artifact: string, slot: string, index = 0): string =>
  index === 0 ? `@slot:${artifact}:${slot}` : `@slot:${artifact}:${slot}#${index}`;

/** Any live card on an artifact. */
export const anyCard = (artifact: string, index = 0): string =>
  index === 0 ? `@any:${artifact}` : `@any:${artifact}#${index}`;

/** A live card on an artifact owned by a member of the sender's current group. */
export const groupCard = (artifact: string, index = 0): string =>
  index === 0 ? `@group:${artifact}` : `@group:${artifact}#${index}`;

/** The card the running step's routing hands the sender. */
export const routedCard = (artifact: string): string => `@routed:${artifact}`;

/** The station card in the sender's current station group. */
export const stationCard = (artifact: string): string => `@station:${artifact}`;

// --- command factories ---------------------------------------------------------------------

const wrap = (by: string, command: Command, when?: ExampleCondition): ExampleCommand =>
  when === undefined ? { by, command } : { by, command, when };

/** Apply a command only when its condition holds (see {@link ExampleCondition}). */
export const guard = (when: ExampleCondition, entry: ExampleCommand): ExampleCommand => ({
  ...entry,
  when,
});

type NoteExtra = Partial<
  Omit<Extract<Command, { type: 'postNote' }>, 'type' | 'artifactId' | 'text' | 'list'>
>;

/** Post a note card (or a commitment value) as `by`. */
export const note = (
  by: string,
  artifactId: string,
  text: string,
  extra: NoteExtra = {},
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'postNote', artifactId, text, ...extra }, when);

/** Post one note per persona, with the text each person writes. */
export const noteEach = (
  artifactId: string,
  texts: Readonly<Record<(typeof ALL_IDS)[number], string>>,
  extra: NoteExtra = {},
): readonly ExampleCommand[] => ALL_IDS.map((by) => note(by, artifactId, texts[by], extra));

/** Append entries to a `list` artifact. */
export const listNote = (
  by: string,
  artifactId: string,
  list: readonly string[],
  extra: NoteExtra = {},
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'postNote', artifactId, list, ...extra }, when);

/** Cast dot votes for a card. */
export const vote = (
  by: string,
  artifactId: string,
  forId: string,
  forOwner: string,
  noteFor?: string,
  side: 'yes' | 'no' = 'yes',
): ExampleCommand =>
  wrap(by, {
    type: 'vote',
    artifactId,
    forId,
    forOwner,
    ...(noteFor !== undefined ? { noteFor } : {}),
    side,
  });

/** Choose an option for one card of a choice artifact. */
export const choose = (
  by: string,
  artifactId: string,
  noteId: string,
  option: string | null,
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'choose', artifactId, noteId, option }, when);

/** Place one card on a placement artifact's axes. */
export const place = (
  by: string,
  artifactId: string,
  noteId: string,
  values: Readonly<Record<string, number>> | null,
): ExampleCommand => wrap(by, { type: 'placeCard', artifactId, noteId, values });

/** Write a grid cell. `row` may be `'@self'` for the sender's own row. */
export const cell = (
  by: string,
  artifactId: string,
  row: string,
  column: string,
  value: boolean | number | string | null,
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'setCell', artifactId, row, column, value }, when);

/** Place the sender on each of a position artifact's axes. */
export const position = (
  by: string,
  artifactId: string,
  values: Readonly<Record<string, number>>,
): readonly ExampleCommand[] =>
  Object.entries(values).map(([axis, value]) =>
    wrap(by, { type: 'setPosition', artifactId, axis, value }),
  );

/** Score one card on one criterion of a score artifact. */
export const scoreCard = (
  by: string,
  artifactId: string,
  noteId: string,
  criterion: string,
  value: number | string,
): ExampleCommand => wrap(by, { type: 'score', artifactId, noteId, criterion, value } as Command);

/** Answer one question of a survey score artifact. */
export const answerQuestion = (
  by: string,
  artifactId: string,
  question: string,
  value: number | string,
): ExampleCommand => wrap(by, { type: 'score', artifactId, question, value } as Command);

/** Rate the card the running step routes to the sender. */
export const rate = (
  by: string,
  artifactId: string,
  routedFrom: string,
  score: number,
): ExampleCommand => wrap(by, { type: 'rate', artifactId, noteId: routedCard(routedFrom), score });

/** Set or clear one card's status. */
export const mark = (
  by: string,
  artifactId: string,
  noteId: string,
  status: string | null,
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'markNote', artifactId, noteId, status }, when);

/** Draw one mark on a drawing artifact. */
export const draw = (by: string, artifactId: string, markValue: Mark): ExampleCommand =>
  wrap(by, { type: 'draw', artifactId, mark: encodeMark(markValue) });

/** Join two cards of a links artifact. */
export const linkCards = (
  by: string,
  artifactId: string,
  from: string,
  to: string,
  relation: string,
): ExampleCommand => wrap(by, { type: 'link', artifactId, from, to, relation });

/** Take an open seat, when one is free and the sender may sit. */
export const takeSeat = (by: string): ExampleCommand =>
  wrap(by, { type: 'takeSeat' }, 'seat-available');

/** Choose a round's spotlight client and consultants. */
export const spotlight = (
  by: string,
  round: number,
  client: string,
  consultants: readonly string[],
): ExampleCommand => wrap(by, { type: 'spotlight', round, client, consultants: [...consultants] });

/** Join another person's joinable commitment as a helper. */
export const join = (by: string, artifactId: string, owner: string): ExampleCommand =>
  wrap(by, { type: 'joinCommitment', artifactId, owner, join: true });

/** Post a note on a string-level side board. */
export const boardNote = (
  by: string,
  boardId: string,
  text: string,
  when?: ExampleCondition,
): ExampleCommand => wrap(by, { type: 'postBoardNote', boardId, text }, when);

// --- stages --------------------------------------------------------------------------------

export interface ExampleStage {
  readonly stepIndex: number;
  /** 1-based; defaults to 1. */
  readonly round?: number;
  readonly commands: readonly ExampleCommand[];
}

/**
 * Turn authored stages into a `StructureExample`, inserting the facilitator's `advanceStep`
 * at the start of every stage after the first so the example carries its own transitions.
 */
export function buildExample(options: {
  readonly structureId: string;
  readonly stages: readonly ExampleStage[];
  readonly personas?: readonly ExamplePersona[];
}): StructureExample {
  const personas = options.personas ?? BASE_CAST;
  const facilitator = personas.find((persona) => persona.role === 'facilitator');
  if (!facilitator) {
    throw new Error(`${options.structureId}: an example needs one facilitator`);
  }
  const steps: ExampleStep[] = options.stages.map((stage, index) => ({
    stepIndex: stage.stepIndex,
    round: stage.round ?? 1,
    commands:
      index === 0
        ? [...stage.commands]
        : [{ by: facilitator.id, command: { type: 'advanceStep' } }, ...stage.commands],
  }));
  return { structureId: options.structureId, personas, steps };
}

/** The facilitator id of an example. */
export function facilitatorOf(example: Pick<StructureExample, 'personas'>): string {
  const found = example.personas.find((persona) => persona.role === 'facilitator');
  if (!found) throw new Error('no facilitator in the example');
  return found.id;
}

/** Every participant id in the example, in roster order. */
export function participantsOf(example: Pick<StructureExample, 'personas'>): readonly string[] {
  return example.personas.filter((persona) => persona.role === 'participant').map((p) => p.id);
}

/** Every persona id in the example, facilitator first. */
export function everyoneOf(example: Pick<StructureExample, 'personas'>): readonly string[] {
  return example.personas.map((persona) => persona.id);
}
