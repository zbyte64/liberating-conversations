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
 * alone, in small groups and with the whole room, and each pass leaves a collected list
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
 * Three sequential debrief phases, each with a collected list:
 *
 * - **What** (solo → small groups → room): the observations, as plain facts.
 * - **So What** (solo → small groups → room): what the observations mean, built on the
 *   what-list (the list artifact carries `group`), not on memory.
 * - **Now What** (solo → small groups → room): the responses, each person first asked for
 *   their own next step, which is the commitment the string may carry onward.
 *
 * The small-group step is three or four people (`groupsOf 3..4`) rather than pairs, because
 * a debrief works better when an observation has more than one other view to survive.
 */
export const whatSoWhatNowWhat: StructureInput = {
  id: WHAT_SO_WHAT_NOW_WHAT_ID,
  title: 'What, So What, Now What?',
  summary:
    'Debrief in three passes: the facts (what), what they mean (so what), and what follows from that (now what). Each pass is worked alone, then in small groups, then with the whole room, and each pass leaves a list the next one builds on.',
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: WHAT_SO_WHAT_NOW_WHAT_URL,
    note: 'Part of the Liberating Structures repertoire, drawing on the Foursquare/ORID tradition. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Take our last stretch of work: what actually happened, and what do we do about it?',
  totalDurationMs: 3 * (90_000 + 180_000 + 120_000),
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which of the What → So What → Now What lists should {next} start from?',
  },
  steps: [
    {
      id: 'what-solo',
      title: 'What — on your own',
      prompt:
        'Only observations: things you saw, heard or did. No interpretations yet, no suggestions. Keep them short and concrete.',
      facilitatorNote:
        'The discipline of this step is the point. Push back gently when an observation arrives as a judgement.',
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
        'Read your observations to each other, then agree on one list for the group: the observations that matter most, in the order you would tell them.',
      facilitatorNote:
        'Ask for one list per group, not an anthology. Three to four people per group.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'what-list',
          kind: { kind: 'list' },
          scope: 'group',
          carry: 'group',
          label: 'What we saw',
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
        'Each group reads its list. Add anything the room hears that is missing, so the shared list of facts is complete before we interpret it.',
      facilitatorNote: 'This is the inventory step: resist the urge to start explaining things.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'what-list',
          kind: { kind: 'list' },
          scope: 'group',
          // The room step opens with the small groups' lists already on the wall ("each group
          // reads its list"), so this step carries them rather than starting empty.
          carry: 'group',
          label: 'What we saw',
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
        'Bring your meanings into the group and listen for the ones that clash or surprise. List the meanings you want the room to hear.',
      facilitatorNote: 'Ask for the meaning that is hardest to say, not just the agreed one.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'so-what-list',
          kind: { kind: 'list' },
          scope: 'group',
          carry: 'group',
          label: 'So what it means',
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
        'Each group offers its list. The room narrows it down: what are the one or two meanings we all need to take into the next pass?',
      facilitatorNote: 'A few minutes of dot voting here shortens the "now what" considerably.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'so-what-list',
          kind: { kind: 'list' },
          scope: 'group',
          carry: 'none',
          label: 'So what it means',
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
        'Given what we now understand, what will you personally do? One line, small enough to start this week.',
      facilitatorNote: 'Ask for a personal commitment, not a group plan.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 90_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'commitment', basedOn: 'meaning-notes', maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'all',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['so-what-list', 'meaning-notes', 'next-step'],
      },
    },
    {
      id: 'now-what-group',
      title: 'Now What — in small groups',
      prompt:
        'Say your next step out loud. Then help each other: what would make it easier, and who else could help?',
      facilitatorNote: 'This is consultation, not vetting: the person keeps their own commitment.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'commitment', basedOn: 'meaning-notes', maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['so-what-list', 'meaning-notes', 'next-step'],
      },
    },
    {
      id: 'now-what-all',
      title: 'Now What — with the room',
      prompt:
        'The room hears the next steps — who is doing what, so help can be offered where it is needed.',
      facilitatorNote:
        'Read them aloud, or let people add theirs to the shared view. Nobody is asked to approve them.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'next-step',
          kind: { kind: 'commitment', basedOn: 'meaning-notes', maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'w3-ladder',
        artifacts: ['so-what-list', 'meaning-notes', 'next-step'],
      },
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const whatSoWhatNowWhatDefinition = structureDefinitionSchema.parse(whatSoWhatNowWhat);
