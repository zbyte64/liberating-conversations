/**
 * This device's view preferences as one shared, reactive instance: the column view and calm
 * mode (rules and storage in `view-prefs.ts`).
 */

import { MediaQuery } from 'svelte/reactivity';

import {
  applyCalm,
  applySimpleChoice,
  COLUMN_QUERY,
  columnFor,
  loadCalm,
  loadSimpleChoice,
  type SimpleChoice,
} from './view-prefs';

class ViewPrefs {
  simple = $state<SimpleChoice>('auto');
  calm = $state(false);
  #narrow: MediaQuery | undefined;

  constructor() {
    if (typeof window === 'undefined') return;
    this.simple = loadSimpleChoice();
    this.calm = loadCalm();
    this.#narrow = new MediaQuery(COLUMN_QUERY);
  }

  /** True while every step shows as the column view. */
  get column(): boolean {
    return columnFor(this.simple, this.#narrow?.current ?? false);
  }

  setSimple(choice: SimpleChoice): void {
    this.simple = choice;
    applySimpleChoice(choice);
  }

  setCalm(calm: boolean): void {
    this.calm = calm;
    applyCalm(calm);
  }
}

/** This device's view preferences: one shared, reactive instance. */
export const viewPrefs = new ViewPrefs();
