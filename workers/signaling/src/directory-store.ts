/**
 * The catalogue Directory, held entirely in memory (ADR 0072 §1).
 *
 * No storage, no SQL, no alarms: when the Directory Durable Object is evicted the catalogue
 * is empty until the next refresh. Expiry is a lazy projection of the last refresh time, not
 * a timer: every read and write prunes entries older than {@link CATALOGUE_TTL_MS}.
 */
import {
  CATALOGUE_PAGE_DEFAULT,
  CATALOGUE_PAGE_MAX,
  CATALOGUE_REPORT_HIDE_MS,
  CATALOGUE_REPORT_LIMIT,
  CATALOGUE_TTL_MS,
  catalogueLanguageMatches,
  catalogueListing,
  type CatalogueEntry,
  type CatalogueEntryInput,
  type CatalogueListing,
} from '@libcon/protocol/catalogue';

/** The single Durable Object name holding a deployment's catalogue. */
export const DIRECTORY_OBJECT_NAME = 'catalogue';

export interface CataloguePage {
  readonly entries: CatalogueListing[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
}

export interface DirectoryListOptions {
  readonly language?: string;
  readonly page?: number;
  readonly limit?: number;
}

interface DirectoryRecord {
  entry: CatalogueEntry;
  /** Report hiding ends at this instant; 0 means not hidden. */
  hiddenUntil: number;
  /** Turnstile-session hashes seen for this entry since the last hiding. */
  reports: Set<string>;
}

export class DirectoryStore {
  readonly #entries = new Map<string, DirectoryRecord>();
  readonly #now: () => number;

  constructor(options: { readonly now?: () => number } = {}) {
    this.#now = options.now ?? (() => Date.now());
  }

  /** Drop entries whose last refresh is at least the 120-second TTL ago. */
  #prune(now: number): void {
    for (const [id, record] of this.#entries) {
      if (record.entry.refreshedAt + CATALOGUE_TTL_MS <= now) this.#entries.delete(id);
    }
  }

  /** Whether an entry is held (including one hidden by reports), used for publish Turnstile. */
  exists(id: string): boolean {
    this.#prune(this.#now());
    return this.#entries.has(id);
  }

  /**
   * Store or refresh an entry. A refresh keeps the report state (and any active hiding) so a
   * group cannot clear reports by refreshing; `refreshedAt` is stamped here.
   */
  publish(id: string, input: CatalogueEntryInput): CatalogueEntry {
    const now = this.#now();
    this.#prune(now);
    const entry: CatalogueEntry = {
      id,
      name: input.name,
      aim: input.aim,
      languages: [...input.languages],
      members: input.members,
      cap: input.cap,
      joinRule: input.joinRule,
      online: input.online,
      ...(input.knock
        ? { knock: { roomId: input.knock.roomId, knockKey: input.knock.knockKey } }
        : {}),
      refreshedAt: now,
    };
    const existing = this.#entries.get(id);
    if (existing) {
      existing.entry = entry;
    } else {
      this.#entries.set(id, { entry, hiddenUntil: 0, reports: new Set() });
    }
    return entry;
  }

  /** Drop an entry and its report state at once; returns whether it was held. */
  withdraw(id: string): boolean {
    this.#prune(this.#now());
    return this.#entries.delete(id);
  }

  /** One active, listed entry (including its `knock` field for the knock route). */
  get(id: string): CatalogueEntry | null {
    const now = this.#now();
    this.#prune(now);
    const record = this.#entries.get(id);
    if (!record || record.hiddenUntil > now) return null;
    return record.entry;
  }

  /** The public listing: no `knock` field, hidden entries omitted, filtered and paged. */
  list(options: DirectoryListOptions = {}): CataloguePage {
    const now = this.#now();
    this.#prune(now);
    const filter = options.language?.trim() ?? '';
    const entries: CatalogueEntry[] = [];
    for (const record of this.#entries.values()) {
      if (record.hiddenUntil > now) continue;
      if (
        filter !== '' &&
        !record.entry.languages.some((tag) => catalogueLanguageMatches(tag, filter))
      ) {
        continue;
      }
      entries.push(record.entry);
    }
    entries.sort((a, b) => {
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const requestedPage = Number.isFinite(options.page) ? Math.floor(options.page as number) : 1;
    const requestedLimit = Number.isFinite(options.limit)
      ? Math.floor(options.limit as number)
      : CATALOGUE_PAGE_DEFAULT;
    const page = Math.max(1, requestedPage);
    const limit = Math.min(CATALOGUE_PAGE_MAX, Math.max(1, requestedLimit));
    const start = (page - 1) * limit;
    const listings = entries.slice(start, start + limit).map(catalogueListing);
    return {
      entries: listings,
      page,
      limit,
      total: entries.length,
      hasMore: start + limit < entries.length,
    };
  }

  /**
   * Count one report from a distinct Turnstile session. The fifth distinct session hides the
   * entry for 24 hours and clears the count, so a later hiding needs five fresh reports.
   * Returns `not-found` for an absent, expired or already hidden entry.
   */
  report(id: string, session: string): 'not-found' | 'counted' | 'hidden' {
    const now = this.#now();
    this.#prune(now);
    if (session === '') return 'not-found';
    const record = this.#entries.get(id);
    if (!record || record.hiddenUntil > now) return 'not-found';
    record.reports.add(session);
    if (record.reports.size >= CATALOGUE_REPORT_LIMIT) {
      record.hiddenUntil = now + CATALOGUE_REPORT_HIDE_MS;
      record.reports.clear();
      return 'hidden';
    }
    return 'counted';
  }
}
