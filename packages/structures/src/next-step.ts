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
 * promise they made and can keep or revise it. A second pass, once everyone has written,
 * asks each person to join a next step that overlaps theirs instead of keeping two.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** The structure id used in sessions and strings for the follow-up between two structures. */
export const NEXT_STEP_ID = 'next-step';

/** Our own summary of what the follow-up asks of a room. */
export const NEXT_STEP_INVITATION = 'Who will do what next, and what do they need from us?';

/** Each person's one-line next step: joinable, and carried from the writing pass to the join. */
const MY_NEXT_STEP = {
  id: 'my-next-step',
  kind: { kind: 'commitment', due: true, joinable: true, maxLength: 240 },
  scope: 'participant',
  carry: 'own',
  label: 'My next step',
} as const;

/** Next Step: the shared look ahead at the end of a structure, before the next one starts. */
export const nextStep: StructureInput = {
  id: NEXT_STEP_ID,
  title: 'Next Step',
  summary:
    'A closing step for a string: everyone says in one line what they will do next and what would help, so the group leaves with commitments rather than intentions.',
  promise: 'Everyone leaves with one clear next step and what they need from the group.',
  tips: [
    'Keep the commitment to one sentence a person can start this week.',
    'Let people hear each other’s next steps without approval or debate.',
    'When two next steps overlap, join the other rather than keeping two; a structure that comes next can build on them.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own follow-up screen between two Liberating Structures. It borrows the closing habit of 15% Solutions and ties back to any commitments the earlier structures collected.',
  },
  invitation: NEXT_STEP_INVITATION,
  serves: ['commit'],
  tends: ['roles'],
  produces: ['my-next-step'],
  accepts: ['my-next-step'],
  totalDurationMs: 300_000,
  summaryScreen: {
    title: 'Where we ended up',
    prompt:
      '{structure} is done and there is no structure after it. Read back what was committed to.',
  },
  steps: [
    {
      id: 'next-step',
      title: 'My next step',
      prompt:
        'In one line: what will you do next, and what would help? If you made a commitment earlier it is here: keep it if it still fits, or say what changed. If you cannot act after the session yourself, name the step and who could carry it.',
      facilitatorNote:
        'Read the commitments back; nobody approves them, the group sees them so it can help.',
      say: 'In one line: what will you do next, and what would help? If you made a commitment earlier, keep or revise it.',
      grouping: { kind: 'all' },
      durationMs: 180_000,
      rounds: 1,
      artifacts: [MY_NEXT_STEP],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'join',
      title: 'Join up',
      prompt:
        'Read everyone’s next step. Where someone else’s overlaps yours, join theirs instead of keeping two, and reword your own to what is left for you, if anything (write it again: the new line replaces yours). Join only what you will help with yourself, and say which part you will carry. Nobody approves, ranks or merges these for anyone else.',
      facilitatorNote:
        'Joining is each person’s own call: never join someone up, merge two next steps or drop one for them. A next step with nobody beside it still stands.',
      say: 'Read the next steps. If someone else’s overlaps yours, join theirs instead of keeping two. Join only what you will help with.',
      grouping: { kind: 'all' },
      durationMs: 120_000,
      rounds: 1,
      artifacts: [MY_NEXT_STEP],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load like every shipped structure. */
export const nextStepDefinition = structureDefinitionSchema.parse(nextStep);
