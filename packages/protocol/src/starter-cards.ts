/**
 * Starter cards: note cards a string entry opens with (ADR 0071 §3). A template's Consent Round
 * can arrive with its proposal cards already written — for example one charter proposal per
 * field — and the engine posts them when the entry starts, owned by the state host.
 */
import { z } from 'zod';

import { charterSchema } from './charter.js';
import { roomRuleSchema } from './room-rules.js';
import { artifactIdSchema } from './structure-schema.js';

const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a review date is a calendar date in YYYY-MM-DD');

/** One note card a string entry opens with. */
export const starterCardSchema = z
  .strictObject({
    artifactId: artifactIdSchema,
    text: z.string().min(1).max(2000),
    driver: z.string().min(1).max(280).optional(),
    review: calendarDateSchema.optional(),
    roomRule: roomRuleSchema.optional(),
    charter: charterSchema.optional(),
  })
  .meta({ id: 'StarterCard' });

export type StarterCard = z.infer<typeof starterCardSchema>;
