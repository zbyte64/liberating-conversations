/**
 * The `/groups` page's server-side data loading (ADR 0072 §3): fetch one page of the public
 * catalogue, keep the language filter and paging, and turn `CATALOGUE=off` (404) into a plain
 * disabled message. `/catalogue` itself remains the API on the same origin.
 */
import {
  CATALOGUE_PAGE_DEFAULT,
  CATALOGUE_PAGE_MAX,
  type CatalogueJoinRule,
  type CatalogueListing,
} from '@libcon/protocol';

import { readKnockKeyFromHash } from '#lib/urls';

export interface GroupsPageData {
  readonly disabled: boolean;
  readonly entries: readonly CatalogueListing[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly language: string;
  readonly publicOrigin: string;
  readonly turnstileSiteKey: string;
  readonly error: string;
}

export interface GroupsQuery {
  readonly language: string;
  readonly page: number;
  readonly limit: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 40;
}

/** Parse a public listing off the wire, refusing a malformed one. */
export function parseCatalogueListing(raw: unknown): CatalogueListing | null {
  if (!isRecord(raw)) return null;
  const { id, name, aim, assembly, languages, members, cap, joinRule, online, refreshedAt } = raw;
  if (!isText(id) || !isText(name) || !isText(aim)) return null;
  if (typeof assembly !== 'boolean') return null;
  if (!Array.isArray(languages) || languages.length < 1 || languages.length > 3) return null;
  if (!languages.every((tag) => typeof tag === 'string' && tag.trim() !== '')) return null;
  if (!isCount(members) || !isCount(cap) || !isCount(online)) return null;
  if (joinRule !== 'knock' && joinRule !== 'invite') return null;
  if (typeof refreshedAt !== 'number' || !Number.isFinite(refreshedAt)) return null;
  return {
    id,
    name,
    aim,
    assembly,
    languages: [...(languages as string[])],
    members,
    cap,
    joinRule: joinRule as CatalogueJoinRule,
    online,
    refreshedAt,
  };
}

/**
 * Check the catalogue's returned join link before navigating (ADR 0072 §3): it must be on
 * this origin, a `/r/<roomId>` room path, and carry a well-formed `#n=` knock key.
 */
export function validateKnockReturnUrl(raw: string, origin: string): string | null {
  let url: URL;
  let expected: URL;
  try {
    url = new URL(raw);
    expected = new URL(origin);
  } catch {
    return null;
  }
  if (url.origin !== expected.origin) return null;
  if (!/^\/r\/[A-Za-z0-9_-]+$/.test(url.pathname)) return null;
  if (readKnockKeyFromHash(url.hash) === null) return null;
  return url.toString();
}

/** Read the page, language and limit the `/groups` query names. */
export function parseGroupsQuery(url: URL): GroupsQuery {
  const language = url.searchParams.get('language')?.trim() ?? '';
  const rawPage = Number(url.searchParams.get('page') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const rawLimit = Number(url.searchParams.get('limit') ?? CATALOGUE_PAGE_DEFAULT);
  const limit =
    Number.isInteger(rawLimit) && rawLimit >= 1
      ? Math.min(CATALOGUE_PAGE_MAX, rawLimit)
      : CATALOGUE_PAGE_DEFAULT;
  return { language, page, limit };
}

export async function loadGroupsData(options: {
  readonly url: URL;
  readonly publicOrigin: string;
  readonly turnstileSiteKey: string;
  readonly fetchCatalogue: (path: string) => Promise<Response>;
}): Promise<GroupsPageData> {
  const query = parseGroupsQuery(options.url);
  const base: Omit<GroupsPageData, 'disabled' | 'entries' | 'total' | 'hasMore' | 'error'> = {
    page: query.page,
    limit: query.limit,
    language: query.language,
    publicOrigin: options.publicOrigin,
    turnstileSiteKey: options.turnstileSiteKey,
  };
  const params = new URLSearchParams();
  if (query.language !== '') params.set('language', query.language);
  params.set('page', String(query.page));
  params.set('limit', String(query.limit));
  let response: Response;
  try {
    response = await options.fetchCatalogue(`/catalogue?${params.toString()}`);
  } catch {
    return {
      ...base,
      disabled: false,
      entries: [],
      total: 0,
      hasMore: false,
      error: 'The public catalogue could not be reached right now.',
    };
  }
  if (response.status === 404) {
    return {
      ...base,
      disabled: true,
      entries: [],
      total: 0,
      hasMore: false,
      error: '',
    };
  }
  if (!response.ok) {
    return {
      ...base,
      disabled: false,
      entries: [],
      total: 0,
      hasMore: false,
      error: 'The public catalogue is not available right now.',
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {
      ...base,
      disabled: false,
      entries: [],
      total: 0,
      hasMore: false,
      error: 'The public catalogue answered unexpectedly.',
    };
  }
  if (!isRecord(body) || !Array.isArray(body['entries'])) {
    return {
      ...base,
      disabled: false,
      entries: [],
      total: 0,
      hasMore: false,
      error: 'The public catalogue answered unexpectedly.',
    };
  }
  const entries = body['entries']
    .map(parseCatalogueListing)
    .filter((entry): entry is CatalogueListing => entry !== null);
  const page = typeof body['page'] === 'number' && body['page'] >= 1 ? body['page'] : query.page;
  const limit =
    typeof body['limit'] === 'number' && body['limit'] >= 1 ? body['limit'] : query.limit;
  const total =
    typeof body['total'] === 'number' && body['total'] >= 0 ? body['total'] : entries.length;
  return {
    ...base,
    page,
    limit,
    disabled: false,
    entries,
    total,
    hasMore: body['hasMore'] === true,
    error: '',
  };
}
