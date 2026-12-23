/**
 * Min Specs as data (Phase 8; catalog §Min Specs).
 *
 * The shape: write every must-do and must-not-do for a purpose, then test each one against it
 * and keep only the minimum. The purpose is the one card the facilitator writes; it is carried
 * through every step so the test stays in view.
 *
 * - **Purpose** (the room): the facilitator states the purpose everyone tests against.
 * - **Max specs** (solo): every must and must-not, one per card, kept private.
 * - **Combine** (groups of 4–5): the groups' lists meet; add what was missed.
 * - **Sieve** (same groups): test each spec against the purpose; keep or strike it, with an
 *   optional reason. A struck spec stays on the record, dimmed, and can be restored.
 * - **Second pass** (same groups, optional): the second test, "if you followed all the specs
 *   except this one, could you still achieve the purpose?". Every spec not struck is carried in.
 * - **Consolidate** (the room): strike duplicates and anything the room does not hold essential.
 *   Every spec not struck is carried in, so a spec struck in the sieve never returns.
 * - **First steps** (the room): each person names the first step they will take, from the
 *   consolidated list.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Min Specs. */
export const MIN_SPECS_URL = 'https://www.liberatingstructures.com/min-specs';

/** The structure id used in sessions, strings and exports. */
export const MIN_SPECS_ID = 'min-specs';

const SIEVE_GROUPS = { kind: 'groupsOf', min: 4, max: 5 } as const;
const KEEP_OR_STRIKE = ['kept', 'struck'];

/**
 * Min Specs.
 *
 * - **Purpose**: the facilitator writes the one purpose every step tests against.
 * - **Max specs**: solo; one card per must or must-not, private to its author.
 * - **Combine, sieve, second pass**: groups of 4–5. The sieve keeps or strikes each spec with
 *   a group marker; the second pass tests the specs still standing once more.
 * - **Consolidate**: the room; every spec no group struck reaches it, and the room strikes what remains
 *   duplicated or unessential.
 * - **First steps**: the room; each person's first step, from the consolidated list.
 */
export const minSpecs: StructureInput = {
  id: MIN_SPECS_ID,
  title: 'Min Specs',
  summary:
    'List everything we must and must not do to achieve a purpose, then test each item against it. Strike what is not essential, consolidate one minimum list for the room, and name the first steps.',
  promise: 'Strip a long list of rules down to the few specs the purpose truly cannot do without.',
  tips: [
    'State the purpose so it can be answered yes or no; a vague purpose cannot sieve anything.',
    'Generate too many specs before cutting; the sieve works better with material to discard.',
    'Test each spec with “if we dropped only this one, could we still achieve the purpose?” and keep what the purpose cannot do without.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: MIN_SPECS_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What must we do, and what must we never do, to achieve our purpose?',
  serves: ['purpose', 'choose'],
  tends: ['roles', 'communicate'],
  produces: ['specs', 'my-first-step'],
  totalDurationMs: 180_000 + 180_000 + 360_000 + 900_000 + 600_000 + 900_000 + 120_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which of the min specs should {next} hold on to first?',
  },
  steps: [
    {
      id: 'purpose',
      title: 'Purpose — what must we achieve?',
      prompt:
        'The facilitator states the purpose in one sentence. Everything on the list will be tested against it, so keep it plain enough to answer yes or no.',
      facilitatorNote:
        'Write the purpose in the box. It stays pinned on screen for every step after this one.',
      say: 'Let’s state our purpose in one sentence. Everything we list next will be tested against it.',
      grouping: { kind: 'all' },
      durationMs: 180_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
      ],
      visibility: 'all',
      surface: { component: 'spec-sieve', artifacts: ['purpose'] },
    },
    {
      id: 'max-specs',
      title: 'Max specs — every must and must-not',
      prompt:
        'Alone, list everything you think must be done, and everything that must not be done, to achieve the purpose. One item per card; more is fine.',
      facilitatorNote:
        'Quantity first. Nothing is cut yet, so a doubtful item still goes on the list.',
      say: 'Alone, list everything you think must be done, and everything that must not be done, to achieve the purpose. One item per card.',
      grouping: { kind: 'solo' },
      durationMs: 180_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          id: 'specs',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'My max specs',
        },
      ],
      visibility: 'group',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs'] },
    },
    {
      id: 'combine',
      title: 'Combine — add the specs you missed',
      prompt:
        'Your group has its lists together now. Read the other lists, and add any must or must-not you missed. Keep your own wording.',
      facilitatorNote:
        'Nobody is judged here. A spec that appears twice is fine; the sieve will handle it.',
      grouping: SIEVE_GROUPS,
      durationMs: 360_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          id: 'specs',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'group',
          label: 'Specs',
        },
      ],
      visibility: 'group',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs'] },
    },
    {
      id: 'sieve',
      title: 'Sieve — test each spec against the purpose',
      prompt:
        'Read each spec against the purpose. Keep the ones the purpose cannot do without; strike the rest, with a short reason if one comes to mind. Anyone in the group may keep or strike any spec.',
      facilitatorNote:
        'Strike freely and restore freely; the struck pile keeps every decision visible, so nothing is lost.',
      say: 'Read each spec against the purpose. Keep the ones the purpose cannot do without; strike the rest, with a short reason if one comes to mind.',
      grouping: SIEVE_GROUPS,
      durationMs: 900_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          id: 'specs',
          kind: { kind: 'notes', statuses: KEEP_OR_STRIKE, marker: 'group' },
          scope: 'participant',
          carry: 'group',
          label: 'Specs',
        },
      ],
      visibility: 'group',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs'] },
    },
    {
      id: 'second-pass',
      title: 'Second pass — the second test',
      prompt:
        'Take each spec still standing and ask: if we followed all the others except this one, could we still achieve the purpose? If yes, strike it.',
      facilitatorNote:
        'This pass is optional. Skip it when time is short; the sieve already did the main cut.',
      say: 'Take each spec still standing and ask: if we followed all the others except this one, could we still achieve the purpose? If yes, strike it.',
      grouping: SIEVE_GROUPS,
      durationMs: 600_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          id: 'specs',
          kind: { kind: 'notes', statuses: KEEP_OR_STRIKE, marker: 'group' },
          scope: 'participant',
          carry: 'group',
          dropStatus: ['struck'],
          label: 'Specs',
        },
      ],
      visibility: 'group',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs'] },
    },
    {
      id: 'consolidate',
      title: 'Consolidate — one minimum list for the room',
      prompt:
        'Every spec no group struck is here. Strike duplicates and anything the room does not hold essential. Give a reason where it helps, such as "same as" another spec.',
      facilitatorNote:
        'Read the remaining specs aloud, then let the room strike together. What is left is the minimum list.',
      say: 'Read the remaining specs aloud. Strike duplicates and anything the room does not hold essential. What is left is our minimum list.',
      grouping: { kind: 'all' },
      durationMs: 900_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          id: 'specs',
          kind: { kind: 'notes', statuses: KEEP_OR_STRIKE, marker: 'group' },
          scope: 'participant',
          carry: 'group',
          dropStatus: ['struck'],
          label: 'Specs',
        },
      ],
      visibility: 'all',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs'] },
    },
    {
      id: 'first-steps',
      title: 'First steps — what you will do next',
      prompt:
        'Look at the minimum list. Name the first step you will take toward the purpose this week, in one line.',
      facilitatorNote: 'A first step is small and dated. Ask for the week, not the quarter.',
      say: 'Look at the minimum list. Name the first step you will take toward the purpose this week, in one line.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'purpose',
          kind: { kind: 'notes' },
          scope: 'participant',
          writer: 'facilitator',
          carry: 'own',
          label: 'Purpose',
        },
        {
          // Every spec the room did not strike is still standing: the unmarked cards survived
          // the sieve, just like the ones explicitly kept.
          id: 'specs',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          dropStatus: ['struck'],
          label: 'Specs',
        },
        {
          id: 'my-first-step',
          kind: { kind: 'commitment', basedOn: 'specs', maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My first step',
        },
      ],
      visibility: 'all',
      surface: { component: 'spec-sieve', artifacts: ['purpose', 'specs', 'my-first-step'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const minSpecsDefinition = structureDefinitionSchema.parse(minSpecs);
