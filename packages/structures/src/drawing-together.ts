/**
 * The Drawing Together structure, as data (VISUAL_LIBRARIES §5 step 4, the canvas family).
 *
 * **Text and license.** The text below restates the pattern for this app in our own words. The
 * source text on liberatingstructures.com is CC BY-SA 4.0, the same license as this repository,
 * so reuse with attribution is allowed (see `NOTICE` and `docs/CONTENT_GUIDELINE.md`).
 *
 * The shape: the group first practises with five simple shapes, each with a meaning, then each
 * person makes a first and a second drawing with no words on the page. In a reading round,
 * viewers read a drawing aloud while its artist stays silent, the artist says what they meant,
 * and they swap. The group then gallery-walks the drawings and names the themes it saw.
 */
import { structureDefinitionSchema } from './schema.js';
import type { StepInput, StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Drawing Together. */
export const DRAWING_TOGETHER_URL = 'https://www.liberatingstructures.com/drawing-together';

/** The structure id used in sessions, strings and exports. */
export const DRAWING_TOGETHER_ID = 'drawing-together';

type ArtifactInput = NonNullable<StepInput['artifacts']>[number];

const DRAFT_1: ArtifactInput = {
  id: 'draft-1',
  kind: { kind: 'drawing' },
  scope: 'participant',
  carry: 'none',
  label: 'First draft',
};

const DRAFT_2: ArtifactInput = {
  id: 'draft-2',
  kind: { kind: 'drawing' },
  scope: 'participant',
  carry: 'none',
  label: 'Second draft',
};

const THEMES: ArtifactInput = {
  id: 'themes',
  kind: { kind: 'notes' },
  scope: 'participant',
  carry: 'none',
  label: 'Themes we saw',
};

/**
 * Drawing Together.
 *
 * Steps: five shapes together → first draft alone → second draft alone, using size, placement
 * and colour → read each other's drawings in rotating pairs → gallery and themes.
 */
export const drawingTogether: StructureInput = {
  id: DRAWING_TOGETHER_ID,
  title: 'Drawing Together',
  summary:
    'Practise with five simple shapes and their meanings, make two drawings alone with no words on the page, read each other’s drawings aloud in pairs, then gallery-walk the drawings and name the themes.',
  promise:
    'Draw what the group cannot yet say, then hear what others see in it and name the themes.',
  tips: [
    'Reassure people that it is not about drawing well; stick figures and simple shapes are enough.',
    'Keep all words off the page during the drawings; talking and writing pull people back to familiar answers.',
    'Hold the artist quiet while their drawing is read aloud, and let them respond only after the reading is finished.',
  ],
  attribution: {
    authors: 'Liberating Structures community',
    url: DRAWING_TOGETHER_URL,
    note: 'Part of the Liberating Structures repertoire. This definition restates the pattern in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'What do we see when we draw what we cannot yet say?',
  serves: ['ideas'],
  produces: ['themes'],
  totalDurationMs: 480_000 + 600_000 + 600_000 + 300_000 + 420_000,
  steps: [
    {
      id: 'shapes',
      title: '1 — Five shapes',
      prompt:
        'Draw each shape once, together, and say what it means. Circle: wholeness. Rectangle: stability. Triangle: goals or direction. Spiral: change. Star person: relationships and people. There are no words on the page.',
      facilitatorNote:
        'This is practice with the page and the marks. Nothing drawn here is kept as a result.',
      say: 'Let’s practise with five shapes: circle for wholeness, rectangle for stability, triangle for direction, spiral for change, star person for relationships. Draw each one with us.',
      grouping: { kind: 'all' },
      durationMs: 480_000,
      artifacts: [],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: { component: 'drawing-board' },
    },
    {
      id: 'draft-1',
      title: '2 — First draft',
      prompt:
        'Draw what this group means to you, using any of the shapes. There are no words on the page: let the drawing say it.',
      facilitatorNote:
        'Keep everyone drawing alone for the whole time. Nobody sees the others yet.',
      say: 'Draw what this group means to you, using any of the shapes. There are no words on the page; let the drawing say it.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 600_000,
      artifacts: [DRAFT_1],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'drawing-board', artifacts: ['draft-1'] },
    },
    {
      id: 'draft-2',
      title: '3 — Second draft',
      prompt:
        'Make a second drawing of the same thing. Use size, placement and colour to show depth: what is near, what is far, what matters most. Your first draft is still on the page for reference.',
      facilitatorNote: 'Ask people to change one thing about the first draft, not to start over.',
      grouping: { kind: 'solo', source: 'own' },
      durationMs: 600_000,
      artifacts: [DRAFT_2],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: { component: 'drawing-board', artifacts: ['draft-2'], drawingsFrom: ['draft-1'] },
    },
    {
      id: 'read',
      title: '4 — Read each other’s drawings',
      prompt:
        'In pairs, the viewer reads the drawing aloud while the artist stays silent. Then the artist says what they meant. Then swap, and do it again with a new partner.',
      assemblyPrompt:
        'In pairs, the viewer writes a card reading the drawing while the artist writes nothing. Then the artist writes a card saying what they meant. Then swap, and do it again with a new partner.',
      facilitatorNote:
        'The artist must not speak until the reading is done. Keep the rounds short so every pair gets through a drawing.',
      say: 'In pairs, the viewer reads the drawing aloud while the artist stays silent. Then the artist says what they meant, then swap.',
      grouping: { kind: 'rotatePairs', rotating: true, avoidRounds: 3 },
      durationMs: 300_000,
      rounds: 3,
      artifacts: [],
      visibility: 'group',
      views: ['participant', 'facilitator'],
      surface: {
        component: 'drawing-board',
        drawingsFrom: ['draft-1', 'draft-2'],
      },
    },
    {
      id: 'gallery',
      title: '5 — Gallery and themes',
      prompt:
        'Walk the gallery of everyone’s drawings. Write the themes you saw, one per card: what keeps coming back, what surprised you, what the group is carrying.',
      facilitatorNote: 'Name themes about the group, not about a person in it.',
      say: 'Walk the gallery and write the themes you see, one per card: what keeps coming back, what surprised you, what the group is carrying.',
      grouping: { kind: 'all' },
      durationMs: 420_000,
      artifacts: [THEMES],
      visibility: 'all',
      views: ['all', 'participant', 'facilitator'],
      surface: {
        component: 'drawing-board',
        artifacts: ['themes'],
        drawingsFrom: ['draft-1', 'draft-2'],
      },
    },
  ],
};

/** The definition, validated once at load (a schema mismatch throws here, not in a session). */
export const drawingTogetherDefinition = structureDefinitionSchema.parse(drawingTogether);
