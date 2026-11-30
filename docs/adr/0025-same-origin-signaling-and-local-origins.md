# ADR 0025: Same-origin signaling in a deployment; two origins locally

Status: accepted (implemented, local validation only; the deployment half is unverified —
see `docs/PROGRESS.md` Phase 0.3 "out-of-scope").

## Context

Phase 0/§2 of the ROADMAP says one deployment, one origin: the invite link, the page and the
signaling WebSocket all live on the instance's own host, so a self-hoster gets one TLS
certificate and nothing in the browser ever needs a second hostname. The app therefore
builds its room URL from its own origin (`toRoomWebSocketUrl(publicOrigin, roomId)`, with
`publicOrigin` resolved per request from `PUBLIC_ORIGIN`).

That makes `/room/:roomId` on the app's origin the job of the **app** Worker: it has to hand
the request to the signaling Worker. On Cloudflare that is a service binding
(`[[services]] binding = "SIGNALING"`, `apps/web/wrangler.toml`), and a WebSocket upgrade
through `env.SIGNALING.fetch(request)` works — the runtime keeps the socket.

Every local runtime available to us failed at exactly that hop, and this was checked, not
assumed:

1. **`vite preview` is not the app Worker.** SvelteKit's preview middleware answers requests
   in Node (it imports `output/server`) and never reaches the built Worker, so the built
   entry's `fetch` cannot intercept `/room/*`.
2. **Two local Workers of one config are not reachable by a service binding.** `wrangler dev`
   serves a second Worker (a `workers` entry, or `services` with `entrypoint`/`config`) as a
   separate process reached through its dev registry, and reports the binding `[not
   connected]`; the binding is a registry proxy that throws
   `Worker "libcon-signaling" not found`. Binding the room class directly instead
   (`durable_objects` binding `SIGNALING` → `RoomDurableObject` of another file; verified with
   a standalone probe, WebSocket welcome + presence + hello-ack) looks right — but
   `@cloudflare/vite-plugin` replaces every non-service binding with its own proxy, so inside
   `vite preview` the class is unreachable too, and the proxy's 503 is thrown as an
   exception.
3. **A Worker cannot forward a WebSocket upgrade to another local process.** Node's `fetch`
   refuses an `Upgrade` header (`TypeError: fetch failed … invalid upgrade header`), and
   workerd's `fetch` to a plain HTTP server loses the socket (the client sees 101 and then an
   immediate 1006).

## Decision

- **Deployed:** one origin, app Worker → `SIGNALING` service binding → signaling Worker →
  Room Durable Object. This is what the configuration says and what the code does.
- **Local:** two origins, configuration only. The app serves pages and links on its own origin
  and forwards `/room/*` to the signaling Worker named by `SIGNALING_ORIGIN` (`pnpm dev` runs
  both; `pnpm test:e2e` does the same). The signaling Worker runs its real Room Durable Object
  in real workerd. The room key still lives in the fragment, so two origins change nothing
  about what the server can see. An instance with no signaling target at all (neither binding
  nor origin) answers `503` and says so, instead of a page that looks connected.
- **The room itself is validated where workerd is available as a URL:** `pnpm test:swarm`
  starts `wrangler dev` and drives thirty participants through the real Durable Object, and
  `pnpm test` runs the room protocol and the whole Durable Object class in-process against a
  storage trap.

## Consequences

- The local e2e and dev setups use a slightly different topology from a deployment (two
  hosts instead of a binding). Both are pure configuration; the app's route and the room's
  code are the same, and the deployment-only hop (a service binding) is the one part that
  needs a real account to verify — explicitly out of scope per the user's instruction to
  ignore Cloudflare deploys and validate locally.
- When the Cloudflare deploy is back in scope, the first check is
  `<origin>/room/<roomId>` upgrading through the `SIGNALING` binding; if it does not, the
  fallback that is known to work is binding the room class directly by naming the signaling
  Worker's entry in this app's deployment (one Worker, same code).