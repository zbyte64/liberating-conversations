/**
 * The drawing codec (canvas-family contract §2.4). One drawing mark is a stroke or a stamp,
 * written as a short ASCII string, so a mark is plain text and travels in the engine's value
 * and the event log like any other. Marks of one drawing are joined with `;`, which the
 * alphabet never uses.
 *
 * Stroke:  `S` colour size pressure(`0`|`1`) then per point a VLQ dx, dy (the first point is
 *          absolute) and, when pressure is on, one character for the pressure 0–15.
 * Stamp:   `T` colour symbol(`o`|`r`|`t`|`s`|`p`) then VLQ x, y, size.
 */

export const PAGE = { width: 1000, height: 750 } as const;
export const MAX_STROKES = 60;
export const MAX_STAMPS = 24;
export const MAX_POINTS = 64;
export const MAX_MARK_CHARS = 400;
/** Characters one drawing may hold per person-per-drawing share of the budget. */
export const INK_BUDGET = 72_000;
export const MAX_INK = 3_000;
export const DRAWING_COLOURS = 6;
export const SYMBOLS = ['circle', 'rectangle', 'triangle', 'spiral', 'star-person'] as const;
export type DrawingSymbol = (typeof SYMBOLS)[number];

const SYMBOL_LETTERS = 'orstp';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const PRESSURE_LEVELS = 15;
const SIZE_MIN = 1;
const SIZE_MAX = 4;
const STAMP_SIZE_MIN = 30;
const STAMP_SIZE_MAX = 400;

export interface Point {
  readonly x: number;
  readonly y: number;
  /** 0–1; quantised to 0–15 on the wire. Present only on pressure strokes. */
  readonly pressure?: number;
}

export interface Stroke {
  readonly kind: 'stroke';
  /** 0 to DRAWING_COLOURS - 1. */
  readonly colour: number;
  /** 1 to 4. */
  readonly size: number;
  readonly pressure: boolean;
  readonly points: readonly Point[];
}

export interface Stamp {
  readonly kind: 'stamp';
  readonly colour: number;
  readonly symbol: DrawingSymbol;
  readonly x: number;
  readonly y: number;
  /** 30 to 400 page units. */
  readonly size: number;
}

export type Mark = Stroke | Stamp;

/** Thrown only inside the parser; `decodeMark` turns it into `null`. */
class Malformed extends Error {}

function fail(reason: string): never {
  throw new Malformed(reason);
}

/** Encode-side range check: a value the wire cannot hold is the caller's error, not a malformed text. */
function inRange(value: number, min: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new RangeError(`${name} out of range`);
  return value;
}

function within(value: number, min: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${name} out of range`);
  return value;
}

function clampInt(value: number, max: number): number {
  return Math.min(max, Math.max(0, Math.round(value)));
}

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = rest & 31;
    rest >>>= 5;
    if (rest > 0) digit |= 32;
    out += ALPHABET[digit];
  } while (rest > 0);
  return out;
}

class Reader {
  private position = 0;

  constructor(private readonly text: string) {}

  get done(): boolean {
    return this.position >= this.text.length;
  }

  char(): string {
    const char = this.text[this.position];
    if (char === undefined) fail('truncated mark');
    this.position += 1;
    return char;
  }

  index(): number {
    const index = ALPHABET.indexOf(this.char());
    if (index < 0) fail('not an alphabet character');
    return index;
  }

  digit(min: number, max: number): number {
    const char = this.char();
    const value = char.charCodeAt(0) - 48;
    return within(value, min, max, 'digit');
  }

  vlq(): number {
    let shift = 0;
    let result = 0;
    for (;;) {
      const index = this.index();
      result |= (index & 31) << shift;
      if ((index & 32) === 0) break;
      shift += 5;
      if (shift > 25) fail('VLQ too long');
    }
    const magnitude = result >>> 1;
    return (result & 1) === 1 ? -magnitude : magnitude;
  }
}

function distanceToSegment(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(point.x - from.x, point.y - from.y);
  return Math.abs(dy * point.x - dx * point.y + to.x * from.y - to.y * from.x) / length;
}

/** Ramer–Douglas–Peucker: keeps the first and last point and every point farther than `epsilon`. */
export function simplify(points: readonly Point[], epsilon: number): Point[] {
  if (points.length < 3) return [...points];
  const last = points.length - 1;
  const keep = points.map((_, index) => index === 0 || index === last);
  const pending: Array<[number, number]> = [[0, last]];
  for (let range = pending.pop(); range !== undefined; range = pending.pop()) {
    const [from, to] = range;
    const fromPoint = points[from];
    const toPoint = points[to];
    if (fromPoint === undefined || toPoint === undefined) continue;
    let farthest = -1;
    let farthestDistance = epsilon;
    for (let index = from + 1; index < to; index += 1) {
      const point = points[index];
      if (point === undefined) continue;
      const distance = distanceToSegment(point, fromPoint, toPoint);
      if (distance > farthestDistance) {
        farthest = index;
        farthestDistance = distance;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = true;
      pending.push([from, farthest], [farthest, to]);
    }
  }
  return points.filter((_, index) => keep[index] === true);
}

/** Snaps points to whole page units and simplifies until the stroke fits MAX_POINTS. */
export function fitPoints(points: readonly Point[]): Point[] {
  const snapped = points.map((point) => ({
    x: clampInt(point.x, PAGE.width),
    y: clampInt(point.y, PAGE.height),
    ...(point.pressure === undefined ? {} : { pressure: point.pressure }),
  }));
  let epsilon = 0.5;
  let fitted = simplify(snapped, epsilon);
  while (fitted.length > MAX_POINTS) {
    epsilon *= 1.5;
    fitted = simplify(snapped, epsilon);
  }
  return fitted;
}

/** Encodes one mark. A stroke is simplified to at most MAX_POINTS first; sizes and colours are checked. */
export function encodeMark(mark: Mark): string {
  if (mark.kind === 'stamp') {
    const letter = SYMBOL_LETTERS[SYMBOLS.indexOf(mark.symbol)];
    if (letter === undefined) throw new RangeError(`unknown symbol ${mark.symbol}`);
    inRange(mark.colour, 0, DRAWING_COLOURS - 1, 'colour');
    inRange(mark.size, STAMP_SIZE_MIN, STAMP_SIZE_MAX, 'stamp size');
    return `T${mark.colour}${letter}${vlq(clampInt(mark.x, PAGE.width))}${vlq(clampInt(mark.y, PAGE.height))}${vlq(mark.size)}`;
  }
  inRange(mark.colour, 0, DRAWING_COLOURS - 1, 'colour');
  inRange(mark.size, SIZE_MIN, SIZE_MAX, 'stroke size');
  const points = fitPoints(mark.points);
  if (points.length === 0) throw new RangeError('a stroke needs at least one point');
  let out = `S${mark.colour}${mark.size}${mark.pressure ? '1' : '0'}`;
  let previous = { x: 0, y: 0 };
  for (const point of points) {
    out += vlq(point.x - previous.x) + vlq(point.y - previous.y);
    if (mark.pressure) {
      const level = Math.round((point.pressure ?? 0) * PRESSURE_LEVELS);
      out += ALPHABET[clampInt(level, PRESSURE_LEVELS)];
    }
    previous = point;
  }
  return out;
}

function decodeStroke(reader: Reader): Stroke {
  const colour = reader.digit(0, DRAWING_COLOURS - 1);
  const size = reader.digit(SIZE_MIN, SIZE_MAX);
  const pressure = reader.digit(0, 1) === 1;
  const points: Point[] = [];
  let previous = { x: 0, y: 0 };
  while (!reader.done) {
    if (points.length === MAX_POINTS) fail('too many points');
    const x = previous.x + reader.vlq();
    const y = previous.y + reader.vlq();
    within(x, 0, PAGE.width, 'x');
    within(y, 0, PAGE.height, 'y');
    if (pressure) {
      const level = within(reader.index(), 0, PRESSURE_LEVELS, 'pressure');
      points.push({ x, y, pressure: level / PRESSURE_LEVELS });
    } else {
      points.push({ x, y });
    }
    previous = { x, y };
  }
  if (points.length === 0) fail('a stroke needs at least one point');
  return { kind: 'stroke', colour, size, pressure, points };
}

function decodeStamp(reader: Reader): Stamp {
  const colour = reader.digit(0, DRAWING_COLOURS - 1);
  const letter = reader.char();
  const index = SYMBOL_LETTERS.indexOf(letter);
  if (index < 0) fail('unknown symbol');
  const x = within(reader.vlq(), 0, PAGE.width, 'x');
  const y = within(reader.vlq(), 0, PAGE.height, 'y');
  const size = within(reader.vlq(), STAMP_SIZE_MIN, STAMP_SIZE_MAX, 'stamp size');
  const symbol = SYMBOLS[index];
  if (symbol === undefined) fail('unknown symbol');
  return { kind: 'stamp', colour, symbol, x, y, size };
}

/** Parses one mark; `null` for anything malformed, out of range, or longer than MAX_MARK_CHARS. */
export function decodeMark(text: string): Mark | null {
  if (text.length === 0 || text.length > MAX_MARK_CHARS) return null;
  const reader = new Reader(text);
  try {
    const type = reader.char();
    let mark: Mark;
    if (type === 'S') mark = decodeStroke(reader);
    else if (type === 'T') mark = decodeStamp(reader);
    else return null;
    return reader.done ? mark : null;
  } catch (error) {
    if (error instanceof Malformed) return null;
    throw error;
  }
}

/** Decodes a drawing's value (its marks joined with `;`); `null` if any mark is malformed. */
export function decodeMarks(text: string): Mark[] | null {
  if (text === '') return [];
  const marks: Mark[] = [];
  for (const part of text.split(';')) {
    const mark = decodeMark(part);
    if (mark === null) return null;
    marks.push(mark);
  }
  return marks;
}

/** Why a new mark cannot join the marks already on a drawing; `null` when it fits. */
export function capacityRefusal(marks: readonly Mark[], next: Mark): 'page-full' | null {
  const strokes = marks.filter((mark) => mark.kind === 'stroke').length;
  const stamps = marks.length - strokes;
  if (next.kind === 'stroke' ? strokes >= MAX_STROKES : stamps >= MAX_STAMPS) return 'page-full';
  return null;
}

/** The ink one drawing may hold for each person on each drawing (never above MAX_INK). */
export function inkAllowance(humans: number, drawings: number): number {
  return Math.min(MAX_INK, Math.floor(INK_BUDGET / Math.max(1, humans * drawings)));
}
