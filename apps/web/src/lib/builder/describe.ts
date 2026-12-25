/**
 * Plain-word descriptions derived from a structure or a draft: durations, group sizes and
 * shapes, what a structure leaves the room with, and the promise a card leads with. Everything
 * here is read-only and derived solely from the definitions a draft names.
 */
import {
  resolveStructure,
  type GroupingRule,
  type StructureDefinition,
  type StructureSource,
  type StructureStep,
} from '@libcon/structures';

import { FULL_DURATION, type BuilderDraft } from './model.js';

/** The whole string's running time at each entry's own duration scale. */
export function stringTimeMs(draft: BuilderDraft): number {
  return draft.entries.reduce((total, entry) => {
    const structure = resolveStructure(entry.structureId, draft);
    return structure ? total + structureTimeMs(structure, entry.durationMs) : total;
  }, 0);
}

/**
 * How long a structure runs at a duration scale, the way the session plans it: each step's
 * length is scaled and held to at least five seconds, then repeated for its rounds.
 */
export function structureTimeMs(structure: StructureDefinition, scale: number): number {
  return structure.steps.reduce((total, step) => {
    const length = Math.max(5_000, Math.round((step.durationMs * scale) / 1000));
    return total + length * (step.rounds ?? 1);
  }, 0);
}

/** A duration in words: "45 s", "15 min", "12 min 30 s". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest} s`;
  if (rest === 0) return `${minutes} min`;
  return `${minutes} min ${rest} s`;
}

/** The duration control's label: the time the structure runs now, beside what it was written at. */
export function durationLabel(
  structureId: string,
  scale: number,
  source?: StructureSource | null,
): string {
  const structure = resolveStructure(structureId, source);
  if (structure === undefined) return '';
  const written = formatDuration(structureTimeMs(structure, FULL_DURATION));
  if (scale === FULL_DURATION) return `${written} (as written)`;
  return `${formatDuration(structureTimeMs(structure, scale))} (written ${written})`;
}

/** The one-line promise of a structure: its own `promise`, else the summary's first sentence. */
export function structurePromise(structure: StructureDefinition): string {
  const promised = structure.promise?.trim();
  if (promised !== undefined && promised !== '') return promised;
  const summary = structure.summary.trim();
  const end = summary.search(/[.!?](?=\s|$)/);
  return end === -1 ? summary : summary.slice(0, end + 1);
}

/** The label of an artifact declared in any step of a structure. */
export function artifactLabelOf(
  structure: StructureDefinition | undefined,
  artifactId: string | undefined,
): string | undefined {
  if (!structure || !artifactId) return undefined;
  for (const step of structure.steps) {
    const artifact = step.artifacts.find((candidate) => candidate.id === artifactId);
    if (artifact !== undefined) return artifact.label;
  }
  return undefined;
}

/** What a structure leaves the room with, in `produces` order, named by each artifact's label. */
export function producesLabels(structure: StructureDefinition): readonly string[] {
  const labels: string[] = [];
  for (const id of structure.produces ?? []) {
    const label = artifactLabelOf(structure, id) ?? id;
    if (!labels.includes(label)) labels.push(label);
  }
  return labels;
}

/** One step's grouping in plain words, for the run face and the carry-over reason. */
export function groupingWords(rule: GroupingRule): string {
  switch (rule.kind) {
    case 'solo':
      return 'each person alone';
    case 'pairs':
      return 'in pairs';
    case 'rotatePairs':
      return rule.rotating ? 'in rotating pairs' : 'in fresh pairs';
    case 'groupsOf':
      return rule.min === rule.max
        ? `in groups of ${rule.min}`
        : `in groups of ${rule.min}–${rule.max}`;
    case 'merge':
      return `merging into groups of ${rule.size}`;
    case 'fold':
      return `folded into groups of ${rule.size}`;
    case 'all':
      return 'everyone together';
    case 'stations':
      return 'small groups at stations';
  }
}

/** A step's grouping in plain words, with its rounds when it repeats. */
export function stepGroupingWords(step: Pick<StructureStep, 'grouping' | 'rounds'>): string {
  const rounds = step.rounds > 1 ? `${step.rounds} rounds, ` : '';
  return `${rounds}${groupingWords(step.grouping)}`;
}

/** One token of the group-shape strip: a small schematic of how a step groups people. */
export interface GroupShapeToken {
  /** The short shape label: "1", "2", "4–6", "All", "Stations". */
  readonly label: string;
  /** How many dots to draw (capped in the drawing); 0 for the special shapes. */
  readonly dots: number;
  readonly kind: 'count' | 'all' | 'stations';
}

/** The grouping shapes of every step in order (e.g. 1 → 2 → 4 → All). */
export function groupShapeOf(
  structure: Pick<StructureDefinition, 'steps'>,
): readonly GroupShapeToken[] {
  return structure.steps.map((step) => {
    const rule = step.grouping;
    switch (rule.kind) {
      case 'solo':
        return { label: '1', dots: 1, kind: 'count' };
      case 'pairs':
      case 'rotatePairs':
        return { label: '2', dots: 2, kind: 'count' };
      case 'groupsOf':
        return {
          label: rule.min === rule.max ? String(rule.min) : `${rule.min}–${rule.max}`,
          dots: Math.min(rule.min, 4),
          kind: 'count',
        };
      case 'merge':
      case 'fold':
        return { label: String(rule.size), dots: Math.min(rule.size, 4), kind: 'count' };
      case 'all':
        return { label: 'All', dots: 0, kind: 'all' };
      case 'stations':
        return { label: 'Stations', dots: 0, kind: 'stations' };
    }
  });
}

/** The distinct step groupings of a structure in order: "alone, pairs, everyone together". */
export function groupSizeOf(structure: StructureDefinition): string {
  const words: string[] = [];
  for (const step of structure.steps) {
    const rule = step.grouping;
    let word: string;
    switch (rule.kind) {
      case 'solo':
        word = 'alone';
        break;
      case 'pairs':
      case 'rotatePairs':
        word = 'pairs';
        break;
      case 'groupsOf':
        word =
          rule.min === rule.max ? `groups of ${rule.min}` : `groups of ${rule.min}–${rule.max}`;
        break;
      case 'merge':
      case 'fold':
        word = `groups of ${rule.size}`;
        break;
      case 'all':
        word = 'everyone together';
        break;
      case 'stations':
        word = 'small groups at stations';
        break;
    }
    if (!words.includes(word)) words.push(word);
  }
  return words.join(', ');
}
