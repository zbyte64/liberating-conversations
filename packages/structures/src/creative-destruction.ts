/**
 * Creative Destruction (TRIZ) as data (Phase 8; catalog §Creative Destruction).
 *
 * The shape: imagine the worst result, list everything that would make it happen, and then
 * stop doing the ones we are already doing. The worst result is the one card the facilitator
 * writes; it is carried through every step so the question stays in view.
 *
 * - **Worst result** (the room): the facilitator states the worst possible result, refined.
 * - **List ideas** (solo, private): every way we could achieve the worst result.
 * - **Combine** (groups of 4–7): the lists meet; add the ways missed.
 * - **Reckoning** (same groups): mark every way we are already doing in any way.
 * - **Destruction** (same groups): of what we do, mark what we stop doing, and hang a first step
 *   on each stopped card. Only the ways we do come in.
 * - **Sharing** (the room): every stopped way, with its first steps. Only stopped cards come in.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Creative Destruction. */
export const CREATIVE_DESTRUCTION_URL = 'https://www.liberatingstructures.com/creative-destruction';

/** The structure id used in sessions, strings and exports. */
export const CREATIVE_DESTRUCTION_ID = 'creative-destruction';

const GROUPS = { kind: 'groupsOf', min: 4, max: 7 } as const;
const WE_DO = ['we-do'];
const STOP = ['stop'];

/**
 * Creative Destruction.
 *
 * - **Worst result**: the facilitator writes the one worst result every step tests against.
 * - **List ideas**: solo; one card per way, kept private to its author.
 * - **Combine, reckoning, destruction**: groups of 4–7. Reckoning marks what we do; destruction
 *   marks what we stop, and hangs first steps on the stopped cards.
 * - **Sharing**: the room; only the stopped cards and their first steps travel.
 */
export const creativeDestruction: StructureInput = {
  id: CREATIVE_DESTRUCTION_ID,
  title: 'Creative Destruction',
  summary:
    'Name the worst result we could reach, list every way we could make it happen, then mark what we already do and stop it. Each stopped way gets a first step, and the room shares them.',
  promise:
    'Name the worst outcome, find what we already do that leads there, and stop it with a first step.',
  tips: [
    'Make the worst result vivid enough that the room recognizes it, then keep it in view for every later step.',
    'Be generous and honest when marking what we already do; the point is to see the pattern, not to blame anyone.',
    'Focus on stopping: a first step that adds a new activity is a different conversation.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: CREATIVE_DESTRUCTION_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation:
    'What is the worst result we could reach, and what are we doing that would bring it about?',
  serves: ['problem'],
  tends: ['health'],
  produces: ['ways', 'first-steps'],
  totalDurationMs: 300_000 + 180_000 + 600_000 + 600_000 + 600_000 + 720_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which of the ways we are stopping should {next} watch for first?',
  },
  steps: [
    {
      id: 'worst-result',
      title: 'Worst result — what would be the worst outcome?',
      prompt:
        'The facilitator states the worst possible result of our work, as plainly as the room can agree. It stays pinned on screen for every step after this one.',
      facilitatorNote:
        'Push for the worst, not the likely. Refine it until the whole room would recognise it.',
      say: 'What would be the worst possible result of our work? Let’s state it plainly and keep it in view for the rest of the session.',
      grouping: { kind: 'all' },
      durationMs: 300_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
      ],
      visibility: 'all',
      surface: { component: 'reckoning-board', artifacts: ['worst'] },
    },
    {
      id: 'list',
      title: 'List ideas — how could we achieve the worst result?',
      prompt:
        'Alone, list everything you can do to achieve the worst result. One way per card; more is fine. Be deliberate: this is a list of what to avoid, not a plan to follow.',
      facilitatorNote:
        'Quantity first. Nobody is checking yet, so a half-serious way still goes on the list.',
      say: 'Alone, list everything you could do to achieve that worst result. One way per card; more is fine.',
      grouping: { kind: 'solo' },
      durationMs: 180_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
        {
          id: 'ways',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'My ways to fail',
        },
      ],
      visibility: 'group',
      surface: { component: 'reckoning-board', artifacts: ['worst', 'ways'] },
    },
    {
      id: 'combine',
      title: 'Combine — add the ways you missed',
      prompt:
        'Your group has its lists together now. Read the other lists, and add any way the worst result could come about that you missed. Keep your own wording.',
      facilitatorNote:
        'Nobody is judged here. A way that appears twice is fine; the reckoning will handle it.',
      say: 'Read the other lists in your group and add any way to reach the worst result that you missed. Keep your own wording.',
      grouping: GROUPS,
      durationMs: 600_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
        {
          id: 'ways',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'Ways to fail',
        },
      ],
      visibility: 'group',
      surface: { component: 'reckoning-board', artifacts: ['worst', 'ways'] },
    },
    {
      id: 'reckoning',
      title: 'Reckoning — what are we already doing?',
      prompt:
        "Read the group's ways. Mark every one that resembles something we are doing now, in any way, even a little. Anyone in the group may mark any card.",
      facilitatorNote:
        'Be honest rather than harsh. A marked way is not a verdict on anyone; it is a map of where we are now.',
      say: 'Read the group’s ways. Mark every one that resembles something we are doing now, even a little.',
      grouping: GROUPS,
      durationMs: 600_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
        {
          id: 'ways',
          kind: { kind: 'notes', statuses: WE_DO, marker: 'group' },
          scope: 'participant',
          carry: 'group',
          label: 'Ways to fail',
        },
      ],
      visibility: 'group',
      surface: { component: 'reckoning-board', artifacts: ['worst', 'ways'] },
    },
    {
      id: 'destruction',
      title: 'Destruction — what do we stop doing?',
      prompt:
        'Of what we already do, decide what we need to stop. Mark each one to stop, then name a first step to stop it. Stop doing; do not start something new.',
      facilitatorNote:
        'Stop, not start. A first step is a small act that makes stopping real this week.',
      say: 'Of what we already do, decide what to stop. Mark each one to stop, then name a first step to stop it. Stop doing; do not start something new.',
      grouping: GROUPS,
      durationMs: 600_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
        {
          id: 'ways',
          kind: { kind: 'notes', statuses: STOP, marker: 'group' },
          scope: 'participant',
          carry: 'group',
          carryStatus: WE_DO,
          label: 'What we do',
        },
        {
          id: 'first-steps',
          kind: { kind: 'notes', attachTo: 'ways' },
          scope: 'participant',
          carry: 'group',
          label: 'First steps',
        },
      ],
      visibility: 'group',
      surface: { component: 'reckoning-board', artifacts: ['worst', 'ways', 'first-steps'] },
    },
    {
      id: 'share',
      title: 'Sharing — what must stop, and how?',
      prompt:
        'Every group has its stop list. Read them together, and notice what the room must stop first and which first steps someone has already committed to.',
      facilitatorNote:
        'Spotlight the first steps that feel real. Ask who will take the next one, then listen.',
      say: 'Every group has its stop list. Read them together, and notice what the room must stop first and who has committed to a first step.',
      grouping: { kind: 'all' },
      durationMs: 720_000,
      artifacts: [
        {
          id: 'worst',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'The worst result',
        },
        {
          id: 'ways',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          carryStatus: STOP,
          label: 'What we stop',
        },
        {
          id: 'first-steps',
          kind: { kind: 'notes', attachTo: 'ways' },
          scope: 'participant',
          carry: 'group',
          label: 'First steps',
        },
      ],
      visibility: 'all',
      surface: { component: 'reckoning-board', artifacts: ['worst', 'ways', 'first-steps'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const creativeDestructionDefinition = structureDefinitionSchema.parse(creativeDestruction);
