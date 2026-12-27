/**
 * This device's view preferences as one shared, reactive instance: the column view and calm
 * mode (rules and storage in `view-prefs.ts`).
 */

import { MediaQuery } from 'svelte/reactivity';

import { browserPreferences } from '#lib/storage-environment';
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
  #storage: Storage | undefined;
  #narrow: MediaQuery | undefined;

  constructor() {
    if (typeof window === 'undefined') return;
    this.#storage = browserPreferences();
    this.simple = loadSimpleChoice(this.#storage);
    this.calm = loadCalm(this.#storage);
    this.#narrow = new MediaQuery(COLUMN_QUERY);
  }

  /** True while every step shows as the column view. */
  get column(): boolean {
    return columnFor(this.simple, this.#narrow?.current ?? false);
  }

  /**
   * True while the writing composer docks at the board's lower edge (DESIGN.md The Dock Rule):
   * in the column view at any width, and on a phone even when the column view is turned off.
   */
  get dock(): boolean {
    return this.column || (this.#narrow?.current ?? false);
  }

  setSimple(choice: SimpleChoice): void {
    this.simple = choice;
    applySimpleChoice(choice, this.#storage);
  }

  setCalm(calm: boolean): void {
    this.calm = calm;
    applyCalm(calm, this.#storage);
  }
}

/** This device's view preferences: one shared, reactive instance. */
export const viewPrefs = new ViewPrefs();
