# Liberating Conversations

A browser-first meeting space that walks a group through
[Liberating Structures](https://www.liberatingstructures.com/). The flow engine, the state
and the exports run in participants' browsers; the backend only introduces peers to each
other and never stores the conversation. It is designed to fit entirely inside
Cloudflare's free tier and to sit next to the video and calendar tools a group already uses.

TypeScript, Svelte 5 (SvelteKit), WebRTC data channels, a Cloudflare Worker with one
memory-only Durable Object per room, and an MCP bridge so LLM agents can join as visible
participants.

> **Status: Phase 0 (foundations).** Monorepo, app and signaling skeletons, CI, licensing
> and the public spec skeleton exist; rooms and the flow engine arrive in Phases 1–3. See
> [`docs/PROGRESS.md`](docs/PROGRESS.md) for an honest per-phase status and
> [`ROADMAP.md`](ROADMAP.md) for the plan.

## Quickstart

Requirements: Node 22.17+ and pnpm 11 (`corepack enable` works too).

```bash
pnpm install
pnpm dev            # web app http://localhost:5173 + signaling Worker http://localhost:8787
```

### Run with Docker

```bash
docker compose up --build   # https://localhost:4173
```

One container serves the built app and the real Room Durable Object in workerd on a
single origin (the same server the Playwright suite uses, `scripts/test-server.mjs`).
No Node or pnpm needed on the host. Invite links and the room WebSocket derive from the
origin the browser actually opened, so the container works under any hostname (e.g.
`https://zbyte256.local:4173`) with no configuration; `PUBLIC_ORIGIN` only sets the
server-side record of the instance origin (the SSR display and the signaling `/health`
echo).

The container serves **HTTPS** with a self-signed certificate it generates at startup
(`openssl`, kept in `.cache/lan-tls`, so it survives a restart). Browsers show a one-time
warning to accept; iOS Safari needs the certificate installed and trusted. LAN devices must
open the `https://` address: Web Crypto — and so the room key — exists only in a secure
context, so plain `http://` on a LAN hostname or IP address cannot run a room, and the app
now says exactly that on the page instead of failing at key derivation. `localhost` on the
machine running the server is a secure context over plain HTTP.

Other scripts:

| Command                | What it does                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm build`           | SvelteKit app (Cloudflare adapter) + signaling Worker dry-run bundle                                            |
| `pnpm typecheck`       | `tsc` for every package and Worker, `svelte-check` for the app                                                  |
| `pnpm lint`            | ESLint (flat config, typescript-eslint, eslint-plugin-svelte) + Prettier check                                  |
| `pnpm test`            | Vitest unit tests across the workspace, single run                                                              |
| `pnpm test:e2e`        | Playwright; includes a test with two independent browser contexts                                               |
| `pnpm check:origin`    | fails on a hard-coded production origin; proves one build serves two origins                                    |
| `pnpm smoke:signaling` | starts the Worker in workerd and joins a room over WebSocket                                                    |
| `pnpm usability`       | LLM tester agents use the app and log friction; see `usability/review.md`                                       |
| `pnpm assembly`        | LLM seats on different models run an LS string as an agent assembly; per-model audit in `swarm/model-assembly/` |
| `pnpm format`          | Prettier write                                                                                                  |

`pnpm dev` runs `vite dev` (the app, including SSR through the Cloudflare adapter) and
`wrangler dev` (the Worker) in parallel. The Worker's origin variable for local work lives
in `workers/signaling/wrangler.toml` (`http://localhost:5173`).

## Self-hosting on your own Cloudflare account

Everything is deploy-time configuration; the domain is not in the code.

1. Create the API token (Workers Scripts: Edit, plus Durable Objects: Edit) and note your
   account ID. CI expects them as the secrets `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID`.
2. Deploy the signaling Worker first, with **your** origin. The app binds to it by name
   (`libcon-signaling`), so the app deploy fails with error 10143 until this Worker exists:

   ```bash
   pnpm --filter @libcon/signaling exec wrangler deploy \
     --var PUBLIC_ORIGIN:https://your.domain \
     --var TURNSTILE_SECRET:...
   ```

   The signalling Worker's `wrangler.toml` defaults use Cloudflare's always-pass Turnstile
   test secret for local/e2e runs; a deployment should pass its real `TURNSTILE_SECRET` (or
   set `--var CATALOGUE:off` to disable the public catalogue API, ADR 0072). The operator
   moderation vars `CATALOGUE_WORD_LIST` and `CATALOGUE_BLOCKED_FINGERPRINTS` are documented
   in `workers/signaling/wrangler.toml`. The matching browser widget uses
   `PUBLIC_TURNSTILE_SITE_KEY` on the app deploy (defaulting to Cloudflare's always-pass test
   site key `1x00000000000000000000AA` locally and in e2e); pass the real site key beside
   `PUBLIC_ORIGIN` when deploying the app.

3. Build, then deploy the app with the same variable:

   ```bash
   pnpm install && pnpm build
   pnpm exec wrangler deploy \
     --config apps/web/.svelte-kit/cloudflare/worker/wrangler.json \
     --name libcon --var PUBLIC_ORIGIN:https://your.domain \
     --var PUBLIC_TURNSTILE_SITE_KEY:... \
     --domain your.domain
   ```

   `--domain` attaches the hostname as a Workers Custom Domain (Cloudflare creates the DNS
   record and certificate; the zone must be in the same account). It is a deploy flag rather
   than a `routes` entry in `apps/web/wrangler.toml` on purpose: preview deploys share that
   config, and `pnpm check:origin` forbids a hostname in it. The public instance uses
   `--domain libcon.zbyte64.com`.

4. For local work, put the same value in `apps/web/.dev.vars` and/or
   `workers/signaling/.dev.vars` (gitignored); see the `*.example` files next to them.

### `PUBLIC_ORIGIN` — the single origin variable

`PUBLIC_ORIGIN` is the server-side record of an instance's public origin. The app resolves
it per request (variable → platform origin → request origin) so the **same build artefact**
works on a preview URL, a custom domain, or someone else's Cloudflare account. The browser
derives invite links and the signaling WebSocket URL from its own
`window.location.origin` at runtime, so those follow whatever hostname the user typed;
`PUBLIC_ORIGIN` is what the server renders before the page hydrates and what the signaling
`/health` echo reports. Nothing about a hostname is compiled in, and `pnpm check:origin`
enforces that:

- it scans source and config for the production domain and fails if it appears outside
  documentation and the deploy records that name the variable;
- it serves the same build under two different `PUBLIC_ORIGIN` values and fails unless the
  only difference in the served page is the origin itself.

Every deployment must pass its own origin: a preview deploy that inherits the production
value would mint invite links pointing at the wrong instance.

## Project layout

```
apps/web/              SvelteKit app (Svelte 5 runes), deployed with @sveltejs/adapter-cloudflare
workers/signaling/     Worker + Room Durable Object (memory only, never touches DO storage)
packages/protocol/     Message envelope, schemas, versioning, crypto helpers
packages/engine/       Isomorphic flow engine: interpreter, state machine, grouping, timers
packages/structures/   Declarative structure definitions and LS string templates (our wording)
packages/transport/    WebRTC peer connections with fallback to the DO relay (browser + Node)
packages/mcp-bridge/   Node MCP bridge that joins as a peer and exposes room tools to agents
spec/                  Public versioned spec (MIT): protocol, schemas, agent interface, conformance
usability/             Agent usability review: tester brief, scenarios, browser harness, runner
docs/                  Progress tracker, content guideline, ADRs
scripts/               Build/serve wrappers, origin check, smoke tests
e2e/                   Playwright tests
```

Workspace packages are consumed as TypeScript source (no library build step); `pnpm build`
builds the two deployable units.

## Licensing and content

- Code: **CC BY-SA 4.0** — [`LICENSE`](LICENSE) (the MCP bridge in
  [`packages/mcp-bridge`](packages/mcp-bridge) stays GPLv3).
- Public spec in [`spec/`](spec/): **MIT** — [`spec/LICENSE`](spec/LICENSE). Contributions
  to `packages/protocol` and `spec/` are offered under both licenses, because the spec's
  schemas are generated from that package — see [`CONTRIBUTING.md`](CONTRIBUTING.md).
- Liberating Structures: the text on
  [liberatingstructures.com](https://www.liberatingstructures.com/) is CC BY-SA 4.0 — the
  same license as this repository — so we may reuse and adapt it with attribution and a
  link to the source — see [`NOTICE`](NOTICE) and
  [`docs/CONTENT_GUIDELINE.md`](docs/CONTENT_GUIDELINE.md).

## Privacy in one paragraph

The backend handles rendezvous and relays ciphertext. Room keys live in the URL fragment
(`…/r/<roomId>#k=<key>`), which browsers never send to a server; payloads are end-to-end
encrypted; the Room Durable Object keeps only opaque peer IDs in memory and is destroyed when
it is evicted. Exports and any local history stay in each participant's browser. A fuller
statement ships with the public instance in Phase 10.

## Documentation

- [`ROADMAP.md`](ROADMAP.md) — principles, decisions, architecture, phases with exit criteria
- [`docs/PROGRESS.md`](docs/PROGRESS.md) — per-phase status and the command that proves it
- [`docs/adr/`](docs/adr/) — the architecture decision records behind §2
- [`docs/OPEN_DECISIONS.md`](docs/OPEN_DECISIONS.md) — product choices still waiting for the maintainer
- [`docs/VISUAL_LIBRARIES.md`](docs/VISUAL_LIBRARIES.md) — which visual libraries the structure surfaces use, and how they plug in
- [`spec/README.md`](spec/README.md) — spec versioning policy
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — how to run, test and license contributions
