/**
 * 15% Solutions, as data (ROADMAP Phase 3, "Structure library v1").
 *
 * **Text and license.** The text below describes the pattern for this app; the source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so
 * reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 * Attribution and the canonical link travel with the definition so a reader can go to the
 * source.
 *
 * The shape: work out what you can do yourself, without asking for permission, money or
 * anybody else's time — the smallest real move in the direction you want. Then bring that to
 * a small group and ask for their help making it better, not for their approval. It ends with
 * one commitment per person, which is why it so often closes a string.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for 15% Solutions. */
export const FIFTEEN_PERCENT_SOLUTIONS_URL =
  'https://www.liberatingstructures.com/15-percent-solutions';

/** The structure id used in sessions, strings and exports. */
export const FIFTEEN_PERCENT_SOLUTIONS_ID = 'fifteen-percent-solutions';

/**
 * 15% Solutions.
 *
 * Steps: solo — name the part you control and the first move — then small groups where each
 * person presents their move and hears what others noticed, then the whole room to share what
 * people committed to. The moves are sticky cards (`solo-notes`, a notes board the author
 * edits and tears off), private to their author while they are written alone (`group`
 * visibility on a solo step). Each card carries two of its author's marks: "no permission
 * needed" (the `control` flag, the 15% test) and "bring to my group" (the `shared` status).
 * Only shared cards travel into the group step (`carryStatus`), so a card its author kept back
 * never reaches the group or the room. The commitment is written on its own (`my-next-step`)
 * and the artifact declares that it is based on `solo-notes`, so the UI can show an idea beside
 * its promise.
 */
export const fifteenPercentSolutions: StructureInput = {
  id: FIFTEEN_PERCENT_SOLUTIONS_ID,
  title: '15% Solutions',
  summary:
    'Find the part of a problem you can act on yourself, then get help making that first move better. Small, permitted actions add up; the structure turns a big concern into one commitment per person.',
  promise:
    'Turn a big concern into one small move you can make yourself, then get help making it better.',
  tips: [
    'Push past wishes for others to act: ask what the person can do from where they stand, without permission or budget.',
    'Keep the consultation to questions that help the author sharpen their own move; advice usually slows them down.',
    'End with one dated commitment per person so the conversation leaves the room as action.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: FIFTEEN_PERCENT_SOLUTIONS_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What is something you care about that you could move forward this month?',
  serves: ['commit'],
  produces: ['my-next-step', 'solo-notes'],
  accepts: ['ideas', 'topics', 'options', 'whys', 'next-step', 'solo-notes'],
  totalDurationMs: 180_000 + 240_000 + 120_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which next steps should {next} hear about first?',
  },
  steps: [
    {
      id: 'solo',
      title: 'What can you do on your own?',
      prompt:
        'Write down what you control here: the time you have, the habits you can change, the decisions you can make without asking. Then name the smallest move you could actually make this week. Only the cards you bring reach your group in the next step; the rest stay private to you.',
      facilitatorNote:
        'The 15% is what is in your own reach. If somebody lists things others must do, ask which of those they can influence from where they stand.',
      say: 'What do you control here, and what is the smallest move you could make this week? Bring the cards you are willing to share to your group.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'solo-notes',
          // Cards with two marks: the `control` flag and the `shared` status ("bring to my group").
          kind: { kind: 'notes', statuses: ['shared'], marker: 'author' },
          scope: 'participant',
          carry: 'own',
          label: 'My 15%',
        },
      ],
      // Each person writes alone, so `group` keeps the cards to their author.
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'fifteen-card', artifacts: ['solo-notes'] },
    },
    {
      id: 'consultation',
      title: 'Ask your group for help',
      prompt:
        'One at a time: read the moves you brought to the group, then ask "what would make this easier?" Take what is useful and leave the rest; sharpen your own cards as you go.',
      facilitatorNote:
        'Consultation, not critique: the person who acts keeps the decision. Keep the round moving.',
      say: 'One at a time: read the moves you brought, then ask, "What would make this easier?" Take what is useful and leave the rest.',
      grouping: { kind: 'groupsOf', min: 3, max: 4 },
      durationMs: 240_000,
      rounds: 1,
      artifacts: [
        {
          id: 'solo-notes',
          kind: { kind: 'notes', statuses: ['shared'], marker: 'author' },
          scope: 'participant',
          carry: 'own',
          // Only the cards their authors brought; the rest stay private.
          carryStatus: ['shared'],
          label: 'My 15%',
        },
        {
          // Help is offered on a card brought to the group; the group and facilitators see it.
          id: 'help',
          kind: { kind: 'notes', attachTo: 'solo-notes' },
          scope: 'participant',
          carry: 'none',
          label: 'Help',
        },
      ],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'fifteen-card', artifacts: ['solo-notes', 'help'] },
    },
    {
      id: 'share',
      title: 'Share what you committed to',
      prompt:
        'Write your next step on your card, in one line. Then look around the room for two things: who is working on something similar, and what help they might need.',
      facilitatorNote:
        'The social contract is on display here: everyone says what they will attempt, and help gets offered.',
      say: 'Write your next step in one line. Then look around the room for who is working on something similar and what help they need.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [
        {
          id: 'my-next-step',
          kind: { kind: 'commitment', basedOn: 'solo-notes', maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'fifteen-card', artifacts: ['solo-notes'] },
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const fifteenPercentSolutionsDefinition =
  structureDefinitionSchema.parse(fifteenPercentSolutions);
