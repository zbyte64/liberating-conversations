/**
 * Team Pulse Check, as data (ADR 0042).
 *
 * **Our own words.** A short, anonymous team survey on a red / amber / green scale, followed
 * by a conversation about the totals and one agreed next step. No single originator: team
 * pulse checks are a common practice in team retrospectives and health reviews.
 *
 * The `pulse` score artifact declares `anonymous: true`: the UI, readable output, agent views
 * and exports reveal aggregate totals only and never names. It is a view contract like `held`,
 * not a secret ballot: every device in the room receives the raw answers, and the step says so.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Attribution link for our own pattern. */
export const TEAM_PULSE_URL = 'https://www.liberatingstructures.com/';

/** The structure id used in sessions, strings and exports. */
export const TEAM_PULSE_ID = 'team-pulse';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const PULSE: ArtifactInput = {
  id: 'pulse',
  kind: {
    kind: 'score',
    questions: [
      { id: 'roles', label: 'Everyone knows what they are responsible for' },
      { id: 'direction', label: 'The team shares a clear direction' },
      { id: 'support', label: 'People can ask for help when they need it' },
      { id: 'candour', label: 'People can say when something is not working' },
      { id: 'workload', label: 'The workload is sustainable' },
      { id: 'recognition', label: 'Contributions are noticed and appreciated' },
    ],
    scale: 'rag',
    anonymous: true,
  },
  scope: 'participant',
  carry: 'own',
  label: 'My answers',
};

const ACTIONS: ArtifactInput = {
  id: 'actions',
  kind: { kind: 'notes' },
  // Each person proposes their own cards (the step is one room-wide group, so all are seen);
  // participant scope lets a template carry them `own` into the next structure.
  scope: 'participant',
  carry: 'own',
  multiple: true,
  label: 'Next step ideas',
};

/**
 * Team Pulse Check.
 *
 * Steps: answer six anonymous questions on a red / amber / green scale → read the aggregate
 * spread on each question (never who answered) → agree one next step to try before the next
 * pulse.
 */
export const teamPulse: StructureInput = {
  id: TEAM_PULSE_ID,
  title: 'Team Pulse Check',
  summary:
    'Ask the team six short questions on a red / amber / green scale, see the totals on each question without anyone being named, then agree one next step to try before the next pulse.',
  promise:
    'Take an honest, anonymous pulse of how the team is doing and leave with one agreed next step.',
  tips: [
    'Say plainly that names are never shown, only totals — and that it is not a secret ballot, because every device in the room receives the raw answers.',
    'Read the spread on each question before choosing a next step; a question with fewer than three answers shows no totals, and green is the baseline.',
    'Pick one next step the team can act on before the next pulse, not a list of good intentions.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: TEAM_PULSE_URL,
    note: 'Our own short team pulse pattern for this app; pulse checks are a common team practice and we make no claim to have originated them.',
  },
  invitation: 'How is the team doing right now, and what one thing should we try next?',
  serves: ['understand', 'problem'],
  tends: ['health', 'support', 'roles'],
  produces: ['pulse', 'actions'],
  totalDurationMs: 3 * MINUTE + 5 * MINUTE + 4 * MINUTE,
  steps: [
    {
      id: 'respond',
      title: 'Answer the pulse',
      prompt:
        'For each question choose Red, Amber or Green: how is it right now? Names are never shown, only totals. It is not a secret ballot: every device in the room receives the raw answers.',
      facilitatorNote:
        'Announce the anonymity plainly before anyone answers: names are never shown, only totals, and it is not a secret ballot because every device in the room receives the raw answers. Nobody has to explain an answer.',
      say: 'Answer six quick questions about how the team is doing: red, amber or green for each. Names are never shown, only totals — not a secret ballot, since every device in the room receives the raw answers.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [PULSE],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'score-board', artifacts: ['pulse'] },
    },
    {
      id: 'read',
      title: 'Read the pulse',
      prompt:
        'The totals are open as a spread on each question. Where is the team green, where amber or red, and where do the answers disagree? A question with fewer than three answers keeps its totals hidden so nobody is singled out; nothing here says who answered what.',
      facilitatorNote:
        'Work from the spread only; do not try to guess who answered what. Below three answers a question shows the hidden message; do not probe who answered.',
      say: 'The totals are open. Look at the spread on each question: where are we green, where amber or red, and where do the answers disagree? A question with fewer than three answers stays hidden.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [{ ...PULSE, held: false }],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'score-board', artifacts: ['pulse'], readOnly: true },
    },
    {
      id: 'focus',
      title: 'Agree one next step',
      prompt:
        'Choose one thing the team can try before the next pulse. Write it on a card as a next step the group can act on, and say how you will know it helped.',
      facilitatorNote:
        'Keep it to one next step, not a list. Check that it is within the team’s control and small enough to try before the next pulse.',
      say: 'Choose one thing the team can try before the next pulse. Write it as a next step the group can act on.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [{ ...PULSE, held: false }, ACTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const teamPulseDefinition = structureDefinitionSchema.parse(teamPulse);
