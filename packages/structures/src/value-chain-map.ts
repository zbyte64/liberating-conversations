/**
 * Value Chain Map, as data (ADR 0035 §2, §14).
 *
 * **Attribution and license.** Adapted with attribution from Simon Wardley’s value chain
 * mapping material, which is CC BY-SA 4.0; these steps and words are ours for this app (see
 * ADR 0029 and `NOTICE`).
 *
 * The shape: list the components needed to deliver what the user needs, place them together on
 * a map of evolution (four stops, from genesis to commodity) against visibility to the user,
 * then draw which component depends on which.
 */
import { VALUE_CHAIN_BOARD_SVG } from './boards/value-chain.js';
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Simon Wardley's mapping material (CC BY-SA 4.0). */
export const VALUE_CHAIN_MAP_URL = 'https://learnwardleymapping.com/';

/** The structure id used in sessions, strings and exports. */
export const VALUE_CHAIN_MAP_ID = 'value-chain-map';

const MINUTE = 60_000;

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const COMPONENTS: ArtifactInput = {
  id: 'components',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'group',
  multiple: true,
  label: 'Component',
};

const POSITIONS: ArtifactInput = {
  id: 'positions',
  kind: { kind: 'placement', of: 'components', axes: ['evolution', 'visibility'] },
  scope: 'group',
  carry: 'group',
  label: 'Our placement',
};

const DEPENDENCIES: ArtifactInput = {
  id: 'dependencies',
  kind: { kind: 'links', between: 'components', relations: ['depends-on'] },
  scope: 'group',
  carry: 'group',
  label: 'Dependencies',
};

const MAP_SURFACE = {
  component: 'network-map' as const,
  board: 'value-chain',
  artifacts: ['components', 'positions', 'dependencies'],
};

/**
 * Value Chain Map.
 *
 * Steps: list the components → place them as a group on evolution against visibility → link
 * the components with `depends-on` → compare the groups’ maps in the room.
 */
export const valueChainMap: StructureInput = {
  id: VALUE_CHAIN_MAP_ID,
  title: 'Value Chain Map',
  summary:
    'List the components needed to deliver what the user needs, place them together on a map of evolution against visibility, then draw which component depends on which and compare the maps.',
  promise:
    'Map the parts that deliver what users need, how evolved each part is, and what depends on what.',
  tips: [
    'Start from what the user needs and work back through the components that deliver it.',
    'Place components as a group; disagreements about evolution and visibility are useful to air.',
    'Draw only dependencies that matter for the question, from what the user sees down to what they do not.',
  ],
  attribution: {
    authors: 'Simon Wardley (adapted)',
    url: VALUE_CHAIN_MAP_URL,
    note: 'Adapted with attribution from Simon Wardley’s value chain mapping material, CC BY-SA 4.0; these steps and words are ours for this app (see ADR 0029).',
  },
  invitation: 'What do we depend on to deliver what the user needs, and how evolved is each part?',
  boards: [
    {
      id: 'value-chain',
      title: 'The value chain map: evolution against visibility',
      svg: VALUE_CHAIN_BOARD_SVG,
      axes: [
        { id: 'evolution', label: 'Evolution', low: 'Genesis', high: 'Commodity' },
        {
          id: 'visibility',
          label: 'Visibility to the user',
          low: 'Invisible to the user',
          high: 'Visible to the user',
        },
      ],
      slots: [
        { id: 'stop-custom', text: 'Custom-built' },
        { id: 'stop-product', text: 'Product' },
      ],
    },
  ],
  serves: ['understand', 'problem'],
  tends: ['collaborate'],
  produces: ['components', 'dependencies', 'positions'],
  accepts: ['components'],
  totalDurationMs: 5 * MINUTE + 10 * MINUTE + 10 * MINUTE + 5 * MINUTE,
  steps: [
    {
      id: 'components',
      title: 'List the components',
      prompt:
        'Write the components needed to deliver what the user needs: the services, activities, parts and people. One component per card.',
      facilitatorNote:
        'Start from the user’s need and work back through what each component requires.',
      say: 'Write the components needed to deliver what the user needs: services, activities, parts and people. One component per card.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [COMPONENTS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
    },
    {
      id: 'place',
      title: 'Place the components',
      prompt:
        'As a group, place every component on the map: further right the more evolved it is (from genesis through custom-built and product to commodity), further up the more visible it is to the user. Any member of the group may move any card.',
      facilitatorNote:
        'Name the axes and the four evolution stops once: genesis, custom-built, product and commodity. Ask the group to agree where each component sits, not to average private dots, and credit Simon Wardley when explaining the map.',
      say: 'As a group, place every component: further right is more evolved, from genesis to commodity; further up is more visible to the user.',
      grouping: { kind: 'groupsOf', min: 3, max: 6 },
      durationMs: 10 * MINUTE,
      rounds: 1,
      artifacts: [COMPONENTS, POSITIONS],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'placement-board',
        board: 'value-chain',
        artifacts: ['components', 'positions'],
      },
    },
    {
      id: 'links',
      title: 'Draw dependencies',
      prompt:
        'Draw a depends-on link when one component needs another to work. Every link joins two components on the map and names the relation `depends-on`.',
      facilitatorNote:
        'A dependency points from what depends toward what it depends on; ask why before adding or challenging one. Follow the chain from what the user sees down to what is invisible.',
      say: 'Draw a depends-on link whenever one component needs another to work. Follow the chain from what the user sees down to what is invisible.',
      grouping: { kind: 'groupsOf', min: 3, max: 6 },
      durationMs: 10 * MINUTE,
      rounds: 1,
      artifacts: [COMPONENTS, POSITIONS, DEPENDENCIES],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { ...MAP_SURFACE, weaveFrom: 'links' },
    },
    {
      id: 'compare',
      title: 'Compare the maps',
      prompt:
        'Every group’s map is side by side. Where do the maps agree on what is commodity and what is custom? Which dependency would the room tackle first?',
      facilitatorNote:
        'Ask what sits high and left (visible to the user, not yet evolved) and what depends on it. Close by naming the first dependency the room will examine.',
      say: 'Every group’s map is side by side. Where do we agree on what is commodity and what is custom? Which dependency should we examine first?',
      grouping: { kind: 'all' },
      durationMs: 5 * MINUTE,
      rounds: 1,
      artifacts: [COMPONENTS, POSITIONS, DEPENDENCIES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { ...MAP_SURFACE, weaveFrom: 'links' },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const valueChainMapDefinition = structureDefinitionSchema.parse(valueChainMap);
