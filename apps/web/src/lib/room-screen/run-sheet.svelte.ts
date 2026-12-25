import { tick } from 'svelte';
import type { LsString, StructureDefinition } from '@libcon/structures';

import { draftStringOf, runSheetStructuresOf } from './draft.js';
import type { StageSheet } from './stage-model.js';

/**
 * The facilitator's run sheet in the Instructions sheet: the saved builder draft's string,
 * its structures, and the off-screen print copy's bump.
 */
export class RunSheet {
  rev = $state(0);

  /** The saved string while the instructions sheet is open before start, else null. */
  stringFor(input: {
    readonly sheet: StageSheet | null;
    readonly preStart: boolean;
    readonly running: boolean;
    readonly isHost: boolean;
    readonly storage: Storage;
    readonly roomId: string;
  }): LsString | null {
    void this.rev;
    if (input.sheet !== 'instructions' || !input.preStart || input.running || !input.isHost) {
      return null;
    }
    return draftStringOf(input.storage, input.roomId);
  }

  /** Each string entry with the definition it resolves to (the run sheet's rows). */
  structuresFor(string: LsString | null): readonly {
    readonly entry: LsString['steps'][number];
    readonly structure: StructureDefinition;
  }[] {
    return string ? runSheetStructuresOf(string) : [];
  }

  /** Print the facilitator's run sheet: the page's print CSS shows only the run sheet. */
  async print(): Promise<void> {
    this.rev += 1;
    await tick();
    document.body.classList.add('printing-run-sheet');
    const cleanup = (): void => {
      document.body.classList.remove('printing-run-sheet');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      cleanup();
    }
  }
}
