/**
 * The input contract of every tool: a field the tool does not take is refused, never dropped.
 *
 * Zod's plain objects strip unknown keys, so a misspelt or guessed field used to vanish while the
 * call succeeded without it. The wire protocol needs that leniency (an older peer ignores newer
 * fields, spec/README.md) and its field schemas are shared with the tools, so the tools close
 * their own copy here instead of each tool, or the shared schema, having to remember to.
 */
import { z } from 'zod';

type Schema = z.core.$ZodType;
type Def = z.core.$ZodTypeDef & Record<string, unknown>;

/** Schema kinds that hold no object of their own. */
const LEAVES = new Set([
  'any',
  'bigint',
  'boolean',
  'custom',
  'date',
  'enum',
  'int',
  'literal',
  'never',
  'null',
  'number',
  'string',
  'template_literal',
  'undefined',
  'unknown',
  'void',
]);

/** Where each wrapping kind keeps the schemas inside it. */
const INSIDE: Readonly<Record<string, readonly string[]>> = {
  array: ['element'],
  catch: ['innerType'],
  default: ['innerType'],
  intersection: ['left', 'right'],
  nonoptional: ['innerType'],
  nullable: ['innerType'],
  optional: ['innerType'],
  pipe: ['in', 'out'],
  prefault: ['innerType'],
  readonly: ['innerType'],
  record: ['keyType', 'valueType'],
  transform: [],
  tuple: ['items', 'rest'],
  union: ['options'],
};

/** What the caller reads when a field is unknown: which one, and what would be taken. */
function unknownFieldText(unknown: readonly string[], known: readonly string[]): string {
  const named = unknown.map((key) => `"${key}"`).join(', ');
  const takes =
    known.length === 0 ? 'no fields are taken here' : `the fields taken here: ${known.join(', ')}`;
  return `unknown ${unknown.length === 1 ? 'field' : 'fields'} ${named}; nothing was done. ${takes}`;
}

/**
 * The same schema with every object in it closed, at every depth. A kind of schema this walk does
 * not know throws when the tool is registered, so a new kind cannot quietly reopen the hole.
 */
function closed(schema: Schema, done: Map<Schema, Schema>): Schema {
  const known = done.get(schema);
  if (known !== undefined) return known;
  const def = schema._zod.def as Def;
  if (LEAVES.has(def.type)) return schema;
  let next: Def;
  if (def.type === 'object') {
    const shape = Object.fromEntries(
      Object.entries(def['shape'] as Record<string, Schema>).map(([key, field]) => [
        key,
        closed(field, done),
      ]),
    );
    next = {
      ...def,
      shape,
      catchall: z.never(),
      error: (issue: { readonly code?: string; readonly keys?: readonly string[] }) =>
        issue.code === 'unrecognized_keys'
          ? unknownFieldText(issue.keys ?? [], Object.keys(shape))
          : undefined,
    };
  } else {
    const fields = INSIDE[def.type];
    if (fields === undefined) {
      throw new Error(`strict-input does not know how to close a "${def.type}" schema`);
    }
    next = { ...def };
    for (const field of fields) {
      const inside = def[field] as Schema | readonly Schema[] | null | undefined;
      if (inside === null || inside === undefined) continue;
      next[field] = Array.isArray(inside)
        ? inside.map((entry: Schema) => closed(entry, done))
        : closed(inside as Schema, done);
    }
  }
  const copy = z.core.clone(schema, next as never);
  // The description travels; the schema id stays with the shared original, which it names.
  const meta = z.globalRegistry.get(schema as z.ZodType);
  if (meta !== undefined) {
    const { id: _id, ...rest } = meta;
    if (Object.keys(rest).length > 0) z.globalRegistry.add(copy as z.ZodType, rest);
  }
  done.set(schema, copy);
  return copy;
}

/** Close any schema: see the module comment. */
export function strictSchema<T extends z.ZodType>(schema: T): T {
  return closed(schema, new Map()) as T;
}

/** The closed input schema of a tool, from the raw shape it declares (none: it takes no fields). */
export function strictInput(shape: z.ZodRawShape | undefined): z.ZodObject {
  return strictSchema(z.object(shape ?? {}));
}
