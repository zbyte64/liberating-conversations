import type { LsString, StructureDefinition } from '@libcon/structures';
import { resolveStructure } from '@libcon/structures';

import { build } from '#lib/builder/build';
import { loadLocally } from '#lib/builder/storage';

/** The LS string the room's saved builder draft builds to, when there is one that reads back. */
export function draftStringOf(storage: Storage, roomId: string): LsString | null {
  const built = loadLocally(storage, roomId);
  if (!built || built.entries.length === 0) return null;
  const result = build(built);
  return result.ok ? result.string : null;
}

/** Each string entry with the definition it resolves to (the run sheet's rows). */
export function runSheetStructuresOf(string: LsString): readonly {
  readonly entry: LsString['steps'][number];
  readonly structure: StructureDefinition;
}[] {
  return string.steps.flatMap((entry) => {
    const resolved = resolveStructure(entry.structureId, string);
    return resolved === undefined ? [] : [{ entry, structure: resolved }];
  });
}
