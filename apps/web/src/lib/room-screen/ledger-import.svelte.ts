import type { Ledger } from '@libcon/structures';

import { ledgerImportFromText } from './ledger-import.js';

/** The ledger file a facilitator chose for the coming run, its summary and any refusal. */
export class LedgerImport {
  seed = $state<Ledger | null>(null);
  summary = $state('');
  error = $state('');

  choose(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      const result = ledgerImportFromText(text);
      if (!result.ok) {
        this.seed = null;
        this.summary = '';
        this.error = result.error;
        return;
      }
      this.seed = result.seed;
      this.summary = result.summary;
      this.error = '';
    });
  }
}
