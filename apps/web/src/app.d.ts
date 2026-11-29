// Global app types. See ROADMAP §3 (Core model) for the roles that will populate these.
declare global {
  namespace App {
    interface Locals {
      /** Public origin of this instance for the current request, e.g. `https://example.test`. */
      publicOrigin: string;
    }
    interface Platform {
      /** Cloudflare Pages/Workers environment (contains PUBLIC_ORIGIN in deploys). */
      env?: Record<string, string | undefined>;
    }
  }
}

export {};
