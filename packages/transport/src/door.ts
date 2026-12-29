/**
 * The room's door, run by a promoted state host over its own relay socket (ADR 0033).
 *
 * The {@link Hub} lives in the browser that created the room. When that browser is gone, the
 * state migrates to a deputy (ADR 0026) but the hub does not: nobody could admit a knock, and
 * chat (which the hub fans out) reached nobody. A state host without a hub opens this door on
 * the {@link Participant} it already has. It does the hub's room-level duties, relay only:
 *
 * - **Admission.** A knock is broadcast by a knocker that has no host address yet, so it reaches
 *   the door. The door keeps it in a lobby until the app admits or refuses it.
 * - **Chat.** Members address their lines to their host, which after the takeover is this
 *   socket. The door fans each line out to every other member, naming the author, exactly as
 *   the hub does.
 * - **Clock.** A member's ping is answered here, so its host address stays put.
 *
 * Its members are the people the state host knows (the flow roster, kept current with
 * `include`), plus everyone it admits; the relay's presence removes a member whose socket went
 * away, and a member that reconnects under a new socket is moved there by its `identity` body,
 * as the hub does. There is no direct path: every body travels on the relay, sealed for its one
 * recipient.
 */
import type { FlowKnockBody, MessageBody } from '@libcon/protocol';
import { knockDeclaration, type Knock } from './hub.js';
import type { PathKind } from './hub-peer.js';
import {
  countPendingKnockOnly,
  knockOnlyEntry,
  lobbyFullRefusal,
  MAX_PENDING_KNOCKS,
  welcomeBody,
} from './knock.js';

/** What the door reports to the app (the same events the hub reports for these duties). */
export interface DoorEvents {
  readonly onKnock?: (knock: Knock) => void;
  /** A pending knock-only knock was dropped because the knock link rotated (ADR 0070 §4). */
  readonly onKnockRemoved?: (knock: Knock) => void;
  readonly onAdmitted?: (entry: { peerId: string; name: string }) => void;
  readonly onLeft?: (peerId: string) => void;
  readonly onChat?: (
    from: string,
    text: string,
    info: { readonly receivedAt: number; readonly path: PathKind },
  ) => void;
}

/** Seal one body for one socket and put it on the relay; false when the room lost that socket. */
export type DoorSend = (peerId: string, body: MessageBody) => Promise<boolean>;

/** The clock stamp of a body the door originates (the hub's, too, carries no estimate). */
const STAMP = { offset: 0, age: 0 } as const;

export class RelayDoor {
  readonly #send: DoorSend;
  readonly #now: () => number;
  readonly #events: DoorEvents;
  /** Members by socket, with the name the room knows them by, in admission order. */
  readonly #members = new Map<string, string>();
  /** Guest respondents (ADR 0047): targeted replies only, never chat or the roster. */
  readonly #guestMembers = new Set<string>();
  readonly #knocks = new Map<string, Knock>();
  /** The room's sockets as the relay last reported them (null before the first report). */
  #present: ReadonlySet<string> | null = null;
  /** Members whose socket went away, by their old socket: one may come back on a new one. */
  readonly #departed = new Map<string, string>();
  /** Peers removed by the room (`kicked`): never heard, and a reconnect cannot re-register. */
  readonly #removedPeers = new Set<string>();
  /** Names of removed members, so a re-register by name under a new socket is refused. */
  readonly #removedNames = new Set<string>();
  /** Last name each knocking socket gave, so a refusal can still name a pruned knock. */
  readonly #knockNames = new Map<string, string>();
  /** Room key and Id for welcome encryption (a promoted state host holds the room key). */
  readonly #roomKey: string | undefined;
  readonly #roomId: string | undefined;
  /** Seal one body under the knock key of `epoch`; provided by the participant's socket. */
  readonly #sendKnock:
    ((peerId: string, body: MessageBody, knockEpoch: number) => Promise<boolean>) | undefined;
  /** The room's current knock epoch, read live so a rotation retires the old link. */
  #knockEpoch: number;
  /** Ephemeral keys already sent a welcome (single use). */
  readonly #welcomedEphemerals = new Set<string>();

  constructor(options: {
    readonly members: readonly {
      readonly peerId: string;
      readonly name: string;
      readonly guest?: boolean;
    }[];
    readonly send: DoorSend;
    readonly now?: () => number;
    readonly events?: DoorEvents;
    /** The room key a promoted state host holds, for sealing the welcome payload (ADR 0070). */
    readonly roomKey?: string;
    /** The room ID bound into a welcome's AAD. */
    readonly roomId?: string;
    /** Seal and send one body under the knock key of `epoch` (knock-inbox replies). */
    readonly sendKnock?: (
      peerId: string,
      body: MessageBody,
      knockEpoch: number,
    ) => Promise<boolean>;
    /** Current knock epoch at opening (default 0). */
    readonly knockEpoch?: number;
  }) {
    this.#send = options.send;
    this.#now = options.now ?? Date.now;
    this.#events = options.events ?? {};
    this.#roomKey = options.roomKey;
    this.#roomId = options.roomId;
    this.#sendKnock = options.sendKnock;
    this.#knockEpoch = options.knockEpoch ?? 0;
    for (const member of options.members) {
      this.#members.set(member.peerId, member.name);
      if (member.guest === true) this.#guestMembers.add(member.peerId);
    }
  }

  /** Change the knock epoch accepted for new knock-only knocks (ADR 0070 §4). */
  setKnockEpoch(epoch: number): void {
    if (!Number.isInteger(epoch) || epoch < 0) {
      throw new RangeError('knock epoch must be a non-negative integer');
    }
    if (this.#knockEpoch === epoch) return;
    const previous = this.#knockEpoch;
    this.#knockEpoch = epoch;
    for (const [peerId, knock] of [...this.#knocks]) {
      if (knock.via !== 'knock') continue;
      if ((knock.knockEpoch ?? previous) === epoch) continue;
      this.#knocks.delete(peerId);
      this.#events.onKnockRemoved?.(knock);
    }
  }

  /** Members, in admission order. */
  get roster(): Array<{ peerId: string; name: string }> {
    return [...this.#members].map(([peerId, name]) => ({ peerId, name }));
  }

  /** Whether this socket is a guest respondent (ADR 0047): room broadcasts skip it. */
  isGuest(peerId: string): boolean {
    return this.#guestMembers.has(peerId);
  }

  /** Pending knocks, in arrival order. */
  get lobby(): readonly Knock[] {
    return [...this.#knocks.values()];
  }

  /**
   * Make members of people the room already holds (the state host admitted them some other
   * way: a seat claim, a socket the session moved). Nobody is removed here; presence does that.
   * A person still knocking is left to `admit`, which is what tells them they are in.
   */
  include(
    members: readonly {
      readonly peerId: string;
      readonly name: string;
      readonly guest?: boolean;
    }[],
  ): void {
    for (const member of members) {
      if (this.#members.has(member.peerId) || this.#knocks.has(member.peerId)) continue;
      if (this.#removedPeers.has(member.peerId) || this.#removedNames.has(member.name)) continue;
      if (this.#present !== null && !this.#present.has(member.peerId)) continue;
      this.#members.set(member.peerId, member.name);
      if (member.guest === true) this.#guestMembers.add(member.peerId);
    }
  }

  /**
   * Remove a member the room kicked: drop it from the roster, tell the remaining members the
   * new roster, and remember it so a reconnect cannot re-register by name. A removed member's
   * frames are ignored from here on.
   */
  remove(peerId: string): void {
    const name =
      this.#members.get(peerId) ?? this.#departed.get(peerId) ?? this.#knocks.get(peerId)?.name;
    this.#removedPeers.add(peerId);
    if (name !== undefined && name !== '') this.#removedNames.add(name);
    this.#knocks.delete(peerId);
    this.#departed.delete(peerId);
    this.#guestMembers.delete(peerId);
    if (!this.#members.delete(peerId)) return;
    this.#events.onLeft?.(peerId);
    void this.#sendRoster();
  }

  /**
   * Take a body this socket received. True when the door handled it (the participant then does
   * nothing more with it): a knock, a member's chat line, a member's ping.
   */
  receive(from: string, body: MessageBody, path: PathKind): boolean {
    if (this.#removedPeers.has(from)) return true;
    switch (body.type) {
      case 'knock':
        // A member that knocks again is a member already; anyone else waits at the door.
        if (this.#members.has(from) || this.#removedNames.has(body.name.trim())) return true;
        this.#knockNames.set(from, body.name);
        this.#knocks.set(from, {
          peerId: from,
          name: body.name,
          kind: body.kind,
          at: this.#now(),
          ...(body.resume !== undefined ? { resume: body.resume } : {}),
          via: body.resume !== undefined ? 'seat' : 'key',
          ...knockDeclaration(body),
        });
        this.#events.onKnock?.(this.#knocks.get(from) as Knock);
        return true;
      case 'chat':
        // Only members are heard. A line already naming an author came from a hub that is not
        // this one (a stale copy): it is nobody's to fan out again.
        if (!this.#members.has(from) || this.#guestMembers.has(from) || body.author !== undefined) {
          return true;
        }
        this.#events.onChat?.(from, body.body, { receivedAt: this.#now(), path });
        void this.#fanOut(body.body, from);
        return true;
      case 'identity':
        // A member on a new socket says who it is before it knocks again: move it there and
        // re-greet it, so its next lines (and its knock) find it a member already.
        if (!this.#members.has(from)) this.#reregister(from, body.name);
        return true;
      case 'ping':
        if (!this.#members.has(from)) return true;
        void this.#send(from, {
          type: 'pong',
          seq: 0,
          clock: STAMP,
          id: body.id,
          t0: body.t0,
          t1: this.#now(),
        });
        return true;
      default:
        return false;
    }
  }

  /**
   * Handle one frame that opened under the knock key (ADR 0070). Only a `flow-knock` with an
   * ephemeral key is accepted; anything else is ignored, as are a removed peer, a replayed
   * ephemeral key and a knock beyond the 20 pending knock-only cap (answered `lobby-full`).
   */
  async receiveKnockKey(
    from: string,
    body: FlowKnockBody,
    knockEpoch = this.#knockEpoch,
  ): Promise<void> {
    if (this.#removedPeers.has(from)) return;
    const ephemeralKey = body.ephemeralKey;
    if (ephemeralKey === undefined) return;
    const name = body.name?.trim() ?? '';
    if (name !== '' && this.#removedNames.has(name)) return;
    if (this.#members.has(from)) return;
    if (this.#welcomedEphemerals.has(ephemeralKey)) return;
    if (
      [...this.#knocks.values()].some(
        (knock) => knock.peerId !== from && knock.ephemeralKey === ephemeralKey,
      )
    ) {
      return;
    }
    const pending = [...this.#knocks.values()].filter((knock) => knock.peerId !== from);
    if (countPendingKnockOnly(pending) >= MAX_PENDING_KNOCKS) {
      await this.#sendKnock?.(from, lobbyFullRefusal(), this.#knockEpoch);
      return;
    }
    const knock = knockOnlyEntry(from, body, this.#now(), knockEpoch);
    this.#knockNames.set(from, knock.name);
    this.#knocks.set(from, knock);
    this.#events.onKnock?.(knock);
  }

  /** Let a knock in: it hears its admission (and so its host address), then everyone the roster. */
  async admit(peerId: string): Promise<void> {
    const knock = this.#knocks.get(peerId);
    // A knock whose socket the relay no longer lists is already gone: admitting it would put
    // a member nobody can reach on the roster.
    if (this.#present !== null && !this.#present.has(peerId)) {
      this.#knocks.delete(peerId);
      throw new Error(
        `${knock?.name ?? this.#knockNames.get(peerId) ?? 'That person'} left before you let it in`,
      );
    }
    if (!knock) throw new Error(`no knock from ${peerId}`);
    if (this.#removedPeers.has(peerId) || this.#removedNames.has(knock.name)) {
      this.#knocks.delete(peerId);
      throw new Error(`${knock.name} was removed from the room`);
    }
    this.#knocks.delete(peerId);
    if (knock.via === 'knock') {
      if (knock.ephemeralKey === undefined) throw new Error(`no knock-only key from ${peerId}`);
      if (this.#welcomedEphemerals.has(knock.ephemeralKey))
        throw new Error(`no knock from ${peerId}`);
      const roomKey = this.#roomKey;
      const roomId = this.#roomId;
      if (roomKey === undefined || roomId === undefined || this.#sendKnock === undefined) {
        throw new Error('this door cannot welcome a knock-only knocker');
      }
      const epoch = knock.knockEpoch ?? this.#knockEpoch;
      const welcome = await welcomeBody({
        roomKey,
        roomId,
        knockEpoch: this.#knockEpoch,
        knockedEpoch: epoch,
        knockerEphemeralKey: knock.ephemeralKey,
      });
      await this.#sendKnock(peerId, welcome, epoch);
      this.#welcomedEphemerals.add(knock.ephemeralKey);
    }
    if (knock.kind === 'guest') this.#guestMembers.add(peerId);
    this.#members.set(peerId, knock.name);
    await this.#send(peerId, { type: 'admit', seq: 0, clock: STAMP, peer: peerId });
    await this.#sendRoster();
    this.#events.onAdmitted?.({ peerId, name: knock.name });
  }

  /** Refuse a knock. A knock-only knocker gets nothing (it cannot read room-key frames). */
  async deny(peerId: string): Promise<void> {
    const knock = this.#knocks.get(peerId);
    this.#knocks.delete(peerId);
    if (knock?.via === 'knock') return;
    await this.#send(peerId, { type: 'deny', seq: 0, clock: STAMP, peer: peerId });
  }

  /** This socket's own line, to every member. */
  async chat(text: string): Promise<void> {
    await this.#fanOut(text);
  }

  /** The relay's membership: a member or knock whose socket is gone leaves. */
  presence(peers: readonly string[]): void {
    const present = new Set(peers);
    this.#present = present;
    for (const peerId of [...this.#knocks.keys()]) {
      if (!present.has(peerId)) this.#knocks.delete(peerId);
    }
    for (const [peerId, name] of [...this.#members]) {
      if (present.has(peerId)) continue;
      this.#members.delete(peerId);
      this.#guestMembers.delete(peerId);
      this.#departed.set(peerId, name);
      this.#events.onLeft?.(peerId);
    }
  }

  /** One line to every member but its author; a relayed line names that author. */
  async #fanOut(text: string, author?: string): Promise<void> {
    const body: MessageBody = {
      type: 'chat',
      seq: 0,
      clock: STAMP,
      body: text,
      ...(author !== undefined ? { author } : {}),
    };
    await Promise.all(
      [...this.#members.keys()]
        .filter((peerId) => peerId !== author && !this.#guestMembers.has(peerId))
        .map((peerId) => this.#send(peerId, body)),
    );
  }

  /**
   * The one member a reconnected socket's name refers to: exactly one member with that name
   * whose socket the room no longer lists (free-text names are not unique).
   */
  #reregister(from: string, name: string | undefined): void {
    const reported = (name ?? '').trim();
    if (reported === '') return;
    if (this.#removedPeers.has(from) || this.#removedNames.has(reported)) return;
    const stale = [
      ...[...this.#departed].filter(
        ([peerId, departedName]) => departedName === reported && !this.#removedPeers.has(peerId),
      ),
      ...[...this.#members].filter(
        ([peerId, memberName]) =>
          memberName === reported &&
          !this.#removedPeers.has(peerId) &&
          this.#present !== null &&
          !this.#present.has(peerId),
      ),
    ];
    if (stale.length !== 1) return;
    const [previous] = stale[0] as [string, string];
    this.#departed.delete(previous);
    if (this.#members.delete(previous)) this.#events.onLeft?.(previous);
    if (this.#guestMembers.delete(previous)) this.#guestMembers.add(from);
    this.#members.set(from, reported);
    this.#knocks.delete(from);
    this.#events.onAdmitted?.({ peerId: from, name: reported });
    void this.#send(from, { type: 'admit', seq: 0, clock: STAMP, peer: from }).then(() =>
      this.#sendRoster(),
    );
  }

  async #sendRoster(): Promise<void> {
    const entries = [...this.#members]
      .filter(([peerId]) => !this.#guestMembers.has(peerId))
      .map(([peer, name]) => ({ peer, name }));
    await Promise.all(
      [...this.#members.keys()]
        .filter((peerId) => !this.#guestMembers.has(peerId))
        .map((peerId) => this.#send(peerId, { type: 'roster', seq: 0, clock: STAMP, entries })),
    );
  }
}
