import type { Ledger } from '@libcon/structures';

import { ledgerSummary, parseLedgerText } from '#lib/ledger.js';

/** What choosing a ledger file did: a seed and its summary, or the reason it was refused. */
export type LedgerImportResult =
  | { readonly ok: true; readonly seed: Ledger; readonly summary: string }
  | { readonly ok: false; readonly error: string };

/** Parse and summarise a chosen ledger file's text for the pre-start panel. */
export function ledgerImportFromText(text: string): LedgerImportResult {
  const result = parseLedgerText(text);
  if (!result.ok) return { ok: false, error: result.error };
  try {
    return { ok: true, seed: result.ledger, summary: ledgerSummary(result.ledger) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'That ledger could not be read.',
    };
  }
}
