import { describe, expect, it } from 'vitest';

import { SCENE_ZONES, STRUCTURES, layoutZoneIds, type Layout } from '@libcon/structures';

import { axisTemplateOf, boardTemplateOf, spiral } from '#lib/surfaces/layout';
import {
  attachmentOf,
  axisDirection,
  axisPoint,
  axisValue,
  CARD_CENTRE,
  cardZones,
  clampToZone,
  freeSpot,
  occupiedZones,
  STRADDLE,
  wrapLabel,
  zoneBox,
  zonesAt,
  type AxisTemplate,
  type BoardTemplate,
} from '#lib/surfaces/template';

const ECOCYCLE_LAYOUT: Layout = {
  kind: 'scene',
  scene: 'ecocycle',
  zones: [
    { id: 'renewal', label: 'Renewal' },
    { id: 'maturity', label: 'Maturity' },
    { id: 'creative-destruction', label: 'Creative destruction' },
    { id: 'birth', label: 'Birth' },
    { id: 'rigidity-trap', label: 'Rigidity\ntrap' },
    { id: 'scarcity-trap', label: 'Scarcity\ntrap' },
  ],
};

const AGREEMENT_LAYOUT: Layout = {
  kind: 'scene',
  scene: 'nested-corners',
  zones: [
    { id: 'simple', label: 'Simple' },
    { id: 'complicated', label: 'Complicated' },
    { id: 'complex', label: 'Complex' },
    { id: 'chaotic', label: 'Chaotic' },
  ],
  x: { low: 'Close to certainty', high: 'Far from certainty →' },
  y: { low: 'Close to agreement', high: 'Far from agreement →' },
};

const SCENARIO_LAYOUT: Layout = {
  kind: 'plane',
  x: { id: 'x', low: 'less', high: 'First axis' },
  y: { id: 'y', low: 'less', high: 'Second axis' },
  quadrants: [
    { id: 'top-left', label: 'A' },
    { id: 'top-right', label: 'B' },
    { id: 'bottom-left', label: 'C' },
    { id: 'bottom-right', label: 'D' },
  ],
  centre: { id: 'robust', label: 'Robust' },
  axesFrom: 'axis-dots',
};

const SPIRAL_LAYOUT: Layout = {
  kind: 'scene',
  scene: 'spiral',
  zones: [
    { id: 'top-left', label: 'Protect' },
    { id: 'top-right', label: 'Resist' },
    { id: 'bottom-right', label: 'Invent' },
    { id: 'bottom-left', label: 'Let go' },
  ],
};

const SPECTRUM_LAYOUT: Layout = {
  kind: 'spectrum',
  id: 'stance',
  low: 'Strongly disagree',
  high: 'Strongly agree',
};

const STAR_LAYOUT: Layout = {
  kind: 'radial',
  axes: [
    { id: 'separateness', label: 'Separateness' },
    { id: 'tuning', label: 'Tuning' },
    { id: 'action', label: 'Action' },
    { id: 'reason', label: 'Reason to\nwork together' },
  ],
};

const ECOCYCLE = boardTemplateOf(ECOCYCLE_LAYOUT) as BoardTemplate;
const AGREEMENT_CERTAINTY = boardTemplateOf(AGREEMENT_LAYOUT) as BoardTemplate;
const SCENARIO_MATRIX = boardTemplateOf(SCENARIO_LAYOUT) as BoardTemplate;
const SPIRAL_JOURNAL = boardTemplateOf(SPIRAL_LAYOUT) as BoardTemplate;
const SPECTRUM = axisTemplateOf(SPECTRUM_LAYOUT) as AxisTemplate;
const STAR = axisTemplateOf(STAR_LAYOUT) as AxisTemplate;

describe('layouts generate drawings', () => {
  it('draws exactly the zones every shipped board layout declares, with its labels', () => {
    for (const structure of STRUCTURES) {
      for (const step of structure.steps) {
        const layout = step.surface?.layout;
        if (layout === undefined) continue;
        if (layout.kind === 'grid' || layout.kind === 'plane' || layout.kind === 'scene') {
          const template = boardTemplateOf(layout);
          expect(template, `${structure.id}/${step.id}`).toBeDefined();
          expect(template?.zones.map((zone) => zone.id).sort()).toEqual(
            layoutZoneIds(layout).sort(),
          );
        }
        if (layout.kind === 'spectrum' || layout.kind === 'radial') {
          const template = axisTemplateOf(layout);
          expect(template?.axes.map((axis) => axis.id)).toEqual(
            layout.kind === 'spectrum' ? [layout.id] : layout.axes.map((axis) => axis.id),
          );
        }
      }
    }
  });

  it("draws each scene's fixed zone ids from the layout", () => {
    for (const [scene, zones] of Object.entries(SCENE_ZONES)) {
      const layout: Layout = {
        kind: 'scene',
        scene: scene as 'ecocycle' | 'nested-corners' | 'spiral',
        zones: zones.map((id) => ({ id, label: `label ${id}` })),
      };
      const template = boardTemplateOf(layout);
      expect(template?.zones.map((zone) => zone.id).sort()).toEqual([...zones].sort());
      for (const zone of template?.zones ?? []) expect(zone.label).toBe(`label ${zone.id}`);
    }
  });

  it('turns a grid into column boxes and rows into lanes with <row>-<column> cells', () => {
    const template = boardTemplateOf({
      kind: 'grid',
      columns: [
        { id: 'now', label: 'Now' },
        { id: 'next', label: 'Next' },
      ],
      rows: [
        { id: 'ours', label: 'Ours' },
        { id: 'theirs', label: 'Theirs' },
      ],
    });
    expect(template?.zones.map((zone) => zone.id)).toEqual([
      'ours-now',
      'ours-next',
      'theirs-now',
      'theirs-next',
    ]);
    const first = template?.zones[0];
    expect(first?.shape).toEqual({ kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(template?.texts?.map((text) => text.text)).toEqual([
      'Ours',
      'Theirs',
      'Now',
      'Next',
    ]);
  });

  it('turns a grid without rows into its columns', () => {
    const template = boardTemplateOf({
      kind: 'grid',
      columns: [
        { id: 'todo', label: 'To discuss' },
        { id: 'doing', label: 'Discussing' },
        { id: 'done', label: 'Discussed' },
      ],
    });
    expect(template?.zones.map((zone) => zone.id)).toEqual(['todo', 'doing', 'done']);
    expect(template?.zones[1]?.shape).toEqual({
      kind: 'rect',
      x: 1 / 3,
      y: 0,
      w: 1 / 3,
      h: 1,
    });
  });

  it('draws a plane with quadrants, a centre spot and axis stops', () => {
    const layout: Layout = {
      kind: 'plane',
      x: {
        id: 'x',
        low: 'Less',
        high: 'More',
        stops: ['Genesis', 'Custom', 'Product'],
      },
      y: {
        id: 'y',
        low: 'Low',
        high: 'High',
        stops: ['Invisible', 'Visible', 'Noticed'],
      },
      quadrants: [
        { id: 'top-left', label: 'TL' },
        { id: 'top-right', label: 'TR' },
        { id: 'bottom-left', label: 'BL' },
        { id: 'bottom-right', label: 'BR' },
      ],
      centre: { id: 'robust', label: 'Robust' },
    };
    const template = boardTemplateOf(layout);
    expect(template?.zones.map((zone) => zone.id)).toEqual([
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right',
      'robust',
    ]);
    expect(template?.zones.find((zone) => zone.id === 'robust')?.shape.kind).toBe('ellipse');
    const texts = template?.texts?.map((text) => text.text) ?? [];
    for (const word of [
      'Less',
      'More',
      'Low',
      'High',
      'Genesis',
      'Custom',
      'Product',
      'Invisible',
      'Visible',
      'Noticed',
    ]) {
      expect(texts).toContain(word);
    }
  });

  it('leaves layouts with no board drawing to their axis generator', () => {
    expect(boardTemplateOf(SPECTRUM_LAYOUT)).toBeUndefined();
    expect(boardTemplateOf(STAR_LAYOUT)).toBeUndefined();
    expect(boardTemplateOf({ kind: 'chain', direction: 'down' })).toBeUndefined();
    expect(axisTemplateOf(SCENARIO_LAYOUT)).toBeUndefined();
    expect(axisTemplateOf(undefined)).toBeUndefined();
  });

  it('places a spectrum stop list along its line and axis stops on the plane', () => {
    const spectrum = axisTemplateOf({
      kind: 'spectrum',
      id: 'stance',
      low: 'No',
      high: 'Yes',
      stops: ['No', 'Unsure', 'Yes'],
    });
    expect(spectrum?.axes.map((axis) => axis.id)).toEqual(['stance']);
    expect(spectrum?.texts?.filter((text) => text.size === 'small').map((text) => text.text)).toEqual(
      expect.arrayContaining(['No', 'Unsure', 'Yes']),
    );
  });
});

describe('the Agreement & Certainty bands', () => {
  it('nests simple, complicated, complex and chaotic out from close agreement and certainty', () => {
    expect(zonesAt(AGREEMENT_CERTAINTY, { x: 0.1, y: 0.9 })).toEqual(['simple']);
    expect(zonesAt(AGREEMENT_CERTAINTY, { x: 0.42, y: 0.9 })).toEqual(['complicated']);
    // Far from agreement, close to certainty: the band follows the larger distance.
    expect(zonesAt(AGREEMENT_CERTAINTY, { x: 0.05, y: 0.33 })).toEqual(['complex']);
    expect(zonesAt(AGREEMENT_CERTAINTY, { x: 0.9, y: 0.1 })).toEqual(['chaotic']);
  });

  it('counts a challenge on a band edge in both kinds', () => {
    expect(zonesAt(AGREEMENT_CERTAINTY, { x: 0.3 + STRADDLE / 2, y: 0.9 }).sort()).toEqual([
      'complicated',
      'simple',
    ]);
  });

  it('lets an inner band win the drop where the band boxes overlap', () => {
    const byId = new Map(AGREEMENT_CERTAINTY.zones.map((zone) => [zone.id, zone]));
    const layers = ['simple', 'complicated', 'complex', 'chaotic'].map(
      (id) => byId.get(id)?.layer ?? 0,
    );
    expect(layers).toEqual([...layers].sort((a, b) => b - a));
    // Every band's drop box reaches the board's bottom-left corner.
    for (const zone of AGREEMENT_CERTAINTY.zones) {
      const box = zoneBox(zone.shape);
      expect(box.left).toBe(0);
      expect(box.top + box.height).toBeCloseTo(100);
    }
  });
});

describe('the scenario matrix', () => {
  it('puts each quadrant in its own future and the meeting point in robust', () => {
    expect(zonesAt(SCENARIO_MATRIX, { x: 0.2, y: 0.2 })).toEqual(['top-left']);
    expect(zonesAt(SCENARIO_MATRIX, { x: 0.8, y: 0.8 })).toEqual(['bottom-right']);
    expect(zonesAt(SCENARIO_MATRIX, { x: 0.5, y: 0.5 })).toContain('robust');
    expect(zonesAt(SCENARIO_MATRIX, { x: 0.55, y: 0.45 }).sort()).toEqual(['robust', 'top-right']);
    expect(zonesAt(SCENARIO_MATRIX, { x: 0.8, y: 0.2 })).not.toContain('robust');
  });
});

describe('axes', () => {
  it('maps a value to its point on the board and back', () => {
    const [stance] = SPECTRUM.axes;
    if (!stance) throw new Error('the spectrum has an axis');
    expect(axisDirection(stance)).toBe('horizontal');
    expect(axisPoint(stance, 0)).toEqual(stance.from);
    expect(axisPoint(stance, 1)).toEqual(stance.to);
    expect(axisValue(stance, axisPoint(stance, 0.3))).toBeCloseTo(0.3);
    // A point off the line counts where it projects; beyond an end, the end.
    expect(axisValue(stance, { x: 0.5, y: 0.1 })).toBeCloseTo(0.5);
    expect(axisValue(stance, { x: 0, y: 0.62 })).toBe(0);
    expect(axisValue(stance, { x: 1, y: 0.62 })).toBe(1);
  });

  it('runs every STAR axis out from the centre, along a drag-lockable direction', () => {
    for (const axis of STAR.axes) {
      expect(axis.from).toEqual({ x: 0.5, y: 0.5 });
      expect(axisValue(axis, axisPoint(axis, 0.75))).toBeCloseTo(0.75);
    }
    expect(STAR.axes.map(axisDirection)).toEqual([
      'vertical',
      'horizontal',
      'vertical',
      'horizontal',
    ]);
  });
});

describe('the Spiral Journal quadrants', () => {
  const topLeft = SPIRAL_JOURNAL.zones.find((zone) => zone.id === 'top-left');

  it('pulls a card dropped outside its quadrant back inside, by its centre', () => {
    if (topLeft === undefined) throw new Error('the top-left quadrant is missing');
    const clamped = clampToZone({ x: 0.9, y: 0.9 }, topLeft);
    expect(cardZones(SPIRAL_JOURNAL, clamped)).toEqual(['top-left']);
  });

  it('gives a free spot inside its quadrant, away from the cards already there', () => {
    if (topLeft === undefined) throw new Error('the top-left quadrant is missing');
    const first = freeSpot(topLeft, []);
    const second = freeSpot(topLeft, [first]);
    expect(cardZones(SPIRAL_JOURNAL, first)).toEqual(['top-left']);
    expect(cardZones(SPIRAL_JOURNAL, second)).toEqual(['top-left']);
    expect(Math.hypot(second.x - first.x, second.y - first.y)).toBeGreaterThan(0.05);
  });

  it('keeps every point of the spiral on the board', () => {
    for (const point of spiral(4, 96)) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(1);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(1);
    }
  });
});

describe('the Ecocycle zones', () => {
  it('puts each quarter of the board in its phase', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.25, y: 0.25 })).toEqual(['renewal']);
    expect(zonesAt(ECOCYCLE, { x: 0.75, y: 0.25 })).toEqual(['maturity']);
    expect(zonesAt(ECOCYCLE, { x: 0.75, y: 0.75 })).toEqual(['creative-destruction']);
    expect(zonesAt(ECOCYCLE, { x: 0.25, y: 0.75 })).toEqual(['birth']);
  });

  it('counts a card on the line between two phases in both (the unresolved case)', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.5 + STRADDLE / 2, y: 0.2 }).sort()).toEqual([
      'maturity',
      'renewal',
    ]);
    expect(zonesAt(ECOCYCLE, { x: 0.5, y: 0.5 })).toHaveLength(4);
    expect(zonesAt(ECOCYCLE, { x: 0.5 + STRADDLE * 2, y: 0.2 })).toEqual(['maturity']);
  });

  it('finds the rigidity trap between maturity and creative destruction', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.4 }).sort()).toEqual(['maturity', 'rigidity-trap']);
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.5 })).toContain('rigidity-trap');
    expect(zonesAt(ECOCYCLE, { x: 0.92, y: 0.1 })).not.toContain('rigidity-trap');
  });

  it('finds the scarcity trap between renewal and birth', () => {
    expect(zonesAt(ECOCYCLE, { x: 0.08, y: 0.6 }).sort()).toEqual(['birth', 'scarcity-trap']);
    expect(zonesAt(ECOCYCLE, { x: 0.3, y: 0.6 })).not.toContain('scarcity-trap');
  });

  it('judges a placed card by its centre, not its top-left corner', () => {
    // The corner is in renewal; the card's body hangs over into maturity.
    const pos = { x: 0.5 - CARD_CENTRE.x + 0.1, y: 0.1 };
    expect(cardZones(ECOCYCLE, pos)).toEqual(['maturity']);
  });

  it('collects every zone a set of cards occupies', () => {
    const occupied = occupiedZones(ECOCYCLE, [
      { x: 0.92 - CARD_CENTRE.x, y: 0.5 - CARD_CENTRE.y },
      { x: 0.1, y: 0.7 },
    ]);
    expect(occupied.has('rigidity-trap')).toBe(true);
    expect(occupied.has('birth')).toBe(true);
    expect(occupied.has('scarcity-trap')).toBe(false);
  });
});

describe('template labels', () => {
  it('wraps a long axis statement into lines that stay inside its box', () => {
    const lines = wrapLabel('VOLUNTEERS MAY RETURN TO OFF', 360, 26);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('VOLUNTEERS MAY RETURN TO OFF');
    for (const line of lines) expect(line.length * 26 * 0.68).toBeLessThanOrEqual(360);
  });

  it('leaves a short label on one line and keeps explicit line breaks', () => {
    expect(wrapLabel('Rules change', 360, 26)).toEqual(['Rules change']);
    expect(wrapLabel('Rigidity\ntrap', 360, 26)).toEqual(['Rigidity', 'trap']);
  });

  it('gives the scenario matrix its axis statements enough width to wrap, not clip', () => {
    const titles = SCENARIO_MATRIX.texts ?? [];
    expect(titles.find((text) => text.slot === 'x-title')?.wrap).toBeGreaterThan(0);
    expect(titles.find((text) => text.slot === 'y-title')?.wrap).toBeGreaterThan(0);
    // Left labels start at their corner, right labels end at theirs: neither runs off the box.
    const anchors = SCENARIO_MATRIX.zones.map((zone) => [zone.id, zone.labelAnchor]);
    expect(anchors).toContainEqual(['top-left', 'start']);
    expect(anchors).toContainEqual(['top-right', 'end']);
    expect(anchors).toContainEqual(['bottom-left', 'start']);
    expect(anchors).toContainEqual(['bottom-right', 'end']);
  });

  it('keeps cards clear of a quadrant label band (cardInset)', () => {
    const zone = SCENARIO_MATRIX.zones.find((candidate) => candidate.id === 'top-left');
    if (zone === undefined) throw new Error('the top-left quadrant is missing');
    const clamped = clampToZone({ x: 0.2, y: 0 }, zone);
    expect(clamped.y).toBeGreaterThanOrEqual(zone.cardInset?.top ?? 0);
    expect(clamped.y).toBeLessThan(0.5);
  });
});

describe('hanging notes attachment', () => {
  it('resolves a first-steps declaration to the strategies artifact it hangs on', () => {
    const declaration = attachmentOf([
      { artifactId: 'scenario', kind: 'notes', label: 'Scenario' },
      { artifactId: 'strategies', kind: 'notes', label: 'Strategies' },
      {
        artifactId: 'first-steps',
        kind: 'notes',
        label: 'First step',
        attachTo: 'strategies',
      },
    ]);
    expect(declaration).toEqual({
      notesId: 'first-steps',
      targetId: 'strategies',
      label: 'First step',
    });
  });

  it('returns no attachment when the step declares no hanging notes', () => {
    expect(attachmentOf([{ artifactId: 'scenario', kind: 'notes' }])).toBeUndefined();
  });
});
