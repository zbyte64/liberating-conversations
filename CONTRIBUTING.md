# Contributing to Liberating Conversations

Thanks for helping. This page covers how to run the project, what we expect from a
change, and how contributions are licensed.

## Getting started

```bash
pnpm install
pnpm dev            # web app on http://localhost:5173, signaling Worker on :8787
pnpm test           # Vitest across the workspace
pnpm test:e2e       # Playwright (multiple browser contexts)
pnpm fuzz           # random LS strings walked end to end (see e2e/fuzz/random.spec.ts)
pnpm lint           # ESLint + Prettier
pnpm typecheck      # tsc + svelte-check
pnpm build          # SvelteKit (Cloudflare adapter) + Worker dry-run
pnpm check:origin   # no hard-coded domain; same build on two origins
```

Node 22.17+ and pnpm 11 are the supported toolchain. Everything must pass locally before
a PR is opened; CI runs the same commands.

## Ground rules

- **Nothing persists server-side.** The signaling Worker and its Room Durable Object must
  never call Durable Object storage APIs (`ctx.storage`, `state.storage`, SQL storage,
  alarms). If you need state, it belongs in a browser. A unit test enforces this.
- **No hard-coded origins.** The public origin comes only from `PUBLIC_ORIGIN`. Code,
  tests and config build URLs from the origin they are given. `pnpm check:origin` fails
  the build if a production domain leaks into source.
- **Free tier only.** Workers, Workers Static Assets and Durable Objects on the free plan
  (SQLite-backed classes). No paid Cloudflare products.
- **LS text is reusable — with attribution.** Anything describing a Liberating Structure
  follows [`docs/CONTENT_GUIDELINE.md`](docs/CONTENT_GUIDELINE.md): LS site text is
  CC BY-SA 4.0, so it may be copied and adapted with attribution and a link to the
  canonical page, and adaptations stay CC BY-SA 4.0.
- **Agents are visible participants.** Any feature that lets an agent act must announce
  it to participants and be revocable by the host.
- Decisions with lasting trade-offs go in an ADR under [`docs/adr/`](docs/adr/).

## Commits and pull requests

- Conventional commit subjects (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- One logical change per PR; include the commands you ran and their result.
- New behavior needs a test. Protocol changes need a spec update (see below).
- Keep the PR description honest about what is verified locally and what still needs a
  deploy.

## Licensing of contributions

- Contributions to the code (everything outside `spec/`) are licensed under
  **CC BY-SA 4.0** (`LICENSE`).
- Contributions to `packages/mcp-bridge` are licensed under **GPLv3**
  (`packages/mcp-bridge/LICENSE`), because that package remains GPLv3 while the rest of
  the repository moves to CC BY-SA 4.0.
- Contributions to `spec/` are licensed under **MIT** (`spec/LICENSE`).
- **Contributions to `packages/protocol` and `spec/` are licensed under both MIT and
  CC BY-SA 4.0**, because the spec's schemas are generated from that package: the
  generated schema files must be usable under MIT by third parties, while the package
  itself is part of the CC BY-SA 4.0 application. By opening a PR that touches
  `packages/protocol` or `spec/` you agree to license that contribution under both
  licenses.

The same dual grant applies to anything copied from `packages/protocol` into `spec/` by
the generation script, including tests that ship as conformance fixtures.

## Changing the protocol or spec

1. Change `packages/protocol` (types, validation, version constant).
2. Regenerate the schemas into `spec/` (Phase 1 adds the generator).
3. Bump the spec version in `spec/VERSION` and update `spec/CHANGELOG.md`:
   minor for additive changes, major for breaking ones.
4. Update or add conformance fixtures in `spec/conformance/`.

## Code of conduct

Be decent: assume good intent, critique ideas rather than people, and remember that these
structures exist to help groups think together.