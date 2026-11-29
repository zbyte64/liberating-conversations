import { env as runtimeEnv } from 'cloudflare:workers';
import type { RequestEvent } from '@sveltejs/kit';

import { resolvePublicOrigin } from '#lib/urls';

/**
 * Environment values this app reads. Every one of them is deploy configuration:
 * `PUBLIC_ORIGIN` is the single variable that names the public origin of an instance,
 * and no hostname ever appears in source (enforced by `pnpm check:origin`).
 */
export interface PlatformEnv extends Record<string, unknown> {
  PUBLIC_ORIGIN?: string;
  /** Set by the local dev server; used as a secondary hint. */
  ORIGIN?: string;
}

/** Narrow one binding to a non-empty string, ignoring non-string values. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * Resolve the instance's public origin once per request and expose it as
 * `locals.publicOrigin`.
 *
 * Order: `PUBLIC_ORIGIN` (a Workers variable from the deploy config, `.dev.vars`, or a
 * `--var` override), then `ORIGIN` from the local platform, then the incoming request's
 * own origin. Because the last step always exists, one build runs unchanged on any
 * domain.
 *
 * `$app/env`'s `building` flag keeps this away from the binding table while prerendering,
 * where the adapter guard throws by design.
 */
export async function handle({
  event,
  resolve,
}: {
  event: RequestEvent;
  resolve: (event: RequestEvent) => Promise<Response>;
}): Promise<Response> {
  const { building } = await import('$app/env');
  let bindings: PlatformEnv = {};
  if (!building) {
    try {
      bindings = runtimeEnv as PlatformEnv;
    } catch {
      bindings = {};
    }
  }
  const platformEnv = { ...((event.platform?.env ?? {}) as PlatformEnv), ...bindings };
  const configured = text(platformEnv['PUBLIC_ORIGIN']) ?? text(platformEnv['ORIGIN']);
  event.locals.publicOrigin = resolvePublicOrigin(configured, event.url);
  return resolve(event);
}
