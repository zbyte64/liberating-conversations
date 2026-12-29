/**
 * A working group's charter (ADR 0071): the founding decisions a room makes about itself, as
 * closed data. A proposal carrying `charter: { field, value }` is agreed by consent and
 * recorded on a decision card; `charterOf` reads the active value per field.
 *
 * The schema lives here so both the wire boundary (`commands.ts`, ledger entries) and the
 * engine validate the same closed shape. `@libcon/structures` re-exports it and publishes it as
 * `spec/schemas/charter.schema.json`.
 */
import { z } from 'zod';

/** The charter fields, in the order views and exports list them (ADR 0071 §1). */
export const CHARTER_FIELDS = [
  'name',
  'aim',
  'visibility',
  'joinRule',
  'size',
  'identity',
  'agents',
  'languages',
  'nudges',
  'oneSeatPerModel',
] as const;

export type CharterFieldName = (typeof CHARTER_FIELDS)[number];

export const CHARTER_VISIBILITIES = ['hidden', 'listed'] as const;
export type CharterVisibility = (typeof CHARTER_VISIBILITIES)[number];

export const CHARTER_JOIN_RULES = ['invite', 'knock'] as const;
export type CharterJoinRule = (typeof CHARTER_JOIN_RULES)[number];

export const CHARTER_IDENTITIES = ['names', 'keys'] as const;
export type CharterIdentity = (typeof CHARTER_IDENTITIES)[number];

/** An agent capability ceiling: none, observe, steward (contribute + relay), facilitator (+ design). */
export const CHARTER_AGENT_CEILINGS = ['none', 'observe', 'steward', 'facilitator'] as const;
export type CharterAgentCeiling = (typeof CHARTER_AGENT_CEILINGS)[number];

export const CHARTER_NUDGES = ['offer', 'off', 'person'] as const;
export type CharterNudges = (typeof CHARTER_NUDGES)[number];

export const CHARTER_NAME_MAX = 60;
export const CHARTER_AIM_MAX = 280;
export const CHARTER_SIZE_MIN = 2;
export const CHARTER_SIZE_MAX = 40;
export const CHARTER_LANGUAGES_MAX = 3;

/** BCP 47 subset: language, optional script, optional region, optional variants. */
export const CHARTER_BCP47_PATTERN =
  /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z0-9]{5,8}|\d[A-Za-z0-9]{3}))*$/;

/** A validation issue for a charter value, or undefined when it fits ADR 0071 §1. */
export function charterLanguageIssue(tag: string): string | undefined {
  return tag.length > 0 && tag.length <= 35 && CHARTER_BCP47_PATTERN.test(tag)
    ? undefined
    : `“${tag}” is not a BCP 47 language tag`;
}

const languageTagSchema = z
  .string()
  .min(1)
  .max(35)
  .refine((tag) => CHARTER_BCP47_PATTERN.test(tag), 'a language is a BCP 47 tag');

/** One closed charter decision (ADR 0071 §1). */
export const charterSchema = z
  .discriminatedUnion('field', [
    z
      .strictObject({
        field: z.literal('name'),
        value: z
          .string()
          .min(1)
          .refine(
            (value) => value.trim().length >= 1 && [...value].length <= CHARTER_NAME_MAX,
            { message: 'a name needs 1 to 60 characters' },
          ),
      })
      .meta({ title: 'NameField' }),
    z
      .strictObject({
        field: z.literal('aim'),
        value: z
          .string()
          .min(1)
          .max(CHARTER_AIM_MAX)
          .refine((value) => value.trim().length >= 1, {
            message: 'an aim needs 1 to 280 characters',
          }),
      })
      .meta({ title: 'AimField' }),
    z
      .strictObject({ field: z.literal('visibility'), value: z.enum(CHARTER_VISIBILITIES) })
      .meta({ title: 'VisibilityField' }),
    z
      .strictObject({ field: z.literal('joinRule'), value: z.enum(CHARTER_JOIN_RULES) })
      .meta({ title: 'JoinRuleField' }),
    z
      .strictObject({
        field: z.literal('size'),
        value: z.number().int().min(CHARTER_SIZE_MIN).max(CHARTER_SIZE_MAX),
      })
      .meta({ title: 'SizeField' }),
    z
      .strictObject({ field: z.literal('identity'), value: z.enum(CHARTER_IDENTITIES) })
      .meta({ title: 'IdentityField' }),
    z
      .strictObject({ field: z.literal('agents'), value: z.enum(CHARTER_AGENT_CEILINGS) })
      .meta({ title: 'AgentsField' }),
    z
      .strictObject({
        field: z.literal('languages'),
        value: z.array(languageTagSchema).min(1).max(CHARTER_LANGUAGES_MAX),
      })
      .meta({ title: 'LanguagesField' }),
    z
      .strictObject({ field: z.literal('nudges'), value: z.enum(CHARTER_NUDGES) })
      .meta({ title: 'NudgesField' }),
    z
      .strictObject({ field: z.literal('oneSeatPerModel'), value: z.literal(true) })
      .meta({ title: 'OneSeatPerModelField' }),
  ])
  .meta({
    id: 'Charter',
    description:
      'One consent decision about the working group itself (ADR 0071): a closed field and its value.',
  });

export type Charter = z.infer<typeof charterSchema>;
