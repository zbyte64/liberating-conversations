/**
 * Statement Builder, as data (ADR 0035 §8).
 *
 * **Our own words.** A shared sentence is assembled from the room's cards: write one card for
 * each slot of a sentence template, then vote in each slot separately. The assembled sentence
 * takes each slot's most-voted card.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const STATEMENT_BUILDER_ID = 'statement-builder';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const PIECES: ArtifactInput = {
  id: 'pieces',
  kind: {
    kind: 'notes',
    slots: [
      { id: 'who', label: 'Who' },
      { id: 'what', label: 'What' },
      { id: 'why', label: 'Why' },
    ],
    sentence: '{who} will {what} so that {why}',
  },
  scope: 'participant',
  carry: 'own',
  label: 'Statement piece',
};

const SLOT_DOTS: ArtifactInput = {
  id: 'slot-dots',
  kind: { kind: 'votes', allocation: 3, perSlot: true },
  scope: 'participant',
  carry: 'none',
  label: 'Slot votes',
};

/**
 * Each member's own answer on whether every slot of the assembled statement fits, so a check
 * is recorded rather than read from silence: green fits, amber needs a small change, red
 * rework.
 */
const FIT: ArtifactInput = {
  id: 'fit',
  kind: {
    kind: 'score',
    questions: [
      { id: 'who', label: 'Does the Who say who we mean?' },
      { id: 'what', label: 'Does the What say what we will do?' },
      { id: 'why', label: 'Does the Why say why it matters?' },
    ],
    scale: 'rag',
  },
  scope: 'participant',
  carry: 'none',
  label: 'Does it fit?',
};

/**
 * Statement Builder.
 *
 * Steps: write a card for each slot → vote in each slot separately, held until step end →
 * read the assembled statement and answer, slot by slot, whether it fits.
 */
export const statementBuilder: StructureInput = {
  id: STATEMENT_BUILDER_ID,
  title: 'Statement Builder',
  summary:
    'Write cards for the who, what and why of a shared sentence, then vote in each slot separately. The assembled statement takes the most-voted card in every slot.',
  promise:
    'Build one shared sentence by writing pieces for who, what and why, then voting in each slot.',
  tips: [
    'Keep each card short; the sentence works best when each piece can be read on its own.',
    'Write and vote in the same slots so the final sentence stays grammatical.',
    'If a slot comes back amber or red, offer the room a chance to rework that slot.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own sentence-composer pattern for this app; it borrows the fill-in-the-blank structure of a shared statement and claims no earlier origin.',
  },
  invitation: 'What is the one sentence that says who we are, what we will do and why?',
  serves: ['purpose', 'choose'],
  tends: ['direction'],
  produces: ['pieces'],
  totalDurationMs: 5 * MINUTE + 5 * MINUTE + 3 * MINUTE,
  steps: [
    {
      id: 'draft',
      title: 'Write the pieces',
      prompt:
        'Write one card for each part of the shared statement: who, what and why. The cards fill “[Who] will [What] so that [Why]”, so write the What as the action after “will” and the Why as what follows “so that”, without repeating those words. Choose the slot for each card before you write.',
      facilitatorNote:
        'Each column collects the cards for that slot; keep cards short. Phrase What cards as the action that follows “will” (for example “meet every Friday”).',
      say: 'Write one card for each part of our shared statement: who, what and why. Choose the slot for each card before you write.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [PIECES],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'statement-builder', artifacts: ['pieces'] },
    },
    {
      id: 'choose',
      title: 'Vote in each slot',
      prompt:
        'Read the columns together, then vote in each slot separately: which who, what and why should compose our statement? Votes stay hidden until the step ends.',
      facilitatorNote: 'Each slot gets its own allocation of votes; the tally opens at step end.',
      say: 'Read the columns together, then vote in each slot separately: which who, what and why should compose our statement? Votes stay hidden until the end.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [PIECES, SLOT_DOTS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'statement-builder', artifacts: ['pieces', 'slot-dots'] },
    },
    {
      id: 'assemble',
      title: 'Read the statement',
      prompt:
        'The assembled statement is ready: every slot shows its most-voted card. Read it together, then answer for each slot whether it fits: green, it fits; amber, it needs a small change; red, rework it. A slot you leave unanswered is no answer, never a yes.',
      facilitatorNote:
        'The fit answers show where the room is not yet behind the sentence; the room can choose to rework an amber or red slot. If a slot ties, read both and let the room talk it through; never pick one yourself.',
      say: 'Here is our statement: every slot shows its most-voted card. Read it together, then say for each slot whether it fits, needs a small change, or needs rework.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [PIECES, FIT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'statement-builder', artifacts: ['pieces', 'slot-dots', 'fit'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const statementBuilderDefinition = structureDefinitionSchema.parse(statementBuilder);
