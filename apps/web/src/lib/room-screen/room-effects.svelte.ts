import { onMount, tick } from 'svelte';
import type { FlowView } from '@libcon/agent-peer';

import {
  attachInkFlow,
  configureInkRoster,
  initInkChoice,
  type InkFlow,
} from '#lib/notes/ink-choice.svelte';
import type { RoomActions } from '#lib/room-actions';
import type { KnockEntry } from '#lib/room-session';

import type { RoomEnvironment } from './environment.js';
import { freshKnockEntries, heardKnocks, knockNoteFor, stepStatusNote } from './room-chrome.js';

/**
 * A boolean that turns on when `subject()` names something new and off after `ms`. `null` and
 * `false` name nothing. The subject is compared by value, so a screen that rebuilds its state
 * while the notice is up (a running countdown does, every second) never starts the time again.
 */
export function useTimedFlag(
  subject: () => number | string | boolean | null,
  ms: number,
  resetWhenInactive = true,
): { readonly shown: boolean } {
  let shown = $state(false);
  const current = $derived(subject());
  $effect(() => {
    if (current === null || current === false) {
      if (resetWhenInactive) shown = false;
      return;
    }
    shown = true;
    const timer = window.setTimeout(() => (shown = false), ms);
    return () => window.clearTimeout(timer);
  });
  return {
    get shown(): boolean {
      return shown;
    },
  };
}

/** A boolean that turns on `ms` after `active()` starts holding, and off when it stops. */
export function usePatienceFlag(active: () => boolean, ms: number): { readonly shown: boolean } {
  let shown = $state(false);
  const waiting = $derived(active());
  $effect(() => {
    if (!waiting) {
      shown = false;
      return;
    }
    const timer = window.setTimeout(() => (shown = true), ms);
    return () => window.clearTimeout(timer);
  });
  return {
    get shown(): boolean {
      return shown;
    },
  };
}

/** True while the page matches `query`, watched with `matchMedia`. */
export function useMediaQuery(query: string): { readonly current: boolean } {
  let current = $state(true);
  $effect(() => {
    const media = window.matchMedia(query);
    const sync = (): void => {
      current = media.matches;
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  return {
    get current(): boolean {
      return current;
    },
  };
}

/** The room's polite status line: the step on screen, a person at the door, focus on a new step. */
export function useRoomStatus(input: {
  readonly view: () => FlowView | null;
  readonly running: () => boolean;
  readonly promptKey: () => string;
  readonly canAdmit: () => boolean;
  readonly doorKnocks: () => readonly KnockEntry[];
}): { readonly statusNote: string } {
  let statusNote = $state('');
  let shownStep = '';
  let knocksHeard: Set<string> | undefined;
  let doorNote: string | null = null;

  /** The step on screen as a key: a change to it is announced and moves focus to its title. */
  $effect(() => {
    const active = input.view();
    if (!input.running() || !active) return;
    const key = input.promptKey();
    if (key === shownStep) return;
    shownStep = key;
    statusNote = stepStatusNote(active);
    void tick().then(() => {
      // Focus only when nothing holds it: the old step's controls have just left the page.
      const focused = document.activeElement;
      if (focused && focused !== document.body) return;
      document.querySelector<HTMLElement>('[data-testid="step-title"]')?.focus();
    });
  });

  /** Knocks the host has already heard of; a knock new to this list is announced once. */
  $effect(() => {
    if (!input.canAdmit()) return;
    const current = input.doorKnocks();
    const fresh = freshKnockEntries(knocksHeard, current);
    knocksHeard = heardKnocks(current);
    if (fresh.length > 0) {
      doorNote = knockNoteFor(fresh);
      statusNote = doorNote ?? '';
      return;
    }
    if (doorNote !== null) {
      const nextNote = knockNoteFor(current);
      if (statusNote === doorNote) statusNote = nextNote ?? '';
      doorNote = nextNote;
    }
  });

  return {
    get statusNote(): string {
      return statusNote;
    },
  };
}

/** Keep the ink picker in step with the room's actions and roster. */
export function useRoomInk(input: {
  readonly actions: () => RoomActions;
  readonly environment: () => RoomEnvironment;
  readonly ownPeerId: () => string;
  readonly view: () => FlowView | null;
}): void {
  const inkFlow: InkFlow = {
    get preferredInk() {
      return input.actions().preferredInk;
    },
    setPreferredInk(ink: number | null) {
      input.actions().setPreferredInk(ink);
    },
  };

  onMount(() => {
    const environment = input.environment();
    initInkChoice(environment.roomId, environment.localStorage);
    attachInkFlow(inkFlow);
    return () => attachInkFlow(null);
  });

  $effect(() => {
    const view = input.view();
    if (view === null) return;
    configureInkRoster(input.ownPeerId(), view.roster);
    attachInkFlow(inkFlow);
  });
}
