/**
 * Next Step, as data: the follow-up screen between two structures of an LS string.
 *
 * **Our own words.** "Next step" here is our own name for the closing move of a string, not a
 * named Liberating Structures pattern; where it draws on one, it says so and links to it. It
 * is the structure an LS string entry names when it runs `run: 'next-step'`: the entry's
 * previous structure has just finished, the whole room is back together, and this screen asks
 * people to carry what they committed to into whatever comes next.
 *
 * The step declares `my-next-step` as a commitment with `carry: own` and lists the artifact
 * under a second id (`commitment-echo`) that also carries `own`; the engine's summary hands
 * the previous entry's commitments into the step's starting artifacts, so a person sees the
 * promise they made and can keep or revise it.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions and strings for the follow-up between two structures. */
export const NEXT_STEP_ID = 'next-step';

/** Our own summary of what the follow-up asks of a room. */
export const NEXT_STEP_INVITATION = 'Who will do what next, and what do they need from us?';

/** Next Step: the shared look ahead at the end of a structure, before the next one starts. */
export const nextStep: StructureInput = {
  id: NEXT_STEP_ID,
  title: 'Next Step',
  summary:
    'A closing step for a string: the room reviews the side boards, open items first, then everyone says in one line what they will do next and what would help, so the group leaves with commitments rather than intentions.',
  attribution: {
    authors: 'Liberating Conversations',
    url: 'https://www.liberatingstructures.com/',
    note: 'Our own follow-up screen between two Liberating Structures. It borrows the closing habit of 15% Solutions and ties back to any commitments the earlier structures collected.',
  },
  invitation: NEXT_STEP_INVITATION,
  serves: ['commit'],
  produces: ['my-next-step'],
  accepts: ['my-next-step'],
  totalDurationMs: 180_000,
  summaryScreen: {
    title: 'Where we ended up',
    prompt:
      '{structure} is done and there is no structure after it. Read back the side boards, open items first, and what was committed to.',
  },
  steps: [
    {
      id: 'next-step',
      title: 'My next step',
      prompt:
        'Review the side boards first, open items before what is marked addressed. Then, in one line: what will you do next, and what would help? Keep the commitment you already made if it still fits, or say what changed and why.',
      facilitatorNote:
        'Review the side boards with the room, open items first. Read the commitments back; nobody approves them, the group hears them so it can help.',
      grouping: { kind: 'all' },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [
        {
          id: 'my-next-step',
          kind: { kind: 'commitment', due: true, joinable: true, maxLength: 240 },
          scope: 'participant',
          carry: 'own',
          label: 'My next step',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const nextStepDefinition = structureDefinitionSchema.parse(nextStep);
