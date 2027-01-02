import type { SignalingTarget } from './lib/signaling-proxy';

// Global app types. See ROADMAP §3 (Core model) for the roles that will populate these.
declare global {
  interface Window {
    /** Loads the page again when its own files did not arrive (the script in `app.html`). */
    libconLoad?: {
      /** The app runs: from here on a failed file is no longer a failed page. */
      ready(): void;
      /** Opens `url` (this page by default) by loading it whole, a few times at most. */
      again(url?: string): void;
    };
  }
  namespace App {
    interface Locals {
      /** Public origin of this instance for the current request, e.g. `https://example.test`. */
      publicOrigin: string;
      /** Cloudflare Turnstile site key for the public catalogue (empty when unconfigured). */
      turnstileSiteKey: string;
      /** Where this request's signaling Worker lives (service binding or local origin). */
      signalingTarget: SignalingTarget;
    }
    interface Platform {
      /** Cloudflare Pages/Workers environment (contains PUBLIC_ORIGIN in deploys). */
      env?: Record<string, string | undefined>;
    }
  }
}

export {};
