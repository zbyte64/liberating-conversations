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
  '.zone-label { fill: var(--ink); fill-opacity: 0.78; font-size: 18px; font-weight: 700; letter-spacing: 0.08em; }',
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
  '.spot { fill: var(--accent); fill-opacity: 0.1; stroke: var(--ink); stroke-opacity: 0.4; stroke-width: 2; stroke-dasharray: 7 6; stroke-linecap: round; pointer-events: all; transition: fill-opacity 180ms ease, stroke-opacity 180ms ease; }',
  '[data-zone][data-occupied] .spot { fill-opacity: 0.18; stroke-opacity: 0.58; }',
  '[data-zone][data-lit] .spot { fill: var(--accent); fill-opacity: 0.24; stroke-opacity: 0.85; }',
  '[data-zone][data-active] .spot { fill: var(--accent); fill-opacity: 0.34; stroke: var(--ink); stroke-opacity: 0.9; stroke-width: 3; stroke-dasharray: none; }',
  '.spot-label { fill: var(--ink); fill-opacity: 0.74; font-size: 16px; font-weight: 700; letter-spacing: 0.08em; }',
  '.axis { fill: none; stroke: var(--ink); stroke-opacity: 0.58; stroke-width: 2.6; stroke-linecap: round; }',
  '.axis-word { fill: var(--ink); fill-opacity: 0.68; font-size: 16px; font-weight: 600; letter-spacing: 0.05em; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.6; font-size: 15px; font-weight: 700; letter-spacing: 0.12em; }',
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
  '.axis-word { fill: var(--ink); fill-opacity: 0.82; font-size: 20px; font-weight: 700; }',
  '.axis-name { fill: var(--ink); fill-opacity: 0.62; font-size: 15px; font-weight: 700; letter-spacing: 0.12em; }',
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
  '.scale-word { fill: var(--ink); fill-opacity: 0.42; font-size: 11px; font-weight: 600; }',
  '.compass-label { fill: var(--ink); fill-opacity: 0.86; font-size: 19px; font-weight: 700; }',
])}
  <rect class="paper" x="4" y="4" width="${width - 8}" height="${height - 8}" rx="38" />
  <circle class="rim" cx="${centre}" cy="${centre}" r="${radius}" />
  <circle class="rim rim-inner" cx="${centre}" cy="${centre}" r="${radius / 2}" />
  <circle cx="${centre}" cy="${centre}" r="8" fill="var(--accent)" stroke="var(--ink)" stroke-opacity="0.4" stroke-width="2" />
${axes.join('\n')}
${labels.join('\n')}
</svg>`;
}
