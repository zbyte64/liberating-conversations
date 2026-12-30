/**
 * Shift & Share (Lipmanowicz and McCandless; Phase 8; catalog §Shift & Share).
 *
 * Presenters volunteer at stations; the audience moves between them. Each round, every
 * audience group sits at one station with its presenter for a short talk and feedback, then
 * rotates to the next station.
 *
 * - **Stations** (the room): presenters write their station card: the topic, one line on what
 *   they will show. Everyone else waits.
 * - **Present** (groups, each round): the audience listens at its station; the presenter talks.
 * - **Feedback** (the same groups): the audience leaves feedback notes on the station card;
 *   then the groups rotate. Feedback carries round to round, so presenters keep what they heard.
 * - **Plenary** (the room): the stations and their feedback, and a few ideas that inspired.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Shift & Share. */
export const SHIFT_AND_SHARE_URL = 'https://www.liberatingstructures.com/shift-and-share';

/** The structure id used in sessions, strings and exports. */
export const SHIFT_AND_SHARE_ID = 'shift-and-share';

/**
 * Seven rounds at most: the walk runs one round per station (a round past the last station is
 * skipped by the engine), so the stations, not this number, set how long the walk is.
 */
const ROUNDS = 7;

const STATION_CARD = {
  id: 'stations',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'Station',
} as const;

/**
 * The setup step's station card: only volunteers write one. `carry: 'none'` keeps a string's
 * carry-over (a previous structure's cards, such as 25/10's wildcards) from seeding stations
 * nobody chose. The rounds still seat the cards written here: they read the record, not the carry.
 */
const SETUP_STATION_CARD = { ...STATION_CARD, carry: 'none' } as const;

const FEEDBACK_CARD = {
  id: 'feedback',
  kind: { kind: 'notes', attachTo: 'stations' },
  scope: 'participant',
  carry: 'own',
  label: 'Feedback',
} as const;

type StepInput = StructureInput['steps'][number];

/** The present and feedback steps of round `round`: each group at the station it is seated at. */
function roundSteps(round: number): StepInput[] {
  const grouping = { kind: 'stations', from: 'stations', round } as const;
  return [
    {
      id: `r${round}-present`,
      title: `Round ${round} — present at your station`,
      prompt:
        'Each group sits at one station. The presenter talks for five to seven minutes; the audience listens and asks nothing yet.',
      assemblyPrompt:
        'Each group reads one station card. The presenter writes what they will show, five to seven minutes’ worth, on the station card. The audience reads it and holds questions until feedback.',
      facilitatorNote:
        'Keep the time. Presenters, you are speaking to the group at your station, not to the room.',
      say: 'Each group sits at one station. Presenter, talk for five to seven minutes; audience, listen and hold your questions.',
      grouping,
      durationMs: 360_000,
      artifacts: [STATION_CARD, FEEDBACK_CARD],
      visibility: 'group',
      surface: { component: 'station-map', artifacts: ['stations', 'feedback'] },
    },
    {
      id: `r${round}-feedback`,
      title: `Round ${round} — questions and feedback, then rotate`,
      prompt:
        'Ask questions, then leave one or two feedback notes on the station card. Then the groups rotate to the next station.',
      facilitatorNote:
        'Feedback is specific and kind: what landed, what to try next. Announce each rotation and rotate on time, even mid-sentence.',
      say: 'Ask questions, then leave one or two feedback notes on the station card. When the signal comes, rotate to the next station.',
      grouping,
      durationMs: 240_000,
      artifacts: [STATION_CARD, FEEDBACK_CARD],
      visibility: 'group',
      surface: { component: 'station-map', artifacts: ['stations', 'feedback'] },
    },
  ];
}

/**
 * Shift & Share.
 *
 * - **Stations**: presenters write their station card; the room waits.
 * - **Present and feedback**, one round per station: each audience group sits at a station with its
 *   presenter, listens, then leaves feedback on the station card, and the groups rotate.
 * - **Plenary**: every station with its feedback, and what inspired the room.
 */
export const shiftAndShare: StructureInput = {
  id: SHIFT_AND_SHARE_ID,
  title: 'Shift & Share',
  summary:
    'Presenters each take a station. The audience divides into groups, one per station, and moves on each round: a short talk, then feedback on the station card. The room closes with what inspired it.',
  promise:
    'Presenters share at stations while small groups rotate, leave feedback, and take inspiration home.',
  tips: [
    'Choose a small number of presenters with something concrete to show, and make sure there are listeners for every station.',
    'Keep the talk to five or seven minutes and leave most of the round for questions and feedback.',
    'Give feedback as what landed and what to try next; it is more useful than praise or a verdict.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: SHIFT_AND_SHARE_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Which station will you visit first, and what will you leave there?',
  serves: ['test'],
  tends: ['recognition', 'communicate'],
  produces: ['inspired', 'feedback'],
  totalDurationMs: 180_000 + ROUNDS * (360_000 + 240_000) + 120_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which feedback from {next} do you want to carry forward?',
  },
  steps: [
    {
      id: 'stations',
      title: 'Stations — who is presenting, and on what?',
      prompt:
        'Presenters: write your station card, the topic and one line on what you will show. Only presenters write a card; everyone else waits for the stations to open.',
      facilitatorNote:
        'Ask for volunteers: presenters are the people who want a station, not everyone. Three to seven presenters is a good number, and the rest of the room must be listeners: with everyone presenting, no group has anyone to visit a station. Ask presenters to keep to five to seven minutes each. The walk runs one round per station.',
      say: 'Presenters, write your station card: the topic and one line on what you will show. Everyone else, wait for the stations to open.',
      grouping: { kind: 'all' },
      durationMs: 180_000,
      artifacts: [SETUP_STATION_CARD],
      visibility: 'all',
      surface: { component: 'station-map', artifacts: ['stations'] },
    },
    ...Array.from({ length: ROUNDS }, (_, index) => roundSteps(index + 1)).flat(),
    {
      id: 'plenary',
      title: 'Plenary — what inspired you?',
      prompt:
        'Look at every station and its feedback. Then share, in a sentence, an idea from any station that inspired you.',
      facilitatorNote:
        'A few voices are enough. Ask the presenters what the feedback changed for them.',
      say: 'Look at every station and its feedback. Share one idea from any station that inspired you.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      artifacts: [
        STATION_CARD,
        FEEDBACK_CARD,
        {
          id: 'inspired',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          label: 'Inspired',
        },
      ],
      visibility: 'all',
      surface: { component: 'station-map', artifacts: ['stations', 'feedback', 'inspired'] },
    },
  ],
};

export const shiftAndShareDefinition = structureDefinitionSchema.parse(shiftAndShare);
