/**
 * The Social Network Webbing structure, as data (VISUAL_LIBRARIES §5 step 4, the canvas family).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: the group names the roles that matter, then places the people it knows on rings
 * around its own core, draws the links between them, and closes the triangles by introducing
 * two people who share a contact. Each person's notes, links and commitments stay on their own
 * map; the room then lays the maps side by side. The map is a `network-map` surface.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Social Network Webbing. */
export const SOCIAL_NETWORK_WEBBING_URL =
  'https://www.liberatingstructures.com/social-network-webbing';

/** The structure id used in sessions, strings and exports. */
export const SOCIAL_NETWORK_WEBBING_ID = 'social-network-webbing';

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const ROLES: ArtifactInput = {
  id: 'roles',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'Roles',
};

const PEOPLE: ArtifactInput = {
  id: 'people',
  kind: { kind: 'notes', attachTo: 'roles' },
  scope: 'participant',
  carry: 'own',
  label: 'People',
};

const LINKS: ArtifactInput = {
  id: 'links',
  kind: { kind: 'links', between: 'people', relations: ['knows', 'influences', 'advises'] },
  scope: 'participant',
  carry: 'own',
  label: 'Connections',
};

const COMMITMENTS: ArtifactInput = {
  id: 'commitments',
  kind: { kind: 'notes', attachTo: 'links' },
  scope: 'participant',
  carry: 'own',
  label: 'Commitments',
};

const INTRODUCTIONS: ArtifactInput = {
  id: 'introductions',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'own',
  label: 'First introduction',
};

/**
 * Social Network Webbing.
 *
 * Steps: the roles that matter → us at the core → who we know → who is missing → who knows
 * whom → close the triangles → maps side by side.
 */
export const socialNetworkWebbing: StructureInput = {
  id: SOCIAL_NETWORK_WEBBING_ID,
  title: 'Social Network Webbing',
  summary:
    'Name the roles that matter, place the people you know on rings around the group’s core, draw who knows whom, close the triangles by introducing people who share a contact, and compare the maps side by side.',
  promise:
    'Map who is connected to the work, who is missing, and the introductions that would close the gap.',
  tips: [
    'Name roles before names; it keeps the map about what the work needs rather than who is in the room.',
    'Put people you do not yet know on the outer ring; the gaps show where the network needs to grow.',
    'End each introduction with one person and a date, so a new connection does not stay a wish.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: SOCIAL_NETWORK_WEBBING_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Who is already connected to what we are trying to do, and who could be?',
  serves: ['understand'],
  tends: ['roles', 'collaborate'],
  produces: ['commitments', 'people'],
  accepts: ['roles'],
  totalDurationMs: (8 + 3 + 10 + 10 + 7 + 12 + 5) * 60_000,
  steps: [
    {
      id: 'roles',
      title: '1 — Roles that matter',
      prompt:
        'Name the roles that matter for what this group is doing, one per card: the funder, the user, the team lead, the neighbour. These are the legend your map is coloured by.',
      facilitatorNote: 'Roles describe what a person does for the work, not who they are.',
      say: 'Name the roles that matter for this work, one per card: the funder, the user, the team lead, the neighbour. These become the legend for your map.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 8 * 60_000,
      artifacts: [ROLES],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'network-map', artifacts: ['roles'] },
    },
    {
      id: 'core',
      title: '2 — Us at the core',
      prompt:
        'Place the names of this group at the centre of your map, one per card, and give each a role. The core is the people already doing the work together.',
      facilitatorNote: 'Keep the core to the group in the room. Others come in on the next rings.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 3 * 60_000,
      artifacts: [ROLES, PEOPLE],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'network-map', artifacts: ['roles', 'people'] },
    },
    {
      id: 'immediate',
      title: '3 — Who we know',
      prompt:
        'Place the people you know and can reach on the immediate ring around the core. Each card is one person and their role.',
      facilitatorNote:
        'Ask for people who could be reached this month, not everyone anyone has ever met.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 10 * 60_000,
      artifacts: [ROLES, PEOPLE],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'network-map', artifacts: ['roles', 'people'] },
    },
    {
      id: 'periphery',
      title: '4 — Who is missing',
      prompt:
        'Place the people who are missing or hard to reach on the outer ring. These are the people the work needs and does not yet have.',
      facilitatorNote: 'Name the missing role first, then the person who might hold it.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 10 * 60_000,
      artifacts: [ROLES, PEOPLE],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'network-map', artifacts: ['roles', 'people'] },
    },
    {
      id: 'connect',
      title: '5 — Who knows whom',
      prompt:
        'Draw a link between two people on the map who know each other, and name the relation: knows, influences or advises. One link per pair and relation.',
      facilitatorNote: 'Links describe what is true now, not what would be nice.',
      say: 'Draw a link between two people on your map who know each other, and name the relation: knows, influences or advises. Describe what is true now.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 7 * 60_000,
      artifacts: [ROLES, PEOPLE, LINKS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'network-map', artifacts: ['roles', 'people', 'links'] },
    },
    {
      id: 'weave',
      title: '6 — Close the triangles',
      prompt:
        'Look for two people on your map who share a contact but do not know each other. Introduce them: write the commitment on the link that would join them, and say what you will do to make the introduction.',
      facilitatorNote: 'A commitment is one line and one person who will act on it this week.',
      say: 'Find two people who share a contact but do not know each other. Write the introduction you will make, on the link that would join them.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 12 * 60_000,
      artifacts: [ROLES, PEOPLE, LINKS, COMMITMENTS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'network-map',
        artifacts: ['roles', 'people', 'links', 'commitments'],
        weaveFrom: 'weave',
      },
    },
    {
      id: 'room',
      title: '7 — Maps side by side',
      prompt:
        'Every group’s map, roles, links and commitments are now side by side. Where do the maps show the same gap? Agree on the introduction the room will make first.',
      facilitatorNote:
        'Close by naming who makes the first introduction, and by when the room will check it was made.',
      say: 'Every group’s map is side by side. Where do we see the same gap? Agree on the first introduction the room will make.',
      grouping: { kind: 'groupsOf', min: 4, max: 8 },
      durationMs: 5 * 60_000,
      artifacts: [ROLES, PEOPLE, LINKS, COMMITMENTS, INTRODUCTIONS],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'network-map',
        artifacts: ['roles', 'people', 'links', 'commitments', 'introductions'],
        weaveFrom: 'weave',
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const socialNetworkWebbingDefinition = structureDefinitionSchema.parse(socialNetworkWebbing);
