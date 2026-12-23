/**
 * The room ledger interchange file, from the browser side (ADR 0046): building the JSON a
 * person downloads, reading and validating a file they bring in, and the one-line summary the
 * pre-start screen shows before the string starts.
 */
import { ledgerOf, type SessionState } from '@libcon/engine';
import { ledgerSchema, type Ledger } from '@libcon/structures';

/** The ledger for this room's current state, pretty-printed for download. */
export function exportLedgerJson(state: SessionState, exportedAt: number): string {
  return `${JSON.stringify(ledgerOf(state, { exportedAt }), null, 2)}\n`;
}

/** `<title>-ledger-<date>.json`, with a room fallback and no unsafe file characters. */
export function ledgerFileName(title: string, exportedAt: number): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'room';
  const date = new Date(exportedAt).toISOString().slice(0, 10);
  return `${slug}-ledger-${date}.json`;
}

/** Read a ledger file's text: JSON, then the published ledger schema. */
export function parseLedgerText(
  text: string,
): { readonly ok: true; readonly ledger: Ledger } | { readonly ok: false; readonly error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not JSON.' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'That file is not a ledger.' };
  }
  const format = (raw as Record<string, unknown>)['format'];
  if (format !== 'libcon.ledger') {
    return { ok: false, error: 'That file is not a ledger.' };
  }
  const parsed = ledgerSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: `That ledger does not validate: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    };
  }
  return { ok: true, ledger: parsed.data };
}

/** The one-line summary shown before starting: counts and the ledger's export date. */
export function ledgerSummary(ledger: Ledger): string {
  const entries = ledger.boards.reduce((total, board) => total + board.entries.length, 0);
  const boardCount = ledger.boards.length;
  const commitmentCount = ledger.commitments.length;
  const parsedDate = new Date(ledger.exportedAt);
  const date = Number.isNaN(parsedDate.getTime())
    ? 'unknown'
    : parsedDate.toISOString().slice(0, 10);
  const entryWord = entries === 1 ? 'entry' : 'entries';
  const boardWord = boardCount === 1 ? 'board' : 'boards';
  const commitmentWord = commitmentCount === 1 ? 'commitment' : 'commitments';
  return `${entries} ${entryWord} on ${boardCount} ${boardWord}, ${commitmentCount} open ${commitmentWord}, from ${date}`;
}
