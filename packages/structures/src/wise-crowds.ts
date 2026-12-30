/**
 * Wise Crowds as data (Phase 8, the catalog's spotlight structure).
 *
 * The shape: the room chooses up to three clients, in order. Each round the client invites three
 * consultants (the spotlight). The client describes their challenge while the central consultants
 * ask clarifying questions; then the client turns their back and listens while the consultants
 * build advice on each other's ideas. Everyone else observes. Observers then share observations
 * in small groups, the room shares insights, and the client turns back to take their takeaways.
 *
 * The spotlight is the step's `roles` (`pick: 'chosen'`, `round` n = the facilitator's spotlight
 * for round n). The consultants' advice is hidden from the client until the client faces forward
 * (`hiddenFrom`). The observers' observations and the client's takeaways are held, so only their
 * authors see them until the satellite groups and the takeaways step release them.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Wise Crowds. */
export const WISE_CROWDS_URL = 'https://www.liberatingstructures.com/wise-crowds';

/** The structure id used in sessions, strings and exports. */
export const WISE_CROWDS_ID = 'wise-crowds';

const MINUTE = 60_000;
const ROUNDS = 3;
/** Pick 1, share 4, consult 7, small groups 4, insights 4, takeaways 1. */
const ROUND_MS = (1 + 4 + 7 + 4 + 4 + 1) * MINUTE;

type Artifact = NonNullable<StructureInput['steps'][number]['artifacts']>[number];

const ALL = { kind: 'all' } as const;
const SATELLITES = { kind: 'groupsOf', min: 2, max: 3, without: 'spotlight' } as const;

/** One round of the spotlight: pick, share, consult, satellites, insights, takeaways. */
function roundSteps(round: number): StructureInput['steps'] {
  const n = round;
  const roles = { round: n, pick: 'chosen' } as const;
  const challenge: Artifact = {
    id: 'challenge',
    kind: { kind: 'notes' },
    scope: 'participant',
    carry: 'own',
    label: 'My challenge',
  };
  const advice: Artifact = {
    id: 'advice',
    kind: { kind: 'notes' },
    scope: 'participant',
    carry: 'own',
    hiddenFrom: 'client',
    label: 'Advice',
  };
  const observations: Artifact = {
    id: 'observations',
    kind: { kind: 'notes' },
    scope: 'participant',
    carry: 'own',
    held: true,
    label: 'My observations',
  };
  const takeaways: Artifact = {
    id: 'takeaways',
    kind: { kind: 'notes' },
    scope: 'participant',
    carry: 'own',
    held: true,
    reveal: 'never',
    label: 'My takeaways',
  };
  return [
    {
      id: `r${n}-pick`,
      title: `Round ${n} — Pick consultants`,
      prompt:
        'The client comes to the front and invites three consultants. Everyone else watches the stage fill in.',
      facilitatorNote:
        n === 1
          ? 'The first client picks three consultants. Keep this quick: a minute is enough.'
          : 'If there is no further client, skip the rest of this round with the timer.',
      say: 'Client, come to the front and invite three consultants. Everyone else, watch the stage fill.',
      grouping: ALL,
      durationMs: MINUTE,
      roles,
      artifacts: [challenge],
      surface: { component: 'spotlight-stage', artifacts: ['challenge'] },
    },
    {
      id: `r${n}-share`,
      title: `Round ${n} — Share`,
      prompt:
        'The client describes their challenge in their own words. The central consultants ask clarifying questions. Everyone else observes.',
      facilitatorNote:
        'Two minutes for the client to describe, two for the consultants to ask. Questions to understand, not advice.',
      say: 'Client, describe your challenge. Consultants, ask clarifying questions; everyone else observes.',
      grouping: ALL,
      durationMs: 4 * MINUTE,
      roles,
      artifacts: [challenge],
      surface: { component: 'spotlight-stage', artifacts: ['challenge'] },
    },
    {
      id: `r${n}-consult`,
      title: `Round ${n} — Consult`,
      prompt:
        'The client turns their back and listens. The consultants build advice on each other’s ideas and write it on the shared pad. Observers note what they see, privately. The client may write private takeaways.',
      assemblyPrompt:
        'The client stops reading and waits. The consultants build advice on each other’s cards and write it on the shared pad. Observers write private notes on what they see. The client may write private takeaways.',
      facilitatorNote:
        'The consultants talk to each other, not to the client. The client listens without answering.',
      say: 'Client, turn your back and listen. Consultants, build on each other’s ideas and write them on the pad. Observers, take private notes.',
      grouping: ALL,
      durationMs: 7 * MINUTE,
      roles,
      artifacts: [challenge, advice, observations, takeaways],
      surface: {
        component: 'spotlight-stage',
        artifacts: ['challenge', 'advice', 'observations', 'takeaways'],
      },
    },
    {
      id: `r${n}-satellites`,
      title: `Round ${n} — Small groups`,
      prompt:
        'Everyone who is not the client or a consultant shares their observations in groups of two or three.',
      facilitatorNote: 'Observers only. The client and consultants stay out of these groups.',
      say: 'Everyone not on stage, share your observations in groups of two or three.',
      grouping: SATELLITES,
      durationMs: 4 * MINUTE,
      roles,
      artifacts: [
        challenge,
        { ...observations, held: false, label: 'Observations' },
        advice,
        takeaways,
      ],
      visibility: 'group',
      surface: { component: 'spotlight-stage', artifacts: ['observations'] },
    },
    {
      id: `r${n}-insights`,
      title: `Round ${n} — Insights`,
      prompt:
        'Share one insight from this round with the room: an idea everyone should hear. Put it on the wall.',
      facilitatorNote:
        'A few insights are enough. The client is still turned around; the advice stays private until the takeaways.',
      say: 'Share one insight from this round with the room, something everyone should hear.',
      grouping: ALL,
      durationMs: 4 * MINUTE,
      roles,
      artifacts: [
        challenge,
        advice,
        takeaways,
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
    {
      id: `r${n}-takeaways`,
      title: `Round ${n} — Takeaways`,
      prompt:
        'The client turns back around and shares their key takeaways. The consultants’ advice is now on the client’s screen. The client thanks the consultants.',
      facilitatorNote:
        'Takeaways are the client’s to keep. Nobody else reads them, and nobody should be asked to.',
      say: 'Client, turn back around and share your key takeaways. The consultants’ advice is now on your screen.',
      grouping: ALL,
      durationMs: MINUTE,
      roles,
      artifacts: [
        challenge,
        {
          id: 'advice',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          label: 'Advice',
        },
        takeaways,
      ],
      surface: {
        component: 'spotlight-stage',
        artifacts: ['challenge', 'advice', 'takeaways'],
      },
    },
  ];
}

/**
 * Wise Crowds.
 *
 * - **Reflect** (solo, one minute): write the challenge you bring, and tick "ready to be a client"
 *   if you are.
 * - **Select** (the room, three minutes): only volunteers' challenges reach the room; the
 *   facilitator puts up to three clients in order.
 * - **Round n** (the room, three rounds): pick consultants, share, consult while the client
 *   listens, small-group observations, insights, then takeaways.
 * - **Closing** (the room, four minutes): one insight about what Wise Crowds made possible.
 */
export const wiseCrowds: StructureInput = {
  id: WISE_CROWDS_ID,
  title: 'Wise Crowds',
  summary:
    'Volunteer a challenge and let the room choose a client. Three consultants help the client see the challenge, then the observers share what they noticed.',
  promise:
    'Three consultants think aloud about a volunteer’s challenge while the room learns by observing.',
  tips: [
    'Choose clients who volunteer and can describe a real challenge in a few sentences.',
    'Have the consultants build on one another’s ideas rather than report advice separately.',
    'Keep the observers’ small groups separate from the client and consultants so each can speak freely.',
  ],
  attribution: {
    authors: 'Henri Lipmanowicz and Keith McCandless',
    url: WISE_CROWDS_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Bring a challenge, and be ready to ask the room for help.',
  serves: ['test'],
  tends: ['support'],
  produces: ['insights', 'takeaways'],
  accepts: ['challenge'],
  totalDurationMs: MINUTE + 3 * MINUTE + ROUNDS * ROUND_MS + 4 * MINUTE,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which takeaway will you take into {next}?',
  },
  steps: [
    {
      id: 'reflect',
      title: 'Reflect — your challenge',
      prompt:
        'What challenge do you bring? Write it in a sentence or two. If you are ready to be a client, mark yourself as ready.',
      facilitatorNote: 'One sentence is enough. The consultants will help you find the rest.',
      say: 'What challenge do you bring? Write it in a sentence or two, and mark yourself ready if you are willing to be a client.',
      grouping: { kind: 'solo' },
      durationMs: MINUTE,
      artifacts: [
        {
          id: 'challenge',
          kind: { kind: 'notes', statuses: ['ready'], marker: 'author' },
          scope: 'participant',
          carry: 'own',
          label: 'My challenge',
        },
      ],
      visibility: 'group',
      surface: { component: 'spotlight-stage', artifacts: ['challenge'] },
    },
    {
      id: 'select',
      title: 'Select — choose the clients',
      prompt:
        'Volunteers’ challenges are up. Choose up to three clients, in the order they should go.',
      facilitatorNote: 'Pick the first client now. The others can be chosen as the rounds go.',
      say: 'Here are the volunteers’ challenges. Let’s choose up to three clients, in the order they will go.',
      grouping: ALL,
      durationMs: 3 * MINUTE,
      roles: { round: 0, pick: 'chosen' },
      artifacts: [
        {
          id: 'challenge',
          kind: { kind: 'notes' },
          scope: 'participant',
          carry: 'own',
          carryStatus: ['ready'],
          label: 'My challenge',
        },
      ],
      visibility: 'all',
      surface: { component: 'spotlight-stage', artifacts: ['challenge'] },
    },
    ...Array.from({ length: ROUNDS }, (_, index) => roundSteps(index + 1)).flat(),
    {
      id: 'closing',
      title: 'Closing — with the room',
      prompt:
        'Share one insight about what Wise Crowds made possible for the clients and the consultants.',
      facilitatorNote:
        'A few insights are enough. Clients keep their takeaways; insights are for the room.',
      say: 'Share one insight about what Wise Crowds made possible for the clients or the consultants.',
      grouping: ALL,
      durationMs: 4 * MINUTE,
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
export const wiseCrowdsDefinition = structureDefinitionSchema.parse(wiseCrowds);
