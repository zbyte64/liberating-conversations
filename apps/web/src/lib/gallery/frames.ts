/**
 * The gallery's example source: run each structure's authored example once per variant, keep
 * the frames in a module cache, and resolve which persona a screen ID's viewer means.
 *
 * `@libcon/examples` runs the real engine in-process with a fixed clock, so every frame is
 * deterministic and safe to re-render in an iframe.
 */
import {
  findStructureExample,
  runExample,
  stressExample,
  type ExamplePersona,
  type ExampleVariant,
  type Frame,
  type StructureExample,
} from '@libcon/examples';
import { findStructure, type StructureDefinition } from '@libcon/structures';

import type { ScreenId, ViewerId } from './screen-id.js';

export interface ExampleCache {
  readonly example: StructureExample;
  readonly structure: StructureDefinition;
  readonly frames: readonly Frame[];
}

const cache = new Map<string, ExampleCache | null>();

/** The base or stress example frame set for a structure, memoized per structure and variant. */
export function exampleFor(
  structureId: string,
  variant: ExampleVariant = 'base',
): ExampleCache | undefined {
  const key = `${structureId}|${variant}`;
  if (cache.has(key)) return cache.get(key) ?? undefined;
  const base = findStructureExample(structureId);
  const structure = findStructure(structureId);
  if (base === undefined || structure === undefined) {
    cache.set(key, null);
    return undefined;
  }
  const example = variant === 'stress' ? stressExample(base) : base;
  const frames = runExample(example);
  const entry: ExampleCache = { example, structure, frames };
  cache.set(key, entry);
  return entry;
}

export interface ResolvedScreenFrame {
  readonly example: ExampleCache;
  readonly frame: Frame;
  readonly persona: ExamplePersona;
}

/**
 * Resolve a screen ID (and variant) to its cached example frame and viewer persona. Undefined
 * when the structure, step/round or viewer does not exist in that variant.
 */
export function resolveScreenFrame(
  screen: ScreenId,
  variant: ExampleVariant = 'base',
): ResolvedScreenFrame | undefined {
  if (screen.kind !== 'room') return undefined;
  const example = exampleFor(screen.structureId, variant);
  if (example === undefined) return undefined;
  const frame = example.frames.find(
    (candidate) => candidate.stepIndex === screen.stepIndex && candidate.round === screen.round,
  );
  const persona = viewerPersona(screen.viewer, example.example.personas);
  if (frame === undefined || persona === undefined) return undefined;
  return { example, frame, persona };
}

/** Resolve a viewer ID to the persona the frame renders for. */
export function viewerPersona(
  viewer: ViewerId,
  personas: readonly ExamplePersona[],
): ExamplePersona | undefined {
  if (viewer === 'facilitator') {
    return personas.find((persona) => persona.role === 'facilitator');
  }
  if (viewer === 'participant') {
    return personas.find((persona) => persona.role === 'participant');
  }
  const personaId = viewer.slice('participant-'.length);
  return personas.find((persona) => persona.role === 'participant' && persona.id === personaId);
}

export interface ViewerOption {
  readonly id: ViewerId;
  readonly label: string;
  readonly name: string;
}

/**
 * The viewers offered for one structure: the facilitator, the first participant (the bare
 * `participant` viewer), and a `participant-<id>` option for each remaining participant.
 */
export function viewerOptions(personas: readonly ExamplePersona[]): readonly ViewerOption[] {
  const facilitator = personas.find((persona) => persona.role === 'facilitator');
  const participants = personas.filter((persona) => persona.role === 'participant');
  const [first, ...rest] = participants;
  const options: ViewerOption[] = [];
  if (facilitator !== undefined) {
    options.push({
      id: 'facilitator',
      label: `Facilitator · ${facilitator.name}`,
      name: facilitator.name,
    });
  }
  if (first !== undefined) {
    options.push({
      id: 'participant',
      label: `Participant · ${first.name}`,
      name: first.name,
    });
  }
  for (const persona of rest) {
    options.push({
      id: `participant-${persona.id}`,
      label: `Participant · ${persona.name}`,
      name: persona.name,
    });
  }
  return options;
}

/** A short description of who a column is rendered for. */
export function viewerLabel(viewer: ViewerId, personas: readonly ExamplePersona[]): string {
  const option = viewerOptions(personas).find((candidate) => candidate.id === viewer);
  return option?.label ?? viewer;
}
