/**
 * Spiral Journal as data (Phase 8, the first of the catalog's backlog structures).
 *
 * The shape: a personal journal drawn as a spiral. Each person folds a sheet into four
 * quarters and draws a spiral outward from the centre, then answers four prompts, one per
 * quarter, in clockwise order. They reread, circle the one or two ideas that stand out in each
 * quarter, and pairs or trios share only those circled ideas. The room closes with a few
 * insights shared on the wall.
 *
 * The journal is one `journal` artifact carried through the prompt, circle and share steps:
 * each card keeps the quarter it was written in, and the share step carries only the cards
 * circled in the circle step, so uncircled cards never reach a partner.
 */
import { SPIRAL_JOURNAL_BOARD_SVG, SPIRAL_PAGE_BOARD_SVG } from './boards/spiral-journal.js';
import { structureDefinitionSchema } from './schema.js';
import type { Zone } from '@libcon/protocol';
import type { StructureInput } from './schema.js';

/** Canonical Liberating Structures page for Spiral Journal. */
export const SPIRAL_JOURNAL_URL = 'https://www.liberatingstructures.com/spiral-journal';

/** The structure id used in sessions, strings and exports. */
export const SPIRAL_JOURNAL_ID = 'spiral-journal';

/** The four quarters of the journal page, in the order the prompts fill them (ADR 0040 §6). */
const SPIRAL_ZONES: readonly Zone[] = [
  { id: 'top-left', label: 'Protect' },
  { id: 'top-right', label: 'Resist' },
  { id: 'bottom-right', label: 'Invent' },
  { id: 'bottom-left', label: 'Let go' },
];

const zones = (): Zone[] => SPIRAL_ZONES.map((zone) => ({ ...zone }));

/**
 * Spiral Journal.
 *
 * - **Spiral** (solo): draw the spiral on the four-quarter template; nothing is stored.
 * - **Protect, Resist, Invent, Let go** (solo, two minutes each): one card per idea, each
 *   written into its quarter and kept there in later steps.
 * - **Circle** (solo): mark the one or two ideas per quarter that stand out. Only the author
 *   may mark a card.
 * - **Share** (pairs or trios): each person shares their circled cards; the carry filter makes
 *   sure only those cards are in this step.
 * - **Insights** (the room): a few insights, on the Chatterfall wall.
 */
export const spiralJournal: StructureInput = {
  id: SPIRAL_JOURNAL_ID,
  title: 'Spiral Journal',
  summary:
    'Draw a spiral, then answer four questions in its quarters: what must we protect, resist, invent and let go of? Circle the ideas that stand out, share only those in pairs, and close with insights for the room.',
  promise:
    'Four quiet questions in a spiral page reveal what to protect, resist, invent and let go.',
  tips: [
    'Keep the room quiet and give each prompt its full two minutes; stillness is what lets the inner answer surface.',
    'Write one idea per card and circle only one or two per quarter, so the share stays sharp.',
    'Share only what you circled; the rest of the page belongs to you.',
  ],
  attribution: {
    authors: 'Fisher Qua and Anna Jackson, with inspiration from Lynda Barry',
    url: SPIRAL_JOURNAL_URL,
    note: 'The pattern restated in our own words for this app, with the canonical page linked for the original.',
  },
  invitation: 'Take one question you keep returning to, and spiral in on it.',
  serves: ['divided'],
  tends: ['health'],
  produces: ['insights'],
  totalDurationMs: 120_000 + 4 * 120_000 + 120_000 + 180_000 + 180_000,
  summaryScreen: {
    title: 'Before the next structure',
    prompt: 'Which of the ideas you circled should {next} start from?',
  },
  boards: [
    {
      id: 'spiral-journal',
      title: 'The Spiral Journal: four quarters around a spiral',
      svg: SPIRAL_JOURNAL_BOARD_SVG,
    },
    {
      id: 'spiral-page',
      title: 'The Spiral Journal: the spiral to draw',
      svg: SPIRAL_PAGE_BOARD_SVG,
    },
  ],
  steps: [
    {
      id: 'spiral',
      title: 'Spiral — draw your spiral',
      prompt:
        'Fold a sheet into four quarters and put a dot in the centre. From the dot, draw one tight spiral outward until it reaches the edge. The four quarters are the four questions you will answer next.',
      facilitatorNote:
        'All spirals are perfect, whether neat or wobbly. Keep the room quiet while people draw.',
      say: 'Fold your sheet into four quarters and draw one tight spiral from the centre to the edge. The four quarters are the four questions ahead.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [],
      visibility: 'group',
      surface: { component: 'template-board', board: 'spiral-page', pages: true },
    },
    {
      id: 'protect',
      title: 'Protect — what must we protect?',
      prompt:
        'What must we protect? Write what matters and must not be lost, one idea per card. Put it in the top-left quarter.',
      facilitatorNote: 'No interruptions. Ask for one idea per card, and keep them short.',
      say: 'What must we protect? Write what matters and must not be lost, one idea per card, in the top-left quarter.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My journal',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
        activeZone: 'top-left',
      },
    },
    {
      id: 'resist',
      title: 'Resist — what must we resist?',
      prompt:
        'What must we resist? Write what pulls us off course or what we will refuse, one idea per card. Put it in the top-right quarter.',
      facilitatorNote: 'Resist is not the same as protect: keep these two prompts apart.',
      say: 'What must we resist? Write what pulls us off course or what we will refuse, in the top-right quarter.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My journal',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
        activeZone: 'top-right',
      },
    },
    {
      id: 'invent',
      title: 'Invent — what must we invent?',
      prompt:
        'What must we invent? Write what does not exist yet and that we need, one idea per card. Put it in the bottom-right quarter.',
      facilitatorNote: 'Invent is for what is missing, not for what is already on the table.',
      say: 'What must we invent? Write what does not exist yet and that we need, in the bottom-right quarter.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My journal',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
        activeZone: 'bottom-right',
      },
    },
    {
      id: 'let-go',
      title: 'Let go — what must we let go of?',
      prompt:
        'What must we let go of? Write what we have carried for too long and that no longer serves us, one idea per card. Put it in the bottom-left quarter.',
      facilitatorNote: 'Let go is the last quarter: finish the spiral before you reread it.',
      say: 'What must we let go of? Write what we have carried too long and no longer serves us, in the bottom-left quarter.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My journal',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
        activeZone: 'bottom-left',
      },
    },
    {
      id: 'circle',
      title: 'Circle — reread and circle',
      prompt:
        'Reread your page and circle one or two ideas in each quarter that stand out or surprise you. Circling is your choice: you decide what the others will see.',
      facilitatorNote:
        'Circle one or two per quarter, not every card. Ask people to read the whole page before they choose.',
      say: 'Reread your page and circle one or two ideas in each quarter that stand out or surprise you.',
      grouping: { kind: 'solo' },
      durationMs: 120_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', statuses: ['circled'], marker: 'author', zones: zones() },
          scope: 'participant',
          carry: 'own',
          label: 'My journal',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
      },
    },
    {
      id: 'share',
      title: 'Share — your circled ideas',
      prompt:
        'Share your circled ideas with your partner or trio, one quarter at a time. Listen for what they circled too, and where your circles differ.',
      assemblyPrompt:
        'Read the circled ideas of your partner or trio, one quarter at a time. Write a card on where your circles differ from theirs, and what they circled that you did not.',
      facilitatorNote:
        'Only circled ideas are shared here. Keep the talk on the ideas, not on the person who wrote them.',
      say: 'Share your circled ideas with your partner or trio, one quarter at a time. Listen for where your circles differ.',
      grouping: { kind: 'groupsOf', min: 2, max: 3 },
      durationMs: 180_000,
      artifacts: [
        {
          id: 'journal',
          kind: { kind: 'notes', zones: zones() },
          scope: 'participant',
          carry: 'own',
          carryStatus: ['circled'],
          label: 'My circled ideas',
        },
      ],
      visibility: 'group',
      surface: {
        component: 'template-board',
        board: 'spiral-journal',
        pages: true,
        artifacts: ['journal'],
      },
    },
    {
      id: 'insights',
      title: 'Insights — with the room',
      prompt:
        'Share one insight from your spiral with the room: an idea that connects the quarters, or a theme you heard in your pair. Put it on the wall.',
      facilitatorNote:
        'A few insights are enough. Look for themes across the groups rather than a list of every idea.',
      say: 'Share one insight from your spiral with the room: an idea that connects the quarters, or a theme you heard.',
      grouping: { kind: 'all' },
      durationMs: 180_000,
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
export const spiralJournalDefinition = structureDefinitionSchema.parse(spiralJournal);
