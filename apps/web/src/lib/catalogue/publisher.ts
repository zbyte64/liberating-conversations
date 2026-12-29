/**
 * The room's catalogue publisher (ADR 0072 §2): while at least one human member is connected,
 * exactly one browser refreshes the listed group's signed entry every 60 seconds. It is the
 * state host's browser, or the first present human's when the state host is a bridge or agent.
 * Agents and bridges never publish: only a human browser member can be elected.
 *
 * The publisher signs only the entry `catalogueEntryForRoom` builds from the charter, roster,
 * presence and knock link. It refuses to publish anything when the charter is not `listed`.
 * The first publish of an entry id carries the Turnstile token from the listing panel; every
 * refresh carries none. It withdraws the entry when the group decides `hidden`, and on a clean
 * `pagehide`/`beforeunload` when the last human member leaves.
 */
import {
  CATALOGUE_REFRESH_MS,
  catalogueEntryId,
  signCatalogueEntry,
  type CatalogueEntryInput,
  type CatalogueListing,
  type SignedCatalogueEntry,
} from '@libcon/protocol';
import { charterOf, type SessionMember, type SessionState } from '@libcon/engine';

import { catalogueEntryForRoom } from './entry.js';

/** A roster row the publisher election reads. */
export interface PublisherRosterMember {
  readonly peer: string;
  readonly name: string;
  readonly agent: boolean;
  readonly kind?: string;
  readonly guest?: SessionMember['guest'];
  readonly invited?: boolean;
  readonly joinedAt: number;
}

export interface PublisherElectionInput {
  readonly roster: readonly PublisherRosterMember[];
  readonly stateHost: string;
  readonly ownPeerId: string;
  /** True when `peer` is connected now; the local browser is always present to itself. */
  readonly present: (peer: string) => boolean;
}

/** A human member in a browser (not an agent, bridge, node or guest). */
export function isHumanBrowserMember(member: PublisherRosterMember): boolean {
  return (
    member.agent !== true &&
    member.kind !== 'bridge' &&
    member.kind !== 'node' &&
    member.kind !== 'guest' &&
    member.guest === undefined &&
    member.invited !== true
  );
}

/**
 * The peer whose browser publishes this room's listing, or null when no human browser is
 * connected. The state host wins when its browser is human and present; otherwise the first
 * present human browser in admission order (the room's answer when the host is a bridge/agent).
 */
export function cataloguePublisherPeer(input: PublisherElectionInput): string | null {
  const isPresent = (peer: string): boolean => peer === input.ownPeerId || input.present(peer);
  const candidates = input.roster
    .filter((member) => isHumanBrowserMember(member) && isPresent(member.peer))
    .sort((first, second) =>
      first.joinedAt !== second.joinedAt
        ? first.joinedAt - second.joinedAt
        : first.peer < second.peer
          ? -1
          : first.peer > second.peer
            ? 1
            : 0,
    );
  const host = candidates.find((member) => member.peer === input.stateHost);
  return host?.peer ?? candidates[0]?.peer ?? null;
}

/** True when this browser is the elected publisher (and is itself a human browser member). */
export function isCataloguePublisher(input: PublisherElectionInput): boolean {
  if (cataloguePublisherPeer(input) !== input.ownPeerId) return false;
  const own = input.roster.find((member) => member.peer === input.ownPeerId);
  return own !== undefined && isHumanBrowserMember(own);
}

/** What the listing panel and the controller render from the publisher. */
export interface CataloguePublisherSnapshot {
  readonly visibility: 'hidden' | 'listed' | null;
  readonly elected: boolean;
  /** The exact listing object returned by the publish call that last succeeded. */
  readonly listing: CatalogueListing | null;
  readonly refreshedAt: number | null;
  readonly needsToken: boolean;
  readonly status: 'idle' | 'publishing' | 'published' | 'error';
  readonly error: string;
}

export interface CataloguePublisherOptions {
  readonly origin: string;
  readonly roomId: string;
  readonly ownPeerId: string;
  readonly getState: () => SessionState | null;
  readonly present: (peer: string) => boolean;
  readonly getRoomKey: () => string | null;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** Injectable for tests; defaults to the Web Crypto entry helpers in `@libcon/protocol`. */
  readonly entryId?: typeof catalogueEntryId;
  readonly sign?: typeof signCatalogueEntry;
  readonly onChange?: (snapshot: CataloguePublisherSnapshot) => void;
  /** The refresh interval; defaults to ADR 0072's 60 seconds. */
  readonly refreshMs?: number;
}

interface Published {
  readonly listing: CatalogueListing;
  readonly refreshedAt: number;
  readonly input: CatalogueEntryInput;
  readonly id: string;
}

function structuralSignature(entry: CatalogueEntryInput, id: string): string {
  // Online count changes between refreshes of the same listing; charter/link changes do not.
  const { online: _online, ...rest } = entry;
  return JSON.stringify({ id, ...rest });
}

export class CataloguePublisher {
  readonly #origin: string;
  readonly #roomId: string;
  readonly #ownPeerId: string;
  readonly #getState: () => SessionState | null;
  readonly #present: (peer: string) => boolean;
  readonly #getRoomKey: () => string | null;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #entryId: typeof catalogueEntryId;
  readonly #sign: typeof signCatalogueEntry;
  readonly #refreshMs: number;
  readonly #listeners = new Set<(snapshot: CataloguePublisherSnapshot) => void>();

  #timer: ReturnType<typeof setInterval> | null = null;
  #queue: Promise<void> = Promise.resolve();
  #token: string | null = null;
  #needsToken = false;
  #status: CataloguePublisherSnapshot['status'] = 'idle';
  #error = '';
  #elected = false;
  #published: Published | null = null;
  #publishedId: string | null = null;
  #lastSigned: SignedCatalogueEntry | null = null;
  #lastSignature = '';
  #lastQuickSignature = '';
  #withdrawnIds = new Set<string>();
  #stopped = false;

  constructor(options: CataloguePublisherOptions) {
    this.#origin = options.origin;
    this.#roomId = options.roomId;
    this.#ownPeerId = options.ownPeerId;
    this.#getState = options.getState;
    this.#present = options.present;
    this.#getRoomKey = options.getRoomKey;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? (() => Date.now());
    this.#entryId = options.entryId ?? catalogueEntryId;
    this.#sign = options.sign ?? signCatalogueEntry;
    this.#refreshMs = options.refreshMs ?? CATALOGUE_REFRESH_MS;
    if (options.onChange) this.#listeners.add(options.onChange);
  }

  /** The snapshot the listing panel renders. */
  snapshot(): CataloguePublisherSnapshot {
    const state = this.#getState();
    const visibility = state === null ? null : (charterOf(state)?.visibility ?? null);
    return {
      visibility,
      elected: this.#elected,
      listing: this.#published?.listing ?? null,
      refreshedAt: this.#published?.refreshedAt ?? null,
      needsToken: this.#needsToken,
      status: this.#status,
      error: this.#error,
    };
  }

  onChange(listener: (snapshot: CataloguePublisherSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The server-published listing object (same reference the panel shows). */
  get listing(): CatalogueListing | null {
    return this.#published?.listing ?? null;
  }

  /** Whether this browser currently carries the publisher role. */
  get elected(): boolean {
    return this.#elected;
  }

  /** A token from the Turnstile widget; publishes immediately when a first publish is waiting. */
  setToken(token: string | null): void {
    this.#token = token !== null && token.trim() !== '' ? token.trim() : null;
    if (this.#token !== null && this.#elected && this.#needsToken) {
      this.#enqueue('token');
    }
  }

  /** Re-read the state and publish any charter or knock-link change straight away. */
  update(): void {
    this.#enqueue('update');
  }

  /** Republish now (for example after the knock-only link rotates). */
  refreshNow(): void {
    this.#enqueue('refresh');
  }

  /** Wait for queued publishes; tests use it with fake timers. */
  flush(): Promise<void> {
    return this.#queue;
  }

  /** Stop timers; call when the room screen unmounts. */
  stop(): void {
    this.#stopped = true;
    this.#clearTimer();
  }

  /**
   * A clean leave (`pagehide`/`beforeunload`): when this is the publisher and no other human
   * member is present, send the cached signed body with `keepalive` so the entry disappears
   * with the last person (ADR 0072 §2).
   */
  leave(): void {
    this.#clearTimer();
    if (this.#stopped) return;
    this.#stopped = true;
    const state = this.#getState();
    if (state === null || charterOf(state)?.visibility !== 'listed') return;
    const elected = this.#electedNow(state);
    if (!elected || !this.#isOwnElection(state)) return;
    if (this.#otherHumanPresent(state)) return;
    void this.#withdraw(this.#lastSigned, true);
  }

  #emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) listener(snapshot);
  }

  #clearTimer(): void {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #startTimer(): void {
    if (this.#timer !== null || this.#stopped) return;
    this.#timer = setInterval(() => {
      this.#enqueue('tick');
    }, this.#refreshMs);
  }

  #enqueue(reason: 'update' | 'token' | 'refresh' | 'tick'): void {
    this.#queue = this.#queue
      .then(() => this.#run(reason))
      .catch((error: unknown) => {
        this.#status = 'error';
        this.#error = error instanceof Error ? error.message : 'the catalogue could not publish';
        this.#emit();
      });
  }

  #isOwnElection(state: SessionState): boolean {
    const own = state.roster.find((member) => member.peer === this.#ownPeerId);
    if (own === undefined) return false;
    return isCataloguePublisher({
      roster: state.roster,
      stateHost: state.stateHost,
      ownPeerId: this.#ownPeerId,
      present: this.#present,
    });
  }

  #electedNow(state: SessionState): boolean {
    return isCataloguePublisher({
      roster: state.roster,
      stateHost: state.stateHost,
      ownPeerId: this.#ownPeerId,
      present: this.#present,
    });
  }

  #otherHumanPresent(state: SessionState): boolean {
    return state.roster.some(
      (member) =>
        member.peer !== this.#ownPeerId &&
        isHumanBrowserMember(member) &&
        this.#present(member.peer),
    );
  }

  async #run(reason: 'update' | 'token' | 'refresh' | 'tick'): Promise<void> {
    if (this.#stopped) return;
    const state = this.#getState();
    if (state === null) return;
    const visibility = charterOf(state)?.visibility ?? null;
    const listed = visibility === 'listed';
    const elected = listed && this.#isOwnElection(state);
    const online = state.roster.filter(
      (member) =>
        member.agent !== true &&
        member.invited !== true &&
        member.kind !== 'guest' &&
        member.guest === undefined &&
        (member.peer === this.#ownPeerId || this.#present(member.peer)),
    ).length;
    const quickSignature = JSON.stringify({
      visibility,
      elected,
      key: state.catalogue?.publicKey ?? null,
      charter: charterOf(state),
      assembly: state.assembly ?? null,
      knockEpoch: state.knockEpoch ?? 0,
      roomKey: this.#getRoomKey(),
      online,
    });
    if (reason === 'update' && quickSignature === this.#lastQuickSignature) return;
    this.#lastQuickSignature = quickSignature;

    if (!listed) {
      // A hidden decision drops the keypair; withdraw the old signed entry if we still hold it.
      this.#elected = false;
      this.#clearTimer();
      if (this.#lastSigned !== null) await this.#withdraw(this.#lastSigned, false);
      const hadWithdrawal = this.#lastSigned !== null;
      if (hadWithdrawal) {
        this.#published = null;
        this.#publishedId = null;
        this.#lastSigned = null;
        this.#lastSignature = '';
        this.#needsToken = false;
      } else if (this.#published !== null) {
        this.#published = null;
        this.#publishedId = null;
      }
      this.#status = 'idle';
      this.#emit();
      return;
    }

    if (!elected) {
      // Another browser is the publisher; never publish from a non-elected one (agents and
      // bridges never reach here as elected).
      this.#elected = false;
      this.#clearTimer();
      this.#needsToken = false;
      this.#emit();
      return;
    }
    this.#elected = true;
    this.#startTimer();

    const keypair = state.catalogue;
    if (keypair === undefined) return;
    const entry = await catalogueEntryForRoom({
      state,
      online,
      roomId: this.#roomId,
      roomKey: this.#getRoomKey(),
      knockEpoch: state.knockEpoch ?? 0,
    });
    if (entry === null) return;
    const id = await this.#entryId(keypair.publicKey);

    // A new keypair (hidden then listed, or a new listed decision) replaces the old listing.
    if (this.#publishedId !== null && this.#publishedId !== id) {
      if (this.#lastSigned !== null) await this.#withdraw(this.#lastSigned, false);
      this.#published = null;
      this.#needsToken = false;
      this.#token = null;
    }
    const signature = structuralSignature(entry, id);
    const changed = signature !== this.#lastSignature;
    const sameId = this.#publishedId === id;
    if (reason === 'update' && sameId && !changed) {
      // Only presence counts moved; the 60-second refresh will carry them.
      return;
    }
    if (reason === 'tick' && !sameId) {
      // Waiting for the first-publish Turnstile token; the widget will trigger it.
      return;
    }

    // First publish of this id needs a Turnstile token; refreshes carry none.
    if (!sameId) {
      if (this.#token === null) {
        this.#needsToken = true;
        this.#lastSignature = signature;
        this.#emit();
        return;
      }
    }
    const token = sameId ? null : this.#token;
    const signed = await this.#sign(entry, keypair);
    this.#lastSignature = signature;
    this.#status = 'publishing';
    this.#emit();
    const body = token === null ? signed : { ...signed, turnstileToken: token };
    let response: Response;
    try {
      response = await this.#fetch(`${this.#origin.replace(/\/$/, '')}/catalogue/publish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      this.#status = 'error';
      this.#error = 'The catalogue could not be reached.';
      this.#emit();
      return;
    }
    const data = (await response.json().catch(() => null)) as {
      readonly ok?: unknown;
      readonly entry?: unknown;
      readonly error?: unknown;
    } | null;
    if (!response.ok || data?.ok !== true || data.entry === undefined) {
      this.#status = 'error';
      const code = typeof data?.error === 'string' ? data.error : `http-${response.status}`;
      this.#error = code;
      if (code === 'turnstile_required' || code === 'turnstile_failed') {
        // The Directory expired the entry or rejected the token: ask for a fresh first-publish
        // token and let the widget trigger the next attempt.
        this.#publishedId = null;
        this.#needsToken = true;
        this.#token = null;
      } else if (!sameId) {
        // A rejected first publish consumes the single-use token; ask for another.
        this.#token = null;
        this.#needsToken = true;
      }
      this.#emit();
      return;
    }
    const listing = data.entry as CatalogueListing;
    const published: Published = {
      listing,
      refreshedAt: listing.refreshedAt,
      input: entry,
      id,
    };
    this.#published = published;
    this.#publishedId = id;
    this.#lastSigned = signed;
    this.#token = null;
    this.#needsToken = false;
    this.#status = 'published';
    this.#error = '';
    this.#withdrawnIds.delete(id);
    this.#emit();
  }

  async #withdraw(signed: SignedCatalogueEntry | null, keepalive: boolean): Promise<void> {
    if (signed === null) return;
    const id = await this.#entryId(signed.publicKey).catch(() => null);
    if (id !== null) {
      if (this.#withdrawnIds.has(id)) return;
      this.#withdrawnIds.add(id);
    }
    try {
      await this.#fetch(`${this.#origin.replace(/\/$/, '')}/catalogue/withdraw`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(signed),
        ...(keepalive ? { keepalive: true } : {}),
      });
    } catch {
      // Best effort: the Directory drops an entry after 120 seconds without a refresh anyway.
    }
  }
}
