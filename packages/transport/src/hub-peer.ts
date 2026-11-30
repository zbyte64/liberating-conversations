/**
 * One admitted participant, as the hub sees them.
 *
 * Both paths are used, with the direct one preferred:
 * - **direct**: two sealed data channels (control + data) over one `RtcConnection`;
 * - **relay**: `relay` envelopes through the room DO.
 *
 * A frame goes over the data channel while it is open and over the relay otherwise; the
 * receiver de-duplicates by (sender, seq), so a frame in flight around a path switch is
 * delivered once either way.
 */
import type { MessageBody } from '@libcon/protocol';

import { CHANNEL, type ChannelName, type RtcCandidate, type RtcConnection } from './webrtc.js';
import type { SocketLike } from './envelope-box.js';

/** Which path a frame took. */
export type PathKind = 'relay' | 'webrtc';

/** Options supplied by the hub for one participant. */
export interface HubPeerOptions {
  readonly peerId: string;
  /** Create the answering side, or null when this hub has no WebRTC stack. */
  readonly createConnection:
    ((onCandidate: (candidate: RtcCandidate) => void) => RtcConnection) | null;
  /** Send one sealed `signal` body (offer/answer/candidate) to this peer via the relay. */
  readonly sendSignal: (body: unknown) => Promise<void>;
  /** Send one already-sealed envelope to this peer via the relay. */
  readonly sendRelay: (envelope: unknown) => void;
  /** Seal an application body for this peer (bound to this peer's ID). */
  readonly seal: (body: unknown) => Promise<unknown>;
  /** Open and validate one envelope that arrived on a data channel. */
  readonly open: (
    raw: unknown,
    expectedFrom: string,
  ) => Promise<{ readonly envelope: { readonly type: string }; readonly body: unknown } | null>;
  /** A validated body arrived from this peer. */
  readonly receive: (peerId: string, body: MessageBody, path: PathKind) => void;
}

/** Hub-side state for one participant. */
export class HubPeer {
  readonly peerId: string;
  /** Name from the knock; the hub keeps it in memory only and never relays it. */
  displayName = '';
  /**
   * In the star through the room's `presence` rather than through an admit: a reconnected
   * participant that has not knocked again yet. It knows no name, and its knock is still
   * expected, so the hub must not treat it as already admitted.
   */
  adopted = false;
  readonly #options: HubPeerOptions;
  readonly #channels = new Map<ChannelName, SocketLike>();
  #connection: RtcConnection | null = null;

  constructor(options: HubPeerOptions) {
    this.peerId = options.peerId;
    this.#options = options;
  }

  /** Path a frame would take right now. */
  get path(): PathKind {
    return this.#open(CHANNEL.data) ? 'webrtc' : 'relay';
  }

  get hasWebRtc(): boolean {
    return this.#connection !== null;
  }

  /** Handle a `signal` body (decrypted and validated by the caller). */
  async signal(body: {
    description?: { type: string; sdp: string };
    candidate?: RtcCandidate;
    datachannel?: { label: string; ordered: boolean };
  }): Promise<void> {
    if (body.description?.type === 'offer') {
      if (!this.#options.createConnection) return; // Relay only: no stack here.
      // A renegotiation replaces the old connection; the stale one is closed first.
      this.close();
      const connection = this.#options.createConnection((candidate) => {
        void this.#options.sendSignal({ candidate });
      });
      this.#attach(connection);
      const sync = (
        connection as {
          answerSync?: (offer: { type: 'offer'; sdp: string }) => { type: 'answer'; sdp: string };
        }
      ).answerSync;
      let answer: { type: 'answer' | 'offer' | 'pranswer' | 'rollback'; sdp: string };
      if (typeof sync === 'function') {
        // Synchronous answer: the offerer can create its channel the moment the offer is sent,
        // and both ends are wired before either side yields (see `LoopbackConnection`).
        answer = sync.call(connection, { type: 'offer', sdp: body.description.sdp });
      } else {
        await connection.setRemoteDescription({ type: 'offer', sdp: body.description.sdp });
        answer = await connection.createAnswer();
      }
      await connection.setLocalDescription(answer);
      await this.#options.sendSignal({
        description: answer,
        datachannel: { label: CHANNEL.data, ordered: true },
      });
      return;
    }
    if (body.description?.type === 'answer' && this.#connection) {
      await this.#connection.setRemoteDescription({ type: 'answer', sdp: body.description.sdp });
      return;
    }
    if (body.candidate && this.#connection) {
      await this.#connection.addCandidate(body.candidate);
    }
  }

  /** Send an application body. Returns the path used. */
  async send(body: MessageBody): Promise<PathKind> {
    const name = body.type === 'chat' ? CHANNEL.data : CHANNEL.control;
    const channel = this.#open(name);
    if (channel) {
      channel.send(JSON.stringify(await this.#options.seal(body)));
      return 'webrtc';
    }
    this.#options.sendRelay(await this.#options.seal(body));
    return 'relay';
  }

  /** Deliver a body that arrived over the relay leg. */
  relayed(body: MessageBody): void {
    this.#options.receive(this.peerId, body, 'relay');
  }

  /** Deliver a frame from one of this peer's data channels (already opened by the caller). */
  channelMessage(body: MessageBody): void {
    this.#options.receive(this.peerId, body, 'webrtc');
  }

  /** Attach an existing connection (used when tests or adapters supply one). */
  attachConnection(connection: RtcConnection): void {
    this.#attach(connection);
  }

  /** Open channels on an existing connection, offerer-style (hub-initiated P2P). */
  openChannels(connection: RtcConnection): void {
    this.#attach(connection);
    for (const name of [CHANNEL.control, CHANNEL.data]) {
      this.#channels.set(name, connection.createChannel(name));
    }
  }

  /** Close channels and connection (a leave, a kick, or shutdown). */
  close(): void {
    for (const channel of this.#channels.values()) {
      try {
        channel.close();
      } catch {
        // already closed
      }
    }
    this.#channels.clear();
    try {
      this.#connection?.close();
    } catch {
      // already closed
    }
    this.#connection = null;
  }

  #attach(connection: RtcConnection): void {
    this.#connection = connection;
    connection.onChannel((name, channel) => {
      this.#channels.set(name, channel);
      channel.addEventListener?.(
        'message',
        (event) => void this.#onChannelData((event as { data?: unknown }).data),
      );
    });
    connection.onState((state) => {
      if (state === 'failed' || state === 'closed') this.#channels.clear();
    });
  }

  /** One frame from a data channel: open it, de-duplicate, and hand the body to the room. */
  async #onChannelData(data: unknown): Promise<void> {
    if (typeof data !== 'string') return;
    let raw: unknown;
    try {
      raw = JSON.parse(data) as unknown;
    } catch {
      return;
    }
    const opened = await this.#options.open(raw, this.peerId);
    if (!opened) return;
    if (opened.envelope.type === 'signal') return;
    this.#options.receive(this.peerId, opened.body as MessageBody, 'webrtc');
  }

  #open(name: ChannelName): SocketLike | null {
    const channel = this.#channels.get(name);
    return channel && channel.readyState === 1 ? channel : null;
  }
}
