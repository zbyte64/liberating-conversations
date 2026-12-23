/**
 * The 1-2-4-All structure, as data (ROADMAP Phase 2, "Flow engine and first structure").
 *
 * **Text and license.** The text below describes the pattern for this app; the source text
 * on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository, so
 * reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 * Attribution and the canonical link travel with the definition so a reader can go to the
 * source.
 *
 * The shape: one question, worked on alone, then in pairs, then in foursomes, then harvested
 * by the whole group. Each person's own notes follow them into the larger group, which is
 * what makes the last step a harvest of many voices rather than a report from the loudest.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for 1-2-4-All. */
export const ONE_TWO_FOUR_ALL_URL = 'https://www.liberatingstructures.com/1-2-4-all';

/** The structure id used in sessions, strings and exports. */
export const ONE_TWO_FOUR_ALL_ID = '1-2-4-all';

/**
 * 1-2-4-All.
 *
 * Steps: solo reflection → pairs → foursomes → all-group harvest. The solo step's `notes`
 * artifact carries `own`, so every participant keeps "my notes" through the pairs and
 * foursomes and can bring one idea to the harvest.
 */
export const oneTwoFourAll: StructureInput = {
  id: ONE_TWO_FOUR_ALL_ID,
  title: '1-2-4-All',
  summary:
    'Work one question four ways: alone, in pairs, in foursomes, then with everyone. Each larger group starts from what the smaller ones wrote, so the whole room contributes before anyone decides.',
  promise: 'One question, four levels at once: every voice contributes before the room decides.',
  tips: [
    'Keep the question visible and concrete. If people look puzzled, restate it rather than explaining the exercise.',
    'Protect the quiet minute alone; cutting it short loses the quieter voices the structure is meant to include.',
    'At the harvest, take one idea per foursome and look for the pattern across groups before moving on.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: ONE_TWO_FOUR_ALL_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation:
    'What is one thing we could each do, starting this week, to make our meetings worth the time they take?',
  serves: ['purpose', 'ideas', 'choose'],
  tends: ['collaborate'],
  produces: ['ideas', 'harvest'],
  accepts: ['whys', 'ideas', 'topics', 'options', 'themes', 'insights'],
  totalDurationMs: 240_000 + 300_000 + 300_000 + 300_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'What did the foursomes pick, and how should {next} use it?',
  },
  steps: [
    {
      id: 'solo',
      title: '1 — Think alone',
      prompt:
        'Write down your own first answers to the question. Anything goes: a habit to drop, a change to try, a thing you would say if asked. Nobody sees these notes unless you bring them.',
      facilitatorNote:
        'Protect the silence. Say the question once, then stay quiet; the solo step is what gives quieter people their opening.',
      say: 'Here is our question: … Take two minutes alone and write your own first answers. Nobody will see these unless you bring them.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 240_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My notes',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'merge-ladder' },
    },
    {
      id: 'pairs',
      title: '2 — Pair up',
      prompt:
        'Take turns. Each person reads one or two ideas from their own notes and says what made them pick those. Listen for the idea your partner says differently from you.',
      facilitatorNote:
        'Keep the pairs short and time-boxed; a trio where the count is odd works fine.',
      say: 'Turn to a partner. Take turns sharing one or two ideas from your notes, and listen for what surprises you.',
      grouping: { kind: 'pairs', across: 'adjacent' },
      // A room too small to split into pairs and foursomes goes straight to the harvest.
      skipWhenWhole: true,
      durationMs: 300_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My notes',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'merge-ladder' },
    },
    {
      id: 'foursomes',
      title: '4 — Join another pair',
      prompt:
        'Two pairs become a foursome. Each pair adds the ideas it found most promising, then as a four put your dots on the one or two you would bring to the whole room — the cards with the most dots are your pick.',
      facilitatorNote:
        'Pairs stay together inside the foursome. Ask for one idea per foursome rather than a list; the dots make the pick visible without anyone arguing for their own card.',
      say: 'Join another pair to make a four. Each pair shares its most promising idea, then choose the one or two you would bring to the room.',
      grouping: { kind: 'merge', size: 4, max: 5 },
      skipWhenWhole: true,
      durationMs: 300_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My notes',
        },
        {
          // The foursome's pick is dot voting on the board's cards: each person spends two
          // dots on the ideas they would bring to the room, and the most-dotted card is the
          // pick. No second composer, no drag target — a dot on a card, taken back the same way.
          id: 'pick-dots',
          kind: { kind: 'votes', allocation: 2 },
          scope: 'participant',
          carry: 'none',
          label: 'Our pick',
        },
      ],
      visibility: 'agents-excluded',
      views: ['participant', 'facilitator'],
      surface: { component: 'merge-ladder' },
    },
    {
      id: 'all',
      title: 'All — Harvest together',
      prompt:
        'Each foursome offers its one idea, in a sentence, to the room. Bring what your own notes started with, so the suggestion can be traced back to a person.',
      facilitatorNote:
        'Take one idea per group, write it where everyone can see it, and look for the pattern across groups before asking "what now?".',
      say: 'Each foursome offers one idea to the room. Listen for what repeats across groups, then ask what we do next.',
      grouping: { kind: 'all' },
      durationMs: 300_000,
      rounds: 1,
      artifacts: [
        {
          id: 'notes',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'My notes',
        },
        {
          id: 'harvest',
          kind: { kind: 'notes' },
          scope: 'group',
          carry: 'none',
          label: 'Harvest',
        },
        {
          // Chatterfall's wall: each person holds one idea of their own until the facilitator
          // releases the artifact, and then everybody's land at once. `harvest` above stays the
          // foursome's single pick.
          id: 'ideas',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          held: true,
          label: 'Our idea',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'chatterfall', artifacts: ['ideas'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const oneTwoFourAllDefinition = structureDefinitionSchema.parse(oneTwoFourAll);
