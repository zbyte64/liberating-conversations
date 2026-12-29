/**
 * Room rules (ADR 0063): one small, closed data shape a room can agree to by consent.
 *
 * A rule is a decision card carrying this value (`Artifact.roomRule`). Its `text` is the group's
 * own words and is what a refusal or withheld notice shows; the remaining fields are the
 * deterministic check the state host can run without a model.
 *
 * The schema lives here so both the wire boundary (`commands.ts`, `start` ledger entries) and
 * the engine validate the same closed shape. `@libcon/structures` re-exports it and publishes
 * it as `spec/schemas/room-rule.schema.json`.
 */
import { z } from 'zod';

/** The nine closed rule kinds (ADR 0063 §1). */
export const ROOM_RULE_KINDS = [
  'length',
  'links',
  'repeat',
  'words',
  'replies',
  'rate',
  'slow-mode',
  'flags',
  'removal',
] as const;

export type RoomRuleKind = (typeof ROOM_RULE_KINDS)[number];

/** What a content rule does when it matches (ADR 0063 §1). */
export const ROOM_RULE_ACTIONS = ['refuse', 'withhold'] as const;
export type RoomRuleAction = (typeof ROOM_RULE_ACTIONS)[number];

/** How a `words` rule matches its phrases (ADR 0063 §1). */
export const ROOM_RULE_WORD_MATCHES = ['word', 'phrase'] as const;
export type RoomRuleWordsMatch = (typeof ROOM_RULE_WORD_MATCHES)[number];

/** How replies behave under a `replies` rule (ADR 0063 §1). */
export const ROOM_RULE_REPLY_MODES = ['on', 'reflect', 'off'] as const;
export type RoomRuleReplyMode = (typeof ROOM_RULE_REPLY_MODES)[number];

export const ROOM_RULE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const ROOM_RULE_TEXT_MAX = 280;
export const ROOM_RULE_WORDS_MAX = 200;
export const ROOM_RULE_PHRASE_MAX = 60;

const ruleIdSchema = z
  .string()
  .regex(ROOM_RULE_ID_PATTERN, 'rule ids are lower-case kebab-case (1 to 32 characters)');

const ruleTextSchema = z
  .string()
  .min(1)
  .max(ROOM_RULE_TEXT_MAX)
  .refine((value) => value.trim().length >= 1, { message: 'a rule needs the group’s own words' });

const actionSchema = z.enum(ROOM_RULE_ACTIONS);
const base = { id: ruleIdSchema, text: ruleTextSchema };

/** One closed room rule (ADR 0063 §1). */
export const roomRuleSchema = z
  .discriminatedUnion('kind', [
    z
      .strictObject({
        ...base,
        kind: z.literal('length'),
        /** Longest text in characters (20–2000). */
        max: z.number().int().min(20).max(2000),
        action: actionSchema,
      })
      .meta({ title: 'LengthRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('links'),
        /** Most links allowed (0–10); a link is any `scheme://` or `www.` run. */
        max: z.number().int().min(0).max(10),
        action: actionSchema,
      })
      .meta({ title: 'LinksRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('repeat'),
        /** Compare against this many of the author's own recent cards (1–20). */
        within: z.number().int().min(1).max(20),
        action: actionSchema,
      })
      .meta({ title: 'RepeatRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('words'),
        /** Plain phrases, never regular expressions (1–200 of 1–60 characters). */
        list: z.array(z.string().min(1).max(ROOM_RULE_PHRASE_MAX)).min(1).max(ROOM_RULE_WORDS_MAX),
        match: z.enum(ROOM_RULE_WORD_MATCHES),
        action: actionSchema,
      })
      .meta({ title: 'WordsRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('replies'),
        mode: z.enum(ROOM_RULE_REPLY_MODES),
        action: actionSchema,
      })
      .meta({ title: 'RepliesRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('rate'),
        /** Content-bearing commands per member per minute (1–30). */
        perMinute: z.number().int().min(1).max(30),
      })
      .meta({ title: 'RateRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('slow-mode'),
        /** A member admitted less than this many minutes ago (1–60). */
        minutes: z.number().int().min(1).max(60),
        /** Content-bearing commands per minute for those members (1–10). */
        perMinute: z.number().int().min(1).max(10),
      })
      .meta({ title: 'SlowModeRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('flags'),
        /** Distinct people with the same need flag needed to withhold a card (2–10). */
        min: z.number().int().min(2).max(10),
      })
      .meta({ title: 'FlagsRule' }),
    z
      .strictObject({
        ...base,
        kind: z.literal('removal'),
        mode: z.literal('by-consent'),
        /** Hours the person concerned has to be heard (1–168, default 24). */
        hearingHours: z.number().int().min(1).max(168).optional(),
      })
      .meta({ title: 'RemovalRule' }),
  ])
  .meta({
    id: 'RoomRule',
    description:
      'One consented room rule (ADR 0063): the group’s text and its deterministic check.',
  });

export type RoomRule = z.infer<typeof roomRuleSchema>;
