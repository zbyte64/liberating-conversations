/**
 * The caller's desk: whoever started the run (usually the coding agent that ran the command)
 * takes part in it, as a participant, a co-facilitator, or both (`run.ts --caller`).
 *
 * The caller is not an omp process the harness can start, so its turns are handed over in files
 * under `<run>/caller/`, and it acts in the room through its own bridge's plain HTTP surface:
 *
 *   seat.json    CallerSeat: who it is in the room, its roles, the bridge's base URL, the brief
 *   turn.json    the turn that is open now (CallerTurn), or `{ ended: true }` after the run
 *   reply.json   the caller's answer to that turn (CallerReply)
 *   calls.jsonl  the tool calls it made, one CallerCall per line, for the audit
 *   seen         touched by the caller's client while it waits or works
 *
 * A caller that does not answer in time never blocks the room: the turn is recorded as timed
 * out, and until the caller is seen again its later turns are only offered briefly.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type CallerRole = 'participant' | 'co-facilitator';
export const CALLER_ROLES: readonly CallerRole[] = ['participant', 'co-facilitator'];

export interface CallerSeat {
  readonly slug: string;
  readonly display: string;
  readonly roles: readonly CallerRole[];
  /** The caller's own bridge: `POST /tools/<name>`, `GET /resources/<name>`. */
  readonly url: string;
  readonly brief: string;
}

export interface CallerTurn {
  readonly id: number;
  readonly phase: string;
  readonly label: string;
  readonly prompt: string;
  readonly deadline: string;
}

export interface CallerReply {
  readonly id: number;
  /** The `DONE:` / `PASS:` line. */
  readonly line: string;
  /** Co-facilitator only: move on (default), or give the seats another turn at this step. */
  readonly move?: 'go' | 'again';
  /** Co-facilitator only: a process note every seat reads at its next turn. */
  readonly note?: string;
  /** The JSON object a review turn asks for. */
  readonly json?: unknown;
}

export interface CallerCall {
  readonly turn: number;
  readonly name: string;
  readonly args: unknown;
  readonly isError: boolean;
  readonly result: string;
}

const POLL_MS = 400;
/** A caller seen this recently is at its desk. */
const PRESENT_MS = 60_000;
/** How long a turn is offered to a caller that let the last one time out. */
const AWAY_MS = 5_000;

/** The roles in a `--caller` value, or the names it does not know. */
export function parseCallerRoles(value: string): {
  readonly roles: readonly CallerRole[];
  readonly unknown: readonly string[];
} {
  const names = value
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  return {
    roles: CALLER_ROLES.filter((role) => names.includes(role)),
    unknown: names.filter((name) => !CALLER_ROLES.some((role) => role === name)),
  };
}

export class CallerDesk {
  readonly #dir: string;
  readonly #turnMs: number;
  #away = false;

  constructor(runDir: string, turnMs: number) {
    this.#dir = path.join(runDir, 'caller');
    this.#turnMs = turnMs;
    mkdirSync(this.#dir, { recursive: true });
  }

  /** Written whole, then renamed: a polling reader never sees half a file. */
  #write(name: string, value: unknown): void {
    const file = path.join(this.#dir, name);
    writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  seat(seat: CallerSeat): void {
    this.#write('seat.json', seat);
  }

  end(outcome: string): void {
    this.#write('turn.json', { ended: true, outcome });
  }

  #present(): boolean {
    const file = path.join(this.#dir, 'seen');
    return existsSync(file) && Date.now() - statSync(file).mtimeMs < PRESENT_MS;
  }

  #reply(id: number): CallerReply | undefined {
    const file = path.join(this.#dir, 'reply.json');
    if (!existsSync(file)) return undefined;
    const reply = JSON.parse(readFileSync(file, 'utf8')) as CallerReply;
    return reply.id === id ? reply : undefined;
  }

  /** Open a turn and wait for its answer; undefined when the caller let it pass. */
  async ask(
    turn: Omit<CallerTurn, 'deadline'>,
    stopped: () => boolean,
  ): Promise<CallerReply | undefined> {
    const opened = Date.now();
    this.#write('turn.json', {
      ...turn,
      deadline: new Date(opened + this.#turnMs).toISOString(),
    } satisfies CallerTurn);
    while (!stopped()) {
      const reply = this.#reply(turn.id);
      if (reply !== undefined) {
        this.#away = false;
        return reply;
      }
      if (this.#present()) this.#away = false;
      if (Date.now() - opened >= (this.#away ? AWAY_MS : this.#turnMs)) break;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    this.#away = true;
    return undefined;
  }

  /** The tool calls the caller made in one turn. */
  calls(id: number): CallerCall[] {
    const file = path.join(this.#dir, 'calls.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as CallerCall)
      .filter((call) => call.turn === id);
  }
}
