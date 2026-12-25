/**
 * The room's local history and restore choice: the opt-in copy of the last state seen on this
 * device, saving the finished session to history, and the host's local-saving setting. Kept
 * apart from the room's wiring so the store decisions are tested on their own.
 */
import type { ResilientFlow } from '@libcon/agent-peer';
import type { Clock } from '@libcon/engine';

import { exportSessionJson, type SessionFile } from '#lib/session-export.js';
import { restoreEnabled, setRestoreEnabled, type RestoredSession } from '#lib/rejoin.js';

import type { RoomEnvironment } from '../environment.js';

export interface SessionHistoryOptions {
  readonly environment: RoomEnvironment;
  readonly clock: Clock;
  readonly flow: () => ResilientFlow | null;
}

export class SessionHistory {
  readonly #environment: RoomEnvironment;
  readonly #clock: Clock;
  readonly #flow: () => ResilientFlow | null;

  restoreOn = $state(false);
  restored = $state<RestoredSession | null>(null);
  exportStatus = $state('');

  constructor(options: SessionHistoryOptions) {
    this.#environment = options.environment;
    this.#clock = options.clock;
    this.#flow = options.flow;
  }

  /** Read the opt-in switch and load the saved display cache when it is on. */
  begin(): void {
    const env = this.#environment;
    this.restoreOn = restoreEnabled(env.roomId, env.localStorage);
    this.restored = null;
    if (!this.restoreOn) return;
    void env.sessionStore.load(env.roomId).then((saved) => {
      this.restored = saved;
    });
  }

  /** Persist the opt-in cache: the last state this browser saw, for the restore offer. */
  cache(): void {
    const env = this.#environment;
    const flow = this.#flow();
    if (!this.restoreOn || flow === null) return;
    const current = flow.view();
    if (current.localSavingDisabled) return;
    void env.sessionStore.save({
      roomId: env.roomId,
      savedAt: this.#clock.now(),
      // Display only: the host's snapshot replaces every field of it on rejoin.
      state: {
        stepTitle: current.stepTitle,
        structureTitle: current.structureTitle,
        ownName: current.roster.find((member) => member.peer === flow.ownPeerId)?.name ?? '',
      },
    });
  }

  /**
   * The string just ended: save it once, when this device opted in and the host allows it.
   */
  onViewChange(flow: ResilientFlow, wasStopped: boolean): void {
    const next = flow.view();
    if (next.stopped && !wasStopped && this.restoreOn && !next.localSavingDisabled) {
      void this.saveHistory();
    }
  }

  /** The opt-in session restore, remembered per room in device storage. */
  setKeepCopy(next: boolean): void {
    this.restoreOn = next;
    const env = this.#environment;
    setRestoreEnabled(env.roomId, next, env.localStorage);
    if (!next) {
      this.restored = null;
      void env.sessionStore.clear(env.roomId);
      return;
    }
    // Turning it on now offers today's session on the next visit, not just future ones.
    this.cache();
  }

  /**
   * Save the finished session to this device's history. Only called when this device opted
   * in and the host allows local copies; the document is the same one the download button
   * writes.
   */
  async saveHistory(): Promise<void> {
    const env = this.#environment;
    const flow = this.#flow();
    if (!flow || !this.restoreOn) return;
    if (flow.view().localSavingDisabled) return;
    try {
      const now = this.#clock.now();
      const file = JSON.parse(
        exportSessionJson({
          roomId: env.roomId,
          state: flow.state,
          events: flow.log,
          exportedAt: now,
          viewer: flow.ownPeerId,
        }),
      ) as SessionFile;
      await env.historyStore.save({
        roomId: env.roomId,
        run: flow.state.run ?? 1,
        title: flow.state.string.title,
        savedAt: now,
        participantCount: flow.state.roster.length,
        viewer: flow.ownPeerId,
        file,
      });
      this.exportStatus = 'Saved to history on this device.';
    } catch (error) {
      this.exportStatus = error instanceof Error ? error.message : 'Could not save this session.';
    }
  }

  /** The host's local-saving choice: one `settings` command every peer applies. */
  setSavingAllowed(allowed: boolean): void {
    const flow = this.#flow();
    if (!flow) return;
    flow.command({
      type: 'settings',
      settings: { ...flow.state.settings, disableLocalSaving: !allowed },
    });
  }
}
