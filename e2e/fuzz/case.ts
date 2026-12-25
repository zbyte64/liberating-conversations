import path from 'node:path';

import { findStructure, summarizeStructure } from '../../packages/structures/src/index.js';
import type { FuzzSettings, Plan } from './types';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** How long a builder interaction may wait before the harness calls it a failure. */
export const BUILDER_MS = 10_000;
/** How long a random gesture may wait for its element before it is given up. */
export const GESTURE_MS = 2_000;
/** How long the room may take to show a move, a sync or a rejoin. */
export const ROOM_MS = 20_000;

const number = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got ${raw}`);
  return value;
};

export function settingsFromEnv(): FuzzSettings {
  return {
    maxStructures: Math.max(1, Math.min(12, number('FUZZ_MAX_STRUCTURES', 3))),
    maxGuests: Math.max(0, number('FUZZ_MAX_GUESTS', 3)),
    maxGestures: Math.max(0, number('FUZZ_GESTURES', 3)),
    shots: ['1', 'true', 'yes', 'all'].includes((process.env['FUZZ_SHOTS'] ?? '').toLowerCase()),
    out: path.resolve(ROOT, process.env['FUZZ_OUT'] ?? '.cache/fuzz'),
    reloadChance: number('FUZZ_RELOAD_CHANCE', 0.05),
    joinChance: number('FUZZ_JOIN_CHANCE', 0.3),
    changeNextChance: number('FUZZ_CHANGE_NEXT_CHANCE', 0.25),
  };
}

/** An invariant the string broke: what a regression test for this case would assert. */
export class InvariantError extends Error {
  override name = 'InvariantError';
}

/** The one error a sweep throws after collecting every note failure it saw. */
export class CollectedInvariantError extends InvariantError {
  override name = 'InvariantError';
}

export function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
}

/** The plan the shipped library has for a structure, in the shape the walker compares against. */
export function libraryPlan(structureId: string): Plan | undefined {
  const structure = findStructure(structureId);
  if (!structure) return undefined;
  return summarizeStructure(structure);
}

/** The join name field and the wire schema cap a display name at 64 characters. */
const DISPLAY_NAME_MAX = 64;

/** The display name the room actually holds: trimmed and capped as the join form caps it. */
export function displayNameOf(name: string): string {
  return name.trim().slice(0, DISPLAY_NAME_MAX);
}

export function slugOf(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'marker'
  );
}

/** A deterministic seed from a structure id, so a sweep's text is stable across runs. */
export function seedOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** The builder strings the fuzzer authored (title, entry invitations), from its log lines. */
export function authoredFromBuilderLog(log: readonly string[]): string[] {
  const authored: string[] = [];
  for (const line of log) {
    const match = /^(?:title|invitation \d+) (".*")$/.exec(line);
    if (match?.[1] === undefined) continue;
    try {
      const text: unknown = JSON.parse(match[1]);
      if (typeof text === 'string') authored.push(text);
    } catch {
      // A log line that is not a JSON string is not a fuzzer-authored string.
    }
  }
  return authored;
}

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char,
  );
}
