/**
 * Who leads the room and who this tab was before a refresh: the rejoin token this visit starts
 * with, the host election heard on the flow channel, and the rejoin claim shown on arrival.
 * Kept apart from the room's wiring so every rule about who is host can be tested on its own.
 */
import { FLOW_TOPIC, trace, type FlowSession } from '@libcon/agent-peer';
import { invitedPeerId, seatHash } from '@libcon/engine';

import { loadDisplayName } from '#lib/identity';
import { clearRejoinToken, loadRejoinToken, saveRejoinToken } from '#lib/rejoin.js';
import { hostFromElection, returningHostAction, type RejoinContext } from '#lib/room-runtime.js';

import type { RoomEnvironment } from '../environment.js';

/** What the room's first open decided about this browser. */
export interface RejoinPlan {
  readonly decision: 'personal-link' | 'rejoin-host' | 'rejoin-guest' | 'first-visit';
  readonly isHost: boolean;
  readonly name: string | null;
  readonly inviteArrival: boolean;
  readonly createdHere: boolean;
}

/** The host election and rejoin state for one room visit. */
export class HostElection {
  readonly #environment: RoomEnvironment;
  #previousPeerId = '';
  #previousSecret: string | undefined;
  #personalArrival = false;

  electedHost = $state('');
  rejoinClaimed = $state(false);

  constructor(environment: RoomEnvironment) {
    this.#environment = environment;
  }

  /** True when this visit came from a personal link (a named member, without the lobby). */
  get personalArrival(): boolean {
    return this.#personalArrival;
  }

  /** The id this tab held before a refresh, if any. */
  get previousPeerId(): string {
    return this.#previousPeerId;
  }

  /** The seat secret this tab held before a refresh, if any. */
  get previousSecret(): string | undefined {
    return this.#previousSecret;
  }

  /** The rejoin context an attach passes to the flow session. */
  context(restore: { readonly restoreOn: boolean; readonly restored: unknown }): RejoinContext {
    return {
      previousPeerId: this.#previousPeerId,
      ...(this.#previousSecret !== undefined ? { previousSecret: this.#previousSecret } : {}),
      restoreOn: restore.restoreOn,
      restored: restore.restored as RejoinContext['restored'],
    };
  }

  /**
   * Read the link and the stored identity before opening the room, drop the fragment secrets
   * and decide whether this visit is a personal link, a returning host, a rejoin or a first
   * visit.
   */
  prepare(): RejoinPlan {
    const env = this.#environment;
    const memberSecret = env.memberSecret;
    this.#personalArrival = memberSecret !== null;
    if (memberSecret !== null) {
      // A personal link's secret is this member's seat secret: keep it like a rejoin token so
      // a reload still belongs to the same invited member, and claim it as that member below.
      saveRejoinToken(
        env.roomId,
        {
          peerId: invitedPeerId(seatHash(memberSecret)),
          name: loadDisplayName(env.localStorage),
          secret: memberSecret,
        },
        env.localStorage,
      );
    }
    // Both fragment secrets are kept for this browser now; drop them from the address bar.
    env.stripSecrets();
    const token = loadRejoinToken(env.roomId, env.localStorage);
    this.#previousPeerId = token?.peerId ?? '';
    this.#previousSecret = token?.secret;
    const rejoining = this.#previousPeerId !== '' && loadDisplayName(env.localStorage) !== '';
    const createdHere = env.createdHere;
    const knockOnly = env.roomKey === null && env.knockKey !== null;
    const returningHost = !knockOnly && env.hostedHere;
    const inviteArrival = !createdHere && !returningHost;
    const hostAction = returningHostAction({ hostedHere: returningHost, token });
    trace('page', {
      returningHost,
      rejoining,
      hostAction,
      personalArrival: this.#personalArrival,
    });
    if (this.#personalArrival) {
      // The link names the member: open the room and knock with the invited seat, without
      // asking who is here or waiting in the lobby (the host admits the seat automatically).
      return {
        decision: 'personal-link',
        isHost: false,
        name: loadDisplayName(env.localStorage) || 'Invited member',
        inviteArrival: true,
        createdHere,
      };
    }
    if (hostAction === 'rejoin') {
      // A host that refreshes still holds its seat: reopen the room's Hub and rejoin as itself.
      return {
        decision: 'rejoin-host',
        isHost: true,
        name: loadDisplayName(env.localStorage),
        inviteArrival,
        createdHere,
      };
    }
    if (returningHost) {
      clearRejoinToken(env.roomId, env.localStorage);
      this.#previousPeerId = '';
      this.#previousSecret = undefined;
      return {
        decision: 'first-visit',
        isHost: true,
        name: null,
        inviteArrival,
        createdHere,
      };
    }
    if (rejoining) {
      // A refresh is not a new arrival: open the room and knock as the person it was.
      return {
        decision: 'rejoin-guest',
        isHost: false,
        name: loadDisplayName(env.localStorage),
        inviteArrival,
        createdHere,
      };
    }
    return {
      decision: 'first-visit',
      isHost: createdHere && !knockOnly,
      name: null,
      inviteArrival,
      createdHere,
    };
  }

  /** The flow role an attach asks for: the room's creator keeps the host role while it leads. */
  hostChoice(ownPeerId: string, isHost: boolean): 'host' | 'guest' {
    return isHost && (this.electedHost === '' || this.electedHost === ownPeerId) ? 'host' : 'guest';
  }

  /** Record the socket elected through the flow channel. */
  recordHost(peer: string): void {
    this.electedHost = peer;
  }

  /** The flow session just attached: keep the election and say whether a seat was reclaimed. */
  noteAttached(options: {
    readonly roomHost: boolean;
    readonly ownPeerId: string;
    readonly isHostRole: boolean;
  }): void {
    if (options.isHostRole) this.electedHost = options.ownPeerId;
    if (!options.roomHost) {
      this.rejoinClaimed =
        !this.#personalArrival &&
        this.#previousPeerId !== '' &&
        this.#previousPeerId !== options.ownPeerId &&
        options.ownPeerId !== '';
    } else {
      this.rejoinClaimed = false;
    }
  }

  /** One flow body from another peer; the socket it arrives from is evidence of the host. */
  receiveFlowBody(
    from: string,
    topic: string,
    payload: Readonly<Record<string, unknown>>,
    flow: FlowSession | null,
  ): void {
    trace('flow', `${from}:${String(payload['type'])}:${String(payload['term'] ?? '')}`);
    if (topic !== FLOW_TOPIC || !flow) return;
    const stale = payload['type'] === 'flow-election' && Number(payload['term'] ?? 0) < flow.term;
    if (!stale) {
      const named = hostFromElection(from, payload, {
        host: this.electedHost,
        follow: (peer) => flow.follow(peer),
      });
      if (named !== null) this.electedHost = named;
    }
    flow.receive(from, payload);
  }
}
