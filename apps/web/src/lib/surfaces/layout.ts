/**
 * Board layouts into drawings (ADR 0035 §1). A step declares `surface.layout` as data; this
 * pure module turns that declaration into the drawing types `TemplateArt`, `TemplateBoard` and
 * `AxisBoard` already understand. The geometry of the three illustrated scenes stays here
 * (the Ecocycle loop, the nested Agreement & Certainty bands, the Spiral Journal spiral), while
 * every word they write comes from the layout.
 *
 * The generator is pure: no DOM, no rough.js. A layout that has no drawing here (a spectrum or
 * radial for an axis board, a chain for wave 2's chain ladder) yields `undefined` from the
 * board generator and is picked up by the matching axis generator.
 */
import type { Layout } from '@libcon/structures';

import type {
  AxisTemplate,
  BoardTemplate,
  Place,
  TemplateAxis,
  TemplateStroke,
  TemplateText,
  TemplateZone,
  ZoneShape,
} from './template';

/** Every card board keeps the same 8:5 page, so fractions mean the same shape everywhere. */
const BOARD_ASPECT = 8 / 5;

/** The Ecocycle's infinity loop: a lemniscate through the centre, widened so cards fit. */
function lemniscate(steps: number): Place[] {
  const points: Place[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const t = (index / steps) * Math.PI * 2;
    const denominator = 1 + Math.sin(t) ** 2;
    points.push({
      x: 0.5 + (0.44 * Math.cos(t)) / denominator,
      y: 0.5 + (1.15 * Math.sin(t) * Math.cos(t)) / denominator,
    });
  }
  return points;
}

/** The L-shaped boundary of a band of `reach` around the bottom-left corner. */
function corner(reach: number): TemplateStroke {
  return {
    kind: 'curve',
    points: [
      { x: reach, y: 1 },
      { x: reach, y: 1 - reach },
      { x: 0, y: 1 - reach },
    ],
  };
}

/**
 * The Spiral Journal's spiral: an Archimedean curve of `turns` around the board's centre, from
 * the centre out to nearly the edges. The x radius is divided by the aspect so it is round.
 */
export function spiral(turns: number, steps: number): Place[] {
  const points: Place[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const t = (index / steps) * turns * Math.PI * 2;
    const r = 0.03 + (0.42 * index) / steps;
    points.push({
      x: 0.5 + (r * Math.cos(t)) / BOARD_ASPECT,
      y: 0.5 + r * Math.sin(t),
    });
  }
  return points;
}

/** The standard geometry of a plane's four quadrant boxes, in the ADR's quadrant order. */
const QUADRANT_BOXES: readonly {
  readonly shape: Extract<ZoneShape, { kind: 'rect' }>;
  readonly labelAt: Place;
  readonly labelAnchor: 'start' | 'end';
  readonly cardInset: { readonly top: number; readonly bottom?: number };
}[] = [
  {
    shape: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 },
    labelAt: { x: 0.04, y: 0.075 },
    labelAnchor: 'start',
    cardInset: { top: 0.17 },
  },
  {
    shape: { kind: 'rect', x: 0.5, y: 0, w: 0.5, h: 0.5 },
    labelAt: { x: 0.96, y: 0.075 },
    labelAnchor: 'end',
    cardInset: { top: 0.17 },
  },
  {
    shape: { kind: 'rect', x: 0, y: 0.5, w: 0.5, h: 0.5 },
    labelAt: { x: 0.04, y: 0.965 },
    labelAnchor: 'start',
    cardInset: { top: 0.14, bottom: 0.16 },
  },
  {
    shape: { kind: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    labelAt: { x: 0.96, y: 0.965 },
    labelAnchor: 'end',
    cardInset: { top: 0.15, bottom: 0.16 },
  },
];

function gridTemplate(layout: Extract<Layout, { kind: 'grid' }>): BoardTemplate {
  const { columns, rows } = layout;
  const strokes: TemplateStroke[] = [];
  const zones: TemplateZone[] = [];
  const texts: TemplateText[] = [];
  for (let index = 1; index < columns.length; index += 1) {
    const x = index / columns.length;
    strokes.push({ kind: 'line', from: { x, y: 0.02 }, to: { x, y: 0.98 } });
  }
  if (rows === undefined) {
    columns.forEach((column, index) => {
      zones.push({
        id: column.id,
        label: column.label,
        role: 'region',
        shape: { kind: 'rect', x: index / columns.length, y: 0, w: 1 / columns.length, h: 1 },
        labelAt: { x: (index + 0.5) / columns.length, y: 0.06 },
        labelClear: true,
      });
    });
  } else {
    for (let index = 1; index < rows.length; index += 1) {
      const y = index / rows.length;
      strokes.push({ kind: 'line', from: { x: 0.02, y }, to: { x: 0.98, y } });
    }
    rows.forEach((row, rowIndex) => {
      columns.forEach((column, columnIndex) => {
        zones.push({
          id: `${row.id}-${column.id}`,
          label: '',
          role: 'region',
          shape: {
            kind: 'rect',
            x: columnIndex / columns.length,
            y: rowIndex / rows.length,
            w: 1 / columns.length,
            h: 1 / rows.length,
          },
          labelAt: {
            x: (columnIndex + 0.5) / columns.length,
            y: (rowIndex + 0.5) / rows.length,
          },
        });
      });
      texts.push({
        text: row.label,
        at: { x: 0.015, y: (rowIndex + 0.5) / rows.length },
        anchor: 'start',
        size: 'small',
      });
    });
    columns.forEach((column, index) => {
      texts.push({
        text: column.label,
        at: { x: (index + 0.5) / columns.length, y: 0.06 },
        anchor: 'middle',
      });
    });
  }
  return {
    id: 'grid',
    title: `The grid: ${columns.map((column) => column.label).join(', ')}`,
    aspect: BOARD_ASPECT,
    seed: 53,
    strokes,
    ...(texts.length > 0 ? { texts } : {}),
    zones,
  };
}

/**
 * The value chain map's plane: evolution stages run along the bottom edge under the plotting
 * area, separated by dashed dividers, and visibility runs up the left edge. Unlike the generic
 * plane there is no centre cross; the plotting area keeps its labels out of the middle, where
 * most components sit.
 */
function valueChainTemplate(layout: Extract<Layout, { kind: 'plane' }>): BoardTemplate {
  const stages = layout.x.stops ?? [layout.x.low, layout.x.high];
  const left = 0.055;
  const right = 0.985;
  const top = 0.085;
  const bottom = 0.64;
  const width = right - left;
  const strokes: TemplateStroke[] = [];
  for (let index = 1; index < stages.length; index += 1) {
    const x = left + (width * index) / stages.length;
    strokes.push({
      kind: 'line',
      from: { x, y: top },
      to: { x, y: bottom },
      dashed: true,
    });
  }
  const texts: TemplateText[] = [];
  stages.forEach((stop, index) => {
    texts.push({
      text: stop,
      at: { x: left + (width * (index + 0.5)) / stages.length, y: 0.96 },
      anchor: 'middle',
      size: 'small',
    });
  });
  if (layout.x.label !== undefined) {
    texts.push({
      text: layout.x.label,
      at: { x: left + width / 2, y: 0.8 },
      anchor: 'middle',
      size: 'small',
    });
  }
  if (layout.y.label !== undefined) {
    texts.push({
      text: layout.y.label,
      at: { x: 0.022, y: (top + bottom) / 2 },
      anchor: 'middle',
      rotate: -90,
      size: 'small',
    });
  }
  texts.push(
    { text: layout.y.high, at: { x: left, y: top - 0.025 }, anchor: 'start', size: 'small' },
    { text: layout.y.low, at: { x: left, y: bottom + 0.07 }, anchor: 'start', size: 'small' },
  );
  return {
    id: 'value-chain',
    title: `The value chain map: ${stages.join(', ')} against ${layout.y.label ?? layout.y.low}`,
    aspect: BOARD_ASPECT,
    seed: 23,
    strokes,
    texts,
    zones: [],
  };
}

function planeTemplate(layout: Extract<Layout, { kind: 'plane' }>): BoardTemplate {
  const strokes: TemplateStroke[] = [
    { kind: 'line', from: { x: 0.02, y: 0.5 }, to: { x: 0.98, y: 0.5 } },
    { kind: 'line', from: { x: 0.5, y: 0.03 }, to: { x: 0.5, y: 0.97 } },
  ];
  if (layout.centre !== undefined) {
    strokes.push({ kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.11, ry: 0.176, dashed: true });
  }
  const zones: TemplateZone[] = [];
  if (layout.quadrants !== undefined) {
    layout.quadrants.forEach((zone, index) => {
      const box = QUADRANT_BOXES[index];
      if (box === undefined) return;
      zones.push({
        id: zone.id,
        label: zone.label,
        role: 'region',
        shape: box.shape,
        labelAt: box.labelAt,
        labelAnchor: box.labelAnchor,
        cardInset: box.cardInset,
      });
    });
  }
  if (layout.centre !== undefined) {
    zones.push({
      id: layout.centre.id,
      label: layout.centre.label,
      role: 'spot',
      shape: { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.11, ry: 0.176 },
      labelAt: { x: 0.5, y: 0.3 },
    });
  }
  const texts: TemplateText[] = [
    { text: layout.x.low, at: { x: 0.075, y: 0.56 }, anchor: 'start', size: 'small' },
    {
      text: layout.x.high,
      ...(layout.axesFrom !== undefined ? { slot: 'x-title' } : {}),
      at: { x: 0.98, y: 0.56 },
      anchor: 'end',
      wrap: 360,
    },
    { text: layout.y.low, at: { x: 0.5, y: 0.96 }, anchor: 'middle', size: 'small' },
    {
      text: layout.y.high,
      ...(layout.axesFrom !== undefined ? { slot: 'y-title' } : {}),
      at: { x: 0.5, y: 0.055 },
      anchor: 'middle',
      wrap: 360,
    },
  ];
  const xStops = layout.x.stops;
  if (xStops !== undefined) {
    xStops.forEach((stop, index) => {
      // A stop that repeats an end word is already written there.
      if (stop === layout.x.low || stop === layout.x.high) return;
      const fraction = xStops.length === 1 ? 0.5 : index / (xStops.length - 1);
      texts.push({
        text: stop,
        at: { x: 0.075 + 0.905 * fraction, y: 0.56 },
        anchor: index === 0 ? 'start' : index === xStops.length - 1 ? 'end' : 'middle',
        size: 'small',
      });
    });
  }
  if (layout.x.label !== undefined) {
    texts.push({
      text: layout.x.label,
      at: { x: 0.5, y: 0.65 },
      anchor: 'middle',
      size: 'small',
    });
  }
  if (layout.y.label !== undefined) {
    texts.push({
      text: layout.y.label,
      at: { x: 0.025, y: 0.5 },
      anchor: 'middle',
      rotate: -90,
      size: 'small',
    });
  }
  const yStops = layout.y.stops;
  if (yStops !== undefined) {
    yStops.forEach((stop, index) => {
      const fraction = yStops.length === 1 ? 0.5 : index / (yStops.length - 1);
      texts.push({
        text: stop,
        at: { x: 0.54, y: 0.97 - 0.94 * fraction },
        anchor: 'start',
        size: 'small',
      });
    });
  }
  return {
    id: 'plane',
    title: `The plane: ${layout.x.label ?? layout.x.low} to ${layout.x.high}, ${
      layout.y.label ?? layout.y.low
    } to ${layout.y.high}`,
    aspect: BOARD_ASPECT,
    seed: 23,
    strokes,
    texts,
    zones,
  };
}

function sceneTemplate(layout: Extract<Layout, { kind: 'scene' }>): BoardTemplate {
  const labels = new Map(layout.zones.map((zone) => [zone.id, zone.label]));
  if (layout.scene === 'ecocycle') {
    return {
      id: 'ecocycle',
      title: 'The Ecocycle: birth, maturity, creative destruction and renewal',
      aspect: BOARD_ASPECT,
      seed: 31,
      strokes: [
        { kind: 'curve', points: lemniscate(48) },
        { kind: 'ellipse', cx: 0.915, cy: 0.5, rx: 0.075, ry: 0.2, dashed: true },
        { kind: 'ellipse', cx: 0.085, cy: 0.5, rx: 0.075, ry: 0.2, dashed: true },
      ],
      zones: [
        {
          id: 'renewal',
          label: labels.get('renewal') ?? 'renewal',
          role: 'region',
          shape: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 },
          labelAt: { x: 0.25, y: 0.06 },
        },
        {
          id: 'maturity',
          label: labels.get('maturity') ?? 'maturity',
          role: 'region',
          shape: { kind: 'rect', x: 0.5, y: 0, w: 0.5, h: 0.5 },
          labelAt: { x: 0.75, y: 0.06 },
        },
        {
          id: 'creative-destruction',
          label: labels.get('creative-destruction') ?? 'creative-destruction',
          role: 'region',
          shape: { kind: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
          labelAt: { x: 0.75, y: 0.96 },
        },
        {
          id: 'birth',
          label: labels.get('birth') ?? 'birth',
          role: 'region',
          shape: { kind: 'rect', x: 0, y: 0.5, w: 0.5, h: 0.5 },
          labelAt: { x: 0.25, y: 0.96 },
        },
        {
          id: 'rigidity-trap',
          label: labels.get('rigidity-trap') ?? 'rigidity-trap',
          role: 'spot',
          shape: { kind: 'ellipse', cx: 0.915, cy: 0.5, rx: 0.075, ry: 0.2 },
          labelAt: { x: 0.99, y: 0.15 },
          labelAnchor: 'end',
        },
        {
          id: 'scarcity-trap',
          label: labels.get('scarcity-trap') ?? 'scarcity-trap',
          role: 'spot',
          shape: { kind: 'ellipse', cx: 0.085, cy: 0.5, rx: 0.075, ry: 0.2 },
          labelAt: { x: 0.01, y: 0.15 },
          labelAnchor: 'start',
        },
      ],
    };
  }
  if (layout.scene === 'nested-corners') {
    const texts: TemplateText[] = [];
    if (layout.x !== undefined) {
      texts.push(
        { text: layout.x.low, at: { x: 0.01, y: 0.985 }, anchor: 'start', size: 'small' },
        { text: layout.x.high, at: { x: 0.99, y: 0.985 }, anchor: 'end', size: 'small' },
      );
    }
    if (layout.y !== undefined) {
      // The y-axis words sit horizontally at the ends they name: "far" at the top-left and
      // "close" at the bottom-left, just above the x-axis row. Rotated on one line they ran
      // into each other and into the x-axis labels on a phone.
      texts.push(
        {
          text: layout.y.high,
          at: { x: 0.015, y: 0.06 },
          anchor: 'start',
          size: 'small',
        },
        {
          text: layout.y.low,
          at: { x: 0.015, y: 0.93 },
          anchor: 'start',
          size: 'small',
        },
      );
    }
    return {
      id: 'agreement-certainty',
      title: 'The Agreement & Certainty matrix: simple, complicated, complex and chaotic',
      aspect: BOARD_ASPECT,
      seed: 17,
      strokes: [corner(0.3), corner(0.55), corner(0.8)],
      ...(texts.length > 0 ? { texts } : {}),
      zones: [
        {
          id: 'simple',
          label: labels.get('simple') ?? 'simple',
          role: 'region',
          shape: { kind: 'band', ox: 0, oy: 1, r0: 0, r1: 0.3 },
          labelAt: { x: 0.15, y: 0.86 },
          layer: 4,
        },
        {
          id: 'complicated',
          label: labels.get('complicated') ?? 'complicated',
          role: 'region',
          shape: { kind: 'band', ox: 0, oy: 1, r0: 0.3, r1: 0.55 },
          labelAt: { x: 0.42, y: 0.6 },
          layer: 3,
        },
        {
          id: 'complex',
          label: labels.get('complex') ?? 'complex',
          role: 'region',
          shape: { kind: 'band', ox: 0, oy: 1, r0: 0.55, r1: 0.8 },
          labelAt: { x: 0.67, y: 0.35 },
          layer: 2,
        },
        {
          id: 'chaotic',
          label: labels.get('chaotic') ?? 'chaotic',
          role: 'region',
          shape: { kind: 'band', ox: 0, oy: 1, r0: 0.8, r1: 1 },
          labelAt: { x: 0.9, y: 0.1 },
          layer: 1,
        },
      ],
    };
  }
  return {
    id: 'spiral-journal',
    title: 'The Spiral Journal: four quadrants and a spiral of what you keep',
    aspect: BOARD_ASPECT,
    seed: 41,
    strokes: [
      { kind: 'line', from: { x: 0.5, y: 0.02 }, to: { x: 0.5, y: 0.98 } },
      { kind: 'line', from: { x: 0.02, y: 0.5 }, to: { x: 0.98, y: 0.5 } },
      { kind: 'curve', points: spiral(4, 96) },
      { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.012, ry: 0.02 },
    ],
    zones: [
      {
        id: 'top-left',
        label: labels.get('top-left') ?? 'top-left',
        role: 'region',
        labelClear: true,
        shape: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 },
        labelAt: { x: 0.25, y: 0.06 },
      },
      {
        id: 'top-right',
        label: labels.get('top-right') ?? 'top-right',
        role: 'region',
        labelClear: true,
        shape: { kind: 'rect', x: 0.5, y: 0, w: 0.5, h: 0.5 },
        labelAt: { x: 0.75, y: 0.06 },
      },
      {
        id: 'bottom-right',
        label: labels.get('bottom-right') ?? 'bottom-right',
        role: 'region',
        labelClear: true,
        shape: { kind: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
        labelAt: { x: 0.75, y: 0.96 },
      },
      {
        id: 'bottom-left',
        label: labels.get('bottom-left') ?? 'bottom-left',
        role: 'region',
        labelClear: true,
        shape: { kind: 'rect', x: 0, y: 0.5, w: 0.5, h: 0.5 },
        labelAt: { x: 0.25, y: 0.96 },
      },
    ],
  };
}

/** The card-board drawing for a `grid`, `plane` or `scene` layout; undefined for the others. */
export function boardTemplateOf(layout: Layout | undefined): BoardTemplate | undefined {
  if (layout === undefined) return undefined;
  switch (layout.kind) {
    case 'grid':
      return gridTemplate(layout);
    case 'plane':
      return layout.quadrants === undefined &&
        layout.centre === undefined &&
        layout.x.stops !== undefined
        ? valueChainTemplate(layout)
        : planeTemplate(layout);
    case 'scene':
      return sceneTemplate(layout);
    default:
      return undefined;
  }
}

/** Break a long end word onto two lines so the label stays clear of the other labels. */
function twoLine(text: string): string {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length < 2 || text.length <= 10) return text;
  let best = 1;
  let bestDiff = Infinity;
  let count = 0;
  for (let index = 1; index < words.length; index += 1) {
    count += words[index - 1]!.length;
    const diff = Math.abs(count - text.length / 2);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = index;
    }
    count += 1;
  }
  return `${words.slice(0, best).join(' ')}\n${words.slice(best).join(' ')}`;
}

function spectrumTemplate(layout: Extract<Layout, { kind: 'spectrum' }>): AxisTemplate {
  // The three labels sit above the line: below it, the dot names take the remaining height on
  // a phone. The end words break onto two lines so they never reach the middle.
  const texts: TemplateText[] = [
    { text: twoLine(layout.low), at: { x: 0.05, y: 0.24 }, anchor: 'start' },
    { text: twoLine(layout.high), at: { x: 0.95, y: 0.24 }, anchor: 'end' },
    { text: 'the fold', at: { x: 0.5, y: 0.24 }, size: 'small' },
  ];
  const stops = layout.stops;
  if (stops !== undefined) {
    stops.forEach((stop, index) => {
      const fraction = stops.length === 1 ? 0.5 : index / (stops.length - 1);
      texts.push({
        text: stop,
        at: { x: 0.05 + 0.9 * fraction, y: 0.5 },
        anchor: index === 0 ? 'start' : index === stops.length - 1 ? 'end' : 'middle',
        size: 'small',
      });
    });
  }
  return {
    id: 'spectrum',
    title: `The spectrum from ${layout.low} to ${layout.high}`,
    aspect: 3,
    seed: 11,
    strokes: [
      { kind: 'line', from: { x: 0.05, y: 0.62 }, to: { x: 0.95, y: 0.62 } },
      { kind: 'line', from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.74 }, dashed: true },
    ],
    texts,
    axes: [
      {
        id: layout.id,
        label: `${layout.low} to ${layout.high}`,
        from: { x: 0.05, y: 0.62 },
        to: { x: 0.95, y: 0.62 },
      },
    ],
  };
}

function radialTemplate(layout: Extract<Layout, { kind: 'radial' }>): AxisTemplate {
  const strokes: TemplateStroke[] = [];
  const texts: TemplateText[] = [];
  const axes: TemplateAxis[] = [];
  const count = layout.axes.length;
  layout.axes.forEach((zone, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const to = { x: 0.5 + 0.34 * dx, y: 0.5 + 0.34 * dy };
    axes.push({ id: zone.id, label: zone.label, from: { x: 0.5, y: 0.5 }, to });
    strokes.push({ kind: 'line', from: { x: 0.5, y: 0.5 }, to });
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    texts.push({
      text: zone.label,
      at: horizontal ? { x: dx >= 0 ? 0.99 : 0.01, y: 0.51 } : { x: 0.5, y: dy < 0 ? 0.1 : 0.94 },
      ...(horizontal ? { anchor: dx >= 0 ? ('end' as const) : ('start' as const) } : {}),
      ...(zone.label.length > 12 ? { size: 'small' as const } : {}),
    });
  });
  strokes.push(
    { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.17, ry: 0.17, dashed: true },
    { kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.34, ry: 0.34, dashed: true },
  );
  return {
    id: 'radial',
    title: `The compass: ${layout.axes.map((zone) => zone.label.replace(/\n/g, ' ')).join(', ')}`,
    aspect: 1,
    seed: 7,
    strokes,
    texts,
    axes,
  };
}

/** The axis-board drawing for a `spectrum` or `radial` layout; undefined for the others. */
export function axisTemplateOf(layout: Layout | undefined): AxisTemplate | undefined {
  if (layout === undefined) return undefined;
  if (layout.kind === 'spectrum') return spectrumTemplate(layout);
  if (layout.kind === 'radial') return radialTemplate(layout);
  return undefined;
}
