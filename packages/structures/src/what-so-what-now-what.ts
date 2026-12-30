/**
 * What, So What, Now What? as data (ROADMAP Phase 3, "Structure library v1").
 *
 * **Text and license.** The text below describes the pattern for this app; the source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so
 * reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 * Attribution and the canonical link travel with the definition so a reader can go to the
 * source.
 *
 * The shape: a debrief in three passes. First the facts — what actually happened, with
 * nothing inferred. Then the meaning — so what does that mean for us, seen from more than
 * one perspective. Then the consequence — now what do we do about it. Each pass happens
 * alone, in small groups and with the whole room, and each pass leaves a board of cards
 * behind, so the next pass starts from what the previous one said.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for What, So What, Now What?. */
export const WHAT_SO_WHAT_NOW_WHAT_URL =
  'https://www.liberatingstructures.com/what-so-what-now-what';

/** The structure id used in sessions, strings and exports. */
export const WHAT_SO_WHAT_NOW_WHAT_ID = 'what-so-what-now-what';

/**
 * What, So What, Now What?
 *
 * Three sequential debrief phases, each leaving a board of sticky cards:
 *
 * - **What** (solo → small groups → room): the observations, as plain facts. The shared board
 *   ("What we saw") is built from the cards people wrote alone, and dots put it in order.
 * - **So What** (solo → small groups → room): what the observations mean, written beside the
 *   ranked "What we saw" board, not from memory; dots narrow the room's meanings.
 * - **Now What** (solo → small groups → room): each person writes their next steps with both
 *   boards in view, talks them through in the group, and the room claims who does what.
 *
 * Every board is a `notes` artifact: each card stays its author's (they edit or tear it off),
 * travels by identity from rung to rung, and `votes` on the same step order it. A shared board
 * is the authors' cards seen together, so nobody types a card twice.
 *
 * The small-group step is three or four people (`groupsOf 3..4`) rather than pairs, because
 * a debrief works better when an observation has more than one other view to survive. In a room
 * that small, the engine skips the group step (`skipWhenWhole`): the room step is the same people.
 */
export const whatSoWhatNowWhat: StructureInput = {
  id: WHAT_SO_WHAT_NOW_WHAT_ID,
  title: 'What, So What, Now What?',
  summary:
    'Debrief in three passes: the facts (what), what they mean (so what), and what follows from that (now what). Each pass is worked alone, then in small groups, then with the whole room, and each pass leaves a board the next one builds on.',
  promise:
    'A debrief in three passes turns what happened into what it means and what we will do about it.',
  tips: [
    'Start from a shared experience the group has just had, and name it before asking what was observed.',
    'Keep the first pass to observations only; if a judgement slips in, ask what was seen that supports it.',
    'Let the group’s own words on each board feed the next pass instead of rewriting them.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: WHAT_SO_WHAT_NOW_WHAT_URL,
    note: 'Part of the Liberating Structures repertoire, drawing on the Foursquare/ORID tradition. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Take our last stretch of work: what actually happened, and what do we do about it?',
  serves: ['understand'],
  tends: ['health'],
  produces: ['next-step', 'what-list', 'so-what-list'],
  accepts: ['observations'],
  totalDurationMs: 3 * (90_000 + 180_000 + 120_000),
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which of the What → So What → Now What boards should {next} start from?',
  },
  steps: [
    {
      id: 'what-solo',
      title: 'What — on your own',
      prompt:
        'Only observations: things you saw, heard or did. No interpretations yet, no suggestions. Keep them short and concrete.',
      facilitatorNote:
        'The discipline of this step is the point. Push back gently when an observation arrives as a judgement.',
      say: 'What did you see, hear or do? Write only observations — no interpretations or suggestions yet.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 90_000,
      rounds: 1,
      artifacts: [
        {
          id: 'observations',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'What I observed',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'w3-ladder', artifacts: ['observations'] },
    },
    {
      id: 'what-group',
      title: 'What — in small groups',
      prompt:
        'Read your observations to each other and bring the ones that matter into "What we saw". Then put your dots on the ones you would tell first.',
      facilitatorNote:
        'Ask for one board per group, not an anthology. The dots set the order the group reads it in.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      // The room step repeats this conversation; a room too small to split skips this one.
      skipWhenWhole: true,
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'what-list',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'What we saw',
        },
        {
          id: 'what-dots',
          kind: { kind: 'votes', allocation: 3 },
          scope: 'participant',
          carry: 'none',
          label: 'Dots',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'w3-ladder', artifacts: ['observations', 'what-list'] },
    },
    {
      id: 'what-all',
      title: 'What — with the room',
      prompt:
        'Each group reads its cards. Add anything the room hears that is missing, then dot the facts that matter most, so the shared board is complete and in order before we interpret it.',
      facilitatorNote: 'This is the inventory step: resist the urge to start explaining things.',
      say: 'Each group reads its observations. Add anything missing, then dot the facts that matter most.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'what-list',
          kind: { kind: 'notes' },
          scope: 'participant',
          // The room step opens with the small groups' cards already on the board ("each group
          // reads its list"), so this step carries them rather than starting empty.
          carry: 'group',
          label: 'What we saw',
        },
        {
          id: 'what-dots',
          kind: { kind: 'votes', allocation: 3 },
          scope: 'participant',
          carry: 'none',
          label: 'Dots',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'w3-ladder', artifacts: ['observations', 'what-list'] },
    },
    {
      id: 'so-what-solo',
      title: 'So What — on your own',
      prompt:
        'What do these observations mean for us? Pick two or three and say what difference they make — to the work, to the people, to what we do next.',
      facilitatorNote: 'Meaning, not fix. "So what" answers may well disagree with each other.',
      say: 'What do these observations mean for us? Pick a few and say what difference they make.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 90_000,
      rounds: 1,
      artifacts: [
        {
          id: 'meaning-notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'What it means to me',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'w3-ladder', artifacts: ['what-list', 'meaning-notes'] },
    },
    {
      id: 'so-what-group',
      title: 'So What — in small groups',
      prompt:
        'Bring your meanings into the group and listen for the ones that clash or surprise. Put the meanings you want the room to hear on "So what it means", and dot the ones that matter most.',
      assemblyPrompt:
        'Read the other meanings on the board. Write a card on any that clash with yours or surprise you. Put the meanings you want the room to read on "So what it means", and dot the ones that matter most.',
      facilitatorNote: 'Ask for the meaning that is hardest to say, not just the agreed one.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      // The room step repeats this conversation; a room too small to split skips this one.
      skipWhenWhole: true,
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'so-what-list',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'So what it means',
        },
        {
          id: 'so-what-dots',
          kind: { kind: 'votes', allocation: 3 },
          scope: 'participant',
          carry: 'none',
          label: 'Dots',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['what-list', 'meaning-notes', 'so-what-list'],
      },
    },
    {
      id: 'so-what-all',
      title: 'So What — with the room',
      prompt:
        'Each group offers its meanings. The room narrows them down with dots: what are the one or two meanings we all need to take into the next pass?',
      facilitatorNote: 'A few minutes of dot voting here shortens the "now what" considerably.',
      say: 'Each group offers its meanings. Dot the one or two meanings the room must carry into the next pass.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'so-what-list',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'So what it means',
        },
        {
          id: 'so-what-dots',
          kind: { kind: 'votes', allocation: 3 },
          scope: 'participant',
          carry: 'none',
          label: 'Dots',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['what-list', 'meaning-notes', 'so-what-list'],
      },
    },
    {
      id: 'now-what-solo',
      title: 'Now What — on your own',
      prompt:
        'Given what we saw and what it means, what will you personally do? One card per next step, each small enough to start this week.',
      facilitatorNote: 'Ask for personal commitments, not a group plan.',
      say: 'Given what we saw and what it means, what will you personally do? Write one next step per card, small enough to start this week.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 90_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'all',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['what-list', 'so-what-list', 'meaning-notes', 'next-step'],
      },
    },
    {
      id: 'now-what-group',
      title: 'Now What — in small groups',
      prompt:
        'Say your next steps out loud. Then help each other: what would make them easier, and who else could help? Sharpen your own cards as you go.',
      assemblyPrompt:
        'Read each other’s next-step cards. Under each one, write what would make it easier and who else could help. Sharpen your own card as you go.',
      facilitatorNote: 'This is consultation, not vetting: the person keeps their own commitment.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      // The room step repeats this conversation; a room too small to split skips this one.
      skipWhenWhole: true,
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['what-list', 'so-what-list', 'meaning-notes', 'next-step'],
      },
    },
    {
      id: 'now-what-all',
      title: 'Now What — with the room',
      prompt:
        'The room hears the next steps. Claim the ones you will take on or help with, so everyone can see who is doing what and where help is still needed.',
      facilitatorNote:
        'Read the cards aloud. A card nobody has claimed is a question for the room, not a failure. Nobody is asked to approve them.',
      say: 'Hear the next steps, then claim the ones you will take on or help with. Nobody is here to approve them.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'Next steps',
        },
        {
          // A claim is a dot: one per person per card, taken back the same way. It is a
          // sign-up, not a ballot, so its dots are visible immediately (ADR 0035 §3).
          id: 'claims',
          kind: { kind: 'votes', allocation: 20, maxPerEntry: 1 },
          scope: 'participant',
          carry: 'none',
          label: 'Claims',
          held: false,
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['what-list', 'so-what-list', 'next-step'],
      },
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const whatSoWhatNowWhatDefinition = structureDefinitionSchema.parse(whatSoWhatNowWhat);
