# Progress

Status of every phase in [`ROADMAP.md`](../ROADMAP.md). Each exit criterion appears exactly
once, with its status and either the command that proves it or the external step still
needed. This file is updated as phases move; nothing here claims more than was verified.

Status vocabulary:

- `done-verified-locally` — the criterion passes with the listed command on this machine.
- `done-needs-external-verification` — the work exists and is wired, but proving it needs
  credentials, a second machine/account or a deployed environment.
- `not-started` — no work has begun.

Legend for evidence commands: commands are run from the repository root.

---

## Phase 0: Foundations — done (one criterion needs external verification)

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 0.1 | `pnpm dev` runs the app and Worker locally | `done-verified-locally` | `pnpm dev`, then `curl -s localhost:5173/` (200, origin resolved per request) and `curl -s 127.0.0.1:8787/health` (`ok:true`, echoes `PUBLIC_ORIGIN`); a `ws://127.0.0.1:8787/room/demo` upgrade returns the room `welcome` + `presence` frames and no DO storage is touched. |
| 0.2 | CI is green on an empty app | `done-needs-external-verification` | Workflow: `.github/workflows/ci.yml` (install → typecheck → lint → test → build → `check:origin` → signaling smoke, then a separate Playwright job with `--with-deps`, then the credential-gated deploys). Every step was run locally with the same commands and passes. **External step:** push a commit (or open a PR) and confirm the `CI` workflow run is green; there is no git remote in this environment. |
| 0.3 | A preview deploy URL works | `done-needs-external-verification` | The preview job builds and runs `wrangler deploy --config apps/web/.svelte-kit/cloudflare/worker/wrangler.json --name libcon-pr-<n> --var PUBLIC_ORIGIN:https://<worker>.<subdomain>.workers.dev`, then curls the URL and asserts the page serves its own origin. **External step:** add the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, then open a PR and check the deploy job's preview URL. Without the secrets the job skips itself cleanly (it does not fail). |
| 0.4 | Deploying the same build under a second domain works with nothing changed except `PUBLIC_ORIGIN` | `done-verified-locally` | `pnpm check:origin` builds once, serves that build twice through workerd with `--var PUBLIC_ORIGIN=https://first-instance.example.test` and `https://second-instance.example.test`, and fails unless the served HTML differs only in the reported origin; it also scans source/config for the production domain and scans the build output for any baked-in origin. |

Supporting Phase 0 items (not exit criteria, listed for completeness):

| Item | Status | Evidence |
| --- | --- | --- |
| pnpm workspace, TypeScript strict, ESLint flat config, Prettier | `done-verified-locally` | `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint` |
| SvelteKit app + signaling Worker skeletons, free-tier-only wrangler configs | `done-verified-locally` | `pnpm build` (app adapter output + Worker dry-run bundle) |
| Vitest across the workspace (24 tests) and Playwright (4 tests, incl. two browser contexts) | `done-verified-locally` | `pnpm test`, `pnpm test:e2e` |
| `LICENSE` (GPLv3), `spec/LICENSE` (MIT), `NOTICE`, content guideline | `done-verified-locally` | files at the paths named in the brief; `spec/VERSION` = `0.1.0-draft` |
| `CONTRIBUTING.md` (dual licensing of `packages/protocol` and `spec/`) | `done-verified-locally` | `CONTRIBUTING.md` § "Licensing of contributions" |
| ADRs for all §2 decisions | `done-verified-locally` | `docs/adr/` — 17 records plus an index |
| `spec/` skeleton and versioning policy | `done-verified-locally` | `spec/README.md`, `spec/VERSION`, `spec/{protocol,schemas,agent-interface,conformance}/` |

---

## Phase 1: Rooms and connectivity — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 1.1 | 30 peers (browsers plus swarm) join one room, exchange messages, survive one peer's network drop | `not-started` | Needs the room transport, the swarm harness and a deployed or local Worker; planned check: swarm script against `wrangler dev`. |
| 1.2 | Forced-relay test passes with P2P disabled | `not-started` | Planned: transport test with ICE disabled, asserting the DO relay path. |
| 1.3 | The DO never touches storage, verified by an automated test plus code review | `not-started` (partial) | The Phase 0 skeleton already passes the static half: `pnpm test` runs `workers/signaling/test/room.test.ts`, which strips comments and fails on `ctx.storage`, `state.storage`, SQL storage or alarms. The full automated test arrives with the real relay in Phase 1. |
| 1.4 | Measured free-tier usage per one-hour 30-person session is documented | `not-started` | Needs a deployed measurement run; will be recorded in this file with the policy limits it is compared against. |

## Phase 2: Flow engine and first structure — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 2.1 | A 12-person session completes 1-2-4-All with correct groupings for every roster size 2–30 (property-tested + Playwright sample) | `not-started` | Planned: `pnpm test` (engine property tests) plus a Playwright session test. |
| 2.2 | Timers agree across peers to within 1 second | `not-started` | Planned: clock-offset test over simulated peers. |
| 2.3 | Permission tests: every command rejected without its capability; delegation rules hold | `not-started` | Planned: `pnpm test` permission matrix. |

## Phase 3: Structure library v1 and LS strings — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 3.1 | All four structures run back-to-back in one session | `not-started` | Planned: Playwright string run. |
| 3.2 | A string built in the builder round-trips through JSON export/import | `not-started` | Planned: unit test on the serializer plus an e2e round-trip. |
| 3.3 | Adding a fifth structure needs only a definition file (demonstrated with a test-only structure) | `not-started` | Planned: test-only structure fixture in `pnpm test`. |

## Phase 4: Resilience and host migration — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 4.1 | Killing the host mid-step loses no committed events and resumes within 5 seconds | `not-started` | Planned: Playwright + swarm chaos test. |
| 4.2 | Repeated host kills (3 in one session) still finish the string | `not-started` | Planned: chaos test extension. |
| 4.3 | A refreshing participant rejoins in their correct group | `not-started` | Planned: e2e reload test. |

## Phase 5: Outputs and local history — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 5.1 | Export output matches a golden-file test for a scripted session | `not-started` | Planned: Vitest golden files for Markdown and JSON. |
| 5.2 | History survives a browser restart and is fully cleared by "delete everything" | `not-started` | Planned: Playwright with a persistent context. |
| 5.3 | Nothing in the network trace after the session ends contains session content | `not-started` | Planned: e2e test asserting post-session requests carry no content. |

## Phase 6: Agents via MCP bridge — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 6.1a | An agent assists a human-hosted 1-2-4-All by clustering notes | `not-started` | Needs the bridge and a reference agent config; external step: run Claude Desktop/Code with the bridge as its MCP server. |
| 6.1b | An agent facilitates a full string with no human host | `not-started` | Same as 6.1a. |
| 6.1c | An agent proposes a string in design mode, the human accepts it, and the session runs it | `not-started` | Same as 6.1a. |
| 6.1d | Host delegates `host:admit`, the agent admits a participant, everyone sees it, host revokes it | `not-started` | Planned: e2e test with a scripted agent peer. |
| 6.2 | An agent without `facilitate` cannot advance steps; a delegate cannot escalate its scope or kick the host (both tested) | `not-started` | Planned: engine permission tests. |
| 6.3 | A test agent written only from `spec/` joins and posts a note | `not-started` | Planned: test in `spec/conformance/` importing nothing from `packages/`. |

## Phase 7: Integrations and companion mode — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 7.1 | A recorded dry run: a Meet call with 8 people using companion mode completes Impromptu Networking → 1-2-4-All | `not-started` | External step: schedule and record the call; link the recording in this file. |
| 7.2 | The generated `.ics` imports cleanly into Google Calendar, Outlook and Apple Calendar | `not-started` | External step: import into each calendar and record the result. |

## Phase 8: Hardening and v1.0 launch — not-started

| # | Exit criterion | Status | Evidence / external step |
| --- | --- | --- | --- |
| 8.1 | The threat model's mitigations are implemented or explicitly accepted | `not-started` | Needs the written threat model first. |
| 8.2 | An a11y audit passes | `not-started` | Planned: automated axe checks plus a manual audit. |
| 8.3 | A self-host guide is verified on a fresh Cloudflare account | `not-started` | External step: follow `README.md` "Self-hosting" on a new account. |
| 8.4 | The production deploy passes a 30-person load test | `not-started` | External step: needs the production domain and credentials. |
| 8.5 | The reference client, bridge and test agent pass the spec 1.0 conformance suite | `not-started` | Depends on `spec/conformance/`. |
| 8.6 | v1.0 is tagged | `not-started` | — |

---

## Notes on the Phase 0 environment

- **Cloudflare credentials:** none were available, so no real deploy happened. The preview
  deploy is wired in CI and gated on `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`; it
  logs a notice and skips when they are absent. Proving 0.2 and 0.3 needs that external run.
- **Playwright:** browsers were installed into the gitignored `.cache/ms-playwright` and the
  missing system libraries (`libnss3`, `libnspr4`, `libgbm`, `libasound2`, …) were fetched
  with `apt-get download` + `dpkg -x` into `.cache/pw-libs`; `scripts/prepare-playwright.mjs`
  does this automatically when the browser cannot launch. Local `pnpm test:e2e` passes (4
  tests, including the two-context test). CI instead runs
  `playwright install --with-deps chromium`, so no local workaround is needed there.
- **Adapter caveat worth remembering:** `@sveltejs/adapter-cloudflare` (v9) leaves
  `cloudflare:workers` unresolved during the build and rewrites it only inside its own server
  output; `scripts/adapter-cloudflare-workers-shim.mjs` keeps the specifier intact through
  the build so the emitted Worker imports the runtime module. Without it, `PUBLIC_ORIGIN`
  from the deploy does not reach the app.
- **Local Workers emulation** needs a writable config directory; the build/serve scripts
  point `XDG_CONFIG_HOME`/`WRANGLER_HOME` at `.cache/` because the default
  `~/.config/.wrangler` is not writable in this sandbox.