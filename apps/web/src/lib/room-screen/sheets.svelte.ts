import type { StageSheet } from './stage-model';

export type { StageSheet };

/** The room's open sheet, as one small reactive object shared by the rail and the overlay. */
export class SheetState {
  open = $state<StageSheet | null>(null);

  show(sheet: StageSheet): void {
    this.open = sheet;
  }

  toggle(sheet: StageSheet): void {
    this.open = this.open === sheet ? null : sheet;
  }

  close(sheet: StageSheet): void {
    if (this.open === sheet) this.open = null;
  }
}
