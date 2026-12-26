/**
 * Board generators (ADR 0040 §9): pure helpers that return SVG markup for the common board
 * shapes while a definition is being written. They run only then; the output is stored in the
 * definition as ordinary SVG and never regenerated.
 *
 * The markup follows the contract in `spec/boards.md`: zones are marked with `data-zone` (and
 * `data-zone-role="spot"` for a centre), axes with `data-axis` paths, words are `data-text`
 * references whose fallback is the id, and the board's own CSS reads the `--libcon-*` theme
 * properties and `data-active` / `data-lit` / `data-occupied`. No label text is baked in.
 */

const ZONE_ID = /^[a-z][a-z0-9-]{0,31}$/;

function round(value: number): string {
  const fixed = Number(value.toFixed(2));
  return Object.is(fixed, -0) ? '0' : String(fixed);
}

function assertId(kind: string, id: string): void {
  if (!ZONE_ID.test(id)) {
    throw new Error(
      `${kind} id "${id}" must be lower-case kebab-case (1-32 chars, starting with a letter)`,
    );
  }
}

function assertIds(kind: string, ids: readonly string[], min: number, max: number): void {
  if (!Array.isArray(ids) || ids.length < min || ids.length > max) {
    throw new Error(`${kind} needs ${min} to ${max} ids`);
  }
  for (const id of ids) assertId(kind, id);
  if (new Set(ids).size !== ids.length) throw new Error(`${kind} ids must be unique`);
}

/** Shared CSS header: theme properties and the zone state selectors (ADR 0040 §5). */
function style(name: string, body: readonly string[]): string {
  return `  <style>
    .${name} { --ink: var(--libcon-ink, #12141c); --paper: var(--libcon-paper, #eef0f5); --accent: var(--libcon-accent, #ffc21a); font-family: var(--libcon-font, 'Archivo', ui-sans-serif, system-ui, sans-serif); }
    .paper { fill: var(--paper); fill-opacity: 0.42; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 1.5; }
${body.map((line) => `    ${line}`).join('\n')}
  </style>`;
}

/** CSS shared by every generator that draws zones. */
const ZONE_STATE_CSS = [
  '.zone { fill: var(--ink); fill-opacity: 0.025; stroke: var(--ink); stroke-opacity: 0.18; stroke-width: 2; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }',
  '[data-zone][data-occupied] .zone { fill-opacity: 0.08; stroke-opacity: 0.36; }',
  '[data-zone][data-lit] .zone { fill: var(--accent); fill-opacity: 0.16; stroke: var(--accent); stroke-opacity: 0.78; }',
  '[data-zone][data-active] .zone { fill: var(--accent); fill-opacity: 0.24; stroke: var(--accent); stroke-opacity: 0.92; }',
  '.zone-label { fill: var(--ink); fill-opacity: 0.78; font-size: 25px; font-weight: 700; letter-spacing: 0.02em; }',
];

/** Options for {@link gridBoard}. */
export interface GridBoardOptions {
  /** Zone ids of the columns, left to right. */
  readonly columns: readonly string[];
  /** Optional row ids, top to bottom; each cell then has the zone id `<row>-<column>`. */
  readonly rows?: readonly string[];
}

/** A grid of columns (or row × column cells): one zone per column or cell. */
export function gridBoard({ columns, rows }: GridBoardOptions): string {
  assertIds('grid column', columns, 1, 6);
  if (rows !== undefined) assertIds('grid row', rows, 2, 5);
  const width = 960;
  const height = 600;
  const pad = 24;
  const innerWidth = width - pad * 2;
  const innerHeight = height - pad * 2;
  const columnWidth = innerWidth / columns.length;
  const zones: string[] = [];
  if (rows === undefined) {
    columns.forEach((columnId, column) => {
      const x = pad + column * columnWidth;
      const labelX = x + columnWidth / 2;
      zones.push(
        `  <g data-zone="${columnId}">\n` +
          `    <rect class="zone" x="${round(x)}" y="${pad}" width="${round(columnWidth)}" height="${innerHeight}" rx="18" />\n` +
          `    <text class="zone-label" data-text="zone.${columnId}" x="${round(labelX)}" y="${pad + 40}" text-anchor="middle">${columnId}</text>\n` +
          `  </g>`,
      );
    });
  } else {
    const rowHeight = innerHeight / rows.length;
    rows.forEach((rowId, row) => {
      columns.forEach((columnId, column) => {
        const cellId = `${rowId}-${columnId}`;
        if (!ZONE_ID.test(cellId)) {
          throw new Error(`grid cell id "${cellId}" must be lower-case kebab-case (1-32 chars)`);
        }
        const x = pad + column * columnWidth;
        const y = pad + row * rowHeight;
        zones.push(
          `  <g data-zone="${cellId}">\n` +
            `    <rect class="zone" x="${round(x)}" y="${round(y)}" width="${round(columnWidth)}" height="${round(rowHeight)}" rx="14" />\n` +
            `    <text class="zone-label" data-text="zone.${cellId}" x="${round(x + 16)}" y="${round(y + 32)}" text-anchor="start">${cellId}</text>\n` +
            `  </g>`,
        );
      });
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-grid">
${style('libcon-grid', [...ZONE_STATE_CSS])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="28" />
${zones.join('\n')}
</svg>`;
}

/** Options for {@link planeBoard}. */
export interface PlaneBoardOptions {
  /** Horizontal axis id: 0 at the left end, 1 at the right end. */
  readonly x: string;
  /** Vertical axis id: 0 at the bottom end, 1 at the top end. */
  readonly y: string;
  /** Four quadrant zones in top-left, top-right, bottom-left, bottom-right order. */
  readonly quadrants?: readonly [string, string, string, string];
  /** A spot zone where the two axes meet. */
  readonly centre?: string;
}

/** A two-axis plane: optional four quadrant zones and an optional centre spot. */
export function planeBoard({ x, y, quadrants, centre }: PlaneBoardOptions): string {
  assertId('plane x axis', x);
  assertId('plane y axis', y);
  if (x === y) throw new Error('plane axes need different ids');
  if (quadrants !== undefined) {
    if (!Array.isArray(quadrants) || quadrants.length !== 4) {
      throw new Error(
        'plane quadrants need four ids in top-left, top-right, bottom-left, bottom-right order',
      );
    }
    assertIds('plane quadrant', quadrants, 4, 4);
  }
  if (centre !== undefined) {
    assertId('plane centre', centre);
    if (quadrants?.includes(centre)) throw new Error('plane centre must differ from the quadrants');
  }

  const width = 1000;
  const height = 660;
  const left = 40;
  const right = 960;
  const top = 40;
  const bottom = 580;
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  const halfWidth = (right - left) / 2;
  const halfHeight = (bottom - top) / 2;
  const zones: string[] = [];
  if (quadrants !== undefined) {
    const [topLeft, topRight, bottomLeft, bottomRight] = quadrants;
    const places: Array<{
      id: string;
      x: number;
      y: number;
      anchor: 'start' | 'end';
      labelX: number;
    }> = [
      { id: topLeft, x: left, y: top, anchor: 'start', labelX: left + 18 },
      { id: topRight, x: midX, y: top, anchor: 'end', labelX: right - 18 },
      { id: bottomLeft, x: left, y: midY, anchor: 'start', labelX: left + 18 },
      { id: bottomRight, x: midX, y: midY, anchor: 'end', labelX: right - 18 },
    ];
    for (const place of places) {
      const labelY = place.y === top ? top + 34 : bottom - 18;
      zones.push(
        `  <g data-zone="${place.id}">\n` +
          `    <rect class="zone" x="${round(place.x)}" y="${round(place.y)}" width="${round(halfWidth)}" height="${round(halfHeight)}" />\n` +
          `    <text class="zone-label" data-text="zone.${place.id}" x="${round(place.labelX)}" y="${round(labelY)}" text-anchor="${place.anchor}">${place.id}</text>\n` +
          `  </g>`,
      );
    }
  }
  if (centre !== undefined) {
    zones.push(
      `  <g data-zone="${centre}" data-zone-role="spot">\n` +
        `    <circle class="spot" cx="${round(midX)}" cy="${round(midY)}" r="68" />\n` +
        `    <text class="spot-label" data-text="zone.${centre}" x="${round(midX)}" y="${round(midY + 5)}" text-anchor="middle">${centre}</text>\n` +
        `  </g>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-plane">
${style('libcon-plane', [
  ...ZONE_STATE_CSS,
  '.spot { fill: var(--ink); fill-opacity: 0.05; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2; stroke-dasharray: 7 6; stroke-linecap: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }',
  '[data-zone][data-occupied] .spot { fill-opacity: 0.1; stroke-opacity: 0.58; }',
  '[data-zone][data-lit] .spot { fill: var(--accent); fill-opacity: 0.24; stroke-opacity: 0.85; }',
  '[data-zone][data-active] .spot { fill: var(--accent); fill-opacity: 0.34; stroke: var(--ink); stroke-opacity: 0.9; stroke-width: 3; stroke-dasharray: none; }',
  '.spot-label { fill: var(--ink); fill-opacity: 0.74; font-size: 24px; font-weight: 700; letter-spacing: 0.04em; }',
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.58; stroke-width: 2.6; stroke-linecap: round; }',
  '.axis-word { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 600; letter-spacing: 0.03em; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 700; letter-spacing: 0.06em; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="28" />
${zones.length > 0 ? `${zones.join('\n')}\n` : ''}  <path class="axis" data-axis="${x}" d="M ${left} ${round(midY)} L ${right} ${round(midY)}" />
  <path class="axis" data-axis="${y}" d="M ${round(midX)} ${bottom} L ${round(midX)} ${top}" />
  <text class="axis-word" data-text="axis.${x}.low" x="${left + 4}" y="606" text-anchor="start">${x}</text>
  <text class="axis-word" data-text="axis.${x}.high" x="${right - 4}" y="606" text-anchor="end">${x}</text>
  <text class="axis-name" data-text="axis.${x}.label" x="${round(midX)}" y="640" text-anchor="middle">${x}</text>
  <text class="axis-word" data-text="axis.${y}.low" x="${round(midX + 14)}" y="${bottom - 12}" text-anchor="start">${y}</text>
  <text class="axis-word" data-text="axis.${y}.high" x="${round(midX + 14)}" y="${top + 18}" text-anchor="start">${y}</text>
  <text class="axis-name" data-text="axis.${y}.label" x="24" y="${round(midY)}" text-anchor="middle" transform="rotate(-90 24 ${round(midY)})">${y}</text>
</svg>`;
}

/** Options for {@link spectrumBoard}. */
export interface SpectrumBoardOptions {
  /** The axis id: 0 at the left end, 1 at the right end. */
  readonly axis: string;
  /** How many stops to mark along the axis (2-12; default 5). */
  readonly stops?: number;
}

/** A single horizontal axis with evenly spaced stops. */
export function spectrumBoard({ axis, stops = 5 }: SpectrumBoardOptions): string {
  assertId('spectrum axis', axis);
  if (!Number.isInteger(stops) || stops < 2 || stops > 12) {
    throw new Error('spectrum stops must be an integer from 2 to 12');
  }
  const width = 960;
  const height = 340;
  const left = 80;
  const right = 880;
  const lineY = 200;
  const ticks: string[] = [];
  for (let index = 0; index < stops; index += 1) {
    const x = left + ((right - left) * index) / (stops - 1);
    const half = index === 0 || index === stops - 1 ? 18 : 12;
    ticks.push(
      `<path class="tick" d="M ${round(x)} ${lineY - half} L ${round(x)} ${lineY + half}" />`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-spectrum">
${style('libcon-spectrum', [
  ...ZONE_STATE_CSS,
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.82; stroke-width: 5; stroke-linecap: round; }',
  '.tick { fill: none; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2.4; stroke-linecap: round; }',
  '.axis-word { fill: var(--ink); fill-opacity: 0.82; font-size: 26px; font-weight: 700; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 700; letter-spacing: 0.06em; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="26" />
  <path class="axis" data-axis="${axis}" d="M ${left} ${lineY} L ${right} ${lineY}" />
  ${ticks.join('\n  ')}
  <circle cx="${left}" cy="${lineY}" r="7" fill="var(--ink)" fill-opacity="0.72" />
  <circle cx="${right}" cy="${lineY}" r="7" fill="var(--ink)" fill-opacity="0.72" />
  <text class="axis-word" data-text="axis.${axis}.low" x="${left}" y="132" text-anchor="start">${axis}</text>
  <text class="axis-word" data-text="axis.${axis}.high" x="${right}" y="132" text-anchor="end">${axis}</text>
  <text class="axis-name" data-text="axis.${axis}.label" x="${(left + right) / 2}" y="76" text-anchor="middle">${axis}</text>
</svg>`;
}

/** Options for {@link radialBoard}. */
export interface RadialBoardOptions {
  /** The arm ids, clockwise from the top (3-8). */
  readonly arms: readonly string[];
}

/** A compass of evenly spaced axes from the centre (0) to the rim (1). */
export function radialBoard({ arms }: RadialBoardOptions): string {
  assertIds('radial arm', arms, 3, 8);
  const width = 640;
  const height = 640;
  const centre = 320;
  const radius = 200;
  const labelRadius = 232;
  const axes: string[] = [];
  const labels: string[] = [];
  arms.forEach((id, index) => {
    const angle = ((-90 + (360 * index) / arms.length) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const endX = centre + radius * cos;
    const endY = centre + radius * sin;
    axes.push(
      `<path class="axis" data-axis="${id}" d="M ${centre} ${centre} L ${round(endX)} ${round(endY)}" />`,
    );
    const scaleAt = (fraction: number): { x: number; y: number } => ({
      x: centre + radius * fraction * cos,
      y: centre + radius * fraction * sin,
    });
    const low = scaleAt(0.4);
    const high = scaleAt(0.8);
    labels.push(
      `<text class="scale-word" data-text="axis.${id}.low" x="${round(low.x)}" y="${round(low.y + 4)}" text-anchor="middle">${id}</text>`,
      `<text class="scale-word" data-text="axis.${id}.high" x="${round(high.x)}" y="${round(high.y + 4)}" text-anchor="middle">${id}</text>`,
    );
    const labelX = centre + labelRadius * cos;
    const labelY = centre + labelRadius * sin + (sin > 0.35 ? 16 : sin < -0.35 ? -6 : 5);
    const anchor = cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle';
    labels.push(
      `<text class="compass-label" data-text="axis.${id}.label" x="${round(labelX)}" y="${round(labelY)}" text-anchor="${anchor}">${id}</text>`,
    );
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-radial">
${style('libcon-radial', [
  ...ZONE_STATE_CSS,
  '.rim { fill: none; stroke: var(--ink); stroke-opacity: 0.34; stroke-width: 2.5; stroke-dasharray: 8 8; stroke-linecap: round; }',
  '.rim-inner { stroke-opacity: 0.2; stroke-dasharray: 4 10; }',
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.78; stroke-width: 3.4; stroke-linecap: round; }',
  '.scale-word { fill: var(--ink); fill-opacity: 0.72; font-size: 18px; font-weight: 600; }',
  '.compass-label { fill: var(--ink); fill-opacity: 0.86; font-size: 26px; font-weight: 700; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="38" />
  <circle class="rim" cx="${centre}" cy="${centre}" r="${radius}" />
  <circle class="rim rim-inner" cx="${centre}" cy="${centre}" r="${radius / 2}" />
  <circle cx="${centre}" cy="${centre}" r="8" fill="var(--ink)" fill-opacity="0.72" stroke="var(--ink)" stroke-opacity="0.4" stroke-width="2" />
${axes.join('\n')}
${labels.join('\n')}
</svg>`;
}

/** Options for {@link ringsBoard}. */
export interface RingsBoardOptions {
  /** Zone ids, centre outwards (2–4 rings). */
  readonly rings: readonly string[];
}

/** Concentric ring zones, centre outwards (why → how → what; control → influence → concern). */
export function ringsBoard({ rings }: RingsBoardOptions): string {
  assertIds('ring', rings, 2, 4);
  const width = 720;
  const height = 720;
  const centre = 360;
  const outer = 290;
  const band = outer / rings.length;
  const zones = rings.map((id, index) => {
    const outerRadius = band * (index + 1);
    const innerRadius = band * index;
    if (index === 0) {
      return (
        `  <g data-zone="${id}">\n` +
        `    <circle class="zone" cx="${centre}" cy="${centre}" r="${round(outerRadius)}" />\n` +
        `    <text class="zone-label" data-text="zone.${id}" x="${centre}" y="${centre + 6}" text-anchor="middle">${id}</text>\n` +
        `  </g>`
      );
    }
    const midRadius = (outerRadius + innerRadius) / 2;
    // An annulus between the two radii: even-odd fill so only the band hit-tests as the zone.
    const outerTop = `${centre} ${round(centre - outerRadius)}`;
    const outerBottom = `${centre} ${round(centre + outerRadius)}`;
    const innerTop = `${centre} ${round(centre - innerRadius)}`;
    const innerBottom = `${centre} ${round(centre + innerRadius)}`;
    const bandPath =
      `M ${outerTop} A ${round(outerRadius)} ${round(outerRadius)} 0 1 1 ${outerBottom} ` +
      `A ${round(outerRadius)} ${round(outerRadius)} 0 1 1 ${outerTop} Z ` +
      `M ${innerTop} A ${round(innerRadius)} ${round(innerRadius)} 0 1 1 ${innerBottom} ` +
      `A ${round(innerRadius)} ${round(innerRadius)} 0 1 1 ${innerTop} Z`;
    return (
      `  <g data-zone="${id}">\n` +
      `    <path class="zone" fill-rule="evenodd" d="${bandPath}" />\n` +
      `    <text class="zone-label" data-text="zone.${id}" x="${centre}" y="${round(centre - midRadius + 6)}" text-anchor="middle">${id}</text>\n` +
      `  </g>`
    );
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-rings">
${style('libcon-rings', [...ZONE_STATE_CSS])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="38" />
${zones.join('\n')}
</svg>`;
}

/** Options for {@link balanceBoard}. */
export interface BalanceBoardOptions {
  /** Zone id for the goal in the middle (a spot). */
  readonly goal: string;
  /** The `for` side's zone ids, top to bottom (1–4). */
  readonly for: readonly string[];
  /** The `against` side's zone ids, top to bottom (1–4). */
  readonly against: readonly string[];
}

/**
 * Two-sided balance: a goal in the middle, a `for` side on the left and an `against` side on
 * the right, each split into optional named zones. The board draws no totals because a card
 * carries no score yet; a surface adds totals once scoring is in the model.
 */
export function balanceBoard({ goal, for: forZones, against }: BalanceBoardOptions): string {
  assertId('balance goal', goal);
  assertIds('balance for zone', forZones, 1, 4);
  assertIds('balance against zone', against, 1, 4);
  const all = [goal, ...forZones, ...against];
  if (new Set(all).size !== all.length) throw new Error('balance zone ids must be unique');

  const width = 1000;
  const height = 660;
  const sideWidth = 320;
  const top = 90;
  const bottom = 590;
  const gap = 12;
  const midY = (top + bottom) / 2;
  const goalX = 500;
  const goalRadius = 92;
  const zones: string[] = [];
  const placeSide = (ids: readonly string[], x: number): void => {
    const zoneHeight = (bottom - top - gap * (ids.length - 1)) / ids.length;
    ids.forEach((id, index) => {
      const y = top + index * (zoneHeight + gap);
      zones.push(
        `  <g data-zone="${id}">\n` +
          `    <rect class="zone" x="${x}" y="${round(y)}" width="${sideWidth}" height="${round(zoneHeight)}" rx="16" />\n` +
          `    <text class="zone-label" data-text="zone.${id}" x="${x + 16}" y="${round(y + 32)}" text-anchor="start">${id}</text>\n` +
          `  </g>`,
      );
    });
  };
  placeSide(forZones, 40);
  placeSide(against, 640);
  zones.push(
    `  <g data-zone="${goal}" data-zone-role="spot">\n` +
      `    <circle class="spot" cx="${goalX}" cy="${round(midY)}" r="${goalRadius}" />\n` +
      `    <text class="spot-label" data-text="zone.${goal}" x="${goalX}" y="${round(midY + 5)}" text-anchor="middle">${goal}</text>\n` +
      `  </g>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-balance">
${style('libcon-balance', [
  ...ZONE_STATE_CSS,
  '.spot { fill: var(--ink); fill-opacity: 0.05; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2; stroke-dasharray: 7 6; stroke-linecap: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }',
  '[data-zone][data-occupied] .spot { fill-opacity: 0.1; stroke-opacity: 0.58; }',
  '[data-zone][data-lit] .spot { fill: var(--accent); fill-opacity: 0.24; stroke-opacity: 0.85; }',
  '[data-zone][data-active] .spot { fill: var(--accent); fill-opacity: 0.34; stroke: var(--ink); stroke-opacity: 0.9; stroke-width: 3; stroke-dasharray: none; }',
  '.spot-label { fill: var(--ink); fill-opacity: 0.74; font-size: 24px; font-weight: 700; letter-spacing: 0.04em; }',
  '.flow { fill: none; stroke: var(--ink); stroke-opacity: 0.3; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="28" />
${zones.join('\n')}
  <path class="flow" d="M 392 ${round(midY - 10)} L 404 ${round(midY)} L 392 ${round(midY + 10)} M 608 ${round(midY - 10)} L 596 ${round(midY)} L 608 ${round(midY + 10)}" />
</svg>`;
}

/** The story-arc shapes a {@link storyArcBoard} can draw (a curve, not an illustration). */
export type StoryArcShape = 'dip' | 'climb' | 'peak' | 'wave';

/** Options for {@link storyArcBoard}. */
export interface StoryArcBoardOptions {
  /** Horizontal axis id (time): 0 at the left end, 1 at the right end. */
  readonly time: string;
  /** Vertical axis id (fortune): 0 at the bottom end, 1 at the top end. */
  readonly fortune: string;
  /**
   * Slot ids for the named beats, left to right along the curve (1–8). Declare them in the
   * board's `slots` so `data-text="slot.<id>"` resolves to the beat's words.
   */
  readonly beats?: readonly string[];
  /** The curve's shape (default `dip`: down, then back up). */
  readonly arc?: StoryArcShape;
}

interface ArcSegment {
  readonly t0: number;
  readonly t1: number;
  readonly values: readonly [number, number, number, number];
}

const STORY_ARCS: Readonly<Record<StoryArcShape, readonly ArcSegment[]>> = {
  dip: [{ t0: 0, t1: 1, values: [0.72, 0.2, 0.25, 0.82] }],
  climb: [{ t0: 0, t1: 1, values: [0.12, 0.32, 0.55, 0.86] }],
  peak: [{ t0: 0, t1: 1, values: [0.62, 0.9, 0.86, 0.18] }],
  wave: [
    { t0: 0, t1: 0.5, values: [0.28, 0.62, 0.2, 0.48] },
    { t0: 0.5, t1: 1, values: [0.48, 0.78, 0.58, 0.86] },
  ],
};

function arcValueAt(segments: readonly ArcSegment[], t: number): number {
  const segment = segments.find((candidate) => t <= candidate.t1) ?? segments[segments.length - 1];
  if (segment === undefined) return 0.5;
  const span = segment.t1 - segment.t0;
  const u = span === 0 ? 0 : Math.min(1, Math.max(0, (t - segment.t0) / span));
  const m = 1 - u;
  const [a, b, c, d] = segment.values;
  return m * m * m * a + 3 * m * m * u * b + 3 * m * u * u * c + u * u * u * d;
}

/**
 * A story arc on time × fortune: two axes and a smooth curve through named beats drawn as
 * slot references, so the author writes the beats once in the board's `slots`. It is one
 * curve, never an illustration; place cards with `placement` on the same two axes.
 */
export function storyArcBoard({ time, fortune, beats, arc = 'dip' }: StoryArcBoardOptions): string {
  assertId('story arc time axis', time);
  assertId('story arc fortune axis', fortune);
  if (time === fortune) throw new Error('story arc axes need different ids');
  if (beats !== undefined) assertIds('story arc beat', beats, 1, 8);
  const segments = STORY_ARCS[arc];
  if (segments === undefined) {
    throw new Error('story arc must be dip, climb, peak or wave');
  }
  const width = 1000;
  const height = 660;
  const left = 80;
  const right = 940;
  const top = 60;
  const bottom = 560;
  const xOf = (t: number): number => left + (right - left) * t;
  const yOf = (v: number): number => bottom - (bottom - top) * v;
  const first = segments[0];
  if (first === undefined) throw new Error('story arc needs a segment');
  const curves = [
    `M ${round(xOf(first.t0))} ${round(yOf(first.values[0]))}`,
    ...segments.map((segment) => {
      const span = segment.t1 - segment.t0;
      const [, v1, v2, v3] = segment.values;
      return (
        `C ${round(xOf(segment.t0 + span / 3))} ${round(yOf(v1))} ` +
        `${round(xOf(segment.t0 + (span * 2) / 3))} ${round(yOf(v2))} ` +
        `${round(xOf(segment.t1))} ${round(yOf(v3))}`
      );
    }),
  ].join(' ');
  const beatMarks: string[] = [];
  if (beats !== undefined) {
    beats.forEach((id, index) => {
      const t = beats.length === 1 ? 0.5 : 0.08 + (0.84 * index) / (beats.length - 1);
      const px = xOf(t);
      const py = yOf(arcValueAt(segments, t));
      const above = index % 2 === 0;
      const labelY = above ? Math.max(top + 16, py - 20) : Math.min(bottom - 8, py + 30);
      beatMarks.push(
        `  <circle class="beat-dot" cx="${round(px)}" cy="${round(py)}" r="5" />`,
        `  <text class="beat-label" data-text="slot.${id}" x="${round(px)}" y="${round(labelY)}" text-anchor="middle">${id}</text>`,
      );
    });
  }
  const midY = (top + bottom) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-story-arc">
${style('libcon-story-arc', [
  ...ZONE_STATE_CSS,
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.58; stroke-width: 2.6; stroke-linecap: round; }',
  '.axis-word { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 600; letter-spacing: 0.03em; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 700; letter-spacing: 0.06em; }',
  '.arc { fill: none; stroke: var(--ink); stroke-opacity: 0.35; stroke-width: 3; stroke-dasharray: 12 10; stroke-linecap: round; }',
  '.beat-dot { fill: var(--ink); fill-opacity: 0.55; }',
  '.beat-label { fill: var(--ink); fill-opacity: 0.78; font-size: 24px; font-weight: 700; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="28" />
  <path class="axis" data-axis="${time}" d="M ${left} ${bottom} L ${right} ${bottom}" />
  <path class="axis" data-axis="${fortune}" d="M ${left} ${bottom} L ${left} ${top}" />
  <path class="arc" d="${curves}" />
${beatMarks.join('\n')}
  <text class="axis-word" data-text="axis.${time}.low" x="${left + 4}" y="${bottom + 36}" text-anchor="start">${time}</text>
  <text class="axis-word" data-text="axis.${time}.high" x="${right - 4}" y="${bottom + 36}" text-anchor="end">${time}</text>
  <text class="axis-name" data-text="axis.${time}.label" x="${round((left + right) / 2)}" y="${bottom + 72}" text-anchor="middle">${time}</text>
  <text class="axis-word" data-text="axis.${fortune}.low" x="${left + 14}" y="${bottom - 12}" text-anchor="start">${fortune}</text>
  <text class="axis-word" data-text="axis.${fortune}.high" x="${left + 14}" y="${top + 18}" text-anchor="start">${fortune}</text>
  <text class="axis-name" data-text="axis.${fortune}.label" x="26" y="${round(midY)}" text-anchor="middle" transform="rotate(-90 26 ${round(midY)})">${fortune}</text>
</svg>`;
}

/** Options for {@link queueBoard}. */
export interface QueueBoardOptions {
  /** Zone ids of the queue's columns, left to right (1–4). */
  readonly columns: readonly string[];
}

/**
 * The columns a queue stacks its cards in, such as the topic queue's To discuss / Discussing /
 * Discussed. Each column's heading and prompt sit above an undrawn zone box, with an arrow
 * between neighbouring columns. The surface draws each box over the board, so a column grows
 * with the cards it holds and never covers its heading. A `gridBoard` column, by contrast,
 * draws its own fixed box with the heading inside it. The prompt line has no fallback: it
 * stays empty unless the zone declares a prompt.
 */
export function queueBoard({ columns }: QueueBoardOptions): string {
  assertIds('queue column', columns, 1, 4);
  const width = 960;
  const height = 520;
  const pad = 24;
  const gap = 30;
  const boxTop = 88;
  const columnWidth = (width - pad * 2 - gap * (columns.length - 1)) / columns.length;
  const zones: string[] = [];
  const heads: string[] = [];
  columns.forEach((id, index) => {
    const x = pad + index * (columnWidth + gap);
    const mid = round(x + columnWidth / 2);
    zones.push(
      `  <g data-zone="${id}">\n` +
        `    <rect class="zone-box" x="${round(x)}" y="${boxTop}" width="${round(columnWidth)}" height="${height - boxTop - pad - 4}" />\n` +
        `  </g>`,
    );
    heads.push(
      `  <text class="column-title" data-text="zone.${id}" x="${mid}" y="42" text-anchor="middle">${id}</text>`,
      `  <text class="column-prompt" data-text="zone.${id}.prompt" x="${mid}" y="67" text-anchor="middle"></text>`,
    );
    if (index > 0) {
      heads.push(
        `  <path class="arrow" d="M ${round(x - gap + 4)} 50 h 16 m -6 -5 l 6 5 l -6 5" />`,
      );
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMin meet" class="libcon-queue">
${style('libcon-queue', [
  '.zone-box { fill: none; stroke: none; }',
  '.column-title { fill: var(--ink); fill-opacity: 0.86; font-size: 24px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; }',
  '.column-prompt { fill: var(--ink); fill-opacity: 0.76; font-size: 16px; font-weight: 500; }',
  '.arrow { fill: none; stroke: var(--ink); stroke-opacity: 0.5; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }',
])}
${zones.join('\n')}
${heads.join('\n')}
</svg>`;
}

/** Options for {@link lanesBoard}. */
export interface LanesBoardOptions {
  /** Zone ids of the lanes, top to bottom (2–5). */
  readonly lanes: readonly string[];
  /** The time axis id, drawn left to right below the lanes. */
  readonly time: string;
}

/**
 * Lanes × time: horizontal lane zones with one shared time axis below them. A card's x
 * position says when, its lane zone says what. Unlike `gridBoard`, the lanes are horizontal
 * and a time axis carries values; `gridBoard` draws columns or row × column cells.
 */
export function lanesBoard({ lanes, time }: LanesBoardOptions): string {
  assertIds('lanes lane', lanes, 2, 5);
  assertId('lanes time axis', time);
  if (lanes.includes(time)) throw new Error('lanes time axis must differ from the lane ids');
  const width = 960;
  const height = 660;
  const pad = 24;
  const gap = 10;
  const top = pad;
  const lanesBottom = 516;
  const laneHeight = (lanesBottom - top - gap * (lanes.length - 1)) / lanes.length;
  const zones = lanes.map((id, index) => {
    const y = top + index * (laneHeight + gap);
    return (
      `  <g data-zone="${id}">\n` +
      `    <rect class="zone" x="${pad}" y="${round(y)}" width="${width - pad * 2}" height="${round(laneHeight)}" rx="16" />\n` +
      `    <text class="zone-label" data-text="zone.${id}" x="${pad + 16}" y="${round(y + 32)}" text-anchor="start">${id}</text>\n` +
      `  </g>`
    );
  });
  const left = pad + 24;
  const right = width - pad - 24;
  const lineY = 556;
  const ticks: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const x = left + ((right - left) * index) / 4;
    const half = index === 0 || index === 4 ? 12 : 8;
    ticks.push(
      `<path class="tick" d="M ${round(x)} ${lineY - half} L ${round(x)} ${lineY + half}" />`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="libcon-lanes">
${style('libcon-lanes', [
  ...ZONE_STATE_CSS,
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.82; stroke-width: 4; stroke-linecap: round; }',
  '.tick { fill: none; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2.2; stroke-linecap: round; }',
  '.axis-word { fill: var(--ink); fill-opacity: 0.82; font-size: 24px; font-weight: 700; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.72; font-size: 24px; font-weight: 700; letter-spacing: 0.06em; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="28" />
${zones.join('\n')}
  <path class="axis" data-axis="${time}" d="M ${left} ${lineY} L ${right} ${lineY}" />
  ${ticks.join('\n  ')}
  <text class="axis-word" data-text="axis.${time}.low" x="${left}" y="${lineY + 38}" text-anchor="start">${time}</text>
  <text class="axis-word" data-text="axis.${time}.high" x="${right}" y="${lineY + 38}" text-anchor="end">${time}</text>
  <text class="axis-name" data-text="axis.${time}.label" x="${round((left + right) / 2)}" y="${lineY + 74}" text-anchor="middle">${time}</text>
</svg>`;
}
