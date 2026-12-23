/**
 * The room ledger interchange file (ADR 0046): a plain JSON document a room exports so the
 * entries its authors chose to keep, and the promises still open, can be brought into a later
 * run. It is a file people carry and import — no server stores it.
 */
import { z } from 'zod';

export const LEDGER_FORMAT = 'libcon.ledger';
export const LEDGER_VERSION = '0.1';

/** The most boards a ledger may carry (the string's side-board limit). */
export const LEDGER_MAX_BOARDS = 3;
/** The most entries one ledger board may carry. */
export const LEDGER_MAX_ENTRIES_PER_BOARD = 200;
/** The most commitments a ledger may carry. */
export const LEDGER_MAX_COMMITMENTS = 200;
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
  })
  .meta({ id: 'LedgerPerson' });

/** One kept board entry. */
export const ledgerEntrySchema = z
  .object({
    text: z.string().min(1).max(LEDGER_TEXT_MAX),
    by: ledgerPersonSchema,
    at: z.number().finite().nonnegative(),
    status: z.literal('addressed').optional(),
  })
  .meta({ id: 'LedgerEntry' });

/** One ledger board and its kept entries. */
export const ledgerBoardSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'board ids are lower-case kebab-case'),
    label: z.string().min(1).max(48),
    prompt: z.string().min(1).max(200).optional(),
    entries: z.array(ledgerEntrySchema).max(LEDGER_MAX_ENTRIES_PER_BOARD),
  })
  .meta({ id: 'LedgerBoard' });

/** One open commitment carried into the next run. */
export const ledgerCommitmentSchema = z
  .object({
    text: z.string().min(1).max(LEDGER_TEXT_MAX),
    by: ledgerPersonSchema,
    due: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'a due date is a calendar date in YYYY-MM-DD')
      .optional(),
    helpers: z.array(z.string().min(1).max(80)).max(LEDGER_MAX_HELPERS),
    at: z.number().finite().nonnegative(),
  })
  .meta({ id: 'LedgerCommitment' });

/** The room ledger file: kept entries on keep boards and the promises still open. */
export const ledgerSchema = z
  .object({
    format: z.literal(LEDGER_FORMAT),
    version: z.literal(LEDGER_VERSION),
    roomId: z.string().min(1).max(120),
    title: z.string().min(1).max(80).optional(),
    exportedAt: z.number().finite().nonnegative().max(LEDGER_MAX_TIME),
    boards: z
      .array(ledgerBoardSchema)
      .max(LEDGER_MAX_BOARDS)
      .refine((boards) => new Set(boards.map((board) => board.id)).size === boards.length, {
        message: 'ledger board ids must be unique',
      }),
    commitments: z.array(ledgerCommitmentSchema).max(LEDGER_MAX_COMMITMENTS),
  })
  .meta({ id: 'Ledger' });

export type LedgerPerson = z.infer<typeof ledgerPersonSchema>;
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type LedgerBoard = z.infer<typeof ledgerBoardSchema>;
export type LedgerCommitment = z.infer<typeof ledgerCommitmentSchema>;
export type Ledger = z.infer<typeof ledgerSchema>;

/** Validate an unknown value as a room ledger file. */
export function parseLedger(input: unknown): Ledger {
  return ledgerSchema.parse(input);
}
