/**
 * Pure geometry and state helpers for an SVG board (ADR 0040 §4–§6). The board is an iframe
 * whose document the page may read (same origin, no scripts); these functions convert between
 * page, frame and viewBox coordinates and implement the markup contract: `[data-zone]` hit
 * tests, `[data-axis]` nearest-point measurement, `[data-text]` resolution and the state
 * attributes plus `--libcon-*` theme properties the board's own CSS reads.
 */
import type { Board, Zone } from '@libcon/protocol';
import { resolveBoardText } from '@libcon/structures';

import { CARD_CENTRE } from './template';

export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

export interface BoardRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ZoneRole = 'region' | 'spot';

/** One drawn word on the board: its `data-text` reference (`zone.<id>`, `slot.<id>`) and box. */
export interface BoardText {
  readonly ref: string;
  readonly bounds: BoardRect;
}

/** The slice of the room's theme a board sees (ADR 0040 §5). */
export interface BoardTheme {
  readonly ink: string;
  readonly paper: string;
  readonly accent: string;
  readonly font: string;
}

/** What the room sets on a board's zone elements. */
export interface BoardState {
  readonly active?: string;
  readonly highlight?: readonly string[];
  readonly occupied?: readonly string[];
}

export interface BoardIssues {
  readonly missingZones: readonly string[];
  readonly unresolvedTexts: readonly string[];
}

/** The words a board's `[data-text]` references resolve from. */
export interface BoardTextSource {
  readonly zones: readonly Zone[];
  readonly board: Board;
  readonly slotText: (slotId: string) => string | undefined;
}

/** The imperative API `SvgBoard` exposes (and passes to `onapi`). */
export interface SvgBoardApi {
  zonesAt(clientX: number, clientY: number): string[];
  zonesAtPlace(point: BoardPoint): string[];
  zoneBounds(zoneId: string): BoardRect | null;
  textBounds(): BoardText[];
  zoneCentre(zoneId: string): BoardPoint | null;
  zoneSpot(zoneId: string, noteId: string): BoardPoint | null;
  zoneRole(zoneId: string): ZoneRole | null;
  axisValueAt(axisId: string, clientX: number, clientY: number): number | null;
  axisPointAt(axisId: string, value: number): BoardPoint | null;
}

const DEFAULT_VIEW_BOX: BoardRect = { x: 0, y: 0, width: 800, height: 500 };

/** The SVG's viewBox, or the default 8:5 page when the markup declares none. */
export function parseViewBox(svg: string): BoardRect {
  const match = /viewBox\s*=\s*["']([^"']+)["']/i.exec(svg);
  if (match === null) return DEFAULT_VIEW_BOX;
  const values = (match[1] ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [x, y, width, height] = values;
  if (
    values.length !== 4 ||
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return DEFAULT_VIEW_BOX;
  }
  return { x, y, width, height };
}

/** The board's width divided by its height, from its viewBox. */
export function boardAspect(svg: string): number {
  const viewBox = parseViewBox(svg);
  return viewBox.width / viewBox.height;
}

/**
 * The frame's document once it has a root. While the frame swaps documents (a fresh `srcdoc`
 * after a reload or a board change) its document has no `documentElement` yet; every reader
 * treats that frame as not loaded rather than reading sizes off a null root.
 */
function safeDocument(frame: HTMLIFrameElement): Document | null {
  try {
    const doc = frame.contentDocument;
    // lib.dom types `documentElement` as never null; a document mid-swap has none.
    const root: HTMLElement | null = doc?.documentElement ?? null;
    return root === null ? null : doc;
  } catch {
    return null;
  }
}

function rootSvg(doc: Document): SVGSVGElement | null {
  return doc.querySelector('svg');
}

function contentSize(doc: Document, frame: HTMLIFrameElement): { width: number; height: number } {
  const width = doc.documentElement.clientWidth || frame.clientWidth || 1;
  const height = doc.documentElement.clientHeight || frame.clientHeight || 1;
  return { width, height };
}

/** Convert page coordinates to the frame's own client coordinates (the iframe viewport). */
function frameLocalPoint(
  frame: HTMLIFrameElement,
  doc: Document,
  clientX: number,
  clientY: number,
): BoardPoint {
  const box = frame.getBoundingClientRect();
  const content = contentSize(doc, frame);
  const scaleX = box.width > 0 ? content.width / box.width : 1;
  const scaleY = box.height > 0 ? content.height / box.height : 1;
  return {
    x: (clientX - box.left) * scaleX,
    y: (clientY - box.top) * scaleY,
  };
}

/** Convert a board fraction (0–1) to the frame's client coordinates. */
function fractionToLocal(frame: HTMLIFrameElement, doc: Document, point: BoardPoint): BoardPoint {
  const content = contentSize(doc, frame);
  return { x: point.x * content.width, y: point.y * content.height };
}

/** Convert page coordinates to the board SVG's viewBox coordinates. */
export function toViewBoxPoint(
  frame: HTMLIFrameElement,
  clientX: number,
  clientY: number,
): BoardPoint | null {
  const doc = safeDocument(frame);
  const svg = doc === null ? null : rootSvg(doc);
  if (doc === null || svg === null) return null;
  const matrix = svg.getScreenCTM();
  if (matrix === null) return null;
  const local = frameLocalPoint(frame, doc, clientX, clientY);
  const point = new DOMPoint(local.x, local.y).matrixTransform(matrix.inverse());
  return { x: point.x, y: point.y };
}

/** Convert viewBox coordinates to a board fraction (0–1). */
export function viewBoxToFraction(svg: SVGSVGElement, point: BoardPoint): BoardPoint {
  const attr = svg.getAttribute('viewBox');
  const viewBox = parseViewBox(attr === null ? '' : `<svg viewBox="${attr}"></svg>`);
  return {
    x: (point.x - viewBox.x) / viewBox.width,
    y: (point.y - viewBox.y) / viewBox.height,
  };
}

/** Convert a board fraction (0–1) to page coordinates on the rendered frame. */
export function fractionToPagePoint(
  frame: HTMLIFrameElement,
  point: BoardPoint,
): BoardPoint | null {
  const doc = safeDocument(frame);
  if (doc === null) return null;
  const local = fractionToLocal(frame, doc, point);
  const box = frame.getBoundingClientRect();
  const content = contentSize(doc, frame);
  const scaleX = content.width > 0 ? box.width / content.width : 1;
  const scaleY = content.height > 0 ? box.height / content.height : 1;
  return { x: box.left + local.x * scaleX, y: box.top + local.y * scaleY };
}

function pointInRect(rect: DOMRect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** Zone ids under a frame-local point, using the document's own hit test. */
export function zonesAtLocal(doc: Document, x: number, y: number): string[] {
  if (typeof doc.elementsFromPoint !== 'function') return [];
  const ids: string[] = [];
  for (const hit of doc.elementsFromPoint(x, y)) {
    const zone = hit.closest?.('[data-zone]');
    if (zone === null || zone === undefined || zone.ownerDocument !== doc) continue;
    const id = zone.getAttribute('data-zone');
    if (id === null || id === '' || ids.includes(id)) continue;
    // A spot lies over the regions: it only counts when the point is inside it.
    if (zone.getAttribute('data-zone-role') === 'spot') {
      if (!pointInRect(zone.getBoundingClientRect(), x, y)) continue;
    }
    ids.push(id);
  }
  return ids;
}

/** Zone ids under a page point. */
export function zonesAtPage(frame: HTMLIFrameElement, clientX: number, clientY: number): string[] {
  const doc = safeDocument(frame);
  if (doc === null) return [];
  const local = frameLocalPoint(frame, doc, clientX, clientY);
  return zonesAtLocal(doc, local.x, local.y);
}

/** Zone ids under a board fraction (0–1). */
export function zonesAtFraction(frame: HTMLIFrameElement, point: BoardPoint): string[] {
  const doc = safeDocument(frame);
  if (doc === null) return [];
  const local = fractionToLocal(frame, doc, point);
  return zonesAtLocal(doc, local.x, local.y);
}

/** A zone's bounding box as board fractions (0–1), or null when the markup has no such zone. */
export function zoneBounds(frame: HTMLIFrameElement, zoneId: string): BoardRect | null {
  const doc = safeDocument(frame);
  if (doc === null) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of doc.querySelectorAll('[data-zone]')) {
    if (element.getAttribute('data-zone') !== zoneId) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) continue;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  const size = contentSize(doc, frame);
  return {
    x: left / size.width,
    y: top / size.height,
    width: (right - left) / size.width,
    height: (bottom - top) / size.height,
  };
}

/**
 * The drawn words (`[data-text]`: zone titles, axis titles, slots) with their boxes as board
 * fractions, cut to the board, so a card layout can keep clear of them. Empty texts draw nothing
 * and are left out.
 */
export function textBounds(frame: HTMLIFrameElement): BoardText[] {
  const doc = safeDocument(frame);
  if (doc === null) return [];
  const size = contentSize(doc, frame);
  const texts: BoardText[] = [];
  for (const element of doc.querySelectorAll('[data-text]')) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const left = Math.max(0, rect.left / size.width);
    const top = Math.max(0, rect.top / size.height);
    const right = Math.min(1, rect.right / size.width);
    const bottom = Math.min(1, rect.bottom / size.height);
    if (right <= left || bottom <= top) continue;
    texts.push({
      ref: element.getAttribute('data-text') ?? '',
      bounds: { x: left, y: top, width: right - left, height: bottom - top },
    });
  }
  return texts;
}

/** The centre of a zone's bounding box, as a board fraction. */
export function zoneCentre(frame: HTMLIFrameElement, zoneId: string): BoardPoint | null {
  const bounds = zoneBounds(frame, zoneId);
  if (bounds === null) return null;
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

/** The role the markup gives a zone: `spot` when marked, `region` otherwise. */
export function zoneRole(frame: HTMLIFrameElement, zoneId: string): ZoneRole | null {
  const doc = safeDocument(frame);
  if (doc === null) return null;
  let found = false;
  for (const element of doc.querySelectorAll('[data-zone]')) {
    if (element.getAttribute('data-zone') !== zoneId) continue;
    found = true;
    if (element.getAttribute('data-zone-role') === 'spot') return 'spot';
  }
  return found ? 'region' : null;
}

function hashNote(noteId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < noteId.length; index += 1) {
    hash ^= noteId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const clampFraction = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * A deterministic card place (its top-left fraction, 0–1) inside a zone's bounding box, chosen
 * from the note id and checked against the frame's own hit test so the card's centre lands in
 * the zone (and inside a spot when the zone is one).
 */
export function zoneSpot(
  frame: HTMLIFrameElement,
  zoneId: string,
  noteId: string,
): BoardPoint | null {
  const bounds = zoneBounds(frame, zoneId);
  const doc = safeDocument(frame);
  if (bounds === null || doc === null) return null;
  const size = contentSize(doc, frame);
  let state = hashNote(noteId) || 1;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const inset = 0.22;
  const x0 = bounds.x + bounds.width * inset;
  const x1 = bounds.x + bounds.width * (1 - inset);
  const y0 = bounds.y + bounds.height * inset;
  const y1 = bounds.y + bounds.height * (1 - inset);
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const cx = x0 + next() * (x1 - x0);
    const cy = y0 + next() * (y1 - y0);
    const local = { x: cx * size.width, y: cy * size.height };
    if (zonesAtLocal(doc, local.x, local.y).includes(zoneId)) {
      return {
        x: clampFraction(cx - CARD_CENTRE.x),
        y: clampFraction(cy - CARD_CENTRE.y),
      };
    }
  }
  return {
    x: clampFraction(bounds.x + bounds.width / 2 - CARD_CENTRE.x),
    y: clampFraction(bounds.y + bounds.height / 2 - CARD_CENTRE.y),
  };
}

function axisElement(doc: Document, axisId: string): SVGGeometryElement | null {
  for (const element of doc.querySelectorAll('[data-axis]')) {
    if (element.getAttribute('data-axis') !== axisId) continue;
    if (typeof (element as SVGGeometryElement).getTotalLength === 'function') {
      return element as SVGGeometryElement;
    }
  }
  return null;
}

/** The value (0–1) on an axis nearest a page point, or null when the markup has no such axis. */
export function axisValueAtPage(
  frame: HTMLIFrameElement,
  axisId: string,
  clientX: number,
  clientY: number,
): number | null {
  const doc = safeDocument(frame);
  if (doc === null) return null;
  const axis = axisElement(doc, axisId);
  if (axis === null) return null;
  const matrix = axis.getScreenCTM();
  if (matrix === null) return null;
  const local = frameLocalPoint(frame, doc, clientX, clientY);
  const target = new DOMPoint(local.x, local.y).matrixTransform(matrix.inverse());
  const total = axis.getTotalLength();
  if (!Number.isFinite(total) || total <= 0) return null;
  const pointAt = (value: number): BoardPoint => {
    const point = axis.getPointAtLength(Math.min(1, Math.max(0, value)) * total);
    return { x: point.x, y: point.y };
  };
  const distanceAt = (value: number): number => {
    const point = pointAt(value);
    const dx = point.x - target.x;
    const dy = point.y - target.y;
    return dx * dx + dy * dy;
  };
  const samples = 96;
  let best = 0;
  let bestDistance = Infinity;
  for (let index = 0; index <= samples; index += 1) {
    const value = index / samples;
    const distance = distanceAt(value);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = value;
    }
  }
  let span = 1 / samples;
  for (let pass = 0; pass < 6; pass += 1) {
    const low = Math.max(0, best - span);
    const high = Math.min(1, best + span);
    for (let index = 1; index < 5; index += 1) {
      const value = low + ((high - low) * index) / 5;
      const distance = distanceAt(value);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = value;
      }
    }
    span /= 4;
  }
  return best;
}

/** The board fraction (0–1) a value (0–1) sits at on an axis, via the path's measured length. */
export function axisPointAtValue(
  frame: HTMLIFrameElement,
  axisId: string,
  value: number,
): BoardPoint | null {
  const doc = safeDocument(frame);
  if (doc === null) return null;
  const axis = axisElement(doc, axisId);
  const svg = rootSvg(doc);
  if (axis === null || svg === null) return null;
  const total = axis.getTotalLength();
  if (!Number.isFinite(total) || total <= 0) return null;
  const clamped = Math.min(1, Math.max(0, value));
  const local = axis.getPointAtLength(clamped * total);
  const rootMatrix = svg.getScreenCTM();
  const axisMatrix = axis.getScreenCTM();
  let point: BoardPoint = { x: local.x, y: local.y };
  if (rootMatrix !== null && axisMatrix !== null) {
    const mapped = new DOMPoint(local.x, local.y).matrixTransform(
      rootMatrix.inverse().multiply(axisMatrix),
    );
    point = { x: mapped.x, y: mapped.y };
  }
  return viewBoxToFraction(svg, point);
}

/** Read the room's theme values as board custom properties. */
export function readBoardTheme(win: Window): BoardTheme {
  const style = win.getComputedStyle(win.document.documentElement);
  const property = (name: string, fallback: string): string =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    ink: property('--color-base-content', '#12141c'),
    paper: property('--color-base-100', '#eef0f5'),
    accent: property('--color-accent', '#ffc21a'),
    font: property('--font-sans', "'Archivo', ui-sans-serif, system-ui, sans-serif"),
  };
}

/** Write the theme's `--libcon-*` custom properties onto the frame's document root. */
export function applyBoardTheme(doc: Document, theme: BoardTheme): void {
  const style = doc.documentElement.style;
  style.setProperty('--libcon-ink', theme.ink);
  style.setProperty('--libcon-paper', theme.paper);
  style.setProperty('--libcon-accent', theme.accent);
  style.setProperty('--libcon-font', theme.font);
}

function setFlag(element: Element, name: string, on: boolean): void {
  if (on) element.setAttribute(name, 'true');
  else element.removeAttribute(name);
}

/** Set or clear `data-active`, `data-lit` and `data-occupied` on every `[data-zone]`. */
export function applyBoardState(doc: Document, state: BoardState): void {
  const highlight = new Set(state.highlight ?? []);
  const occupied = new Set(state.occupied ?? []);
  for (const element of doc.querySelectorAll('[data-zone]')) {
    const id = element.getAttribute('data-zone') ?? '';
    setFlag(element, 'data-active', id === state.active);
    setFlag(element, 'data-lit', highlight.has(id));
    setFlag(element, 'data-occupied', occupied.has(id));
  }
}

function setText(element: Element, value: string): void {
  const isText = element.tagName.toLowerCase() === 'text';
  if (isText && value.includes('\n')) {
    while (element.firstChild !== null) element.removeChild(element.firstChild);
    const namespace = element.namespaceURI ?? 'http://www.w3.org/2000/svg';
    const x = element.getAttribute('x');
    value.split('\n').forEach((line, index) => {
      const span = element.ownerDocument.createElementNS(namespace, 'tspan');
      if (x !== null) span.setAttribute('x', x);
      if (index > 0) span.setAttribute('dy', '1.1em');
      span.textContent = line;
      element.appendChild(span);
    });
    return;
  }
  element.textContent = value;
}

/** Fill every `[data-text]` whose reference resolves; return the unresolved references. */
export function applyBoardText(doc: Document, source: BoardTextSource): string[] {
  const unresolved: string[] = [];
  for (const element of doc.querySelectorAll('[data-text]')) {
    const ref = element.getAttribute('data-text');
    if (ref === null) continue;
    const value = resolveBoardText(ref, source);
    if (value === undefined) {
      if (!unresolved.includes(ref)) unresolved.push(ref);
      continue;
    }
    setText(element, value);
  }
  return unresolved;
}

/** What the board markup and definition disagree about (ADR 0040 §6). */
export function boardIssues(doc: Document, source: BoardTextSource): BoardIssues {
  const markup = new Set<string>();
  for (const element of doc.querySelectorAll('[data-zone]')) {
    const id = element.getAttribute('data-zone');
    if (id !== null) markup.add(id);
  }
  const missingZones = [...new Set(source.zones.map((zone) => zone.id))].filter(
    (id) => !markup.has(id),
  );
  const unresolved = new Set<string>();
  for (const element of doc.querySelectorAll('[data-text]')) {
    const ref = element.getAttribute('data-text');
    if (ref !== null && resolveBoardText(ref, source) === undefined) unresolved.add(ref);
  }
  return { missingZones, unresolvedTexts: [...unresolved] };
}
