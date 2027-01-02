/**
 * The room ledger interchange file (ADR 0046): a plain JSON document a room exports so the
 * entries its authors chose to keep, and the promises still open, can be brought into a later
 * run. It is a file people carry and import — no server stores it.
 */
import { z } from 'zod';

import { charterSchema, roomRuleSchema, zoneSchema } from '@libcon/protocol';

/** True for a real calendar date written `YYYY-MM-DD`. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export const LEDGER_FORMAT = 'libcon.ledger';
export const LEDGER_VERSION = '0.1';

/** The most boards a ledger may carry (the string's side-board limit). */
export const LEDGER_MAX_BOARDS = 3;
/** The most entries one ledger board may carry. */
export const LEDGER_MAX_ENTRIES_PER_BOARD = 200;
/** The most commitments a ledger may carry. */
export const LEDGER_MAX_COMMITMENTS = 200;
/** The most active removals a ledger may carry (ADR 0065). */
export const LEDGER_MAX_REMOVALS = 200;
/** The longest text one ledger entry or commitment may carry (the board-note limit). */
export const LEDGER_TEXT_MAX = 2000;
/** The largest timestamp `Date` can format (the ledger's `exportedAt` ceiling). */
export const LEDGER_MAX_TIME = 8_640_000_000_000_000;
/** The most helpers named on one carried commitment. */
export const LEDGER_MAX_HELPERS = 20;

/** One person an entry is credited to: a display name, and a peer id when the file knows it. */
export const ledgerPersonSchema = z
  .object({
    name: z.string().min(1).max(80),
    peer: z.string().min(1).max(120).optional(),
    /** The person's per-group key (did:key, ADR 0069), for ownership in the same group. */
    key: z.string().min(1).max(200).optional(),
  })
  .meta({ id: 'LedgerPerson' });

/** One kept board entry. */
export const ledgerEntrySchema = z
  .object({
    text: z.string().min(1).max(LEDGER_TEXT_MAX),
    by: ledgerPersonSchema,
    at: z.number().finite().nonnegative(),
    /** `addressed`: handled; `retired`: no longer active, kept as record (ADR 0051). */
    status: z.enum(['addressed', 'retired']).optional(),
    /** Who set `status` (the retire/reopen mark, ADR 0051). */
    statusBy: ledgerPersonSchema.optional(),
    /** The date the entry comes up for review (`YYYY-MM-DD`, ADR 0051). */
    review: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'a review date is a calendar date in YYYY-MM-DD')
      .refine(isCalendarDate, { message: 'a review date must be a real calendar date' })
      .optional(),
    /** Who set `review` (ADR 0051). */
    reviewBy: ledgerPersonSchema.optional(),
    /** Who follows the entry up: a name, or `none yet` (ADR 0079). One line. */
    followUp: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]*$/, 'a follow-up is one line')
      .optional(),
    /** Who last set `followUp` on the board (ADR 0079 §2). */
    followUpBy: ledgerPersonSchema.optional(),
    /** The situation the decision answers: its proposal's driver line (ADR 0049). */
    driver: z.string().min(1).max(280).optional(),
    /** Who was there when the decision was recorded, by name (ADR 0081). */
    presence: z
      .object({
        agreed: z.array(z.string().min(1).max(80)).max(200),
        silent: z.array(z.string().min(1).max(80)).max(200).optional(),
        left: z.array(z.string().min(1).max(80)).max(200).optional(),
        notDeciding: z.array(z.string().min(1).max(80)).max(200).optional(),
      })
      .optional(),
    /** The zone the entry sits in on its board, when the board declares zones (ADR 0051). */
    zone: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,31}$/, 'zone ids are lower-case kebab-case')
      .optional(),
    /** A group-consented rule carried as an entry (`lazy-consent`, ADR 0049). */
    rule: z.literal('lazy-consent').optional(),
    /** A consented room rule carried as an entry (ADR 0063 §2). */
    roomRule: roomRuleSchema.optional(),
    /** A consented charter field carried as an entry (ADR 0071). */
    charter: charterSchema.optional(),
    /** Cross-kind provenance (ADR 0073 §6): "agreed by an agent assembly" or "agreed by people". */
    provenance: z.enum(['agreed by an agent assembly', 'agreed by people']).optional(),
  })
  .meta({ id: 'LedgerEntry' });

/** One ledger board and its kept entries. */
export const ledgerBoardSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'board ids are lower-case kebab-case'),
    label: z.string().min(1).max(48),
    prompt: z.string().min(1).max(200).optional(),
    /** The board's zone columns, when it has them (ADR 0051). */
    zones: z
      .array(zoneSchema)
      .min(1)
      .max(12)
      .refine((zones) => new Set(zones.map((zone) => zone.id)).size === zones.length, {
        message: 'zone ids must be unique',
      })
      .optional(),
    entries: z.array(ledgerEntrySchema).max(LEDGER_MAX_ENTRIES_PER_BOARD),
  })
  .refine(
    (board) =>
      board.entries.every(
        (entry) =>
          entry.zone === undefined ||
          (board.zones !== undefined && board.zones.some((zone) => zone.id === entry.zone)),
      ),
    { message: 'every entry zone must be declared by its board zones' },
  )
  .meta({ id: 'LedgerBoard' });

/** One open commitment carried into the next run. */
export const ledgerCommitmentSchema = z
  .object({
    text: z.string().min(1).max(LEDGER_TEXT_MAX),
    by: ledgerPersonSchema,
    due: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'a due date is a calendar date in YYYY-MM-DD')
      .refine(isCalendarDate, { message: 'a due date must be a real calendar date' })
      .optional(),
    helpers: z.array(z.string().min(1).max(80)).max(LEDGER_MAX_HELPERS),
    at: z.number().finite().nonnegative(),
    provenance: z.enum(['agreed by an agent assembly', 'agreed by people']).optional(),
  })
  .meta({ id: 'LedgerCommitment' });

/** One active removal carried into a later run (ADR 0065): the seat hash and review date. */
export const ledgerRemovalSchema = z
  .object({
    name: z.string().min(1).max(80),
    seat: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'a seat is 64 lowercase hex digits')
      .optional(),
    key: z.string().min(1).max(200).optional(),
    review: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'a review date is a calendar date in YYYY-MM-DD')
      .refine(isCalendarDate, { message: 'a review date must be a real calendar date' }),
  })
  .meta({ id: 'LedgerRemoval' });

/** The room ledger file: kept entries on keep boards, the promises still open and active removals. */
export const ledgerSchema = z
  .object({
    format: z.literal(LEDGER_FORMAT),
    version: z.literal(LEDGER_VERSION),
    roomId: z.string().min(1).max(120),
    title: z.string().min(1).max(80).optional(),
    /** The room kind the ledger came from (ADR 0073 §6); absent means people. */
    assembly: z.literal('agents').optional(),
    exportedAt: z.number().finite().nonnegative().max(LEDGER_MAX_TIME),
    boards: z
      .array(ledgerBoardSchema)
      .max(LEDGER_MAX_BOARDS)
      .refine((boards) => new Set(boards.map((board) => board.id)).size === boards.length, {
        message: 'ledger board ids must be unique',
      }),
    commitments: z.array(ledgerCommitmentSchema).max(LEDGER_MAX_COMMITMENTS),
    removals: z.array(ledgerRemovalSchema).max(LEDGER_MAX_REMOVALS).optional(),
  })
  .meta({ id: 'Ledger' });

export type LedgerPerson = z.infer<typeof ledgerPersonSchema>;
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type LedgerBoard = z.infer<typeof ledgerBoardSchema>;
export type LedgerCommitment = z.infer<typeof ledgerCommitmentSchema>;
export type LedgerRemoval = z.infer<typeof ledgerRemovalSchema>;
export type Ledger = z.infer<typeof ledgerSchema>;

/** Validate an unknown value as a room ledger file. */
export function parseLedger(input: unknown): Ledger {
  return ledgerSchema.parse(input);
}
