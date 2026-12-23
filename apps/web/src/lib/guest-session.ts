/**
 * The guest respondent's side of the flow channel (ADR 0047): it sends commands and knocks
 * with the guest seat, and accepts only the state host's `flow-guest` projection. It never
 * keeps room state or applies events.
 */
import { FLOW_TOPIC } from '@libcon/agent-peer';
import type { Command, GuestView } from '@libcon/engine';

export interface GuestRefusal {
  readonly command: string;
  readonly reason: string;
  readonly detail: string;
}

export interface GuestTransport {
  app(topic: string, payload: Record<string, unknown>): Promise<void>;
}

export class GuestSession {
  #transport: GuestTransport | null = null;
  #view: GuestView | null = null;
  #refusal: GuestRefusal | null = null;
  readonly #seat: string;
  readonly #secret: string | undefined;
  readonly #name: string;
  #ownPeerId = '';
  readonly #listeners = new Set<(view: GuestView | null, refusal: GuestRefusal | null) => void>();

  constructor(options: {
    readonly seat: string;
    readonly secret?: string;
    readonly name?: string;
  }) {
    this.#seat = options.seat;
    this.#secret = options.secret;
    this.#name = options.name ?? 'Guest';
  }

  get view(): GuestView | null {
    return this.#view;
  }

  get refusal(): GuestRefusal | null {
    return this.#refusal;
  }

  attach(transport: GuestTransport, ownPeerId = ''): void {
    this.#transport = transport;
    this.#ownPeerId = ownPeerId;
  }

  onChange(listener: (view: GuestView | null, refusal: GuestRefusal | null) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #announce(): void {
    for (const listener of this.#listeners) listener(this.#view, this.#refusal);
  }

  /** Send a flow body on the flow topic. */
  #send(payload: Record<string, unknown>): void {
    void this.#transport?.app(FLOW_TOPIC, payload).catch(() => undefined);
  }

  /**
   * Claim the guest seat at the state host. With the guest secret this is a `flow-identity`
   * claim (accepted on every visit, including after the first claim); without it only the
   * one-time invited-seat knock applies.
   */
  claim(): void {
    if (this.#secret !== undefined && this.#ownPeerId !== '') {
      this.#send({
        type: 'flow-identity',
        peer: this.#ownPeerId,
        secret: this.#secret,
        name: this.#name,
      });
      return;
    }
    this.knock();
  }

  /** Knock with the guest seat so the state host moves an invited guest onto this socket. */
  knock(): void {
    this.#send({
      type: 'flow-knock',
      requested: [],
      name: this.#name,
      agent: false,
      seat: this.#seat,
    });
  }

  /** Ask the host for the guest projection again (after admission or a reconnect). */
  resync(): void {
    this.#send({ type: 'flow-snapshot-request', afterSeq: 0 });
  }

  /** Send one command from the guest page. */
  command(command: Command): void {
    this.#refusal = null;
    this.#send({ type: 'flow-command', command: command.type, payload: command });
  }

  /** Handle one inbound flow body: only `flow-guest` and `flow-refusal` matter to a guest. */
  receive(topic: string, payload: Readonly<Record<string, unknown>>): void {
    if (topic !== FLOW_TOPIC) return;
    if (payload['type'] === 'flow-guest') {
      const view = payload['view'];
      this.#view =
        typeof view === 'object' && view !== null ? (view as unknown as GuestView) : null;
      this.#refusal = null;
      this.#announce();
      return;
    }
    if (payload['type'] === 'flow-refusal') {
      this.#refusal = {
        command: String(payload['command'] ?? ''),
        reason: String(payload['reason'] ?? ''),
        detail: String(payload['detail'] ?? ''),
      };
      this.#announce();
    }
  }
}
