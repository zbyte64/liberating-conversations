import { describe, expect, it } from 'vitest';

import { ledgerImportFromText } from './ledger-import.js';

describe('ledgerImportFromText', () => {
  it('refuses text that is not JSON or not a ledger', () => {
    expect(ledgerImportFromText('not json')).toEqual({
      ok: false,
      error: 'That file is not JSON.',
    });
    expect(ledgerImportFromText('{"format":"other"}')).toEqual({
      ok: false,
      error: 'That file is not a ledger.',
    });
  });

  it('parses a ledger file into a seed and its one-line summary', () => {
    const result = ledgerImportFromText(
      JSON.stringify({
        format: 'libcon.ledger',
        version: '0.1',
        roomId: 'r1',
        exportedAt: 1_700_000_000_000,
        boards: [],
        commitments: [],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.seed.roomId).toBe('r1');
    expect(result.summary).toBe('0 entries on 0 boards, 0 open commitments, from 2023-11-14');
  });
});
