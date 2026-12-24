/**
 * The nine shipped structures of ADR 0035: each parses against the schema, declares `serves`
 * and `produces`, and exercises its ADR primitive in the plan the summariser builds.
 */
import { describe, expect, it } from 'vitest';

import {
  BRAINWRITING_ROUND_ID,
  CONSENT_ROUND_ID,
  FISHBOWL_ID,
  IMPACT_EFFORT_MAP_ID,
  LEAN_COFFEE_ID,
  NINE_WHYS_ID,
  NEXT_STEP_ID,
  STATEMENT_BUILDER_ID,
  STRUCTURES,
  VALUE_CHAIN_MAP_ID,
  findStructure,
  resolvedHold,
  resolvedReveal,
  stepBoard,
  structureDefinitionSchema,
  summarizeStructure,
  type StructureDefinition,
} from '../src/index.js';

const SHIPPED_IDS = [
  LEAN_COFFEE_ID,
  IMPACT_EFFORT_MAP_ID,
  CONSENT_ROUND_ID,
  NINE_WHYS_ID,
  FISHBOWL_ID,
  BRAINWRITING_ROUND_ID,
  STATEMENT_BUILDER_ID,
  VALUE_CHAIN_MAP_ID,
  NEXT_STEP_ID,
];

function definitionOf(id: string): StructureDefinition {
  const structure = findStructure(id);
  if (!structure) throw new Error(`no structure ${id}`);
  return structure;
}

function planOf(id: string) {
  return summarizeStructure(definitionOf(id));
}

function stepOf(definition: StructureDefinition, id: string) {
  const step = definition.steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`${definition.id} has no step ${id}`);
  return step;
}

function artifactOf(step: StructureDefinition['steps'][number], id: string) {
  const artifact = step.artifacts.find((candidate) => candidate.id === id);
  if (!artifact) throw new Error(`${step.id} has no artifact ${id}`);
  return artifact;
}

describe('ADR 0035 shipped structures', () => {
  it('writes no raw {slot} token into any text a person reads', () => {
    const rawToken = /\{[a-z][\w-]*\}/g;
    const tokenNames = (text: string): string[] =>
      [...text.matchAll(rawToken)].map((match) => match[0].slice(1, -1));
    const stringsOf = (
      value: unknown,
      path: readonly string[] = [],
    ): { readonly path: string; readonly text: string }[] => {
      if (typeof value === 'string') return [{ path: path.join('.'), text: value }];
      if (Array.isArray(value)) {
        return value.flatMap((entry, index) => stringsOf(entry, [...path, String(index)]));
      }
      if (value !== null && typeof value === 'object') {
        return Object.entries(value).flatMap(([key, entry]) => stringsOf(entry, [...path, key]));
      }
      return [];
    };

    for (const structure of STRUCTURES) {
      for (const { path, text } of stringsOf(structure)) {
        const segments = path.split('.');
        // The assembly template itself is slot grammar: the sentence is filled from the cards.
        if (segments.at(-1) === 'sentence') continue;
        // The closing summary is filled by the engine from the string's titles.
        if (segments.includes('summaryScreen')) {
          expect(
            tokenNames(text).filter((name) => name !== 'structure' && name !== 'next'),
            `${structure.id}.${path}: ${text}`,
          ).toEqual([]);
          continue;
        }
        // A generated SVG board references zones through data-text, not human copy.
        if (segments.at(-1) === 'svg') continue;
        expect(tokenNames(text), `${structure.id}.${path}: ${text}`).toEqual([]);
      }
    }
  });
  it('ships every table entry, each parsing and declaring serves and produces', () => {
    for (const id of SHIPPED_IDS) {
      const structure = findStructure(id);
      expect(structure, id).toBeDefined();
      expect(structureDefinitionSchema.safeParse(structure).success, id).toBe(true);
      expect(structure?.serves?.length, id).toBeGreaterThan(0);
      expect(structure?.produces?.length, id).toBeGreaterThan(0);
    }
  });
});

describe('Lean Coffee (§6)', () => {
  const definition = definitionOf(LEAN_COFFEE_ID);

  it('writes and introduces topics, then holds a dot vote until step end', () => {
    expect(definition.steps.map((step) => step.id)).toEqual([
      'topics',
      'introduce',
      'vote',
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
    ]);
    const topics = artifactOf(stepOf(definition, 'topics'), 'topics');
    expect(topics).toMatchObject({ kind: { kind: 'notes' }, scope: 'participant', carry: 'group' });
    const dots = artifactOf(stepOf(definition, 'vote'), 'topic-dots');
    expect(dots.kind).toMatchObject({ kind: 'votes', allocation: 3 });
    expect(resolvedHold(dots)).toBe(true);
    expect(resolvedReveal(dots)).toBe('step-end');
    const plan = planOf(LEAN_COFFEE_ID);
    expect(
      plan.steps.find((step) => step.id === 'vote')?.artifacts.find((a) => a.id === 'topic-dots'),
    ).toMatchObject({ kind: 'votes', jar: 3, held: true, reveal: 'step-end' });
  });

  it('runs timed rounds with a public keep-going / move-on choice and the topic queue', () => {
    const topics = artifactOf(stepOf(definition, 'topics'), 'topics');
    if (topics.kind.kind !== 'notes') throw new Error('Lean Coffee topics are notes');
    expect(topics.kind.zones?.map((zone) => zone.id)).toEqual([
      'to-discuss',
      'discussing',
      'discussed',
    ]);
    expect(topics.kind.zones?.every((zone) => zone.prompt !== undefined)).toBe(true);
    const board = definition.boards?.find((candidate) => candidate.id === 'lanes');
    expect(board?.svg).toContain('data-zone="to-discuss"');
    expect(board?.svg).toContain('data-zone="discussing"');
    expect(board?.svg).toContain('data-zone="discussed"');
    expect(board?.svg).toContain('data-text="zone.discussing"');
    for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) {
      const step = stepOf(definition, id);
      const poll = artifactOf(step, 'poll');
      expect(poll.kind).toMatchObject({
        kind: 'choice',
        of: 'topics',
        options: [
          { id: 'keep-going', label: 'Keep going' },
          { id: 'move-on', label: 'Move on' },
        ],
      });
      expect(poll.held).toBe(false);
      expect(resolvedHold(poll)).toBe(false);
      expect(step.durationMs).toBe(6 * 60_000);
      expect(step.surface?.component).toBe('topic-queue');
      expect(step.surface?.board).toBe('lanes');
    }
    expect(definition.steps.every((step) => step.surface?.component === 'topic-queue')).toBe(true);
    expect(definition.steps.every((step) => step.surface?.board === 'lanes')).toBe(true);
    expect(definition.attribution.authors).toMatch(/Benson.*Lightsmith/);
  });
});

describe('Impact & Effort Map', () => {
  const definition = definitionOf(IMPACT_EFFORT_MAP_ID);

  it('places cards independently on a four-quadrant plane and holds until step end', () => {
    const options = artifactOf(stepOf(definition, 'options'), 'options');
    expect(options.multiple).toBe(true);
    const plan = planOf(IMPACT_EFFORT_MAP_ID);
    expect(
      plan.steps.find((step) => step.id === 'options')?.artifacts.find((a) => a.id === 'options'),
    ).toMatchObject({ multiple: true });
    const place = stepOf(definition, 'place');
    const placements = artifactOf(place, 'placements');
    expect(placements.scope).toBe('participant');
    expect(placements.kind).toMatchObject({
      kind: 'placement',
      of: 'options',
      axes: ['effort', 'impact'],
    });
    expect(resolvedHold(placements)).toBe(true);
    expect(resolvedReveal(placements)).toBe('step-end');
    if (options.kind.kind !== 'notes') throw new Error('options are notes');
    expect(options.kind.zones?.map((zone) => zone.id)).toEqual([
      'quick-wins',
      'big-bets',
      'fill-ins',
      'thankless',
    ]);
    const board = stepBoard(definition, place);
    if (board === undefined) throw new Error('impact-effort needs a board');
    expect(board.id).toBe('impact-effort');
    expect(board.axes?.map((axis) => [axis.id, axis.label, axis.low, axis.high])).toEqual([
      ['effort', 'Effort', 'Low effort', 'High effort'],
      ['impact', 'Impact', 'Low impact', 'High impact'],
    ]);
    expect(board.svg).toContain('data-axis="effort"');
    expect(board.svg).toContain('data-axis="impact"');
    expect(board.svg).toContain('data-text="zone.quick-wins"');
    expect(place.surface?.component).toBe('placement-board');
    expect(place.surface?.board).toBe('impact-effort');
    expect(definition.steps.some((step) => step.id === 'reveal')).toBe(true);
    expect(
      plan.steps.find((step) => step.id === 'place')?.artifacts.find((a) => a.id === 'placements'),
    ).toMatchObject({
      kind: 'placement',
      of: 'options',
      axes: ['effort', 'impact'],
      held: true,
      reveal: 'step-end',
    });
  });
});

describe('Consent Round v2 (§7, §8, ADR 0049)', () => {
  const definition = definitionOf(CONSENT_ROUND_ID);

  it('composes versioned proposals with driver, review and lazy-consent rule fields', () => {
    const proposals = artifactOf(stepOf(definition, 'propose'), 'proposals');
    expect(proposals.kind).toMatchObject({
      kind: 'notes',
      prefix: 'We propose that ',
      versioned: true,
      review: true,
      driver: true,
      rules: ['lazy-consent'],
    });
    expect(proposals.multiple).toBe(true);
    const plan = planOf(CONSENT_ROUND_ID);
    expect(
      plan.steps.find((step) => step.id === 'propose')?.artifacts.find((a) => a.id === 'proposals'),
    ).toMatchObject({
      multiple: true,
      versioned: true,
      review: true,
      driver: true,
      rules: ['lazy-consent'],
    });
  });

  it('asks clarifying questions, holds reactions and consent, and routes not-yet back to questions', () => {
    expect(artifactOf(stepOf(definition, 'clarify'), 'questions').kind).toMatchObject({
      kind: 'notes',
      attachTo: 'proposals',
    });
    const reactions = artifactOf(stepOf(definition, 'reactions'), 'reactions');
    expect(reactions.kind).toMatchObject({ kind: 'notes', attachTo: 'proposals' });
    expect(resolvedHold(reactions)).toBe(true);
    expect(resolvedReveal(reactions)).toBe('step-end');
    const verdict = artifactOf(stepOf(definition, 'consent'), 'verdict');
    expect(verdict.kind).toMatchObject({
      kind: 'choice',
      of: 'proposals',
      consent: true,
      options: [
        { id: 'agree', label: 'Agree' },
        { id: 'not-yet', label: 'Not yet' },
        { id: 'object', label: 'Object' },
      ],
    });
    expect(resolvedHold(verdict)).toBe(true);
    expect(resolvedReveal(verdict)).toBe('step-end');
    expect(stepOf(definition, 'consent').loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'clarify',
      resolve: 'resolve',
      max: 3,
    });
    const plan = planOf(CONSENT_ROUND_ID);
    expect(
      plan.steps.find((step) => step.id === 'consent')?.artifacts.find((a) => a.id === 'verdict'),
    ).toMatchObject({
      kind: 'choice',
      of: 'proposals',
      consent: true,
      held: true,
      reveal: 'step-end',
    });
    expect(plan.steps.find((step) => step.id === 'consent')?.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'clarify',
      resolve: 'resolve',
      max: 3,
    });
  });

  it('resolves objections with amendments and a strategy choice, then re-consents only unresolved proposals', () => {
    const resolve = stepOf(definition, 'resolve');
    expect(artifactOf(resolve, 'amendments').kind).toMatchObject({
      kind: 'notes',
      attachTo: 'proposals',
    });
    expect(artifactOf(resolve, 'verdict').held).toBe(false);
    expect(artifactOf(resolve, 'strategy').kind).toMatchObject({
      kind: 'choice',
      of: 'amendments',
      options: [
        { id: 'modify', label: 'Modify the proposal' },
        { id: 'shorter-term', label: 'Shorten the term' },
        { id: 'measure', label: 'Measure the concern' },
        { id: 'defer', label: 'Defer' },
      ],
    });
    const reconsent = stepOf(definition, 'reconsent');
    expect(artifactOf(reconsent, 'reconsent').kind).toMatchObject({
      kind: 'choice',
      of: 'proposals',
      consent: true,
    });
    expect(resolvedHold(artifactOf(reconsent, 'reconsent'))).toBe(true);
    expect(reconsent.loop).toEqual({
      while: 'consent-unresolved',
      proposals: 'proposals',
      questions: 'clarify',
      resolve: 'resolve',
      onlyUnresolved: true,
      max: 3,
    });
    expect(definition.steps.every((step) => step.surface?.component === 'verdict-board')).toBe(
      true,
    );
  });

  it('records agreed proposals as decisions and says what consent means', () => {
    const decide = stepOf(definition, 'decide');
    expect(artifactOf(decide, 'decisions').kind).toMatchObject({ kind: 'notes' });
    expect(decide.recordDecisions).toBe('proposals');
    expect(definition.tips?.join(' ')).toMatch(/can live with/i);
    expect(definition.attribution.note).toMatch(/CC BY-SA 4\.0/);
  });
});

describe('Nine Whys (§4)', () => {
  const definition = definitionOf(NINE_WHYS_ID);

  it('builds a self-attached chain capped at nine cards on the chain ladder', () => {
    const whys = artifactOf(stepOf(definition, 'purpose'), 'whys');
    expect(whys.kind).toMatchObject({ kind: 'notes', attachTo: 'whys', depth: 9 });
    const whyChain = stepOf(definition, 'why-chain');
    expect(whyChain.rounds).toBe(8);
    for (const step of definition.steps) {
      expect(step.surface?.component).toBe('chain-ladder');
      expect(step.surface?.direction).toBe('down');
    }
    expect(stepOf(definition, 'share').surface).toMatchObject({ readOnly: true });
    const plan = planOf(NINE_WHYS_ID);
    expect(plan.steps[0]?.artifacts.find((a) => a.id === 'whys')).toMatchObject({
      attachTo: 'whys',
      depth: 9,
    });
    expect(plan.steps[0]?.surface).toMatchObject({
      component: 'chain-ladder',
      direction: 'down',
    });
    expect(plan.steps.find((step) => step.id === 'share')?.surface).toMatchObject({
      component: 'chain-ladder',
      direction: 'down',
      readOnly: true,
    });
    expect(definition.attribution.url).toBe('https://www.liberatingstructures.com/nine-whys');
  });
});

describe('Fishbowl (§13)', () => {
  const definition = definitionOf(FISHBOWL_ID);

  it('opens seats to anyone rather than choosing people, and draws them on the spotlight stage', () => {
    const circle = stepOf(definition, 'circle');
    expect(circle.roles).toEqual({ round: 1, pick: 'open', seats: 5 });
    expect(circle.grouping.kind).toBe('all');
    expect(circle.surface?.component).toBe('spotlight-stage');
    const plan = planOf(FISHBOWL_ID);
    expect(plan.steps.find((step) => step.id === 'circle')?.roles).toEqual({
      round: 1,
      pick: 'open',
      seats: 5,
    });
    expect(definition.attribution.url).toBe(
      'https://www.liberatingstructures.com/user-experience-fishbowl',
    );
  });
});

describe('Brainwriting Round (§9, §12)', () => {
  const definition = definitionOf(BRAINWRITING_ROUND_ID);

  it('builds on routed cards and rotates them rather than rating them', () => {
    expect(artifactOf(stepOf(definition, 'ideas'), 'ideas').multiple).toBe(true);
    for (const [id, round] of [
      ['r1', 1],
      ['r2', 2],
      ['r3', 3],
    ] as const) {
      const step = stepOf(definition, id);
      expect(step.routing).toEqual({ of: 'ideas', round, action: 'build', deal: 'rotate' });
      expect(artifactOf(step, 'builds').kind).toMatchObject({
        kind: 'notes',
        attachTo: 'ideas',
      });
      expect(step.artifacts.some((artifact) => artifact.kind.kind === 'rating')).toBe(false);
    }
    const plan = planOf(BRAINWRITING_ROUND_ID);
    expect(plan.steps.find((step) => step.id === 'r1')?.routing).toEqual({
      of: 'ideas',
      round: 1,
      action: 'build',
      deal: 'rotate',
    });
  });

  it('votes with a $100 budget in $10 chips, held until step end', () => {
    const budget = artifactOf(stepOf(definition, 'budget'), 'budget');
    expect(budget.kind).toMatchObject({
      kind: 'votes',
      allocation: 100,
      step: 10,
      maxPerEntry: 50,
    });
    expect(resolvedHold(budget)).toBe(true);
    expect(resolvedReveal(budget)).toBe('step-end');
    const plan = planOf(BRAINWRITING_ROUND_ID);
    expect(
      plan.steps.find((step) => step.id === 'budget')?.artifacts.find((a) => a.id === 'budget'),
    ).toMatchObject({
      kind: 'votes',
      jar: 100,
      step: 10,
      maxPerEntry: 50,
      held: true,
      reveal: 'step-end',
    });
  });
});

describe('Statement Builder (§8)', () => {
  const definition = definitionOf(STATEMENT_BUILDER_ID);

  it('writes slotted cards, assembles a sentence and votes per slot', () => {
    const pieces = artifactOf(stepOf(definition, 'draft'), 'pieces');
    expect(pieces.kind).toMatchObject({
      kind: 'notes',
      sentence: '{who} will {what} so that {why}',
    });
    if (pieces.kind.kind !== 'notes') throw new Error('statement builder needs notes');
    expect(pieces.kind.slots?.map((slot) => slot.id)).toEqual(['who', 'what', 'why']);

    const dots = artifactOf(stepOf(definition, 'choose'), 'slot-dots');
    expect(dots.kind).toMatchObject({ kind: 'votes', allocation: 3, perSlot: true });
    const plan = planOf(STATEMENT_BUILDER_ID);
    const planPieces = plan.steps[0]?.artifacts.find((a) => a.id === 'pieces');
    expect(planPieces).toMatchObject({
      sentence: '{who} will {what} so that {why}',
    });
    expect(planPieces?.slots?.map((slot) => slot.id)).toEqual(['who', 'what', 'why']);
    expect(
      plan.steps.find((step) => step.id === 'choose')?.artifacts.find((a) => a.id === 'slot-dots'),
    ).toMatchObject({ perSlot: true, jar: 3, held: true, reveal: 'step-end' });
    expect(definition.steps.every((step) => step.surface?.component === 'statement-builder')).toBe(
      true,
    );
  });
});

describe('Value Chain Map (§2, §14)', () => {
  const definition = definitionOf(VALUE_CHAIN_MAP_ID);

  it('collects many components per person and carries them into the map', () => {
    expect(artifactOf(stepOf(definition, 'components'), 'components').multiple).toBe(true);
    const plan = planOf(VALUE_CHAIN_MAP_ID);
    expect(
      plan.steps
        .find((step) => step.id === 'components')
        ?.artifacts.find((a) => a.id === 'components'),
    ).toMatchObject({ multiple: true });
  });

  it('places components as a group on evolution against visibility with four evolution stops', () => {
    const place = stepOf(definition, 'place');
    const positions = artifactOf(place, 'positions');
    expect(positions.scope).toBe('group');
    expect(positions.kind).toMatchObject({
      kind: 'placement',
      of: 'components',
      axes: ['evolution', 'visibility'],
    });
    const board = stepBoard(definition, place);
    if (board === undefined) throw new Error('value chain map needs a board');
    expect(board.id).toBe('value-chain');
    expect(board.axes?.map((axis) => [axis.id, axis.label, axis.low, axis.high])).toEqual([
      ['evolution', 'Evolution', 'Genesis', 'Commodity'],
      ['visibility', 'Visibility to the user', 'Invisible to the user', 'Visible to the user'],
    ]);
    expect(board.slots?.map((slot) => ('text' in slot ? slot.text : slot.from.artifact))).toEqual([
      'Custom-built',
      'Product',
    ]);
    expect(board.svg).toContain('data-axis="evolution"');
    expect(board.svg).toContain('data-text="slot.stop-custom"');
    expect(place.surface?.board).toBe('value-chain');
    const plan = planOf(VALUE_CHAIN_MAP_ID);
    const planPositions = plan.steps
      .find((step) => step.id === 'place')
      ?.artifacts.find((a) => a.id === 'positions');
    expect(planPositions).toMatchObject({
      kind: 'placement',
      of: 'components',
      axes: ['evolution', 'visibility'],
    });
    expect(planPositions).not.toHaveProperty('held');
  });

  it('links components with depends-on on the network map and credits Wardley CC BY-SA 4.0', () => {
    const links = stepOf(definition, 'links');
    expect(links.surface?.component).toBe('network-map');
    expect(links.surface?.board).toBe('value-chain');
    expect(artifactOf(links, 'dependencies').kind).toMatchObject({
      kind: 'links',
      between: 'components',
      relations: ['depends-on'],
    });
    const plan = planOf(VALUE_CHAIN_MAP_ID);
    expect(
      plan.steps
        .find((step) => step.id === 'links')
        ?.artifacts.find((a) => a.id === 'dependencies'),
    ).toMatchObject({ kind: 'links', between: 'components', relations: ['depends-on'] });
    expect(definition.attribution.authors).toMatch(/Wardley/);
    expect(definition.attribution.note).toMatch(/CC BY-SA 4\.0/);
  });
});

describe('Next Step (changed)', () => {
  const definition = definitionOf(NEXT_STEP_ID);

  it('declares commitment v2 and leaves side-board review to the Next Step screen', () => {
    const commitment = artifactOf(stepOf(definition, 'next-step'), 'my-next-step');
    expect(commitment.kind).toMatchObject({
      kind: 'commitment',
      due: true,
      joinable: true,
    });
    const plan = planOf(NEXT_STEP_ID);
    expect(plan.steps[0]?.artifacts[0]).toMatchObject({
      kind: 'commitment',
      due: true,
      joinable: true,
    });
    // A string may carry no boards at all: the prompt and the facilitator note never point
    // the room at boards the Next Step screen did not render.
    expect(definition.steps[0]?.prompt).not.toMatch(/boards/i);
    expect(definition.steps[0]?.facilitatorNote).not.toMatch(/boards/i);
    expect(definition.summaryScreen?.prompt).not.toMatch(/boards/i);
    expect(definition.summary).not.toMatch(/boards/i);
  });
});
