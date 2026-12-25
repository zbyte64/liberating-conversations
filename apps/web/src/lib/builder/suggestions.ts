/**
 * "Goes well next": the structures worth adding after one in the string, ranked so pairs that
 * sit next to each other in a starter template lead, each with a short reason taken from the
 * carry-over it takes.
 */
import {
  TEMPLATES,
  consumedArtifacts,
  defaultCarryOver,
  harvestOutputIds,
  resolveStructure,
  suggestNext,
  type StructureDefinition,
  type StructureSource,
} from '@libcon/structures';

import { artifactLabelOf } from './describe.js';
import { palette, type PaletteEntry } from './palette.js';

/** A structure that goes well after one in the string, with the reason and template ranking. */
export interface NextSuggestion extends PaletteEntry {
  /** Why it goes well next, in one short line taken from the carry-over it takes. */
  readonly reason: string;
  /** True when this pair appears next to each other in one of the starter templates. */
  readonly inTemplate: boolean;
}

/** Pairs of structures used next to each other in a starter template. */
const TEMPLATE_PAIRS: ReadonlySet<string> = new Set(
  TEMPLATES.flatMap((template) =>
    template.entries.slice(1).map((entry, index) => {
      const previous = template.entries[index];
      return previous === undefined ? '' : `${previous.structureId}>${entry.structureId}`;
    }),
  ),
);

/** A short reason for a next suggestion, taken from the carry-over it takes. */
function suggestionReason(
  from: StructureDefinition | undefined,
  to: StructureDefinition,
  source?: StructureSource | null,
): string {
  if (from !== undefined) {
    const carry = defaultCarryOver(from.id, to.id, source);
    const carryLabel = artifactLabelOf(to, carry?.toArtifact);
    if (carryLabel !== undefined) return `Takes “${carryLabel}”.`;
  }
  const consumed = consumedArtifacts(to)[0];
  if (consumed !== undefined) return `Takes “${consumed.label}”.`;
  const produced = from === undefined ? undefined : harvestOutputIds(from.id, source)[0];
  const producedLabel = artifactLabelOf(from, produced);
  if (producedLabel !== undefined) return `Picks up “${producedLabel}”.`;
  return 'Picks up what this structure leaves off.';
}

/**
 * The structures that go well after `structureId` (from `suggestNext`), ranked so pairs used
 * in the starter templates lead, each with a short reason from the carry-over it takes.
 */
export function nextSuggestions(
  structureId: string,
  source?: StructureSource | null,
): readonly NextSuggestion[] {
  const entries = new Map(palette().map((entry) => [entry.id, entry]));
  const from = resolveStructure(structureId, source);
  return suggestNext(structureId, source)
    .map((id, order) => {
      const entry = entries.get(id);
      const to = resolveStructure(id, source);
      if (entry === undefined || to === undefined) return undefined;
      return {
        entry,
        order,
        inTemplate: TEMPLATE_PAIRS.has(`${structureId}>${id}`),
        reason: suggestionReason(from, to, source),
      };
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== undefined)
    .sort(
      (left, right) =>
        Number(right.inTemplate) - Number(left.inTemplate) || left.order - right.order,
    )
    .map((candidate) => ({
      ...candidate.entry,
      reason: candidate.reason,
      inTemplate: candidate.inTemplate,
    }));
}
