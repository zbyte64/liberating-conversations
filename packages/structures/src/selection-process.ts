/**
 * Selection Process, as data (ADR 0050).
 *
 * **Our own words.** A room chooses a person for a role openly, on reasons, by consent. The
 * role and its term are stated first; the room names the qualifications and consents to them;
 * everyone writes a nomination in their own row of a held grid (the nominee and the reason);
 * the grid is read together; anyone may change their nomination in a held change round; the
 * engine derives the proposed nominee from the final tally by one published rule (most
 * nominations; a tie goes to a self-nominee; still tied: drawn by lot, and the screen says so),
 * never a facilitator picking; everyone except the nominee consents; the nominee answers last,
 * accept / not yet / object, and records the term as their commitment.
 *
 * Adapted from sociocratic election practice: SoFA's *Many Voices One Song* (Ted Rau and
 * Jerry Koch-Gonzalez, CC BY-SA 3.0) and Sociocracy 3.0's *Role Selection* (Bernhard
 * Bockelbrink, James Priest and Liliana David, CC BY-SA 4.0). The change round is a separate
 * grid with the same columns; a blank change cell keeps the first nomination.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** The structure id used in sessions, strings and exports. */
export const SELECTION_PROCESS_ID = 'selection-process';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const CONSENT_OPTIONS = [
  { id: 'agree', label: 'Agree' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

const ACCEPT_OPTIONS = [
  { id: 'accept', label: 'Accept' },
  { id: 'not-yet', label: 'Not yet' },
  { id: 'object', label: 'Object' },
];

/** The nomination grid: people rows, own-row, a person column and a reason column. */
const NOMINATION_GRID = {
  kind: 'grid' as const,
  rows: { kind: 'people' as const },
  write: 'own-row' as const,
  columns: [
    {
      id: 'nominee',
      label: 'Nominee',
      prompt: 'A person in this room',
      cell: 'person' as const,
    },
    { id: 'why', label: 'Why', prompt: 'A short reason', cell: 'text' as const },
  ],
};

/** The role sentence and term, written once by the facilitator and pinned for the process. */
const ROLE: ArtifactInput = {
  id: 'role',
  kind: { kind: 'notes', versioned: true },
  scope: 'participant',
  writer: 'facilitator',
  carry: 'own',
  label: 'Role and term',
};

/** The same role-and-term card, frozen and carried into every later step. */
const ROLE_READ: ArtifactInput = {
  ...ROLE,
  readOnly: true,
};

/** The qualifications notes, agreed in the qualify step and carried read-only for the record. */
const QUALIFICATIONS: ArtifactInput = {
  id: 'qualifications',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'none',
  multiple: true,
  label: 'Qualification',
};

/** Consent to each qualification, agreed in the qualify step and carried read-only. */
const QUALIFY_CONSENT: ArtifactInput = {
  id: 'qualify-consent',
  kind: {
    kind: 'choice',
    of: 'qualifications',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'none',
  label: 'Consent to qualifications',
};

/** A grid frozen in later steps: carried for the tally and the record, written by nobody. */
function frozenGrid(id: 'nominations' | 'changes', label: string): ArtifactInput {
  return {
    id,
    kind: NOMINATION_GRID,
    scope: 'participant',
    carry: 'own',
    readOnly: true,
    held: false,
    label,
  };
}

/** The derived role: most final nominations, self-nominee tie-break, then a seeded lot. */
const DERIVED_ROLE = {
  round: 1,
  pick: 'derived' as const,
  from: {
    artifact: 'changes',
    column: 'nominee',
    fallback: { artifact: 'nominations', column: 'nominee' },
  },
};

const CONSENT: ArtifactInput = {
  id: 'consent',
  kind: {
    kind: 'choice',
    of: 'role',
    options: CONSENT_OPTIONS,
    consent: true,
  },
  scope: 'participant',
  carry: 'own',
  label: 'Consent to the proposal',
};

const ANSWER: ArtifactInput = {
  id: 'answer',
  kind: {
    kind: 'choice',
    of: 'role',
    options: ACCEPT_OPTIONS,
  },
  scope: 'participant',
  carry: 'own',
  writer: 'role',
  held: false,
  label: 'Your answer',
};

const TERM: ArtifactInput = {
  id: 'term',
  kind: { kind: 'commitment', due: true },
  scope: 'participant',
  carry: 'own',
  writer: 'role',
  label: 'The term and my commitment',
};

/**
 * Selection Process.
 *
 * Steps: define the role and term → name qualifications and consent to them → held
 * nominations grid → read the grid → held change round → derived proposal shown → held
 * consent (the nominee steps aside) → the nominee answers last and records the term → read
 * the result.
 */
export const selectionProcess: StructureInput = {
  id: SELECTION_PROCESS_ID,
  title: 'Selection Process',
  summary:
    'Choose a person for a role openly, on reasons, by consent. Everyone nominates in a held grid, the grid is read together, anyone may change their nomination, the engine proposes the nominee from the final tally by a published rule, the room consents without the nominee, and the nominee answers last and records the term.',
  promise:
    'Choose a person for a role on reasons and by consent, with the nominee derived from the room’s nominations rather than picked by the facilitator.',
  tips: [
    'State the role in one sentence and its term before anyone names a person; the qualifications belong to the role, not to a candidate.',
    'Let everyone write their own row silently and reveal the nomination grid together before the change round.',
    'The facilitator never proposes a person: read the derived proposal and its tally aloud, and let the room consent and the nominee answer.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    note: 'Our own selection process, adapted from sociocratic election practice: SoFA’s Many Voices One Song (Ted Rau and Jerry Koch-Gonzalez, CC BY-SA 3.0) and Sociocracy 3.0’s Role Selection (Bernhard Bockelbrink, James Priest and Liliana David, CC BY-SA 4.0). The nominee is derived from the tally by a published rule.',
  },
  invitation: 'Who should take this role, and what makes them suited?',
  serves: ['choose', 'commit'],
  tends: ['roles'],
  produces: ['term', 'answer'],
  totalDurationMs: 28 * MINUTE,
  steps: [
    {
      id: 'define',
      title: 'Role and term',
      prompt:
        'The facilitator states the role in one sentence and how long the term runs. Read both together: what is this person asked to do, and until when?',
      facilitatorNote:
        'Name no candidates and express no personal interest. The role sentence and term stay on screen through the selection.',
      say: 'Here is the role in one sentence, and here is its term. What would this role need from whoever takes it?',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [ROLE],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'qualify',
      title: 'Qualifications',
      prompt:
        'What does this role need? Add one qualification per card, then consent to each one: agree, not yet, or object. The list is agreed when nobody objects.',
      facilitatorNote:
        'Collect qualifications for the role, not for a person. Name every card the room must consent to and hold the consent tally until the step ends.',
      say: 'What does this role need? Write one qualification per card, then say agree, not yet or object to each one.',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [ROLE_READ, QUALIFICATIONS, QUALIFY_CONSENT],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'nominate',
      title: 'Nominations',
      prompt:
        'In your own row, write one person in this room you nominate for the role, and a short reason why. You may nominate yourself. The grid opens together when this step ends.',
      facilitatorNote:
        'Everyone writes their own row alone, in the room roster, with a reason. The grid is held until the step ends so nobody anchors on another nomination.',
      say: 'In your own row, nominate one person in this room for the role, and say why in a short line. You may nominate yourself. The grid opens together when this step ends.',
      grouping: { kind: 'solo' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [
        ROLE_READ,
        {
          ...QUALIFICATIONS,
          carry: 'group',
          readOnly: true,
        },
        {
          ...QUALIFY_CONSENT,
          carry: 'own',
          held: false,
          readOnly: true,
        },
        {
          id: 'nominations',
          kind: NOMINATION_GRID,
          scope: 'participant',
          carry: 'own',
          held: true,
          reveal: 'step-end',
          label: 'Nominations',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'read',
      title: 'Read the nominations',
      prompt:
        'Read the nomination grid together: who was nominated, by whom, and why. Nobody responds to a nomination yet.',
      facilitatorNote:
        'The grid opened when the previous step ended. Give the room a quiet minute to read every row before the change round.',
      say: 'Read the nominations grid together. Listen to who was nominated and why; no responses yet.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        { ...QUALIFICATIONS, carry: 'group', readOnly: true },
        { ...QUALIFY_CONSENT, carry: 'own', held: false, readOnly: true },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'change',
      title: 'Change round',
      prompt:
        'You may change your nomination. Write a person and a short reason in the change grid; leave your row blank to keep your first nomination. Changes open together when this step ends.',
      facilitatorNote:
        'Anyone may change and say why. The first nominations stay visible beside the change grid. The change grid is held until the step ends.',
      say: 'You may change your nomination in the change grid, with a short reason. Leave your row blank to keep your first nomination. Changes open together at the end of this step.',
      grouping: { kind: 'solo' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        {
          id: 'changes',
          kind: NOMINATION_GRID,
          scope: 'participant',
          carry: 'own',
          held: true,
          reveal: 'step-end',
          label: 'Change round',
        },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'grid-board', artifacts: ['nominations', 'changes'] },
    },
    {
      id: 'proposal',
      title: 'Derived proposal',
      prompt:
        'Look at the tally and the proposal the published rule derives from the final nominations: most nominations; a tie goes to a self-nominee; still tied: drawn by lot, and the screen says so. Nobody picks a person.',
      facilitatorNote:
        'Read the tally and the derived proposal aloud. Do not name a preference or propose anyone yourself; the rule already counted the room’s nominations.',
      say: 'Here is the tally and the proposal the published rule derives from the final nominations. Most nominations; a tie goes to a self-nominee; still tied: drawn by lot, and the screen says so.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      rounds: 1,
      roles: DERIVED_ROLE,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        frozenGrid('changes', 'Change round'),
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'grid-board', artifacts: ['nominations', 'changes'], readOnly: true },
    },
    {
      id: 'consent',
      title: 'Consent to the proposal',
      prompt:
        'Everyone except the nominee answers: agree, not yet, or object to the proposed person taking the role. The nominee steps aside for this round and answers next.',
      facilitatorNote:
        'The nominee does not answer here; the consent choice is hidden from them. A not yet asks to be heard before consenting; an objection blocks until the room reworks the proposal.',
      say: 'Everyone except the nominee: agree, not yet or object to the proposal. Not yet asks to be heard; object blocks until the concern is met. The nominee answers next.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      roles: DERIVED_ROLE,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        frozenGrid('changes', 'Change round'),
        { ...CONSENT, hiddenFrom: 'role' },
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'verdict-board', artifacts: ['consent'] },
      loop: {
        while: 'consent-unresolved',
        proposals: 'role',
        questions: 'change',
        resolve: 'change',
        max: 3,
      },
    },
    {
      id: 'nominee',
      title: 'The nominee answers',
      prompt:
        'The nominee answers last: accept, not yet, or object, after reading the room’s consent. If they accept, they record the term as their commitment with its by-when date.',
      facilitatorNote:
        'Only the nominee answers the choice and writes the term commitment. Everyone else reads the open consent tally and the nominee’s answer; nobody answers for the nominee.',
      say: 'Here are the room’s answers. Nominee, do you accept, say not yet, or object? If you accept, record the term and its by-when date.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      roles: DERIVED_ROLE,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        frozenGrid('changes', 'Change round'),
        { ...CONSENT, held: false, readOnly: true },
        ANSWER,
        TERM,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
    {
      id: 'result',
      title: 'Result kept with its term',
      prompt:
        'Read the result together: the person proposed, the room’s consent, the nominee’s answer, and the term they committed to. The commitment stays in the room record.',
      facilitatorNote:
        'Close by reading the answer and the term back. Celebrate the choice; if the nominee said not yet or objected, go back to the change round rather than pushing the proposal through.',
      say: 'Here is who takes the role, the room’s consent, their answer, and the term they committed to.',
      grouping: { kind: 'all' },
      durationMs: 1 * MINUTE,
      rounds: 1,
      roles: DERIVED_ROLE,
      artifacts: [
        ROLE_READ,
        frozenGrid('nominations', 'Nominations'),
        frozenGrid('changes', 'Change round'),
        { ...CONSENT, held: false, readOnly: true },
        ANSWER,
        TERM,
      ],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const selectionProcessDefinition = structureDefinitionSchema.parse(selectionProcess);
