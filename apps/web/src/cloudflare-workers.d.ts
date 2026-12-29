// Ambient types for the Cloudflare Workers module used in src/hooks.server.ts.
//
// It only exists at runtime inside workerd, so TypeScript needs this declaration. The
// deploy config supplies `PUBLIC_ORIGIN` as a Worker variable (never in source).
declare module 'cloudflare:workers' {
  export interface Env {
    PUBLIC_ORIGIN?: string;
    ORIGIN?: string;
    PUBLIC_TURNSTILE_SITE_KEY?: string;
    ASSETS?: unknown;
    [binding: string]: unknown;
  }

  /** Bindings and variables of the current deployment. */
  export const env: Env;

  export class DurableObject<Bindings = Env> {
    constructor(ctx: unknown, env: Bindings);
  }

  const exported: { env: Env };
  export default exported;
}
