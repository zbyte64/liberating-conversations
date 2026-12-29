import { env as runtimeEnv } from 'cloudflare:workers';
import type { RequestEvent } from '@sveltejs/kit';

import {
  SIGNALING_PATH_PREFIX,
  forwardSignaling,
  isSignalingPath,
  signalingTarget,
} from '#lib/signaling-proxy';
import { resolveTurnstileSiteKey } from '#lib/catalogue/turnstile';
import { resolvePublicOrigin } from '#lib/urls';

/**
 * Environment values this app reads. Every one of them is deploy configuration:
 * `PUBLIC_ORIGIN` is the single variable that names the public origin of an instance,
 * and no hostname ever appears in source (enforced by `pnpm check:origin`).
 *
 * Signaling arrives through the `SIGNALING` service binding (deployments and the local
 * Workers runtime) or, where two Workers cannot run together, through `SIGNALING_ORIGIN`;
 * `SIGNALING_BASE` is the path prefix the rooms live under. The catalogue API (`/catalogue*`,
 * ADR 0072) uses the same target and keeps its fixed path.
 */
export interface PlatformEnv extends Record<string, unknown> {
  PUBLIC_ORIGIN?: string;
  /** Set by the local dev server; used as a secondary hint. */
  ORIGIN?: string;
  SIGNALING?: unknown;
  SIGNALING_ORIGIN?: string;
  SIGNALING_BASE?: string;
  /** Cloudflare Turnstile site key for the public catalogue's widgets (ADR 0072). */
  PUBLIC_TURNSTILE_SITE_KEY?: string;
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
  const { building, dev } = await import('$app/env');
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
  const localHost =
    event.url.hostname === 'localhost' ||
    event.url.hostname === '127.0.0.1' ||
    event.url.hostname === '::1';
  event.locals.turnstileSiteKey = resolveTurnstileSiteKey(
    text(platformEnv['PUBLIC_TURNSTILE_SITE_KEY']),
    { local: localHost, dev },
  );

  // Signaling and the catalogue live on this same origin: hand `/room/:roomId` and
  // `/catalogue*` to the signaling Worker before SvelteKit routes them. The browser never
  // learns a second hostname, and the room key stays in the fragment (which is not part of
  // the request at all).
  const target = signalingTarget(platformEnv);
  event.locals.signalingTarget = target;
  const prefix = text(platformEnv['SIGNALING_BASE']) ?? SIGNALING_PATH_PREFIX;
  if (isSignalingPath(event.url.pathname, prefix)) {
    const response = await forwardSignaling(event.request, target);
    if (response) return response;
    return new Response('Signaling is not configured on this instance', { status: 503 });
  }

  return resolve(event);
}
