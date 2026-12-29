/**
 * Public catalogue routes (ADR 0072 §2–§4).
 *
 * The Worker checks everything the operator can check without reading room contents:
 * Ed25519 signature, field limits, publish rules and operator blocklist, Turnstile on first
 * publish and on knock/report, then forwards the trusted operation to the memory-only
 * `Directory` Durable Object. Nothing here logs a request or response body.
 */
import {
  CATALOGUE_PAGE_DEFAULT,
  CATALOGUE_PAGE_MAX,
  catalogueKnockLink,
  catalogueListing,
  cataloguePublishViolation,
  parseBlockedFingerprints,
  parseCatalogueWordList,
  sha256Base64url,
  verifyCatalogueEntry,
  type CatalogueEntry,
} from '@libcon/protocol/catalogue';

import { DIRECTORY_OBJECT_NAME } from './directory-store.js';
import type { Env } from './env.js';

/** Largest request body accepted on catalogue routes (entry + Turnstile token). */
const MAX_CATALOGUE_BODY_BYTES = 16 * 1024;

const TURNSTILE_SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Cloudflare's documented always-pass test secret (equal in kind to the test site key
 * `1x00000000000000000000AA`). Local/e2e instances default to it, so a non-empty token passes
 * without an outbound fetch; a real deployment uses its own secret and always verifies.
 */
export const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function error(status: number, code: string): Response {
  return json({ ok: false, error: code }, status);
}

/** `CATALOGUE=off` (case-insensitive) turns every catalogue route into a plain 404. */
export function catalogueEnabled(env: Env): boolean {
  return (env.CATALOGUE ?? '').trim().toLowerCase() !== 'off';
}

/**
 * Verify a Turnstile token server-side with the deploy-time secret. Missing secret or token,
 * a non-2xx answer, or malformed JSON all fail closed. Cloudflare's always-pass test secret
 * `1x0000000000000000000000000000000AA` models a passing challenge locally and in e2e.
 */
export async function verifyTurnstile(
  secret: string | undefined,
  token: string | undefined,
  remoteIp?: string,
  fetcher?: FetchLike,
): Promise<boolean> {
  if (!secret || !token) return false;
  if (secret === TURNSTILE_TEST_SECRET) return true;
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', token);
  if (remoteIp) form.set('remoteip', remoteIp);
  try {
    const doFetch = fetcher ?? globalThis.fetch;
    const response = await doFetch(TURNSTILE_SITEVERIFY, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: unknown };
    return result.success === true;
  } catch {
    return false;
  }
}

/** A stable, non-reversible id for one verified Turnstile token/session. */
export function turnstileSessionId(token: string): Promise<string> {
  return sha256Base64url(token);
}

function turnstileToken(
  request: Request,
  body: Record<string, unknown> | null,
): string | undefined {
  const header = request.headers.get('cf-turnstile-response')?.trim();
  if (header) return header;
  const candidate = body?.['turnstileToken'];
  return typeof candidate === 'string' && candidate.trim() !== '' ? candidate.trim() : undefined;
}

async function readBodyText(
  request: Request,
): Promise<{ text: string | null; failure: Response | null }> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_CATALOGUE_BODY_BYTES) {
      void request.body?.cancel().catch(() => {});
      return { text: null, failure: error(413, 'payload_too_large') };
    }
  }
  if (!request.body) return { text: '', failure: null };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > MAX_CATALOGUE_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { text: null, failure: error(413, 'payload_too_large') };
      }
      chunks.push(chunk);
    }
  } catch {
    return { text: null, failure: error(400, 'invalid_json') };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(bytes), failure: null };
}

async function readJsonObject(
  request: Request,
): Promise<{ body: Record<string, unknown> | null; failure: Response | null }> {
  const { text, failure } = await readBodyText(request);
  if (failure) return { body: null, failure };
  if (text === null) return { body: null, failure: error(400, 'invalid_json') };
  if (text.trim() === '') return { body: {}, failure: null };
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { body: null, failure: error(400, 'invalid_json') };
    }
    return { body: parsed as Record<string, unknown>, failure: null };
  } catch {
    return { body: null, failure: error(400, 'invalid_json') };
  }
}

function directoryResponse(env: Env): DurableObjectNamespace | null {
  return env.DIRECTORY ?? null;
}

async function directoryFetch(env: Env, path: string, init?: RequestInit): Promise<Response> {
  const binding = directoryResponse(env);
  if (!binding) return new Response(null, { status: 503 });
  const id = binding.idFromName(DIRECTORY_OBJECT_NAME);
  return binding.get(id).fetch(new Request(`https://directory.internal${path}`, init));
}

function positiveInt(value: string | null): number | undefined {
  if (value === null) return undefined;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : undefined;
}

async function publishRoute(request: Request, env: Env): Promise<Response> {
  const { body, failure } = await readJsonObject(request);
  if (failure) return failure;
  const verified = await verifyCatalogueEntry(body);
  if (!verified) return error(400, 'invalid_entry');

  let wordList;
  try {
    wordList = parseCatalogueWordList(env.CATALOGUE_WORD_LIST);
  } catch {
    return error(500, 'catalogue_misconfigured');
  }
  const violation = cataloguePublishViolation(verified.entry, wordList);
  if (violation) {
    return json({ ok: false, error: violation.code, field: violation.field }, 422);
  }

  const blocked = parseBlockedFingerprints(env.CATALOGUE_BLOCKED_FINGERPRINTS);
  if (blocked.has(verified.id)) return error(403, 'blocked');

  const stored = await directoryFetch(env, `/stored/${encodeURIComponent(verified.id)}`);
  if (!stored.ok) return error(503, 'catalogue_unavailable');
  const { exists } = (await stored.json()) as { exists?: unknown };

  if (exists !== true) {
    const token = turnstileToken(request, body);
    if (!token) return error(403, 'turnstile_required');
    const passed = await verifyTurnstile(
      env.TURNSTILE_SECRET,
      token,
      request.headers.get('cf-connecting-ip') ?? undefined,
    );
    if (!passed) return error(403, 'turnstile_failed');
  }

  const published = await directoryFetch(env, '/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: verified.id, entry: verified.entry }),
  });
  if (published.status === 429) return error(429, 'catalogue_full');
  if (!published.ok) return error(503, 'catalogue_unavailable');
  const entry = (await published.json()) as CatalogueEntry;
  return json({ ok: true, entry: catalogueListing(entry) });
}

async function withdrawRoute(request: Request, env: Env): Promise<Response> {
  const { body, failure } = await readJsonObject(request);
  if (failure) return failure;
  const verified = await verifyCatalogueEntry(body);
  if (!verified) return error(400, 'invalid_entry');
  const withdrawn = await directoryFetch(env, '/withdraw', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: verified.id }),
  });
  if (!withdrawn.ok) return error(503, 'catalogue_unavailable');
  return json({ ok: true });
}

async function lookupEntry(env: Env, id: string): Promise<CatalogueEntry | null> {
  const response = await directoryFetch(env, `/entries/${encodeURIComponent(id)}`);
  if (!response.ok) return null;
  return (await response.json()) as CatalogueEntry;
}

async function knockRoute(request: Request, env: Env, id: string): Promise<Response> {
  const entry = await lookupEntry(env, id);
  if (!entry) return error(404, 'not_found');
  if (entry.joinRule !== 'knock' || !entry.knock) return error(404, 'no_knock_link');

  const { body, failure } = await readJsonObject(request);
  if (failure) return failure;
  const token = turnstileToken(request, body);
  if (!token) return error(403, 'turnstile_required');
  const passed = await verifyTurnstile(
    env.TURNSTILE_SECRET,
    token,
    request.headers.get('cf-connecting-ip') ?? undefined,
  );
  if (!passed) return error(403, 'turnstile_failed');
  return json({ ok: true, url: catalogueKnockLink(env.PUBLIC_ORIGIN, entry.knock) });
}

async function reportRoute(request: Request, env: Env, id: string): Promise<Response> {
  const entry = await lookupEntry(env, id);
  if (!entry) return error(404, 'not_found');

  const { body, failure } = await readJsonObject(request);
  if (failure) return failure;
  const token = turnstileToken(request, body);
  if (!token) return error(403, 'turnstile_required');
  const passed = await verifyTurnstile(
    env.TURNSTILE_SECRET,
    token,
    request.headers.get('cf-connecting-ip') ?? undefined,
  );
  if (!passed) return error(403, 'turnstile_failed');

  const session = await turnstileSessionId(token);
  const reported = await directoryFetch(env, `/report/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session }),
  });
  if (reported.status === 404) return error(404, 'not_found');
  if (!reported.ok) return error(503, 'catalogue_unavailable');
  return json({ ok: true });
}

async function listRoute(url: URL, env: Env): Promise<Response> {
  const language = url.searchParams.get('language')?.trim() ?? '';
  const page = positiveInt(url.searchParams.get('page')) ?? 1;
  const requestedLimit = positiveInt(url.searchParams.get('limit')) ?? CATALOGUE_PAGE_DEFAULT;
  const limit = Math.min(CATALOGUE_PAGE_MAX, requestedLimit);
  const query = new URLSearchParams();
  if (language !== '') query.set('language', language);
  query.set('page', String(page));
  query.set('limit', String(limit));
  const response = await directoryFetch(env, `/entries?${query.toString()}`);
  if (!response.ok) return error(503, 'catalogue_unavailable');
  return json(await response.json());
}

/** Serve one `/catalogue` or `/catalogue/*` request; 404 when `CATALOGUE=off`. */
export async function handleCatalogue(request: Request, env: Env): Promise<Response> {
  if (!catalogueEnabled(env)) return error(404, 'not_found');
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/catalogue') {
    if (method !== 'GET') return error(405, 'method_not_allowed');
    return listRoute(url, env);
  }
  if (path === '/catalogue/publish') {
    if (method !== 'POST') return error(405, 'method_not_allowed');
    return publishRoute(request, env);
  }
  if (path === '/catalogue/withdraw') {
    if (method !== 'POST') return error(405, 'method_not_allowed');
    return withdrawRoute(request, env);
  }

  const action = /^\/catalogue\/([A-Za-z0-9_-]{43})\/(knock|report)$/.exec(path);
  if (action) {
    if (method !== 'POST') return error(405, 'method_not_allowed');
    const id = action[1] as string;
    return action[2] === 'knock' ? knockRoute(request, env, id) : reportRoute(request, env, id);
  }
  return error(404, 'not_found');
}
