/**
 * JSON Schema generation for the public spec (`spec/protocol/schemas/`).
 *
 * The schemas are generated from the Zod schemas that validate live traffic, so the spec
 * cannot drift from the code. `scripts/generate-schemas.mjs` writes them; a unit test
 * regenerates in memory and fails when the committed files differ.
 */
import { z } from 'zod';

import { envelopeSchema } from './messages-codec.js';
import { clientFrameSchema, serverFrameSchema } from './frames.js';
import { messageBodySchema, signalBodySchema } from './messages.js';

/** One generated schema: file name under `spec/protocol/schemas/` → schema. */
export const schemaEntries: ReadonlyArray<{ readonly file: string; readonly schema: z.ZodType }> = [
  { file: 'envelope.schema.json', schema: envelopeSchema },
  { file: 'message-body.schema.json', schema: messageBodySchema },
  { file: 'signal-body.schema.json', schema: signalBodySchema },
  { file: 'client-frame.schema.json', schema: clientFrameSchema },
  { file: 'server-frame.schema.json', schema: serverFrameSchema },
];

/** Drop Zod's `readOnly` annotations: the published schemas describe input shapes. */
function inputShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inputShape);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'readOnly' && entry === true) continue;
    out[key] = inputShape(entry);
  }
  return out;
}

/** Convert one Zod schema to a draft 2020-12 JSON Schema document. */
export function toJsonSchema(schema: z.ZodType, title: string): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io: 'input',
    unrepresentable: 'throw',
  }) as Record<string, unknown>;
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title,
    ...(inputShape(json) as Record<string, unknown>),
  };
}

/** All generated schema documents, keyed by file name, pretty-printed with a final newline. */
export function toJsonSchemas(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { file, schema } of schemaEntries) {
    const title = `Liberating Conversations v0: ${file.replace('.schema.json', '')}`;
    // Relative $id: the documents are published under /spec/ on every instance, and no
    // concrete origin is ever baked in (see `pnpm check:origin`).
    const document = { $id: `spec/protocol/schemas/${file}`, ...toJsonSchema(schema, title) };
    out[file] = `${JSON.stringify(document, null, 2)}\n`;
  }
  return out;
}
