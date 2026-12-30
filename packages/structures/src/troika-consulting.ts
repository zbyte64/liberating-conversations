/**
 * Troika Consulting as data (Phase 8, the catalog's roles-and-spotlight structure).
 *
 * The shape: people work in trios (or foursomes). Each round one member is the client: they
 * present their challenge, the others ask questions to understand, then the client turns their
 * back and listens while the consultants talk about the challenge, then turns back and notes
 * their takeaways. Each member is the client once, and the room closes with a plenary.
 *
 * The client's rotation is the step's `roles` (`round` n = the group's n-th member, in group
 * order); a round past the group's size has no client, so the group waits. Consultants' ideas
 * are written on a shared pad that the client cannot see until the turn-back (`hiddenFrom`).
 * The client's takeaways are held: only the client sees them.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Troika Consulting. */
export const TROIKA_CONSULTING_URL = 'https://www.liberatingstructures.com/troika-consulting';

/** The structure id used in sessions, strings and exports. */
export const TROIKA_CONSULTING_ID = 'troika-consulting';

const MINUTE = 60_000;
// Five rounds: a group of five (the only shape for five people, since no split into trios and
// foursomes avoids a pair) has five clients. Trios and foursomes leave the last round(s) empty.
const ROUNDS = 5;

/** One round of the rotation: present, questions, the consultants' turn, takeaways. */
function roundSteps(round: number): StructureInput['steps'] {
  const n = round;
  const trio = { kind: 'groupsOf' as const, min: 3, max: 4 };
  const challenge = {
    id: 'challenge',
    kind: { kind: 'commitment' as const },
    scope: 'participant' as const,
    carry: 'own' as const,
    label: 'My challenge',
  };
  return [
    {
      id: `r${n}-present`,
      title: `Round ${n} — Present`,
      prompt:
        'The client describes their challenge in their own words and says what help they want. Consultants listen; no questions yet.',
      assemblyPrompt:
        'The client writes their challenge in their own words on their card, and writes what help they want. Consultants read it; no questions yet.',
      facilitatorNote:
        'Keep the client on their challenge for the full two minutes. Consultants hold their questions until the next step.',
      say: 'Client, describe your challenge and what help you want. Consultants listen for now — no questions yet.',
      grouping: trio,
      durationMs: 2 * MINUTE,
      roles: { round: n, pick: 'rotate' },
      artifacts: [challenge],
      visibility: 'group',
      surface: { component: 'troika-seats', artifacts: ['challenge'] },
    },
    {
      id: `r${n}-questions`,
      title: `Round ${n} — Questions`,
      prompt:
        'Consultants ask questions only, to understand the challenge better. Ask to understand. No advice yet.',
      facilitatorNote:
        'Questions that begin with "what" or "how" open the most. Stop at two minutes.',
      say: 'Consultants, ask questions only, to understand the challenge better. No advice yet.',
      grouping: trio,
      durationMs: 2 * MINUTE,
      roles: { round: n, pick: 'rotate' },
      artifacts: [challenge],
      visibility: 'group',
      surface: { component: 'troika-seats', artifacts: ['challenge'] },
    },
    {
      id: `r${n}-consult`,
      title: `Round ${n} — Consult`,
      prompt:
        'The client turns their back and listens. The consultants talk about the challenge among themselves and write their ideas on the shared pad. The client may write private takeaways.',
      assemblyPrompt:
        'The client stops reading and waits. The consultants build ideas on each other’s cards and write them on the shared pad. The client may write private takeaways.',
      facilitatorNote:
        'The consultants talk to each other, not to the client. The client listens without answering.',
      say: 'Client, turn your back and listen. Consultants, talk about the challenge among yourselves and write your ideas on the pad.',
      grouping: trio,
      durationMs: 5 * MINUTE,
      roles: { round: n, pick: 'rotate' },
      artifacts: [
        challenge,
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          hiddenFrom: 'client',
          label: 'Our ideas',
        },
        {
          id: 'takeaways',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          held: true,
          reveal: 'never',
          label: 'My takeaways',
        },
      ],
      visibility: 'group',
      surface: { component: 'troika-seats', artifacts: ['challenge', 'ideas', 'takeaways'] },
    },
    {
      id: `r${n}-takeaways`,
      title: `Round ${n} — Takeaways`,
      prompt:
        'The client turns back around and shares what they found most valuable. The consultants’ ideas are now on the client’s screen; the client keeps their own takeaways privately.',
      facilitatorNote:
        'Takeaways are the client’s to keep. Nobody else reads them, and nobody should be asked to.',
      say: 'Client, turn back around. Share what you found most useful; your takeaway notes stay private.',
      grouping: trio,
      durationMs: 2 * MINUTE,
      roles: { round: n, pick: 'rotate' },
      artifacts: [
        challenge,
        {
          id: 'ideas',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'Our ideas',
        },
        {
          id: 'takeaways',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          held: true,
          reveal: 'never',
          label: 'My takeaways',
        },
      ],
      visibility: 'group',
      surface: { component: 'troika-seats', artifacts: ['challenge', 'ideas', 'takeaways'] },
    },
  ];
}

/**
 * Troika Consulting.
 *
 * - **Reflect** (solo, five minutes): write the challenge you bring to the group.
 * - **Round n** (trios or foursomes, up to five rounds): present, question, consult while the
 *   client listens, then takeaways. Each member is the client once, in group order.
 * - **Plenary** (the room, two minutes): one insight from the rounds, on the wall. The wall stays
 *   sealed until the facilitator releases it.
 */
export const troikaConsulting: StructureInput = {
  id: TROIKA_CONSULTING_ID,
  title: 'Troika Consulting',
  summary:
    'Form trios and take turns as the client: present your challenge, answer questions, turn your back while the others talk about it, then turn back and take what you need away.',
  promise:
    'Take turns as the client while a few peers ask, think aloud, and help you see your challenge anew.',
  tips: [
    'Keep the client’s opening to two minutes and let the consultants ask only questions before offering ideas.',
    'When the client turns their back, the consultants talk to each other as if working out the problem together.',
    'The client decides what to keep; consultants can be generous with ideas, not attached to them.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: TROIKA_CONSULTING_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Bring one challenge you are stuck on, and let the group help you see it.',
  serves: ['test'],
  tends: ['support'],
  produces: ['insights'],
  accepts: ['challenge', 'my-next-step'],
  totalDurationMs:
    5 * MINUTE + ROUNDS * (2 * MINUTE + 2 * MINUTE + 5 * MINUTE + 2 * MINUTE) + 2 * MINUTE,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which takeaway will you take into {next}?',
  },
  steps: [
    {
      id: 'reflect',
      title: 'Reflect — your challenge',
      prompt:
        'What is your challenge? What next steps do you have in mind, and what kind of help do you need? Write it in a sentence or two; you will present it when you are the client.',
      facilitatorNote: 'One sentence is enough. The group will help you find the rest.',
      say: 'What challenge are you bringing? Write it in a sentence or two, and note what kind of help you need.',
      grouping: { kind: 'solo' },
      durationMs: 5 * MINUTE,
      artifacts: [
        {
          id: 'challenge',
          kind: { kind: 'commitment' },
          scope: 'participant',
          carry: 'own',
          label: 'My challenge',
        },
      ],
      visibility: 'group',
    },
    ...Array.from({ length: ROUNDS }, (_, index) => index + 1).flatMap(roundSteps),
    {
      id: 'plenary',
      title: 'Plenary — with the room',
      prompt:
        'Share one insight from your rounds with the room: a thing you heard, or a shift in how you see your challenge. Put it on the wall.',
      facilitatorNote:
        'A few insights are enough. Clients keep their takeaways; insights are for the room.',
      say: 'Share one insight from your rounds with the room: something you heard, or a shift in how you see your challenge.',
      grouping: { kind: 'all' },
      durationMs: 2 * MINUTE,
      artifacts: [
        {
          id: 'insights',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'none',
          held: true,
          label: 'Insight',
        },
      ],
      visibility: 'all',
      surface: { component: 'chatterfall', artifacts: ['insights'] },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const troikaConsultingDefinition = structureDefinitionSchema.parse(troikaConsulting);
