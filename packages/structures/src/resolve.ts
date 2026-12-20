/**
 * How a structure id resolves to a definition (ADR 0040 §1):
 *
 * - an `x-` id resolves only to the definition carried inline in its string, never the library;
 * - any other id resolves only to the shipped library, never an inline definition.
 *
 * Keeping this one function means the builder, string files, plans, MCP tools and views all
 * agree on which definition an id names.
 */
import { findStructure } from './library.js';
import {
  isCustomStructureId,
  structureDefinitionSchema,
  type StructureDefinition,
  type StructureInput,
} from './schema.js';

/** A string (or builder draft) carrying inline custom definitions. */
export interface StructureSource {
  readonly structures?: readonly StructureInput[];
}

/**
 * Resolve a structure id against a string's inline definitions and the shipped library.
 * Invalid inline definitions are refused with the schema's own issue message.
 */
export function resolveStructure(
  id: string,
  source?: StructureSource | null,
): StructureDefinition | undefined {
  if (!isCustomStructureId(id)) return findStructure(id);
  const raw = source?.structures?.find((candidate) => candidate.id === id);
  if (raw === undefined) return undefined;
  const parsed = structureDefinitionSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`invalid structure ${id}: ${detail}`);
  }
  return parsed.data;
}

/** A resolver bound to a string's inline definitions, for {@link plansFor} callers. */
export function resolverFor(
  source?: StructureSource | null,
): (id: string) => StructureDefinition | undefined {
  return (id) => resolveStructure(id, source);
}
