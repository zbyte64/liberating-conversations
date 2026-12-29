/**
 * The room's door: who is waiting, who is admitted and who is refused, at the transport and in
 * the flow lobby. Kept apart from the room's wiring so entries, refusals and the engine
 * follow-along are tested on their own.
 */
import { trace, type FlowSession } from '@libcon/agent-peer';
import { seatBarredAt } from '@libcon/engine';

import type { KnockEntry, RoomSession, RoomState } from '#lib/room-session';

export interface RoomAdmissionsOptions {
  readonly session: () => RoomSession | null;
  readonly flow: () => FlowSession | null;
  readonly room: () => RoomState;
}

export class RoomAdmissions {
  readonly #session: () => RoomSession | null;
  readonly #flow: () => FlowSession | null;
  readonly #room: () => RoomState;

  lobbyNotice = $state('');
  #admitting: Record<string, true> = {};
  #admissionScopes: Record<string, readonly string[]> = {};

  constructor(options: RoomAdmissionsOptions) {
    this.#session = options.session;
    this.#flow = options.flow;
    this.#room = options.room;
  }

  /**
   * The door follows the state host (ADR 0033). The creator's hub is the door from the start;
   * a browser promoted to state host without one opens a door on its own socket, with the
   * people the session holds as members, and keeps adding the ones admitted since.
   */
  syncDoor(): void {
    const flow = this.#flow();
    const session = this.#session();
    const room = this.#room();
    if (!flow || session === null || room.phase !== 'admitted') return;
    if (!flow.isHost) {
      session.closeDoor();
      return;
    }
    const own = flow.ownSocket;
    session.openDoor(
      flow.state.roster
        .filter((member) => member.peer !== own)
        .map((member) => ({
          peerId: member.peer,
          name: member.name,
          ...(member.kind === 'guest' && member.guest !== undefined ? { guest: true } : {}),
        })),
    );
  }

  /**
   * The engine may admit or refuse a peer this browser's door has not: the transport follows,
   * so the peer's socket joins the roster instead of becoming a member nobody can reach.
   */
  followEngineAtDoor(): void {
    const flow = this.#flow();
    const room = this.#room();
    if (!flow || !room.door) return;
    for (const knock of room.knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) {
        this.#admitTransport(knock.peerId);
      } else if (flow.state.banned.includes(knock.peerId)) {
        void this.#session()?.deny(knock.peerId);
      }
    }
  }

  /**
   * Complete the engine admission of a peer this room already let in: the flow lobby has its
   * knock (with the agent flag and requested scopes), so admitting from here uses its claims.
   */
  completeAdmissions(): void {
    const flow = this.#flow();
    const room = this.#room();
    if (!flow || !flow.isHost) return;
    for (const knock of flow.state.lobby) {
      if (knock.kind === 'mirror') continue;
      if (room.roster.some((entry) => entry.peerId === knock.peer)) {
        const capabilities = this.#admissionScopes[knock.peer];
        trace('admit-engine', { peer: knock.peer, name: knock.name, agent: knock.agent });
        flow.admitPeer(knock.peer, knock.name, capabilities, {
          agent: knock.agent,
          seat: knock.seat,
          model: knock.model,
          operator: knock.operator,
        });
        if (capabilities !== undefined) delete this.#admissionScopes[knock.peer];
      }
    }
  }

  /**
   * Copy the room's pending knocks into the flow lobby, once each, so a delegate holding
   * `host:admit` can admit a person before this browser admits the socket.
   */
  mirrorKnocks(knocks: readonly KnockEntry[]): void {
    const flow = this.#flow();
    if (!flow) return;
    for (const knock of knocks) {
      if (flow.state.roster.some((member) => member.peer === knock.peerId)) continue;
      if (knock.resume !== undefined && seatBarredAt(flow.state, knock.resume, Date.now())) {
        trace('knock-removed-seat', { peer: knock.peerId });
        void this.#session()?.deny(knock.peerId);
        continue;
      }
      if (knock.resume !== undefined && flow.state.roster.some((m) => m.seat === knock.resume)) {
        trace('knock-resume', { peer: knock.peerId });
        this.#admitTransport(knock.peerId);
        continue;
      }
      if (flow.state.lobby.some((entry) => entry.peer === knock.peerId)) continue;
      trace('knock-mirror', { peer: knock.peerId, name: knock.name, kind: knock.kind });
      flow.receive(knock.peerId, {
        type: 'flow-knock',
        requested: [...(knock.requested ?? [])],
        agent: knock.kind === 'bridge' || knock.agent === true,
        kind: 'mirror',
        name: knock.name,
        via: knock.via ?? (knock.resume !== undefined ? 'seat' : 'key'),
        ...(knock.resume !== undefined ? { seat: knock.resume } : {}),
        ...(knock.model !== undefined ? { model: knock.model } : {}),
        ...(knock.operator !== undefined ? { operator: knock.operator } : {}),
      });
    }
  }

  /** Host: admit a knocking peer (or send the engine command when another device runs the door). */
  async admit(peerId: string, capabilities?: readonly string[]): Promise<void> {
    const flow = this.#flow();
    if (!this.#room().door) {
      flow?.command({ type: 'admit', peer: peerId });
      return;
    }
    this.lobbyNotice = '';
    if (capabilities !== undefined) this.#admissionScopes[peerId] = [...capabilities];
    if (flow?.state.banned.includes(peerId)) {
      await this.#session()?.deny(peerId);
      return;
    }
    this.#admitTransport(peerId, (message) => {
      this.lobbyNotice = message;
    });
  }

  /** Host: refuse a knock, at the door and in the engine lobby. */
  async deny(peerId: string): Promise<void> {
    const flow = this.#flow();
    if (!this.#room().door) {
      flow?.command({ type: 'deny', peer: peerId });
      return;
    }
    await this.#session()?.deny(peerId);
    if (flow?.isHost) flow.dropKnock(peerId);
  }

  #admitTransport(peer: string, onRefused?: (message: string) => void): void {
    const session = this.#session();
    if (session === null || this.#admitting[peer] === true) return;
    this.#admitting[peer] = true;
    void session
      .admit(peer)
      .catch((error: unknown) => {
        if (onRefused) {
          onRefused(error instanceof Error ? error.message : 'Could not admit that person.');
        }
      })
      .finally(() => {
        delete this.#admitting[peer];
      });
  }
}
