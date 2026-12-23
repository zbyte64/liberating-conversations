/**
 * Peer Appreciation, as data (ADR 0043).
 *
 * **Our own words.** A room names what each person brings: every person writes a short line
 * in every other person's row of a grid, then the room reads the wall together. The grid is
 * the write-for-your-neighbour shape (`others-rows`), with rows for the people in the room.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Reference link for our own pattern. */
export const PEER_APPRECIATION_URL = 'https://www.liberatingstructures.com/';

/** The structure id used in sessions, strings and exports. */
export const PEER_APPRECIATION_ID = 'peer-appreciation';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const APPRECIATIONS: ArtifactInput = {
  id: 'appreciations',
  kind: {
    kind: 'grid',
    rows: { kind: 'people' },
    columns: [
      {
        id: 'value',
        label: 'What I value in you',
        prompt: 'One thing this person brings',
        cell: 'text',
      },
    ],
    write: 'others-rows',
  },
  scope: 'participant',
  carry: 'own',
  label: 'Appreciations',
};

/**
 * Peer Appreciation.
 *
 * Steps: write one line in every other person's row → read the wall, starting with your own
 * row.
 */
export const peerAppreciation: StructureInput = {
  id: PEER_APPRECIATION_ID,
  title: 'Peer Appreciation',
  summary:
    'Every person writes one line in everyone else’s row about what that person brings. Then the room reads the wall together, each person starting with their own row.',
  promise:
    'Name what each person brings, and let everyone read the appreciation the room wrote for them.',
  tips: [
    'Ask people to write for everyone in the room, not only for the people they work with most closely.',
    'Keep each line specific: name something the person said or did rather than a general trait.',
    'Give everyone a quiet minute with their own row before the room speaks; never put a person on the spot to respond.',
  ],
  attribution: {
    authors: 'Liberating Conversations',
    url: PEER_APPRECIATION_URL,
    note: 'Our own peer-appreciation grid for this app; it borrows the round-robin appreciation idea and claims no earlier origin.',
  },
  invitation: 'What does each person in this room bring that you want to name?',
  serves: ['connect'],
  tends: ['recognition'],
  produces: ['appreciations'],
  totalDurationMs: 4 * MINUTE + 3 * MINUTE,
  steps: [
    {
      id: 'write',
      title: 'Name what you value',
      prompt:
        'Write one short line in every other person’s row: what they bring that you want to name. Your own row is for others to fill.',
      facilitatorNote:
        'Everyone writes in everyone else’s row except their own. The grid shows whose row is whose; each line stays short.',
      say: 'Write one short line in every other person’s row: what they bring that you want to name.',
      grouping: { kind: 'all' },
      durationMs: 4 * MINUTE,
      rounds: 1,
      artifacts: [APPRECIATIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'grid-board', artifacts: ['appreciations'] },
    },
    {
      id: 'read',
      title: 'Read your row',
      prompt:
        'Read the wall of appreciation. Find your own row first, then read what the room wrote for others.',
      facilitatorNote:
        'Give people a quiet minute with their own row before anyone speaks. Nobody has to read every line aloud.',
      say: 'Read the wall of appreciation. Find your own row first, then read what the room wrote for others.',
      grouping: { kind: 'all' },
      durationMs: 3 * MINUTE,
      rounds: 1,
      artifacts: [APPRECIATIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'grid-board', artifacts: ['appreciations'], readOnly: true },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const peerAppreciationDefinition = structureDefinitionSchema.parse(peerAppreciation);
