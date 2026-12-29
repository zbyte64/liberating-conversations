/**
 * The `Directory` Durable Object: one per deployment, memory only (ADR 0072 §1).
 *
 * It holds the public catalogue in {@link DirectoryStore} and never touches `ctx.storage`,
 * SQL storage or alarms, under the same rule as the Room object (ADR 0003). The Worker does
 * all signature, Turnstile and moderation checks, then talks to this object over the private
 * `/directory` paths below; nothing else can reach them.
 */
import { DurableObject } from 'cloudflare:workers';

import type {
  CatalogueEntry,
  CatalogueEntryInput,
  CatalogueKnock,
} from '@libcon/protocol/catalogue';

import { DIRECTORY_OBJECT_NAME, DirectoryStore } from './directory-store.js';
import type { Env } from './env.js';

export { DIRECTORY_OBJECT_NAME };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function error(status: number, code: string): Response {
  return json({ ok: false, error: code }, status);
}

function positiveInt(value: string | null): number | undefined {
  if (value === null) return undefined;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : undefined;
}

async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export class DirectoryDurableObject extends DurableObject<Env> {
  readonly #store: DirectoryStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#store = new DirectoryStore();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === '/entries' && method === 'GET') {
      const language = url.searchParams.get('language')?.trim() ?? '';
      const page = positiveInt(url.searchParams.get('page'));
      const limit = positiveInt(url.searchParams.get('limit'));
      const listed = this.#store.list({
        ...(language !== '' ? { language } : {}),
        ...(page !== undefined ? { page } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      return json(listed);
    }

    if (path.startsWith('/entries/') && method === 'GET') {
      const entry = this.#store.get(decodeURIComponent(path.slice('/entries/'.length)));
      return entry ? json(entry) : error(404, 'not_found');
    }

    if (path.startsWith('/stored/') && method === 'GET') {
      const exists = this.#store.exists(decodeURIComponent(path.slice('/stored/'.length)));
      return json({ exists });
    }

    if (path === '/publish' && method === 'POST') {
      const body = await readObject(request);
      if (
        !body ||
        typeof body['id'] !== 'string' ||
        typeof body['entry'] !== 'object' ||
        !body['entry']
      ) {
        return error(400, 'invalid_request');
      }
      const entry = this.#store.publish(body['id'], body['entry'] as CatalogueEntryInput);
      if (!entry) return error(429, 'catalogue_full');
      return json(entry);
    }

    if (path === '/withdraw' && method === 'POST') {
      const body = await readObject(request);
      if (!body || typeof body['id'] !== 'string') return error(400, 'invalid_request');
      this.#store.withdraw(body['id']);
      return json({ ok: true });
    }

    if (path.startsWith('/report/') && method === 'POST') {
      const body = await readObject(request);
      if (!body || typeof body['session'] !== 'string') return error(400, 'invalid_request');
      const result = this.#store.report(
        decodeURIComponent(path.slice('/report/'.length)),
        body['session'],
      );
      if (result === 'not-found') return error(404, 'not_found');
      return json({ ok: true });
    }

    return error(404, 'not_found');
  }
}

export type { CatalogueEntry, CatalogueEntryInput, CatalogueKnock };
